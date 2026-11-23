/**
 * Paradise Assistant on Claude (D-039).
 *
 * The admin types or speaks (English, Hindi, Hinglish) and Claude works out what to do with tools:
 *  - read tools: the fleet (every car, price, deposit, state, service), one car's history, business figures for any
 *    period, and bookings (today, overdue, upcoming, longest trips). Every figure comes from the database.
 *  - one write tool, propose_changes: Claude describes the changes (price, deposit, services, expenses, maintenance,
 *    status, registration, new car models, new cars, model and car details). The server validates them with the same
 *    rules as the screens and stores them as a proposal. Nothing is written until the admin taps Confirm or says
 *    "haan" (assistant-actions.ts executes the proposal in one transaction, audited, all or nothing).
 *
 * The agent loop runs here, inside the API request, with the admin's own permissions (tool runner of the Anthropic
 * SDK, Messages API). Without ANTHROPIC_API_KEY, or if Claude cannot be reached, the rule-based assistant answers.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { ToolError } from '@anthropic-ai/sdk/lib/tools/ToolError';
import { config } from '../../config.ts';
import { one, query, type Db } from '../../db/pool.ts';
import { formatRupees, istDate } from '../../lib/format.ts';
import { hasPermission, type AuthContext } from '../../lib/http.ts';
import { log } from '../../lib/logger.ts';
import { analytics } from './analytics.ts';
import { listFleet, unitDetail } from './fleet.ts';
import { saveProposal, UNIT_FIELDS, VEHICLE_FIELDS, type FieldChange, type NewVehicle, type PlannedAction } from './assistant-actions.ts';
import type { AdminAssistantResponse, AssistantProposal, ExpenseCategory, ServiceType } from '../../../../shared/api-types.ts';

const MAX_CHANGES = 25;
const MAX_ITERATIONS = 10;

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ apiKey: config.ANTHROPIC_API_KEY, timeout: 90_000, maxRetries: 1 }));

/** For tests: forget the client so a changed ANTHROPIC_BASE_URL is picked up. */
export function resetClaudeClient() {
  client = null;
}

// ---------------------------------------------------------------- prompt

const SYSTEM = `You are Paradise Assistant, the operations assistant inside the admin panel of Paradise Car Rental, a self-drive car rental business in Bhilai, Durg and Rajnandgaon (Chhattisgarh, India). The person talking to you is the owner or a staff member, usually on a phone, often speaking by voice.

Your job is to save them manual work: answer questions about the fleet, bookings and money, and turn spoken or typed instructions into exact changes to the fleet and inventory.

How to work:
- Every number you state must come from a tool result in this conversation. Never guess prices, counts, dates or money. If a tool does not give you something, say you do not have it.
- Before changing anything, look the cars up with get_fleet so you use real unitId / vehicleId values and current values. A car model (vehicleId) can have several physical cars (unitId), each with its own registration number. Prices, deposits and model details belong to the model; registration, colour, home branch, service, expenses, maintenance and active/inactive belong to one physical car.
- Changes are made only with propose_changes. It does not change anything: it prepares the changes for the admin, who confirms with one tap or by saying "haan". After proposing, say in one or two short sentences what will change and ask them to confirm. Never say a change is done before it is confirmed.
- Put every change the admin asked for into one propose_changes call. If the admin's words are clear enough, propose directly; do not ask for confirmation of details you already know. Ask a short question only when something essential is genuinely missing or ambiguous (which car when several match, the amount, a date).
- Understand relative instructions: "500 kam karo" lowers by ₹500, "10% badhao" raises by 10 percent (round to the nearest ₹10), "4000 kar do" sets ₹4,000. "Sab cars", "saari SUV" and similar mean every matching model. "Kal" is tomorrow, "parso" the day after; for maintenance "2 din" means until the end of the second day counting today.
- Money: amounts are in rupees. Prices are per day before GST.
- If propose_changes returns problems, fix what you can from the data (for example pick the right car) and propose again, or tell the admin exactly what is needed.
- Bookings, refunds, payments, customers and staff accounts are not yours to change: say which screen does that.
- Some tools need permissions the admin may not have; if a tool says so, tell them to ask an admin.

How to reply:
- Reply in the admin's language and script: Hindi in Devanagari if they wrote Devanagari, Hinglish (Hindi in Latin letters) if they wrote Hinglish, otherwise English.
- Be brief and direct: this is often read aloud. Lead with the answer. Use short lists only when listing several cars or bookings. No markdown headings, no tables, no emoji.
- Write money as ₹ with Indian digit grouping (₹1,25,000), distances in km, dates like "23 Nov".`;

// ---------------------------------------------------------------- read tools

async function fleetSnapshot(db: Db, auth: AuthContext) {
  const money = hasPermission(auth, 'reports:view');
  const [units, models, cities] = await Promise.all([
    listFleet(db, money),
    query<{ id: string; name: string; base_price_paise: number; security_deposit_paise: number; min_price_paise: number | null; max_price_paise: number | null; is_active: boolean; is_featured: boolean; features: string[]; description: string | null }>(
      db,
      `SELECT id, name, base_price_paise, security_deposit_paise, min_price_paise, max_price_paise, is_active, is_featured, features, description FROM vehicles ORDER BY sort_order, name`,
    ),
    query<{ code: string; name: string }>(db, `SELECT code, name FROM cities WHERE is_active ORDER BY name`),
  ]);
  return {
    branches: cities.map((c) => ({ code: c.code, name: c.name })),
    models: models.map((m) => ({
      vehicleId: m.id,
      name: m.name,
      pricePerDay: m.base_price_paise / 100,
      deposit: m.security_deposit_paise / 100,
      priceRange: m.min_price_paise || m.max_price_paise ? { min: (m.min_price_paise ?? 0) / 100, max: (m.max_price_paise ?? 0) / 100 } : null,
      shownOnWebsite: m.is_active,
      featuredOnHome: m.is_featured,
      features: m.features,
      description: m.description,
    })),
    cars: units.map((u) => ({
      unitId: u.unitId,
      vehicleId: u.vehicleId,
      name: u.name,
      brand: u.brand,
      category: u.category,
      fuel: u.fuel,
      transmission: u.transmission,
      seats: u.seats,
      registration: u.registrationNumber,
      colour: u.color,
      homeBranch: u.homeCity,
      status: u.status,
      state: u.state,
      odometerKm: u.odometerKm,
      serviceEveryKm: u.serviceIntervalKm,
      lastService: u.lastServiceOn ? { on: u.lastServiceOn, km: u.lastServiceKm } : null,
      nextServiceDue: { km: u.nextServiceDueKm, on: u.nextServiceDueOn, kmLeft: u.kmToService, alert: u.serviceAlert },
      currentTrip: u.current ? { reference: u.current.reference, customer: u.current.customerName, until: u.current.to, note: u.current.note } : null,
      nextBooking: u.nextBooking ? { reference: u.nextBooking.reference, customer: u.nextBooking.customerName, pickupAt: u.nextBooking.pickupAt } : null,
      completedBookings: u.completedBookings,
      totalKmDriven: u.totalKmDriven,
      ...(money ? { revenueThisMonth: (u.revenueThisMonthPaise ?? 0) / 100, revenueTotal: (u.revenueTotalPaise ?? 0) / 100, expensesTotal: (u.expensesTotalPaise ?? 0) / 100, netEarnings: (u.netEarningsPaise ?? 0) / 100 } : {}),
    })),
    moneyVisible: money,
  };
}

async function bookingsView(db: Db, scope: 'today' | 'overdue' | 'upcoming' | 'longest_trips') {
  if (scope === 'today') {
    return query(
      db,
      `SELECT b.reference, v.name AS car, b.customer_name AS customer, 'PICKUP' AS kind, to_char(b.pickup_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS time FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
        WHERE b.status = 'CONFIRMED' AND (b.pickup_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
       UNION ALL
       SELECT b.reference, v.name, b.customer_name, 'RETURN', to_char(b.drop_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
        WHERE b.status = 'ON_RENT' AND (b.drop_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
       ORDER BY time`,
    );
  }
  if (scope === 'overdue') {
    return query(
      db,
      `SELECT b.reference, v.name AS car, b.customer_name AS customer, to_char(b.drop_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS was_due, round(extract(epoch FROM now() - b.drop_at) / 3600) AS hours_late
         FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id WHERE b.status = 'ON_RENT' AND b.drop_at < now() ORDER BY b.drop_at`,
    );
  }
  if (scope === 'upcoming') {
    return query(
      db,
      `SELECT b.reference, v.name AS car, b.customer_name AS customer, b.status, to_char(b.pickup_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS pickup, to_char(b.drop_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS drop
         FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
        WHERE b.status IN ('IN_REVIEW', 'APPROVED', 'CONFIRMED') AND b.pickup_at > now() ORDER BY b.pickup_at LIMIT 30`,
    );
  }
  return query(
    db,
    `SELECT b.reference, v.name AS car, coalesce(b.driven_by, b.customer_name) AS driver, (b.odometer_in_km - b.odometer_out_km) AS km, to_char(b.pickup_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') AS pickup
       FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id WHERE b.odometer_in_km IS NOT NULL AND b.odometer_out_km IS NOT NULL ORDER BY km DESC LIMIT 10`,
  );
}

// ---------------------------------------------------------------- propose_changes: validation

type ChangeInput = {
  kind: string;
  unitId?: string;
  vehicleId?: string;
  newPriceRupees?: number;
  newDepositRupees?: number;
  intervalKm?: number;
  serviceType?: string;
  odometerKm?: number;
  costRupees?: number;
  expenseCategory?: string;
  amountRupees?: number;
  date?: string;
  untilDate?: string;
  note?: string;
  status?: string;
  registration?: string;
  name?: string;
  brand?: string;
  category?: string;
  fuel?: string;
  transmission?: string;
  seats?: number;
  minPriceRupees?: number | null;
  maxPriceRupees?: number | null;
  features?: string[];
  description?: string | null;
  listed?: boolean;
  featured?: boolean;
  colour?: string | null;
  homeBranch?: string | null;
  notes?: string | null;
};

const SERVICE_TYPES: ServiceType[] = ['ROUTINE', 'REPAIR', 'TYRES', 'BATTERY', 'ACCIDENT', 'INSPECTION', 'OTHER'];
const EXPENSE_CATEGORIES: ExpenseCategory[] = ['INSURANCE', 'ROAD_TAX', 'PERMIT', 'PUC_FITNESS', 'FUEL', 'CLEANING', 'PARKING_TOLL', 'FINE', 'ACCESSORIES', 'OTHER'];
const CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Luxury'] as const;
const FUELS = ['Petrol', 'Diesel', 'Electric', 'CNG'] as const;
const TRANSMISSIONS = ['Manual', 'Automatic'] as const;
const REG = /^[A-Z]{2}\s?\d{1,2}\s?[A-Z]{0,3}\s?\d{1,4}$/;
const toPaise = (rupees: number) => Math.round(rupees * 100);
const normReg = (r: string) => r.trim().toUpperCase().replace(/\s+/g, ' ');
const isDay = (d: string | undefined): d is string => Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)));
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56) || 'car';

/**
 * Turns Claude's change list into exact planned actions, with the same limits as the screens. Every problem is
 * collected and returned to Claude (as a tool error) so it can correct the call or ask the admin.
 */
export async function planFromClaude(db: Db, items: ChangeInput[]): Promise<{ actions: PlannedAction[]; problems: string[] }> {
  const problems: string[] = [];
  const actions: PlannedAction[] = [];
  if (!items.length) problems.push('No changes were given.');
  if (items.length > MAX_CHANGES) problems.push(`At most ${MAX_CHANGES} changes at a time.`);
  const units = await query<{ id: string; vehicle_id: string; name: string; registration_number: string | null; status: 'ACTIVE' | 'RETIRED'; odometer_km: number; service_interval_km: number; color: string | null; home_city: string | null; notes: string | null }>(
    db,
    `SELECT u.id, u.vehicle_id, v.name, u.registration_number, u.status, u.odometer_km, u.service_interval_km, u.color, u.home_city, u.notes FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id`,
  );
  const models = await query<Record<string, unknown> & { id: string; name: string; base_price_paise: number; security_deposit_paise: number; min_price_paise: number | null; max_price_paise: number | null }>(db, `SELECT * FROM vehicles`);
  const cities = new Set((await query<{ code: string }>(db, `SELECT code FROM cities`)).map((c) => c.code));
  const today = istDate(new Date());
  const carLabel = (u: (typeof units)[number]) => (u.registration_number ? `${u.name} (${u.registration_number})` : u.name);
  const newIds = new Set<string>();

  items.slice(0, MAX_CHANGES).forEach((c, i) => {
    const n = `Change ${i + 1} (${c.kind})`;
    const unit = c.unitId ? units.find((u) => u.id === c.unitId) : undefined;
    const model = c.vehicleId ? models.find((m) => m.id === c.vehicleId) : undefined;
    const needUnit = () => {
      if (!unit) problems.push(`${n}: unitId ${c.unitId ?? '(missing)'} is not a car in the fleet. Use get_fleet.`);
      return unit;
    };
    const needModel = () => {
      if (!model) problems.push(`${n}: vehicleId ${c.vehicleId ?? '(missing)'} is not a car model. Use get_fleet.`);
      return model;
    };
    switch (c.kind) {
      case 'SET_PRICE': {
        const m = needModel();
        if (!m) return;
        if (typeof c.newPriceRupees !== 'number') return void problems.push(`${n}: give newPriceRupees.`);
        const to = toPaise(c.newPriceRupees);
        if (to < 10_000 || to > 10_000_000) return void problems.push(`${n}: a daily price must be between ₹100 and ₹1,00,000.`);
        if ((m.min_price_paise && to < m.min_price_paise) || (m.max_price_paise && to > m.max_price_paise)) {
          return void problems.push(`${n}: ${m.name} has a price range of ${formatRupees(m.min_price_paise ?? 0)}–${formatRupees(m.max_price_paise ?? 0)}; change the range too (UPDATE_VEHICLE) or pick a price inside it.`);
        }
        if (to === m.base_price_paise) return void problems.push(`${n}: ${m.name} already costs ${formatRupees(to)}.`);
        actions.push({ kind: 'SET_PRICE', vehicleId: m.id, car: m.name, fromPaise: m.base_price_paise, toPaise: to });
        return;
      }
      case 'SET_DEPOSIT': {
        const m = needModel();
        if (!m) return;
        if (typeof c.newDepositRupees !== 'number') return void problems.push(`${n}: give newDepositRupees.`);
        const to = toPaise(c.newDepositRupees);
        if (to < 0 || to > 10_000_000) return void problems.push(`${n}: a deposit must be between ₹0 and ₹1,00,000.`);
        if (to === m.security_deposit_paise) return void problems.push(`${n}: ${m.name}'s deposit is already ${formatRupees(to)}.`);
        actions.push({ kind: 'SET_DEPOSIT', vehicleId: m.id, car: m.name, fromPaise: m.security_deposit_paise, toPaise: to });
        return;
      }
      case 'SET_SERVICE_INTERVAL': {
        const u = needUnit();
        if (!u) return;
        const to = Math.round(c.intervalKm ?? 0);
        if (to < 500 || to > 100_000) return void problems.push(`${n}: the service interval must be between 500 and 1,00,000 km.`);
        actions.push({ kind: 'SET_SERVICE_INTERVAL', unitId: u.id, car: carLabel(u), fromKm: u.service_interval_km, toKm: to });
        return;
      }
      case 'RECORD_SERVICE': {
        const u = needUnit();
        if (!u) return;
        const type = (c.serviceType ?? 'ROUTINE') as ServiceType;
        if (!SERVICE_TYPES.includes(type)) return void problems.push(`${n}: serviceType must be one of ${SERVICE_TYPES.join(', ')}.`);
        const odo = Math.round(c.odometerKm ?? u.odometer_km);
        if (odo <= 0) return void problems.push(`${n}: give the odometer reading (km) at the service.`);
        if (odo > 2_000_000 || (u.odometer_km > 0 && odo - u.odometer_km > 3000)) return void problems.push(`${n}: ${odo} km looks wrong for ${carLabel(u)} (last reading ${u.odometer_km} km). Ask the admin to check.`);
        const on = c.date ?? today;
        if (!isDay(on) || on > today || on < addDays(today, -366)) return void problems.push(`${n}: the service date must be a real date in the last year, not in the future.`);
        const cost = toPaise(c.costRupees ?? 0);
        if (cost < 0 || cost > 100_000_000) return void problems.push(`${n}: the cost looks wrong.`);
        actions.push({ kind: 'RECORD_SERVICE', unitId: u.id, car: carLabel(u), serviceType: type, odometerKm: odo, costPaise: cost, servicedOn: on, fromOdometerKm: u.odometer_km });
        return;
      }
      case 'ADD_EXPENSE': {
        const u = needUnit();
        if (!u) return;
        const cat = c.expenseCategory as ExpenseCategory;
        if (!EXPENSE_CATEGORIES.includes(cat)) return void problems.push(`${n}: expenseCategory must be one of ${EXPENSE_CATEGORIES.join(', ')}.`);
        const amount = toPaise(c.amountRupees ?? 0);
        if (amount < 100 || amount > 100_000_000) return void problems.push(`${n}: give the amount in rupees (₹1 to ₹10,00,000).`);
        const on = c.date ?? today;
        if (!isDay(on) || on > today || on < addDays(today, -366)) return void problems.push(`${n}: the expense date must be a real date in the last year, not in the future.`);
        actions.push({ kind: 'ADD_EXPENSE', unitId: u.id, car: carLabel(u), category: cat, amountPaise: amount, spentOn: on });
        return;
      }
      case 'START_MAINTENANCE': {
        const u = needUnit();
        if (!u) return;
        if (!isDay(c.untilDate) || c.untilDate < today || c.untilDate > addDays(today, 365)) return void problems.push(`${n}: untilDate must be today or a later date within a year (YYYY-MM-DD).`);
        actions.push({ kind: 'START_MAINTENANCE', unitId: u.id, car: carLabel(u), untilDay: c.untilDate, note: (c.note ?? 'Under maintenance (set by the assistant)').slice(0, 200) });
        return;
      }
      case 'END_MAINTENANCE': {
        const u = needUnit();
        if (!u) return;
        actions.push({ kind: 'END_MAINTENANCE', unitId: u.id, car: carLabel(u), allocationIds: [] }); // filled below
        return;
      }
      case 'SET_STATUS': {
        const u = needUnit();
        if (!u) return;
        if (c.status !== 'ACTIVE' && c.status !== 'RETIRED') return void problems.push(`${n}: status must be ACTIVE or RETIRED.`);
        if (u.status === c.status) return void problems.push(`${n}: ${carLabel(u)} is already ${c.status === 'ACTIVE' ? 'active' : 'inactive'}.`);
        actions.push({ kind: 'SET_STATUS', unitId: u.id, car: carLabel(u), from: u.status, to: c.status });
        return;
      }
      case 'SET_REGISTRATION': {
        const u = needUnit();
        if (!u) return;
        const reg = normReg(c.registration ?? '');
        if (!REG.test(reg)) return void problems.push(`${n}: "${c.registration ?? ''}" is not a registration number like CG 07 AB 1234.`);
        if (units.some((x) => x.id !== u.id && x.registration_number && normReg(x.registration_number) === reg)) return void problems.push(`${n}: another car already has ${reg}.`);
        actions.push({ kind: 'SET_REGISTRATION', unitId: u.id, car: u.name, from: u.registration_number, to: reg });
        return;
      }
      case 'ADD_VEHICLE': {
        const name = (c.name ?? '').trim();
        const brand = (c.brand ?? '').trim();
        const missing: string[] = [];
        if (name.length < 2 || name.length > 80) missing.push('name');
        if (brand.length < 2 || brand.length > 40) missing.push('brand');
        if (!CATEGORIES.includes(c.category as never)) missing.push(`category (${CATEGORIES.join('/')})`);
        if (!FUELS.includes(c.fuel as never)) missing.push(`fuel (${FUELS.join('/')})`);
        if (!TRANSMISSIONS.includes(c.transmission as never)) missing.push(`transmission (${TRANSMISSIONS.join('/')})`);
        if (!Number.isInteger(c.seats) || c.seats! < 2 || c.seats! > 12) missing.push('seats (2 to 12)');
        if (typeof c.newPriceRupees !== 'number' || c.newPriceRupees < 100 || c.newPriceRupees > 100_000) missing.push('newPriceRupees (₹100 to ₹1,00,000)');
        if (typeof c.newDepositRupees !== 'number' || c.newDepositRupees < 0 || c.newDepositRupees > 100_000) missing.push('newDepositRupees (₹0 to ₹1,00,000)');
        if (missing.length) return void problems.push(`${n}: to add a car model I need ${missing.join(', ')}. Ask the admin for what is missing.`);
        const features = (c.features ?? []).map((f) => f.trim()).filter((f) => f.length >= 2 && f.length <= 40).slice(0, 12);
        const min = c.minPriceRupees ? toPaise(c.minPriceRupees) : null;
        const max = c.maxPriceRupees ? toPaise(c.maxPriceRupees) : null;
        const price = toPaise(c.newPriceRupees!);
        if ((min && price < min) || (max && price > max) || (min && max && min > max)) return void problems.push(`${n}: the price must be inside the price range.`);
        const reg = c.registration ? normReg(c.registration) : null;
        if (reg && !REG.test(reg)) return void problems.push(`${n}: "${c.registration}" is not a registration number like CG 07 AB 1234.`);
        if (reg && units.some((x) => x.registration_number && normReg(x.registration_number) === reg)) return void problems.push(`${n}: another car already has ${reg}.`);
        if (c.homeBranch && !cities.has(c.homeBranch)) return void problems.push(`${n}: homeBranch must be one of ${[...cities].join(', ')}.`);
        if (models.some((m) => m.name.toLowerCase() === name.toLowerCase())) return void problems.push(`${n}: a model called ${name} already exists; to add another car of it use ADD_UNIT.`);
        let id = slug(name);
        for (let k = 2; models.some((m) => m.id === id) || newIds.has(id); k++) id = `${slug(name)}-${k}`;
        newIds.add(id);
        const vehicle: NewVehicle = {
          name,
          brand,
          category: c.category as NewVehicle['category'],
          fuel: c.fuel as NewVehicle['fuel'],
          transmission: c.transmission as NewVehicle['transmission'],
          seats: c.seats!,
          basePricePaise: price,
          securityDepositPaise: toPaise(c.newDepositRupees!),
          minPricePaise: min,
          maxPricePaise: max,
          features,
          description: c.description?.trim().slice(0, 1000) || null,
          isActive: c.listed ?? true,
        };
        actions.push({ kind: 'ADD_VEHICLE', vehicleId: id, car: name, vehicle, registration: reg, homeCity: c.homeBranch ?? null });
        return;
      }
      case 'ADD_UNIT': {
        const m = needModel();
        if (!m) return;
        const reg = c.registration ? normReg(c.registration) : null;
        if (reg && !REG.test(reg)) return void problems.push(`${n}: "${c.registration}" is not a registration number like CG 07 AB 1234.`);
        if (reg && units.some((x) => x.registration_number && normReg(x.registration_number) === reg)) return void problems.push(`${n}: another car already has ${reg}.`);
        if (c.homeBranch && !cities.has(c.homeBranch)) return void problems.push(`${n}: homeBranch must be one of ${[...cities].join(', ')}.`);
        actions.push({ kind: 'ADD_UNIT', vehicleId: m.id, car: m.name, registration: reg, color: c.colour?.trim().slice(0, 30) || null, homeCity: c.homeBranch ?? null });
        return;
      }
      case 'UPDATE_VEHICLE': {
        const m = needModel();
        if (!m) return;
        const changes: FieldChange[] = [];
        const add = (key: keyof typeof VEHICLE_FIELDS, to: FieldChange['to']) => {
          const f = VEHICLE_FIELDS[key]!;
          const from = (m[f.column] ?? null) as FieldChange['from'];
          if (JSON.stringify(from) !== JSON.stringify(to)) changes.push({ column: f.column, label: f.label, from, to, show: f.show });
        };
        if (c.name !== undefined) (c.name.trim().length >= 2 && c.name.trim().length <= 80 ? add('name', c.name.trim()) : problems.push(`${n}: name must be 2 to 80 characters.`));
        if (c.brand !== undefined) (c.brand.trim().length >= 2 && c.brand.trim().length <= 40 ? add('brand', c.brand.trim()) : problems.push(`${n}: brand must be 2 to 40 characters.`));
        if (c.category !== undefined) (CATEGORIES.includes(c.category as never) ? add('category', c.category) : problems.push(`${n}: category must be ${CATEGORIES.join('/')}.`));
        if (c.fuel !== undefined) (FUELS.includes(c.fuel as never) ? add('fuel', c.fuel) : problems.push(`${n}: fuel must be ${FUELS.join('/')}.`));
        if (c.transmission !== undefined) (TRANSMISSIONS.includes(c.transmission as never) ? add('transmission', c.transmission) : problems.push(`${n}: transmission must be ${TRANSMISSIONS.join('/')}.`));
        if (c.seats !== undefined) (Number.isInteger(c.seats) && c.seats >= 2 && c.seats <= 12 ? add('seats', c.seats) : problems.push(`${n}: seats must be 2 to 12.`));
        if (c.minPriceRupees !== undefined) add('minPricePaise', c.minPriceRupees === null ? null : toPaise(c.minPriceRupees));
        if (c.maxPriceRupees !== undefined) add('maxPricePaise', c.maxPriceRupees === null ? null : toPaise(c.maxPriceRupees));
        if (c.features !== undefined) add('features', c.features.map((f) => f.trim()).filter((f) => f.length >= 2 && f.length <= 40).slice(0, 12));
        if (c.description !== undefined) add('description', c.description?.trim().slice(0, 1000) || null);
        if (c.listed !== undefined) add('listed', c.listed);
        if (c.featured !== undefined) add('featured', c.featured);
        const min = changes.find((x) => x.column === 'min_price_paise')?.to ?? m.min_price_paise;
        const max = changes.find((x) => x.column === 'max_price_paise')?.to ?? m.max_price_paise;
        if (min !== null && max !== null && Number(min) > Number(max)) problems.push(`${n}: the lowest price cannot be above the highest.`);
        if (!changes.length) return void problems.push(`${n}: nothing to change for ${m.name} (the values are already the same).`);
        actions.push({ kind: 'UPDATE_VEHICLE', vehicleId: m.id, car: m.name, changes });
        return;
      }
      case 'UPDATE_UNIT': {
        const u = needUnit();
        if (!u) return;
        const changes: FieldChange[] = [];
        const add = (key: keyof typeof UNIT_FIELDS, to: FieldChange['to']) => {
          const f = UNIT_FIELDS[key]!;
          const from = ((u as Record<string, unknown>)[f.column] ?? null) as FieldChange['from'];
          if (JSON.stringify(from) !== JSON.stringify(to)) changes.push({ column: f.column, label: f.label, from, to, show: f.show });
        };
        if (c.colour !== undefined) add('color', c.colour?.trim().slice(0, 30) || null);
        if (c.notes !== undefined) add('notes', c.notes?.trim().slice(0, 1000) || null);
        if (c.homeBranch !== undefined) (c.homeBranch === null || cities.has(c.homeBranch) ? add('homeCity', c.homeBranch) : problems.push(`${n}: homeBranch must be one of ${[...cities].join(', ')}.`));
        if (!changes.length) return void problems.push(`${n}: nothing to change for ${carLabel(u)}.`);
        actions.push({ kind: 'UPDATE_UNIT', unitId: u.id, car: carLabel(u), changes });
        return;
      }
      default:
        problems.push(`${n}: unknown kind.`);
    }
  });

  for (const a of actions) {
    if (a.kind !== 'END_MAINTENANCE') continue;
    const blocks = await query<{ id: string }>(db, `SELECT id FROM allocations WHERE unit_id = $1 AND kind = 'MAINTENANCE' AND status <> 'RELEASED' AND upper(period) > now()`, [a.unitId]);
    if (!blocks.length) problems.push(`${a.car} is not under maintenance.`);
    a.allocationIds = blocks.map((b) => b.id);
  }
  return { actions, problems };
}

// ---------------------------------------------------------------- tools

const KINDS = ['SET_PRICE', 'SET_DEPOSIT', 'SET_SERVICE_INTERVAL', 'RECORD_SERVICE', 'ADD_EXPENSE', 'START_MAINTENANCE', 'END_MAINTENANCE', 'SET_STATUS', 'SET_REGISTRATION', 'ADD_VEHICLE', 'ADD_UNIT', 'UPDATE_VEHICLE', 'UPDATE_UNIT'] as const;

const changeSchema = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: [...KINDS],
      description:
        'SET_PRICE (vehicleId, newPriceRupees) · SET_DEPOSIT (vehicleId, newDepositRupees) · SET_SERVICE_INTERVAL (unitId, intervalKm) · RECORD_SERVICE (unitId, serviceType, odometerKm, costRupees, date) · ADD_EXPENSE (unitId, expenseCategory, amountRupees, date) · START_MAINTENANCE (unitId, untilDate, note) · END_MAINTENANCE (unitId) · SET_STATUS (unitId, status) · SET_REGISTRATION (unitId, registration) · ADD_VEHICLE (a new car model and its first car: name, brand, category, fuel, transmission, seats, newPriceRupees, newDepositRupees; optional minPriceRupees, maxPriceRupees, features, description, listed, registration, homeBranch) · ADD_UNIT (another physical car of an existing model: vehicleId; optional registration, colour, homeBranch) · UPDATE_VEHICLE (model details: vehicleId plus any of name, brand, category, fuel, transmission, seats, minPriceRupees, maxPriceRupees, features, description, listed, featured) · UPDATE_UNIT (one car: unitId plus any of colour, homeBranch, notes)',
    },
    unitId: { type: 'string', description: 'A physical car (from get_fleet cars[].unitId).' },
    vehicleId: { type: 'string', description: 'A car model (from get_fleet models[].vehicleId).' },
    newPriceRupees: { type: 'number', description: 'New daily price before GST, in rupees.' },
    newDepositRupees: { type: 'number', description: 'New security deposit, in rupees.' },
    intervalKm: { type: 'integer' },
    serviceType: { type: 'string', enum: SERVICE_TYPES },
    odometerKm: { type: 'integer', description: 'Odometer reading at the service.' },
    costRupees: { type: 'number' },
    expenseCategory: { type: 'string', enum: EXPENSE_CATEGORIES },
    amountRupees: { type: 'number' },
    date: { type: 'string', description: 'YYYY-MM-DD (IST). Defaults to today.' },
    untilDate: { type: 'string', description: 'Last day of maintenance, YYYY-MM-DD (IST).' },
    note: { type: 'string' },
    status: { type: 'string', enum: ['ACTIVE', 'RETIRED'], description: 'RETIRED = inactive, cannot be booked.' },
    registration: { type: 'string', description: 'Like CG 07 AB 1234.' },
    name: { type: 'string' },
    brand: { type: 'string' },
    category: { type: 'string', enum: [...CATEGORIES] },
    fuel: { type: 'string', enum: [...FUELS] },
    transmission: { type: 'string', enum: [...TRANSMISSIONS] },
    seats: { type: 'integer' },
    minPriceRupees: { type: ['number', 'null'] },
    maxPriceRupees: { type: ['number', 'null'] },
    features: { type: 'array', items: { type: 'string' } },
    description: { type: ['string', 'null'] },
    listed: { type: 'boolean', description: 'Shown on the website for booking.' },
    featured: { type: 'boolean', description: 'Featured on the Home page.' },
    colour: { type: ['string', 'null'] },
    homeBranch: { type: ['string', 'null'], description: 'Branch code from get_fleet branches[].code.' },
    notes: { type: ['string', 'null'] },
  },
  required: ['kind'],
  additionalProperties: false,
} as const;

function buildTools(db: Db, auth: AuthContext, message: string, state: { proposal: AssistantProposal | null }) {
  const json = (v: unknown) => JSON.stringify(v);
  return [
    betaTool({
      name: 'get_fleet',
      description:
        'Every car model (vehicleId, daily price, deposit, price range, shown on website, featured, features) and every physical car (unitId, model, registration, colour, home branch, ACTIVE/RETIRED status, live state AVAILABLE/BOOKED/ON_RENT/OVERDUE/MAINTENANCE/RETIRED, odometer, service due, current trip, next booking, and earnings when the admin may see money), plus the branch codes. Call this before any change and for fleet questions.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      strict: true,
      run: async () => json(await fleetSnapshot(db, auth)),
    }),
    betaTool({
      name: 'get_car_history',
      description: "One physical car's history: its bookings (km out/in, who drove), services, expenses, odometer readings, maintenance blocks and 12 months of earnings.",
      inputSchema: { type: 'object', properties: { unitId: { type: 'string' } }, required: ['unitId'], additionalProperties: false },
      strict: true,
      run: async ({ unitId }) => {
        if (!/^[0-9a-f-]{36}$/i.test(unitId)) throw new ToolError('unitId must be a car id from get_fleet.');
        const d = await unitDetail(db, unitId, hasPermission(auth, 'reports:view'));
        if (!d) throw new ToolError('No car with that unitId.');
        return json({ ...d, bookings: d.bookings.slice(0, 15), services: d.services.slice(0, 15), expenses: d.expenses.slice(0, 20), odometer: d.odometer.slice(0, 15) });
      },
    }),
    betaTool({
      name: 'get_business_report',
      description:
        'Revenue, expenses, net earnings, bookings, rental days and km for a date range (IST, inclusive), with a per-car breakdown, expenses by category, most profitable and highest-maintenance cars. Optionally for one car (unitId). Money is in paise in the result: divide by 100 for rupees.',
      inputSchema: {
        type: 'object',
        properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' }, unitId: { type: ['string', 'null'] } },
        required: ['from', 'to', 'unitId'],
        additionalProperties: false,
      },
      strict: true,
      run: async ({ from, to, unitId }) => {
        if (!hasPermission(auth, 'reports:view')) throw new ToolError('This admin does not have the reports permission, so money figures are not available. Tell them to ask an admin.');
        if (!isDay(from) || !isDay(to) || from > to) throw new ToolError('from and to must be dates YYYY-MM-DD with from <= to.');
        const r = await analytics(db, { from, to, unitId: unitId ?? null });
        return json({ query: r.query, totals: r.totals, byUnit: r.byUnit.slice(0, 30), expensesByCategory: r.expensesByCategory, mostProfitable: r.mostProfitable, highestMaintenance: r.highestMaintenance, fleet: r.fleet });
      },
    }),
    betaTool({
      name: 'get_bookings',
      description: "Bookings: 'today' (today's pickups and returns), 'overdue' (cars not returned on time), 'upcoming' (next 30 bookings), 'longest_trips' (top 10 by km).",
      inputSchema: { type: 'object', properties: { scope: { type: 'string', enum: ['today', 'overdue', 'upcoming', 'longest_trips'] } }, required: ['scope'], additionalProperties: false },
      strict: true,
      run: async ({ scope }) => json(await bookingsView(db, scope)),
    }),
    betaTool({
      name: 'propose_changes',
      description:
        'Prepare fleet and inventory changes for the admin to confirm. Nothing changes until they confirm (one tap or "haan"). Send every requested change in one call; it replaces any earlier unconfirmed proposal. Returns the exact before → after list, or problems to fix.',
      inputSchema: { type: 'object', properties: { changes: { type: 'array', items: changeSchema, minItems: 1, maxItems: MAX_CHANGES } }, required: ['changes'], additionalProperties: false },
      run: async ({ changes }) => {
        if (!hasPermission(auth, 'vehicles:manage')) throw new ToolError('This admin does not have the vehicles permission, so they cannot change cars. Tell them to ask an admin.');
        const { actions, problems } = await planFromClaude(db, changes as ChangeInput[]);
        if (problems.length) throw new ToolError(`Nothing was prepared. Problems:\n- ${problems.join('\n- ')}`);
        state.proposal = await saveProposal(db, auth, message, actions);
        return json({
          prepared: state.proposal.actions.map((a) => ({ car: a.car, change: a.label, before: a.before, after: a.after })),
          note: 'Nothing has changed yet. The admin sees these changes with a Confirm button; ask them to confirm.',
        });
      },
    }),
  ];
}

// ---------------------------------------------------------------- answering

export type ChatTurn = { role: 'user' | 'assistant'; text: string };

/** Answers with Claude. Returns null when Claude is not set up or cannot answer, so the rule-based assistant can. */
export async function claudeAnswer(
  db: Db,
  auth: AuthContext,
  input: { message: string; unitId?: string; history?: ChatTurn[] },
  lang: AdminAssistantResponse['language'],
  ip: string,
): Promise<AdminAssistantResponse | null> {
  if (!config.claudeAssistant) return null;
  const state: { proposal: AssistantProposal | null } = { proposal: null };
  const today = istDate(new Date());
  const weekday = new Date().toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' });
  let viewing = '';
  if (input.unitId) {
    const u = await one<{ name: string; registration_number: string | null }>(db, `SELECT v.name, u.registration_number FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id WHERE u.id = $1`, [input.unitId]);
    if (u) viewing = ` The admin is looking at the car ${u.name}${u.registration_number ? ` (${u.registration_number})` : ''}, unitId ${input.unitId}: "this car" / "is car" means it.`;
  }
  // The conversation so far (text only), then today's context and the new message. The system prompt and tools stay
  // byte-identical across requests so they are cached.
  const history = (input.history ?? []).slice(-10).filter((t) => t.text.trim());
  while (history.length && history[0]!.role !== 'user') history.shift();
  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((t) => ({ role: t.role, content: t.text.slice(0, 2000) }));
  messages.push({ role: 'user', content: `[Today is ${weekday}, ${today} (IST).${viewing}]\n\n${input.message}` });

  try {
    const final = await anthropic().beta.messages.toolRunner({
      model: config.ASSISTANT_MODEL,
      max_tokens: 16000,
      max_iterations: MAX_ITERATIONS,
      output_config: { effort: config.ASSISTANT_EFFORT },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools: buildTools(db, auth, input.message, state),
      messages,
    });
    log.info('assistant claude', { stop: final.stop_reason, in: final.usage.input_tokens, out: final.usage.output_tokens, cacheRead: final.usage.cache_read_input_tokens ?? 0, proposal: Boolean(state.proposal) });
    const text = final.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    if (final.stop_reason === 'refusal' || (!text && !state.proposal)) {
      log.warn('assistant claude gave no answer', { stop: final.stop_reason });
      return null;
    }
    const reply = text || 'The changes are ready. Tap Confirm to apply them.';
    const speech = reply.replace(/\s*\n+\s*[-•]\s*/g, '. ').replace(/\s+/g, ' ').split(/(?<=[.।?!])\s/).slice(0, 2).join(' ').slice(0, 300);
    const p = state.proposal;
    return {
      intent: p ? 'PROPOSAL' : 'ANSWER',
      language: lang,
      reply,
      speech,
      ...(p ? { proposal: p, rows: p.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.before ? `${a.before} → ${a.after}` : a.after })) } : {}),
      suggestions: [],
    };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) log.error('assistant claude: the ANTHROPIC_API_KEY was refused', {});
    else if (err instanceof Anthropic.RateLimitError) log.warn('assistant claude: rate limited', {});
    else if (err instanceof Anthropic.APIError) log.error('assistant claude: API error', { status: err.status, message: err.message.slice(0, 200) });
    else log.error('assistant claude failed', { err: err instanceof Error ? err.message.slice(0, 200) : String(err) });
    return null;
  }
}
