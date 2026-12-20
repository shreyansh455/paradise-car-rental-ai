import crypto from 'node:crypto';
import { one, pgCode, PG_UNIQUE_VIOLATION, query, tx, type Db } from '../../db/pool.ts';
import { audit } from '../../lib/audit.ts';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.ts';
import { formatRupees, istDate } from '../../lib/format.ts';
import { hasPermission, type AuthContext } from '../../lib/http.ts';
import { logReading } from './fleet-ops.ts';
import { listFleet, unitDetail, vehicleChangeHistory } from './fleet.ts';
import { FIELD_BY_KEY, formatFieldValue, validateFieldValue, type FieldSpec } from './vehicle-registry.ts';
import type {
  FleetAlertItem,
  FleetUnit,
  FleetUnitDetail,
  UpdateVehicleFieldsResult,
  VehicleChangeRecord,
  VehicleChangeSource,
  VehicleExpiryKind,
  VehicleExpiryStatus,
} from '../../../../shared/api-types.ts';

/**
 * Universal Vehicle Profile & Fleet Data Management service.
 *
 * All reads return real database values (never fabricated placeholders).
 * All writes flow through allowlisted `FIELD_BY_KEY`, RBAC + field-level permissions,
 * row-level locking, optimistic concurrency (`version`), business-rule invariants,
 * immutable `vehicle_field_changes` + `audit_log` entries, and post-write read-back verification.
 */

const DEVANAGARI_MAP: [RegExp, string][] = [
  [/थार/g, 'thar'],
  [/रॉक्स|राक्स|रोक्स/g, 'roxx'],
  [/स्विफ्ट/g, 'swift'],
  [/बलेनो/g, 'baleno'],
  [/डिज़ायर|डिजायर/g, 'dzire'],
  [/क्रेटा/g, 'creta'],
  [/स्कॉर्पियो|स्कार्पियो|स्कोर्पियो/g, 'scorpio'],
  [/इनोवा/g, 'innova'],
  [/क्रिस्टा/g, 'crysta'],
  [/अल्काज़ार|अल्काजार/g, 'alcazar'],
  [/अर्टिगा|एर्टिगा/g, 'ertiga'],
  [/ब्रेज़ा|ब्रेजा/g, 'brezza'],
  [/हाइराइडर|हायराइडर/g, 'hyryder'],
  [/एक्सयूवी/g, 'xuv'],
  [/आई\s?20/g, 'i20'],
  [/सेल्टोस/g, 'seltos'],
  [/सफेद|सफ़ेद|व्हाइट/g, 'white'],
  [/काला|काली|ब्लैक/g, 'black'],
  [/लाल|रेड/g, 'red'],
  [/नीला|नीली|ब्लू/g, 'blue'],
  [/सिल्वर|चांदी/g, 'silver'],
  [/ग्रे|स्लेटी/g, 'grey'],
  [/भिलाई/g, 'bhilai'],
  [/दुर्ग/g, 'durg'],
  [/राजनांदगांव/g, 'rajnandgaon'],
];

const COLOUR_SYNONYMS: Record<string, string> = {
  safed: 'white',
  kali: 'black',
  kala: 'black',
  kaali: 'black',
  kaala: 'black',
  lal: 'red',
  laal: 'red',
  neela: 'blue',
  neeli: 'blue',
  nila: 'blue',
  gray: 'grey',
};

const NAME_STOPWORDS = new Set([
  'manual', 'automatic', 'diesel', 'petrol', 'cng', 'electric', 'the', 'car', 'cars',
  'gadi', 'gaadi', 'meri', 'mera', 'apni', 'ki', 'ka', 'ke', 'ko', 'se', 'in', 'me',
  'mein', 'details', 'detail', 'info', 'information', 'saari', 'sari', 'all', 'show',
  'dikhao', 'batao', 'update', 'karo', 'kardo', 'kar', 'do', 'please', 'this', 'is',
]);

export function normalizeSearchText(raw: string): string {
  let t = raw.toLowerCase();
  for (const [re, latin] of DEVANAGARI_MAP) t = t.replace(re, latin);
  return t.replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface VehicleSearchHit {
  unit: FleetUnit;
  score: number;
  matchedBy: string[];
}

export interface VehicleSearchResult {
  query: string;
  matches: VehicleSearchHit[];
  exact: boolean;
  ambiguous: boolean;
}

/** Universal search across every vehicle & unit identifier. */
export async function searchVehicles(
  db: Db,
  rawQuery: string,
  auth: AuthContext,
  opts: { includeRetired?: boolean; contextUnitId?: string } = {},
): Promise<VehicleSearchResult> {
  const withMoney = hasPermission(auth, 'reports:view');
  const fleet = await listFleet(db, withMoney);
  const pool = opts.includeRetired ? fleet : fleet;
  const qNorm = normalizeSearchText(rawQuery);
  const qCompact = compact(qNorm);

  if (opts.contextUnitId && /\b(this|is)\s+(car|gadi|gaadi|vehicle)\b/.test(qNorm)) {
    const hit = pool.find((u) => u.unitId === opts.contextUnitId);
    if (hit) return { query: rawQuery, matches: [{ unit: hit, score: 100, matchedBy: ['context'] }], exact: true, ambiguous: false };
  }

  if (!qCompact) return { query: rawQuery, matches: [], exact: false, ambiguous: false };

  const rawTokens = qNorm
    .split(' ')
    .filter((w) => w.length >= 2 && !NAME_STOPWORDS.has(w))
    .map((w) => COLOUR_SYNONYMS[w] ?? w);

  const hits: VehicleSearchHit[] = [];

  for (const u of pool) {
    let score = 0;
    const matchedBy: string[] = [];

    // Exact unique identifiers (highest priority)
    const uniqueFields: [string, string | null | undefined, number][] = [
      ['unitId', u.unitId, 100],
      ['registrationNumber', u.registrationNumber, 98],
      ['vin', u.vin, 96],
      ['chassisNumber', u.chassisNumber, 95],
      ['engineNumber', u.engineNumber, 94],
      ['fleetCode', u.fleetCode, 92],
      ['vehicleId', u.vehicleId, 90],
    ];

    for (const [label, val, pts] of uniqueFields) {
      if (!val) continue;
      const vc = compact(val);
      if (vc.length >= 4 && (qCompact === vc || qCompact.includes(vc))) {
        if (pts > score) score = pts;
        matchedBy.push(label);
      }
    }

    // Descriptive matches: nickname, name, brand, variant, colour, branch
    if (u.nickname) {
      const nc = compact(u.nickname);
      if (nc.length >= 3 && (qCompact === nc || qNorm.includes(u.nickname.toLowerCase()))) {
        score = Math.max(score, 85);
        matchedBy.push('nickname');
      }
    }

    const nameTokens = new Set(
      `${u.name} ${u.brand} ${u.variant ?? ''} ${u.color ?? ''} ${u.homeCity ?? ''} ${u.nickname ?? ''} ${u.category} ${u.fuel}`
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 2 && !NAME_STOPWORDS.has(w)),
    );

    const lead = compact(u.name.split(/[()]/)[0]!.split(' ').slice(0, 2).join(''));
    if (lead.length >= 4 && qCompact.includes(lead)) {
      score += 40;
      matchedBy.push('model');
    }

    let tokenHits = 0;
    for (const tk of rawTokens) {
      if (nameTokens.has(tk)) {
        tokenHits += 1;
        score += u.color?.toLowerCase() === tk ? 20 : u.homeCity?.toLowerCase() === tk ? 15 : 12;
        if (u.color?.toLowerCase() === tk && !matchedBy.includes('colour')) matchedBy.push('colour');
        else if (u.homeCity?.toLowerCase() === tk && !matchedBy.includes('branch')) matchedBy.push('branch');
        else if (!matchedBy.includes('name')) matchedBy.push('name');
      } else if (tk.length >= 3 && [...nameTokens].some((nt) => nt.startsWith(tk) || tk.startsWith(nt))) {
        tokenHits += 0.5;
        score += 6;
        if (!matchedBy.includes('partial')) matchedBy.push('partial');
      }
    }

    // Prefer active units slightly over retired if tied on descriptive match
    if (score > 0 && u.status === 'ACTIVE') score += 1;
    if (score >= 12 || tokenHits >= 1) hits.push({ unit: u, score, matchedBy });
  }

  hits.sort((a, b) => b.score - a.score || a.unit.name.localeCompare(b.unit.name));
  const topScore = hits[0]?.score ?? 0;
  // Filter to top tier if we have an exact unique ID match
  const isUniqueExact = topScore >= 90;
  const filtered = isUniqueExact ? hits.filter((h) => h.score >= 90) : hits.filter((h) => h.score >= Math.max(12, topScore - 15));

  return {
    query: rawQuery,
    matches: filtered,
    exact: filtered.length === 1,
    ambiguous: filtered.length > 1,
  };
}

/** Resolves a single vehicle by UUID or universal search identifier. */
export async function getVehicleDetails(
  db: Db,
  identifier: string,
  auth: AuthContext,
): Promise<{ found: true; unit: FleetUnitDetail } | { found: false; matches: FleetUnit[]; ambiguous: boolean }> {
  const withMoney = hasPermission(auth, 'reports:view');
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier.trim())) {
    const d = await unitDetail(db, identifier.trim(), withMoney);
    if (d) return { found: true, unit: d };
  }
  const search = await searchVehicles(db, identifier, auth, { includeRetired: true });
  if (search.matches.length === 1) {
    const d = await unitDetail(db, search.matches[0]!.unit.unitId, withMoney);
    if (d) return { found: true, unit: d };
  }
  return { found: false, matches: search.matches.map((m) => m.unit), ambiguous: search.matches.length > 1 };
}

export async function getVehicleHistory(db: Db, unitId: string, limit = 100): Promise<VehicleChangeRecord[]> {
  return vehicleChangeHistory(db, { unitId }, limit);
}

export async function getVehicleServiceHistory(db: Db, unitId: string, auth: AuthContext) {
  const d = await unitDetail(db, unitId, hasPermission(auth, 'reports:view'));
  if (!d) return null;
  return {
    unitId: d.unitId,
    name: d.name,
    registrationNumber: d.registrationNumber,
    serviceIntervalKm: d.serviceIntervalKm,
    lastServiceKm: d.lastServiceKm,
    lastServiceOn: d.lastServiceOn,
    nextServiceDueKm: d.nextServiceDueKm,
    nextServiceDueOn: d.nextServiceDueOn,
    kmToService: d.kmToService,
    serviceAlert: d.serviceAlert,
    tyreCondition: d.tyreCondition,
    batteryCondition: d.batteryCondition,
    maintenanceTotalPaise: d.maintenanceTotalPaise,
    services: d.services,
  };
}

export async function getVehicleBookingHistory(db: Db, unitId: string, auth: AuthContext) {
  const d = await unitDetail(db, unitId, hasPermission(auth, 'reports:view'));
  if (!d) return null;
  return {
    unitId: d.unitId,
    name: d.name,
    registrationNumber: d.registrationNumber,
    trips: d.trips,
    completedBookings: d.completedBookings,
    rentalDays: d.rentalDays,
    totalKmDriven: d.totalKmDriven,
    bookings: d.bookings,
  };
}

export async function getVehicleExpiryAlerts(
  db: Db,
  auth: AuthContext,
  filter: { kind?: VehicleExpiryKind; status?: VehicleExpiryStatus; includeRetired?: boolean } = {},
): Promise<FleetAlertItem[]> {
  const fleet = await listFleet(db, hasPermission(auth, 'reports:view'));
  const items: FleetAlertItem[] = [];
  for (const u of fleet) {
    if (!filter.includeRetired && u.status === 'RETIRED') continue;
    const alerts = u.expiryAlerts.filter((a) => {
      if (filter.kind && a.kind !== filter.kind) return false;
      if (filter.status && a.status !== filter.status) return false;
      return true;
    });
    if (alerts.length) {
      items.push({ unitId: u.unitId, vehicleId: u.vehicleId, name: u.name, registrationNumber: u.registrationNumber, homeCity: u.homeCity, alerts });
    }
  }
  return items;
}

/** Fleet-wide summary for natural-language intelligence questions. */
export async function fleetIntelligence(db: Db, auth: AuthContext) {
  const withMoney = hasPermission(auth, 'reports:view');
  const fleet = await listFleet(db, withMoney);
  const active = fleet.filter((u) => u.status === 'ACTIVE');
  const alertsBy = (kind: VehicleExpiryKind) =>
    active
      .map((u) => ({ unit: u, alert: u.expiryAlerts.find((a) => a.kind === kind) }))
      .filter((x): x is { unit: FleetUnit; alert: NonNullable<typeof x.alert> } => Boolean(x.alert));

  return {
    totalCars: fleet.length,
    activeCars: active.length,
    insuranceAlerts: alertsBy('INSURANCE'),
    pucAlerts: alertsBy('PUC'),
    fitnessAlerts: alertsBy('FITNESS'),
    roadTaxAlerts: alertsBy('ROAD_TAX'),
    permitAlerts: alertsBy('PERMIT'),
    serviceAlerts: alertsBy('SERVICE'),
    incompleteRegistration: active.filter((u) => !u.registrationNumber),
    byOdometer: [...active].sort((a, b) => b.odometerKm - a.odometerKm),
    byRentalKm: [...active].sort((a, b) => b.totalKmDriven - a.totalKmDriven),
    byMaintenanceExpense: withMoney ? [...active].sort((a, b) => (b.maintenanceTotalPaise ?? 0) - (a.maintenanceTotalPaise ?? 0)) : [],
    withMoney,
    today: istDate(new Date()),
  };
}

// ---------------------------------------------------------------- universal write engine

export interface RecordChangeEntry {
  operationId: string;
  entityType: 'vehicle' | 'unit';
  entityId: string;
  vehicleId: string;
  unitId: string | null;
  fieldKey: string;
  fieldLabel: string;
  oldValue: unknown;
  newValue: unknown;
  source: VehicleChangeSource;
  adminId: string;
  originalCommand?: string | null;
  reason?: string | null;
  revertedChangeId?: string | null;
  verified?: boolean;
}

export async function recordFieldChanges(db: Db, entries: RecordChangeEntry[]): Promise<{ fieldKey: string; id: string }[]> {
  const inserted: { fieldKey: string; id: string }[] = [];
  for (const e of entries) {
    const row = await one<{ id: string }>(
      db,
      `INSERT INTO vehicle_field_changes
         (operation_id, entity_type, entity_id, vehicle_id, unit_id, field_key, field_label, old_value, new_value, source, admin_id, original_command, reason, execution_status, reverted_change_id, verified)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'APPLIED',$14,$15)
       RETURNING id::text AS id`,
      [
        e.operationId,
        e.entityType,
        e.entityId,
        e.vehicleId,
        e.unitId,
        e.fieldKey,
        e.fieldLabel,
        JSON.stringify(e.oldValue ?? null),
        JSON.stringify(e.newValue ?? null),
        e.source,
        e.adminId,
        e.originalCommand?.slice(0, 1000) ?? null,
        e.reason?.slice(0, 500) ?? null,
        e.revertedChangeId ?? null,
        e.verified ?? true,
      ],
    );
    inserted.push({ fieldKey: e.fieldKey, id: row!.id });
  }
  return inserted;
}

export interface UpdateVehicleFieldsInput {
  unitId?: string;
  vehicleId?: string;
  updates: Record<string, unknown>;
  reason?: string;
  expectedVersion?: number;
  expectedVehicleVersion?: number;
  isCorrection?: boolean;
  source?: VehicleChangeSource;
  originalCommand?: string | null;
  revertedChangeId?: string | null;
  ip?: string;
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function dbValToJson(spec: FieldSpec, raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (spec.type === 'date') {
    if (raw instanceof Date) return raw.toISOString().slice(0, 10);
    return String(raw).slice(0, 10);
  }
  if (spec.type === 'money_paise' || spec.type === 'int') return Number(raw);
  return raw;
}

const DUPLICATE_LABELS: [string, string, string][] = [
  ['registration_number', 'REGISTRATION_IN_USE', 'Another car already has this registration number.'],
  ['chassis_number', 'CHASSIS_IN_USE', 'Another car already has this chassis number.'],
  ['engine_number', 'ENGINE_IN_USE', 'Another car already has this engine number.'],
  ['vin', 'VIN_IN_USE', 'Another car already has this VIN.'],
  ['fleet_code', 'FLEET_CODE_IN_USE', 'Another car already has this Fleet ID.'],
];

function mapUniqueViolation(err: unknown): AppError | null {
  if (pgCode(err) !== PG_UNIQUE_VIOLATION) return null;
  const detail = `${(err as { constraint?: string; detail?: string }).constraint ?? ''} ${(err as { detail?: string }).detail ?? ''}`.toLowerCase();
  for (const [col, code, msg] of DUPLICATE_LABELS) {
    if (detail.includes(col)) return conflict(code, msg);
  }
  return conflict('DUPLICATE_VALUE', 'That unique value is already assigned to another vehicle.');
}

/**
 * Core universal vehicle update tool (safe for both REST routes and confirmed AI proposals).
 * Runs inside the supplied transaction `db`, or opens its own transaction if called without one.
 */
export async function updateVehicleFields(
  dbOrNull: Db | null,
  auth: AuthContext,
  input: UpdateVehicleFieldsInput,
): Promise<UpdateVehicleFieldsResult> {
  if (!hasPermission(auth, 'vehicles:manage')) {
    throw new AppError(403, 'FORBIDDEN', 'Changing vehicle fields needs the vehicles:manage permission.');
  }

  const keys = Object.keys(input.updates ?? {});
  if (!keys.length) throw badRequest('NO_UPDATES', 'Provide at least one field to update.');
  if (keys.length > 40) throw badRequest('TOO_MANY_FIELDS', 'At most 40 fields can be updated at once.');

  // 1. Strict allowlist + permission + type validation before touching the DB
  const unitUpdates: { spec: FieldSpec; value: unknown }[] = [];
  const vehicleUpdates: { spec: FieldSpec; value: unknown }[] = [];
  const fieldErrors: Record<string, string> = {};

  for (const key of keys) {
    const spec = FIELD_BY_KEY.get(key);
    if (!spec) {
      fieldErrors[key] = `Unknown or unsupported field "${key}".`;
      continue;
    }
    if (!spec.editable) {
      fieldErrors[key] = `${spec.label} is read-only and cannot be edited manually.`;
      continue;
    }
    if (spec.requiresMoneyPermission && !hasPermission(auth, 'reports:view')) {
      throw new AppError(403, 'FORBIDDEN', `${spec.label} requires the reports:view permission.`);
    }
    if (spec.adminOnly && auth.role !== 'ADMIN') {
      throw new AppError(403, 'ADMIN_ONLY', `Only an admin can change ${spec.label}.`);
    }
    const check = validateFieldValue(spec, input.updates[key]);
    if (!check.ok) {
      fieldErrors[key] = check.error;
      continue;
    }
    if (spec.scope === 'unit') unitUpdates.push({ spec, value: check.value });
    else vehicleUpdates.push({ spec, value: check.value });
  }

  if (Object.keys(fieldErrors).length) {
    throw badRequest('VALIDATION_FAILED', Object.values(fieldErrors)[0]!, fieldErrors);
  }
  if (unitUpdates.length && !input.unitId) {
    throw badRequest('UNIT_REQUIRED', 'Specify which physical car (unitId) to update.');
  }

  const exec = async (db: Db) => {
    const operationId = crypto.randomUUID();
    const warnings: string[] = [];

    // 2. Lock rows & enforce optimistic concurrency
    let unitRow: (Record<string, unknown> & { id: string; vehicle_id: string; version: number; odometer_km: number; status: 'ACTIVE' | 'RETIRED' }) | undefined;
    if (input.unitId) {
      unitRow = await one(db, 'SELECT * FROM vehicle_units WHERE id = $1 FOR UPDATE', [input.unitId]);
      if (!unitRow) throw notFound('Car');
      if (input.expectedVersion !== undefined && unitRow.version !== input.expectedVersion) {
        throw conflict('VERSION_CONFLICT', `This car was updated by someone else (expected v${input.expectedVersion}, current v${unitRow.version}). Refresh and try again.`);
      }
    }

    const vehicleId = input.vehicleId ?? unitRow?.vehicle_id;
    if (!vehicleId) throw badRequest('VEHICLE_REQUIRED', 'Specify a car or model to update.');

    const vehicleRow = await one<Record<string, unknown> & { id: string; version: number; base_price_paise: number; min_price_paise: number | null; max_price_paise: number | null; min_rental_days: number | null; max_rental_days: number | null }>(
      db,
      'SELECT * FROM vehicles WHERE id = $1 FOR UPDATE',
      [vehicleId],
    );
    if (!vehicleRow) throw notFound('Car model');
    if (vehicleUpdates.length && input.expectedVehicleVersion !== undefined && vehicleRow.version !== input.expectedVehicleVersion) {
      throw conflict('VERSION_CONFLICT', `This car model was updated by someone else (expected v${input.expectedVehicleVersion}, current v${vehicleRow.version}). Refresh and try again.`);
    }

    // 3. Diff against current values
    const actualUnit = unitUpdates
      .map((u) => ({ spec: u.spec, from: dbValToJson(u.spec, unitRow![u.spec.column]), to: u.value }))
      .filter((c) => !sameValue(c.from, c.to));

    const actualVehicle = vehicleUpdates
      .map((v) => ({ spec: v.spec, from: dbValToJson(v.spec, vehicleRow[v.spec.column]), to: v.value }))
      .filter((c) => !sameValue(c.from, c.to));

    // 4. Cross-field and business-rule safety checks
    const odoChange = actualUnit.find((c) => c.spec.key === 'odometerKm');
    if (odoChange && unitRow) {
      const prev = unitRow.odometer_km;
      const next = Number(odoChange.to);
      if (prev > 0 && next < prev) {
        if (auth.role !== 'ADMIN') {
          throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can lower a car’s odometer reading.');
        }
        if (!input.isCorrection) {
          throw badRequest('ODOMETER_DECREASE_BLOCKED', `Odometer cannot decrease from ${prev.toLocaleString('en-IN')} km to ${next.toLocaleString('en-IN')} km unless an authorized correction is explicitly requested.`);
        }
        if (!input.reason || input.reason.trim().length < 10) {
          throw badRequest('REASON_REQUIRED', 'Lowering an odometer reading requires a clear reason (at least 10 characters).', { reason: 'Explain the correction (10+ characters).' });
        }
      } else if (prev > 0 && next > prev && !input.reason && !input.isCorrection) {
        // Raising odometer is allowed, warn on large jumps (>5000 km)
        if (next - prev > 5000) {
          warnings.push(`Odometer jumped by ${(next - prev).toLocaleString('en-IN')} km.`);
        }
      }
      const onRent = await one(db, `SELECT 1 FROM bookings WHERE unit_id = $1 AND status = 'ON_RENT' LIMIT 1`, [unitRow.id]);
      if (onRent) throw conflict('UNIT_ON_RENT', 'This car is currently on a trip. Record its odometer reading when it returns.');
    }

    const statusChange = actualUnit.find((c) => c.spec.key === 'status');
    if (statusChange && unitRow) {
      if (statusChange.to === 'RETIRED') {
        const live = await one(db, `SELECT 1 FROM bookings WHERE unit_id = $1 AND status IN ('IN_REVIEW', 'APPROVED', 'CONFIRMED', 'ON_RENT') LIMIT 1`, [unitRow.id]);
        if (live) throw conflict('UNIT_IN_USE', 'This car has active or open bookings. Finish, move or cancel them before marking it inactive.');
      }
      if (statusChange.to === 'ACTIVE') {
        const maint = await one(db, `SELECT 1 FROM allocations WHERE unit_id = $1 AND kind = 'MAINTENANCE' AND status <> 'RELEASED' AND period @> now() LIMIT 1`, [unitRow.id]);
        if (maint) {
          throw conflict('UNIT_IN_MAINTENANCE', 'This car has an active maintenance block. End maintenance before marking it available.');
        }
      }
    }

    const cityChange = actualUnit.find((c) => c.spec.key === 'homeCity');
    if (cityChange && cityChange.to !== null) {
      const cityExists = await one(db, 'SELECT 1 FROM cities WHERE code = $1', [cityChange.to]);
      if (!cityExists) throw badRequest('UNKNOWN_CITY', `Branch "${String(cityChange.to)}" does not exist.`);
    }

    // Insurance start <= expiry
    const insStart = (actualUnit.find((c) => c.spec.key === 'insuranceStartDate')?.to ?? dbValToJson(FIELD_BY_KEY.get('insuranceStartDate')!, unitRow?.insurance_start_date)) as string | null;
    const insEnd = (actualUnit.find((c) => c.spec.key === 'insuranceExpiryDate')?.to ?? dbValToJson(FIELD_BY_KEY.get('insuranceExpiryDate')!, unitRow?.insurance_expiry_date)) as string | null;
    if (insStart && insEnd && insEnd < insStart) {
      throw badRequest('INVALID_DATE_RANGE', 'Insurance expiry date cannot be earlier than the insurance start date.');
    }

    // Vehicle price range consistency
    if (actualVehicle.length) {
      const base = Number(actualVehicle.find((c) => c.spec.key === 'basePricePaise')?.to ?? vehicleRow.base_price_paise);
      const min = actualVehicle.find((c) => c.spec.key === 'minPricePaise')?.to ?? vehicleRow.min_price_paise;
      const max = actualVehicle.find((c) => c.spec.key === 'maxPricePaise')?.to ?? vehicleRow.max_price_paise;
      if (min !== null && max !== null && Number(min) > Number(max)) {
        throw badRequest('INVALID_PRICE_RANGE', 'Lowest allowed price cannot exceed highest allowed price.');
      }
      if (min !== null && base < Number(min)) {
        throw badRequest('PRICE_OUTSIDE_RANGE', `Daily price ${formatRupees(base)} cannot be below the minimum allowed price ${formatRupees(Number(min))}.`);
      }
      if (max !== null && base > Number(max)) {
        throw badRequest('PRICE_OUTSIDE_RANGE', `Daily price ${formatRupees(base)} cannot exceed the maximum allowed price ${formatRupees(Number(max))}.`);
      }
      const minDays = actualVehicle.find((c) => c.spec.key === 'minRentalDays')?.to ?? vehicleRow.min_rental_days;
      const maxDays = actualVehicle.find((c) => c.spec.key === 'maxRentalDays')?.to ?? vehicleRow.max_rental_days;
      if (minDays !== null && maxDays !== null && Number(minDays) > Number(maxDays)) {
        throw badRequest('INVALID_DURATION_RANGE', 'Minimum rental duration cannot exceed maximum rental duration.');
      }
      if (actualVehicle.some((c) => ['basePricePaise', 'weekendPricePaise', 'seasonalPricePaise'].includes(c.spec.key))) {
        warnings.push('Price change applies to future quotes only; confirmed booking prices remain unchanged.');
      }
    }

    // 5. Execute parameterized UPDATEs (using ONLY registry column names!)
    const source: VehicleChangeSource = input.isCorrection ? 'CORRECTION' : (input.source ?? 'API');
    const changeEntries: RecordChangeEntry[] = [];

    if (actualUnit.length && unitRow) {
      const sets: string[] = [];
      const params: unknown[] = [unitRow.id];
      for (const c of actualUnit) {
        params.push(c.to);
        sets.push(`${c.spec.column} = $${params.length}`);
      }
      if (odoChange) {
        params.push(unitRow.odometer_km);
        sets.push(`previous_odometer_km = $${params.length}`);
        sets.push(`odometer_updated_at = now()`);
      }
      sets.push(`version = version + 1`);
      sets.push(`updated_at = now()`);

      await db.query('SAVEPOINT unit_profile_update');
      try {
        await db.query(`UPDATE vehicle_units SET ${sets.join(', ')} WHERE id = $1`, params);
        await db.query('RELEASE SAVEPOINT unit_profile_update');
      } catch (err) {
        await db.query('ROLLBACK TO SAVEPOINT unit_profile_update');
        const mapped = mapUniqueViolation(err);
        if (mapped) throw mapped;
        throw err;
      }

      if (odoChange) {
        const prev = unitRow.odometer_km;
        const next = Number(odoChange.to);
        const kind = prev === 0 && !input.isCorrection ? 'MANUAL' : input.isCorrection || next < prev ? 'CORRECTION' : 'MANUAL';
        await logReading(db, {
          unitId: unitRow.id,
          kind,
          km: next,
          previousKm: prev,
          reason: input.reason?.trim() || (input.originalCommand ? `Updated via assistant: ${input.originalCommand.slice(0, 200)}` : 'Profile update'),
          by: auth.userId,
        });
      }

      // 6a. Post-write read-back verification for unit
      const verifyUnit = await one<Record<string, unknown>>(db, 'SELECT * FROM vehicle_units WHERE id = $1', [unitRow.id]);
      if (!verifyUnit) throw new AppError(500, 'VERIFICATION_FAILED', 'Could not verify the saved vehicle record.');
      for (const c of actualUnit) {
        const saved = dbValToJson(c.spec, verifyUnit[c.spec.column]);
        if (!sameValue(saved, c.to)) {
          throw new AppError(500, 'VERIFICATION_FAILED', `Verification failed for ${c.spec.label}: expected ${formatFieldValue(c.spec, c.to)}, got ${formatFieldValue(c.spec, saved)}.`);
        }
      }

      for (const c of actualUnit) {
        changeEntries.push({
          operationId,
          entityType: 'unit',
          entityId: unitRow.id,
          vehicleId,
          unitId: unitRow.id,
          fieldKey: c.spec.key,
          fieldLabel: c.spec.label,
          oldValue: c.from,
          newValue: c.to,
          source,
          adminId: auth.userId,
          originalCommand: input.originalCommand ?? null,
          reason: input.reason ?? null,
          revertedChangeId: input.revertedChangeId ?? null,
          verified: true,
        });
      }

      await audit(db, {
        actor: auth,
        action: odoChange ? 'unit.updated_with_odometer' : 'unit.profile_updated',
        entityType: 'unit',
        entityId: unitRow.id,
        before: Object.fromEntries(actualUnit.map((c) => [c.spec.key, c.from])),
        after: {
          ...Object.fromEntries(actualUnit.map((c) => [c.spec.key, c.to])),
          operationId,
          source,
          reason: input.reason ?? null,
          verified: true,
        },
        ip: input.ip,
      });
    }

    if (actualVehicle.length) {
      const sets: string[] = [];
      const params: unknown[] = [vehicleId];
      for (const c of actualVehicle) {
        params.push(c.to);
        sets.push(`${c.spec.column} = $${params.length}`);
      }
      sets.push(`version = version + 1`);
      sets.push(`updated_at = now()`);

      await db.query(`UPDATE vehicles SET ${sets.join(', ')} WHERE id = $1`, params);

      // 6b. Post-write read-back verification for vehicle model
      const verifyVehicle = await one<Record<string, unknown>>(db, 'SELECT * FROM vehicles WHERE id = $1', [vehicleId]);
      if (!verifyVehicle) throw new AppError(500, 'VERIFICATION_FAILED', 'Could not verify the saved vehicle model record.');
      for (const c of actualVehicle) {
        const saved = dbValToJson(c.spec, verifyVehicle[c.spec.column]);
        if (!sameValue(saved, c.to)) {
          throw new AppError(500, 'VERIFICATION_FAILED', `Verification failed for ${c.spec.label}: expected ${formatFieldValue(c.spec, c.to)}, got ${formatFieldValue(c.spec, saved)}.`);
        }
      }

      for (const c of actualVehicle) {
        changeEntries.push({
          operationId,
          entityType: 'vehicle',
          entityId: vehicleId,
          vehicleId,
          unitId: unitRow?.id ?? null,
          fieldKey: c.spec.key,
          fieldLabel: c.spec.label,
          oldValue: c.from,
          newValue: c.to,
          source,
          adminId: auth.userId,
          originalCommand: input.originalCommand ?? null,
          reason: input.reason ?? null,
          revertedChangeId: input.revertedChangeId ?? null,
          verified: true,
        });
      }

      await audit(db, {
        actor: auth,
        action: 'vehicle.profile_updated',
        entityType: 'vehicle',
        entityId: vehicleId,
        before: Object.fromEntries(actualVehicle.map((c) => [c.spec.key, c.from])),
        after: {
          ...Object.fromEntries(actualVehicle.map((c) => [c.spec.key, c.to])),
          operationId,
          source,
          reason: input.reason ?? null,
          verified: true,
        },
        ip: input.ip,
      });
    }

    const insertedIds = await recordFieldChanges(db, changeEntries);
    const idMap = new Map(insertedIds.map((x) => [x.fieldKey, x.id]));

    const targetUnitId =
      unitRow?.id ??
      (await one<{ id: string }>(db, `SELECT id FROM vehicle_units WHERE vehicle_id = $1 ORDER BY created_at LIMIT 1`, [vehicleId]))?.id;
    if (!targetUnitId) throw notFound('Car');

    const changedFields = [...actualUnit, ...actualVehicle].map((c) => ({
      fieldKey: c.spec.key,
      label: c.spec.label,
      oldDisplay: formatFieldValue(c.spec, c.from),
      newDisplay: formatFieldValue(c.spec, c.to),
      changeId: idMap.get(c.spec.key) ?? '',
    }));

    return {
      operationId,
      verified: true,
      changedFields,
      warnings,
      targetUnitId,
    };
  };

  const out = dbOrNull ? await exec(dbOrNull) : await tx(exec);
  const { pool } = await import('../../db/pool.ts');
  const refreshed = await unitDetail(dbOrNull ?? pool, out.targetUnitId, hasPermission(auth, 'reports:view'));
  if (!refreshed) throw notFound('Car');
  return {
    operationId: out.operationId,
    verified: out.verified,
    changedFields: out.changedFields,
    warnings: out.warnings,
    unit: refreshed,
  };
}

/** Reverts a previous field change by inserting a brand-new UNDO record (never deletes/edits history). */
export async function undoVehicleChange(
  auth: AuthContext,
  changeId: string,
  reason: string,
  ip?: string,
): Promise<UpdateVehicleFieldsResult> {
  if (!hasPermission(auth, 'vehicles:manage')) {
    throw new AppError(403, 'FORBIDDEN', 'Undoing vehicle changes needs the vehicles:manage permission.');
  }
  if (!/^\d+$/.test(changeId)) throw badRequest('INVALID_CHANGE_ID', 'Invalid change id.');
  if (!reason || reason.trim().length < 5) throw badRequest('REASON_REQUIRED', 'Give a brief reason for undoing this change (at least 5 characters).');

  return tx(async (db) => {
    const orig = await one<{
      id: string;
      entity_type: 'vehicle' | 'unit';
      entity_id: string;
      vehicle_id: string | null;
      unit_id: string | null;
      field_key: string;
      old_value: unknown;
      new_value: unknown;
    }>(db, 'SELECT id::text AS id, entity_type, entity_id, vehicle_id, unit_id, field_key, old_value, new_value FROM vehicle_field_changes WHERE id = $1', [changeId]);
    if (!orig) throw notFound('Change record');

    const spec = FIELD_BY_KEY.get(orig.field_key);
    if (!spec || !spec.editable) throw badRequest('NOT_REVERTIBLE', 'This change cannot be reverted automatically.');

    const alreadyReverted = await one(db, 'SELECT 1 FROM vehicle_field_changes WHERE reverted_change_id = $1 LIMIT 1', [changeId]);
    if (alreadyReverted) throw conflict('ALREADY_REVERTED', 'This change has already been undone.');

    const isOdoLower =
      spec.key === 'odometerKm' &&
      orig.old_value !== null &&
      orig.new_value !== null &&
      Number(orig.old_value) < Number(orig.new_value);

    const finalReason = isOdoLower && reason.trim().length < 10 ? `Undo change #${changeId}: ${reason.trim()}` : reason.trim();

    return updateVehicleFields(db, auth, {
      unitId: orig.unit_id ?? undefined,
      vehicleId: orig.vehicle_id ?? (orig.entity_type === 'vehicle' ? orig.entity_id : undefined),
      updates: { [orig.field_key]: orig.old_value },
      reason: finalReason,
      isCorrection: isOdoLower,
      source: 'UNDO',
      revertedChangeId: orig.id,
      ip,
    });
  });
}
