import crypto from 'node:crypto';
import { one, pgCode, PG_EXCLUSION_VIOLATION, PG_UNIQUE_VIOLATION, query, tx, type Db } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { formatRupees, istDate } from '../../lib/format.ts';
import { hasPermission, type AuthContext } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { clearSettingsCache, getSettings, settingsSchema } from '../../lib/settings.ts';
import { logReading, refreshServiceDue } from './fleet-ops.ts';
import { FIELD_BY_KEY, formatFieldValue, INDIAN_REG_PATTERN, normalizeRegistration, parseNaturalDate } from './vehicle-registry.ts';
import { recordFieldChanges, searchVehicles, updateVehicleFields } from './vehicle-profile.ts';
import { expireStaleProposals, recordProposalFeedback } from './intelligence/feedback.ts';
import { couponBodySchema, createCoupon, updateCoupon } from '../coupons/service.ts';
import { lockBooking, transition } from '../bookings/service.ts';
import { approveRefund, rejectRefund } from '../refunds/service.ts';
import { emitRealtime } from '../../lib/realtime.ts';
import { notify } from '../notifications/service.ts';
import type {
  AssistantActionKind,
  AssistantProposal,
  AssistantProposalAction,
  AssistantProposalEvent,
  AssistantProposalRecord,
  ExpenseCategory,
  ProposalApprovalChannel,
  ProposalEventType,
  ProposalRiskTier,
  ServiceType,
} from '../../../../shared/api-types.ts';

/**
 * Admin assistant: changes by voice or text ("Thar Roxx ka price 500 kam kardo aur Swift ka deposit 3000 kar do").
 *
 * 1. The message is split into parts and each part is parsed (rule-based, English / Hindi / Hinglish) into one exact
 *    change, with the car, the field, the current value and the new value. Nothing is written.
 * 2. The changes are stored as a proposal (server-side, 10 minutes) and shown to the admin with before → after.
 * 3. Only an explicit confirmation (the Confirm button, or a short "haan / yes / confirm" message) applies them: in
 *    one transaction, with the same rules as the screens (limits, open bookings, overlapping bookings), each one
 *    audited with `via: 'assistant'`. If any change fails, none is applied. Values that changed in the meantime are
 *    refused instead of being overwritten.
 */

export type Lang = 'en' | 'hi' | 'hinglish';
const L = (lang: Lang, s: Record<Lang, string>) => s[lang];
const PROPOSAL_MINUTES = 10;
const MAX_ACTIONS = 10;

export type PlannedAction =
  | { kind: 'SET_PRICE'; vehicleId: string; car: string; fromPaise: number; toPaise: number }
  | { kind: 'SET_DEPOSIT'; vehicleId: string; car: string; fromPaise: number; toPaise: number }
  | { kind: 'SET_SERVICE_INTERVAL'; unitId: string; car: string; fromKm: number; toKm: number }
  | { kind: 'RECORD_SERVICE'; unitId: string; car: string; serviceType: ServiceType; odometerKm: number; costPaise: number; servicedOn: string; fromOdometerKm: number }
  | { kind: 'ADD_EXPENSE'; unitId: string; car: string; category: ExpenseCategory; amountPaise: number; spentOn: string }
  | { kind: 'START_MAINTENANCE'; unitId: string; car: string; untilDay: string; note: string }
  | { kind: 'END_MAINTENANCE'; unitId: string; car: string; allocationIds: string[] }
  | { kind: 'SET_STATUS'; unitId: string; car: string; from: 'ACTIVE' | 'RETIRED'; to: 'ACTIVE' | 'RETIRED' }
  | { kind: 'SET_REGISTRATION'; unitId: string; car: string; from: string | null; to: string }
  // Inventory (D-039), planned by the Claude assistant (validated in assistant-claude.ts).
  | { kind: 'ADD_VEHICLE'; vehicleId: string; car: string; vehicle: NewVehicle; registration: string | null; homeCity: string | null }
  | { kind: 'ADD_UNIT'; vehicleId: string; car: string; registration: string | null; color: string | null; homeCity: string | null }
  | { kind: 'UPDATE_VEHICLE'; vehicleId: string; car: string; changes: FieldChange[] }
  | { kind: 'UPDATE_UNIT'; unitId: string; car: string; changes: FieldChange[] }
  | {
      kind: 'UPDATE_VEHICLE_FIELDS';
      unitId: string;
      vehicleId: string;
      car: string;
      expectedVersion: number;
      expectedVehicleVersion: number;
      updates: Record<string, unknown>;
      reason?: string;
      isCorrection?: boolean;
      originalCommand?: string;
      preview: { label: string; before: string; after: string }[];
    }
  | {
      kind: 'CORRECT_ODOMETER';
      unitId: string;
      vehicleId: string;
      car: string;
      expectedVersion: number;
      fromKm: number;
      toKm: number;
      reason: string;
      originalCommand?: string;
    }
  | {
      kind: 'CREATE_TEMP_PRICING';
      name: string;
      car: string;
      vehicleId: string | null;
      category: 'Hatchback' | 'Sedan' | 'SUV' | 'Luxury' | null;
      cityCode: string | null;
      startsOn: string;
      endsOn: string;
      multiplierBp: number;
      overridePricePaise: number | null;
      affectedCount: number;
      reason?: string;
    }
  | {
      kind: 'UPDATE_SETTING';
      settingPath: string;
      label: string;
      from: unknown;
      to: unknown;
      reason?: string;
    }
  | {
      kind: 'CREATE_COUPON';
      code: string;
      name: string;
      discountType: 'PERCENTAGE' | 'FIXED' | 'FREE_ADDON';
      discountValue: number;
      maxDiscountPaise: number | null;
      minBookingPaise: number;
      scope: 'ALL' | 'VEHICLES' | 'CATEGORIES';
      applicableVehicleIds: string[];
      applicableCategories: ('Hatchback' | 'Sedan' | 'SUV' | 'Luxury')[];
      applicableCities: string[];
      startsAt: string | null;
      expiresAt: string | null;
      unlimitedUses: boolean;
      maxTotalRedemptions: number | null;
      maxUsesPerCustomer: number | null;
      exposureSummary: string;
      scopeLabel: string;
    }
  | {
      kind: 'UPDATE_COUPON';
      couponId: string;
      code: string;
      changesLabel: string;
      before: string;
      after: string;
      patch: Record<string, unknown>;
    }
  | {
      kind: 'TOGGLE_COUPON';
      couponId: string;
      code: string;
      fromStatus: 'ACTIVE' | 'PAUSED' | 'INACTIVE';
      toStatus: 'ACTIVE' | 'PAUSED' | 'INACTIVE';
    }
  | {
      kind: 'REVIEW_DOCUMENT';
      documentId: string;
      docLabel: string;
      decision: 'APPROVE' | 'REUPLOAD' | 'REJECT';
      fromStatus: string;
      reason?: string;
    }
  | {
      kind: 'APPROVE_BOOKING';
      bookingId: string;
      reference: string;
      note?: string;
    }
  | {
      kind: 'REJECT_BOOKING';
      bookingId: string;
      reference: string;
      reason: string;
    }
  | {
      kind: 'APPROVE_REFUND';
      refundRequestId: string;
      reference: string;
      amountPaise: number;
      note?: string;
    }
  | {
      kind: 'REJECT_REFUND';
      refundRequestId: string;
      reference: string;
      note: string;
    }
  | {
      kind: 'VOID_SERVICE';
      serviceId: string;
      car: string;
      reason: string;
    }
  | {
      kind: 'VOID_EXPENSE';
      expenseId: string;
      car: string;
      reason: string;
    };

export interface NewVehicle {
  name: string;
  brand: string;
  category: 'Hatchback' | 'Sedan' | 'SUV' | 'Luxury';
  fuel: 'Petrol' | 'Diesel' | 'Electric' | 'CNG';
  transmission: 'Manual' | 'Automatic';
  seats: number;
  basePricePaise: number;
  securityDepositPaise: number;
  minPricePaise: number | null;
  maxPricePaise: number | null;
  features: string[];
  description: string | null;
  isActive: boolean;
}

/** One column change with the value read when planning (refused if it changed before confirming). */
export interface FieldChange {
  column: string;
  label: string;
  from: string | number | boolean | string[] | null;
  to: string | number | boolean | string[] | null;
  /** How to show the values (money in paise, plain text, yes/no, list). */
  show: 'money' | 'text' | 'bool' | 'list' | 'number';
}

export type PlanResult = { kind: 'none' } | { kind: 'clarify'; reply: string } | { kind: 'plan'; actions: PlannedAction[] };

// ---------------------------------------------------------------- words

const has = (t: string, words: (string | RegExp)[]) => words.some((w) => (typeof w === 'string' ? new RegExp(`(^|[^\\p{L}\\p{N}])${w}($|[^\\p{L}\\p{N}])`, 'u').test(t) : w.test(t)));

const W = {
  dec: ['kam', 'ghata', 'ghatao', 'ghatado', 'reduce', 'decrease', 'lower', 'cut', 'less', 'sasta', 'drop', 'कम', 'घटा', 'घटाओ', 'सस्ता'],
  inc: ['zyada', 'jyada', 'jada', 'jaada', 'badha', 'badhao', 'badhado', 'badhaa', 'increase', 'raise', 'hike', 'more', 'mehnga', 'mehenga', 'upar', 'ऊपर', 'ज़्यादा', 'ज्यादा', 'बढ़ा', 'बढ़ाओ', 'बढ़ा दो', 'महंगा'],
  doIt: ['kar', 'karo', 'kardo', 'karde', 'kariye', 'set', 'make', 'change', 'update', 'badal', 'badlo', 'rakho', 'rakh', 'daal', 'daalo', 'dal', 'add', 'record', 'mark', 'put', 'karna', 'chahiye', 'करो', 'कर', 'दो', 'डालो', 'रखो', 'बदलो', 'जोड़ो'],
  question: [/\?/, 'kya', 'what', 'how', 'kitna', 'kitni', 'kaun', 'kaunsi', 'which', 'show', 'batao', 'dikhao', 'क्या', 'कितना', 'बताओ', 'दिखाओ'],
  price: ['price', 'prices', 'rate', 'rates', 'kiraya', 'kiraaya', 'daam', 'dam', 'rent', 'fare', 'charge', 'charges', 'tariff', 'prize', /per\s*day/, 'daily', 'किराया', 'दाम', 'कीमत', 'प्राइस', 'रेट', 'भाड़ा'],
  deposit: ['deposit', 'security', 'jama', 'डिपॉज़िट', 'डिपॉजिट', 'जमा'],
  odometer: ['odometer', 'odo', 'meter', 'metre', 'reading', 'mileage', 'ओडोमीटर', 'मीटर', 'रीडिंग'],
  colour: ['color', 'colour', 'rang', 'रंग', 'कलर'],
  insuranceExp: ['insurance', 'policy', 'bima', 'beema', 'बीमा', 'इंश्योरेंस'],
  pucExp: ['puc', 'pollution', 'पीयूसी', 'प्रदूषण'],
  fitnessExp: ['fitness', 'fc', 'फिटनेस'],
  roadTaxExp: ['tax', 'roadtax', 'टैक्स'],
  permitExp: ['permit', 'परमिट'],
  nextService: ['next service', 'next servicing', 'service due', 'agli service', 'अगली सर्विस'],
  service: ['service', 'servicing', 'सर्विस', 'सर्विसिंग'],
  serviceDone: ['hui', 'hua', 'ho', 'gayi', 'gai', 'done', 'kiya', 'ki', 'karwai', 'karayi', 'record', 'completed', 'हुई', 'हुआ', 'हो', 'गई', 'की'],
  interval: ['har', 'every', 'interval', 'हर'],
  maintenance: ['maintenance', 'workshop', 'garage', /servic(?:e|ing)\s+(?:mein|me|pe|par)/, 'मेंटेनेंस', 'वर्कशॉप', 'गैराज'],
  available: ['available', 'wapas', 'vapas', 'back', 'release', 'khatam', 'nikalo', 'hatao', 'उपलब्ध', 'वापस', 'खत्म'],
  inactive: ['inactive', 'deactivate', 'retire', 'band', 'बंद'],
  active: ['active', 'activate', 'chalu', 'shuru', 'चालू'],
  registration: ['number', 'registration', 'reg', 'plate', 'नंबर', 'रजिस्ट्रेशन'],
  correction: ['correction', 'correct', 'fix', 'galat', 'replace', 'replaced', 'theek', 'सुधार', 'सही'],
};

const KNOWN_COLOURS = ['white', 'black', 'silver', 'grey', 'gray', 'red', 'blue', 'green', 'brown', 'yellow', 'orange', 'gold', 'beige', 'maroon'];
const COLOUR_HI_TO_EN: Record<string, string> = {
  safed: 'White', सफेद: 'White', सफ़ेद: 'White',
  kala: 'Black', kali: 'Black', kaala: 'Black', काला: 'Black', काली: 'Black',
  lal: 'Red', laal: 'Red', लाल: 'Red',
  neela: 'Blue', neeli: 'Blue', नीला: 'Blue', नीली: 'Blue',
  hara: 'Green', हरा: 'Green',
};

function extractDateFromPhrase(part: string): string | null {
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(part);
  if (iso) return parseNaturalDate(iso[1]!);
  const dmy = /\b(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})\b/.exec(part);
  if (dmy) return parseNaturalDate(dmy[1]!);
  const named = /\b(\d{1,2}(?:st|nd|rd|th)?\s+[\p{L}]+\s+\d{4})\b/iu.exec(part);
  if (named) return parseNaturalDate(named[1]!);
  return null;
}

function extractColourFromPhrase(part: string): string | null {
  for (const [k, v] of Object.entries(COLOUR_HI_TO_EN)) {
    if (new RegExp(`(^|[^\\p{L}])${k}($|[^\\p{L}])`, 'iu').test(part)) return v;
  }
  for (const col of KNOWN_COLOURS) {
    if (new RegExp(`\\b${col}\\b`, 'i').test(part)) return col.charAt(0).toUpperCase() + col.slice(1);
  }
  return null;
}

const EXPENSE_WORDS: [ExpenseCategory, (string | RegExp)[]][] = [
  ['INSURANCE', ['insurance', 'beema', 'bima', 'बीमा', 'इंश्योरेंस']],
  ['ROAD_TAX', [/road\s*tax/, 'tax', 'टैक्स']],
  ['PERMIT', ['permit', 'परमिट']],
  ['PUC_FITNESS', ['puc', 'pollution', 'fitness', 'प्रदूषण']],
  ['FUEL', ['fuel', 'petrol', 'diesel', 'cng', 'tel', 'पेट्रोल', 'डीजल', 'तेल']],
  ['CLEANING', ['cleaning', 'wash', 'washing', 'safai', 'सफाई', 'धुलाई']],
  ['PARKING_TOLL', ['parking', 'toll', 'पार्किंग', 'टोल']],
  ['FINE', ['fine', 'challan', 'चालान', 'जुर्माना']],
  ['ACCESSORIES', ['accessories', 'accessory', 'seat cover', 'mat', 'mats']],
];

const SERVICE_TYPE_WORDS: [ServiceType, (string | RegExp)[]][] = [
  ['TYRES', ['tyre', 'tyres', 'tire', 'tires', 'टायर']],
  ['BATTERY', ['battery', 'बैटरी']],
  ['ACCIDENT', ['accident', 'dent', 'एक्सीडेंट']],
  ['REPAIR', ['repair', 'theek', 'mechanic', 'मरम्मत', 'रिपेयर']],
];

const CONFIRM = ['yes', 'yeah', 'yep', 'haan', 'han', 'ha', 'haa', 'confirm', 'confirmed', 'ok', 'okay', 'sure', 'theek', 'thik', 'kar do', 'kardo', 'karo', 'go ahead', 'हाँ', 'हां', 'ठीक', 'कर दो', 'करो'];
const CANCEL = ['no', 'nope', 'nahi', 'nahin', 'na', 'cancel', 'mat', 'rehne', 'chhodo', 'stop', 'नहीं', 'मत', 'रहने', 'रद्द', 'छोड़ो'];

/** A short reply that confirms or cancels the pending proposal. */
export function confirmationOf(message: string): 'confirm' | 'cancel' | null {
  const t = normalise(message);
  const words = t.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 5) return null;
  if (has(t, CANCEL)) return 'cancel';
  if (has(t, CONFIRM)) return 'confirm';
  return null;
}

const DEV_DIGITS = '०१२३४५६७८९';
function normalise(message: string): string {
  return message
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(DEV_DIGITS.indexOf(d)))
    .replace(/[!.,।]+(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------- numbers

interface Num {
  value: number;
  unit: 'percent' | 'km' | 'days' | 'money';
}

/** Numbers in a phrase with their unit: "500", "₹4,500", "5k", "10%", "18,700 km", "2 din". */
export function numbersIn(t: string): Num[] {
  const out: Num[] = [];
  const re = /(₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|hazaar|hazar|hajar|हज़ार|हजार)?\s*(%|percent|pratishat|प्रतिशत|km|kms|kilometer|kilometre|किलोमीटर|कि\.मी\.|din|days?|दिन|rupees?|rupaye|rupay|rupiya|रुपये|रुपए|रुपया)?/gi;
  for (const m of t.matchAll(re)) {
    let v = Number(m[2]!.replace(/,/g, ''));
    if (!Number.isFinite(v)) continue;
    if (m[3]) v *= 1000;
    const u = (m[4] ?? '').toLowerCase();
    const unit: Num['unit'] = /%|percent|pratishat|प्रतिशत/.test(u) ? 'percent' : /km|kilomet|किलोमीटर|कि\.मी/.test(u) ? 'km' : /din|day|दिन/.test(u) ? 'days' : 'money';
    out.push({ value: v, unit });
  }
  return out;
}

// ---------------------------------------------------------------- cars

export interface CarRef {
  unitId: string;
  vehicleId: string;
  name: string;
  registrationNumber: string | null;
  status: 'ACTIVE' | 'RETIRED';
}

/** Car names as Hindi voice recognition writes them, mapped to the Latin names in the fleet. */
const DEVANAGARI_NAMES: [RegExp, string][] = [
  [/थार/g, 'thar'], [/रॉक्स|राक्स|रोक्स/g, 'roxx'], [/स्विफ्ट/g, 'swift'], [/बलेनो/g, 'baleno'], [/डिज़ायर|डिजायर|डिज़ायर/g, 'dzire'],
  [/क्रेटा/g, 'creta'], [/स्कॉर्पियो|स्कार्पियो|स्कोर्पियो/g, 'scorpio'], [/इनोवा/g, 'innova'], [/क्रिस्टा/g, 'crysta'], [/अल्काज़ार|अल्काजार/g, 'alcazar'],
  [/अर्टिगा|एर्टिगा/g, 'ertiga'], [/ब्रेज़ा|ब्रेजा/g, 'brezza'], [/हाइराइडर|हायराइडर/g, 'hyryder'], [/एक्सयूवी/g, 'xuv'], [/आई\s?20/g, 'i20'],
];
export const latinCarNames = (t: string) => DEVANAGARI_NAMES.reduce((acc, [re, latin]) => acc.replace(re, latin), t);

const NAME_STOP = new Set(['manual', 'automatic', 'diesel', 'petrol', 'cng', 'white', 'black', 'the', 'car']);
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Cars a phrase refers to: registration number, a distinctive model name ("Thar Roxx", "XUV 700", "Scorpio N"), or "this car". */
export function carsIn(raw: string, cars: CarRef[], contextUnitId?: string): CarRef[] {
  const t = latinCarNames(raw);
  if (contextUnitId && /(this|is|इस)\s+(car|gaadi|gadi|कार|गाड़ी)/.test(t)) return cars.filter((c) => c.unitId === contextUnitId);
  const tc = compact(t);
  const byReg = cars.filter((c) => c.registrationNumber && tc.includes(compact(c.registrationNumber)));
  if (byReg.length) return byReg;
  const words = new Set(t.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  let best = 0;
  let hits: CarRef[] = [];
  for (const c of cars) {
    const tokens = c.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !NAME_STOP.has(w));
    // Strong match on the model as written together ("tharroxx", "xuv700", "scorpion", "innovacrysta").
    const lead = compact(c.name.split(/[()]/)[0]!.split(' ').slice(0, 2).join(''));
    let score = lead.length >= 4 && tc.includes(lead) ? 10 : 0;
    score += tokens.filter((w) => words.has(w)).length;
    if (score > best) {
      best = score;
      hits = [c];
    } else if (score === best && score > 0) hits.push(c);
  }
  return best > 0 ? hits : [];
}

// ---------------------------------------------------------------- planning

function splitParts(t: string): string[] {
  return t
    .split(/\s+(?:and|aur|also|phir|then|tatha|और|फिर|तथा)\s+|[;,]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
}

const fmtKm = (n: number) => `${n.toLocaleString('en-IN')} km`;

/**
 * Reads a message for changes. Returns `none` when it is not a change request (questions go to the read-only
 * assistant), `clarify` when something needed is missing, or the exact list of changes.
 */
export async function planChanges(db: Db, message: string, lang: Lang, contextUnitId?: string): Promise<PlanResult> {
  const t = normalise(message);
  const hasDateUpdate = extractDateFromPhrase(t) !== null && (has(t, W.insuranceExp) || has(t, W.pucExp) || has(t, W.fitnessExp) || has(t, W.roadTaxExp) || has(t, W.permitExp) || has(t, ['valid', 'expiry', 'tak', 'वैध', 'तक']));
  const wantsChange = has(t, W.dec) || has(t, W.inc) || has(t, W.doIt) || hasDateUpdate;
  if (!wantsChange) return { kind: 'none' };
  const parts = splitParts(t);
  const onlyQuestion = parts.every((p) => has(p, W.question) && !has(p, W.dec) && !has(p, W.inc) && !has(p, W.doIt));
  if (onlyQuestion && !hasDateUpdate) return { kind: 'none' };

  const cars = await query<CarRef & {
    base_price_paise: number; security_deposit_paise: number; min_price_paise: number | null; max_price_paise: number | null;
    odometer_km: number; service_interval_km: number; color: string | null; insurance_expiry_date: string | null;
    puc_expiry_date: string | null; fitness_expiry_date: string | null; road_tax_valid_until: string | null;
    permit_valid_until: string | null; next_service_due_km: number | null; next_service_due_on: string | null;
    nickname: string | null; fleet_code: string | null; chassis_number: string | null; vin: string | null;
    unit_version: number; vehicle_version: number;
  }>(
    db,
    `SELECT u.id AS "unitId", v.id AS "vehicleId", v.name, u.registration_number AS "registrationNumber", u.status, v.base_price_paise, v.security_deposit_paise,
            v.min_price_paise, v.max_price_paise, u.odometer_km, u.service_interval_km, u.color,
            u.insurance_expiry_date::text AS insurance_expiry_date, u.puc_expiry_date::text AS puc_expiry_date,
            u.fitness_expiry_date::text AS fitness_expiry_date, u.road_tax_valid_until::text AS road_tax_valid_until,
            u.permit_valid_until::text AS permit_valid_until, u.next_service_due_km, u.next_service_due_on::text AS next_service_due_on,
            u.nickname, u.fleet_code, u.chassis_number, u.vin,
            u.version AS unit_version, v.version AS vehicle_version
       FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id ORDER BY v.sort_order, u.created_at`,
  );
  const today = istDate(new Date());
  const actions: PlannedAction[] = [];
  let lastCars: typeof cars = [];

  for (const part of parts) {
    // Skip pure read-only clauses inside a multi-intent command (e.g. "aur aaj ka revenue batao")
    if (has(part, W.question) && !has(part, W.dec) && !has(part, W.inc) && !has(part, W.doIt)) continue;
    let found = carsIn(part, cars, contextUnitId) as typeof cars;
    if (!found.length) {
      // Fallback to universal search (supports nickname, fleet code, chassis, VIN, colour+model, Hindi)
      const s = await searchVehicles(db, part, { userId: '00000000-0000-0000-0000-000000000000', sessionId: '', role: 'ADMIN', permissions: [] }, { contextUnitId });
      if (s.matches.length) {
        const ids = new Set(s.matches.map((m) => m.unit.unitId));
        found = cars.filter((c) => ids.has(c.unitId));
      }
    }
    if (!found.length && lastCars.length) found = lastCars; // "Thar ka price 200 kam karo aur deposit 5000 kar do"
    const nums = numbersIn(part);
    const money = nums.filter((n) => n.unit === 'money');
    const pct = nums.find((n) => n.unit === 'percent');
    const kmN = nums.find((n) => n.unit === 'km');
    const days = nums.find((n) => n.unit === 'days');
    const dec = has(part, W.dec);
    const inc = has(part, W.inc);
    const dateVal = extractDateFromPhrase(part);
    const colourVal = extractColourFromPhrase(part);

    // What kind of change is this part?
    const reg = /\b([a-z]{2})\s?(\d{1,2})\s?([a-z]{0,3})\s?(\d{1,4})\b/i.exec(part);
    const bhReg = /\b(\d{2})\s?(bh)\s?(\d{4})\s?([a-z]{1,2})\b/i.exec(part);
    const isNextService = /next\s*servic|service\s*due|agli\s*servic|अगली\s*सर्विस/i.test(part);
    let kind: AssistantActionKind | null = null;
    if ((reg || bhReg) && has(part, W.registration)) kind = 'SET_REGISTRATION';
    else if (has(part, W.odometer) && (money.length || kmN)) kind = has(part, W.correction) ? 'CORRECT_ODOMETER' : 'UPDATE_VEHICLE_FIELDS';
    else if (dateVal && (has(part, W.insuranceExp) || has(part, W.pucExp) || has(part, W.fitnessExp) || has(part, W.roadTaxExp) || has(part, W.permitExp) || isNextService)) kind = 'UPDATE_VEHICLE_FIELDS';
    else if (isNextService && (kmN || money.length)) kind = 'UPDATE_VEHICLE_FIELDS';
    else if (has(part, W.colour) && colourVal) kind = 'UPDATE_VEHICLE_FIELDS';
    else if (has(part, W.inactive)) kind = 'SET_STATUS';
    else if (has(part, W.active) && !has(part, W.maintenance)) kind = 'SET_STATUS';
    else if (has(part, W.available) && (has(part, W.maintenance) || has(part, W.service) || has(part, ['available', 'उपलब्ध']))) kind = 'END_MAINTENANCE';
    else if (has(part, W.maintenance)) kind = 'START_MAINTENANCE';
    else if (has(part, W.service) && has(part, W.interval) && kmN) kind = 'SET_SERVICE_INTERVAL';
    else if ((has(part, W.service) || SERVICE_TYPE_WORDS.some(([, w]) => has(part, w))) && has(part, W.serviceDone)) kind = 'RECORD_SERVICE';
    else if (EXPENSE_WORDS.some(([, w]) => has(part, w)) && money.length) kind = 'ADD_EXPENSE';
    else if (has(part, W.deposit)) kind = 'SET_DEPOSIT';
    else if (has(part, W.price) || ((dec || inc) && (money.length || pct))) kind = 'SET_PRICE';
    if (!kind) continue;

    if (!found.length) {
      return { kind: 'clarify', reply: L(lang, { en: 'Which car? Say its name (like "Thar Roxx") or registration number.', hi: 'कौनसी कार? उसका नाम (जैसे "थार रॉक्स") या नंबर बताइए।', hinglish: 'Kaunsi car? Naam (jaise "Thar Roxx") ya registration number boliye.' }) };
    }
    const vehicles = [...new Map(found.map((c) => [c.vehicleId, c])).values()];
    const modelLevel = kind === 'SET_PRICE' || kind === 'SET_DEPOSIT';
    if ((modelLevel && vehicles.length > 1) || (!modelLevel && found.length > 1)) {
      const names = (modelLevel ? vehicles : found).map((c) => (modelLevel ? c.name : `${c.name}${c.registrationNumber ? ` (${c.registrationNumber})` : ''}`)).join(', ');
      return { kind: 'clarify', reply: L(lang, { en: `That matches more than one car: ${names}. Which one?`, hi: `यह एक से ज़्यादा कारों से मिलता है: ${names}। कौनसी?`, hinglish: `Ye ek se zyada cars se match hota hai: ${names}. Kaunsi?` }) };
    }
    const car = found[0]!;
    lastCars = [car];

    switch (kind) {
      case 'UPDATE_VEHICLE_FIELDS':
      case 'CORRECT_ODOMETER': {
        const carLabel = car.registrationNumber ? `${car.name} (${car.registrationNumber})` : car.name;
        const updates: Record<string, unknown> = {};
        const preview: { label: string; before: string; after: string }[] = [];
        const addField = (key: string, val: unknown, fromVal: unknown) => {
          const spec = FIELD_BY_KEY.get(key)!;
          updates[key] = val;
          preview.push({ label: spec.label, before: formatFieldValue(spec, fromVal), after: formatFieldValue(spec, val) });
        };

        if (has(part, W.odometer) && (kmN || money.length)) {
          const odoVal = Math.round((kmN ?? money[0]!).value);
          if (odoVal < 0 || odoVal > 2_000_000) {
            return { kind: 'clarify', reply: L(lang, { en: 'Odometer reading must be between 0 and 20,00,000 km.', hi: 'मीटर रीडिंग 0 से 20,00,000 किमी के बीच होनी चाहिए।', hinglish: 'Odometer reading 0 se 20,00,000 km ke beech honi chahiye.' }) };
          }
          if (odoVal < car.odometer_km && car.odometer_km > 0 && !has(part, W.correction)) {
            return {
              kind: 'clarify',
              reply: L(lang, {
                en: `${carLabel} currently shows ${fmtKm(car.odometer_km)}. Odometer cannot go down to ${fmtKm(odoVal)} without an authorized correction and reason (e.g. "correction reason meter replaced").`,
                hi: `${carLabel} की अभी रीडिंग ${fmtKm(car.odometer_km)} है। बिना कारण और सुधार अनुमति के ${fmtKm(odoVal)} कम नहीं कर सकते।`,
                hinglish: `${carLabel} ki current reading ${fmtKm(car.odometer_km)} hai. Authorized correction aur reason ke bina ${fmtKm(odoVal)} kam nahi kar sakte.`,
              }),
            };
          }
          if (kind === 'CORRECT_ODOMETER') {
            const reasonMatch = /reason[:\s]+(.+)$/i.exec(message);
            const reason = reasonMatch?.[1]?.trim() || `Admin correction via assistant: ${message.slice(0, 180)}`;
            actions.push({ kind: 'CORRECT_ODOMETER', unitId: car.unitId, vehicleId: car.vehicleId, car: carLabel, expectedVersion: car.unit_version, fromKm: car.odometer_km, toKm: odoVal, reason: reason.length >= 10 ? reason : `Odometer correction: ${reason}`, originalCommand: message });
            break;
          }
          addField('odometerKm', odoVal, car.odometer_km);
        } else if (isNextService && dateVal) {
          addField('nextServiceDueOn', dateVal, car.next_service_due_on);
        } else if (isNextService && (kmN || money.length)) {
          const nextKm = Math.round((kmN ?? money[0]!).value);
          if (nextKm < 0 || nextKm > 2_000_000) return { kind: 'clarify', reply: L(lang, { en: 'Next service odometer must be between 0 and 20,00,000 km.', hi: 'अगली सर्विस रीडिंग सही नहीं है।', hinglish: 'Next service odometer sahi nahi hai.' }) };
          addField('nextServiceDueKm', nextKm, car.next_service_due_km);
        } else if (dateVal && has(part, W.insuranceExp)) {
          addField('insuranceExpiryDate', dateVal, car.insurance_expiry_date);
        } else if (dateVal && has(part, W.pucExp)) {
          addField('pucExpiryDate', dateVal, car.puc_expiry_date);
        } else if (dateVal && has(part, W.fitnessExp)) {
          addField('fitnessExpiryDate', dateVal, car.fitness_expiry_date);
        } else if (dateVal && has(part, W.roadTaxExp)) {
          addField('roadTaxValidUntil', dateVal, car.road_tax_valid_until);
        } else if (dateVal && has(part, W.permitExp)) {
          addField('permitValidUntil', dateVal, car.permit_valid_until);
        } else if (has(part, W.colour) && colourVal) {
          addField('color', colourVal, car.color);
        }

        if (Object.keys(updates).length) {
          actions.push({
            kind: 'UPDATE_VEHICLE_FIELDS',
            unitId: car.unitId,
            vehicleId: car.vehicleId,
            car: carLabel,
            expectedVersion: car.unit_version,
            expectedVehicleVersion: car.vehicle_version,
            updates,
            originalCommand: message,
            preview,
          });
        }
        break;
      }
      case 'SET_PRICE':
      case 'SET_DEPOSIT': {
        const field = kind === 'SET_PRICE' ? 'price' : 'deposit';
        const from = kind === 'SET_PRICE' ? car.base_price_paise : car.security_deposit_paise;
        const amount = money[0]?.value;
        let to: number | null = null;
        if (pct) to = Math.round((from * (dec ? 100 - pct.value : 100 + pct.value)) / 100 / 100) * 100;
        else if (amount !== undefined && (dec || inc)) {
          // "500 kam" is a change of 500; "kam karke 4000" (a value close to the current one) is the new value.
          const paise = Math.round(amount * 100);
          to = paise >= from * 0.5 ? paise : dec ? from - paise : from + paise;
        } else if (amount !== undefined) to = Math.round(amount * 100);
        if (to === null) {
          return { kind: 'clarify', reply: L(lang, { en: `By how much? For example "${car.name.split(' (')[0]} ka ${field} 500 kam karo" or "10% badhao".`, hi: `कितना? जैसे "${car.name.split(' (')[0]} का ${field === 'price' ? 'किराया' : 'डिपॉज़िट'} 500 कम करो"।`, hinglish: `Kitna? Jaise "${car.name.split(' (')[0]} ka ${field} 500 kam karo" ya "10% badhao".` }) };
        }
        if (dec && to >= from) return { kind: 'clarify', reply: L(lang, { en: `That would not lower the ${field} (now ${formatRupees(from)}). Say the amount to reduce by, or the new ${field}.`, hi: `इससे ${field === 'price' ? 'किराया' : 'डिपॉज़िट'} कम नहीं होगा (अभी ${formatRupees(from)})।`, hinglish: `Isse ${field} kam nahi hoga (abhi ${formatRupees(from)}).` }) };
        if (inc && to <= from) return { kind: 'clarify', reply: L(lang, { en: `That would not raise the ${field} (now ${formatRupees(from)}).`, hi: `इससे ${field === 'price' ? 'किराया' : 'डिपॉज़िट'} नहीं बढ़ेगा (अभी ${formatRupees(from)})।`, hinglish: `Isse ${field} nahi badhega (abhi ${formatRupees(from)}).` }) };
        if (kind === 'SET_PRICE') {
          if (to < 10000 || to > 10_000_000) return { kind: 'clarify', reply: L(lang, { en: 'A daily price must be between ₹100 and ₹1,00,000.', hi: 'रोज़ का किराया ₹100 से ₹1,00,000 के बीच होना चाहिए।', hinglish: 'Daily price ₹100 se ₹1,00,000 ke beech hona chahiye.' }) };
          if ((car.min_price_paise && to < car.min_price_paise) || (car.max_price_paise && to > car.max_price_paise)) {
            return { kind: 'clarify', reply: L(lang, { en: `${car.name} has a price range of ${formatRupees(car.min_price_paise ?? 0)}–${formatRupees(car.max_price_paise ?? 0)}. Change the range on the website admin first.`, hi: `${car.name} की कीमत सीमा ${formatRupees(car.min_price_paise ?? 0)}–${formatRupees(car.max_price_paise ?? 0)} है।`, hinglish: `${car.name} ki price range ${formatRupees(car.min_price_paise ?? 0)}–${formatRupees(car.max_price_paise ?? 0)} hai.` }) };
          }
          actions.push({ kind, vehicleId: car.vehicleId, car: car.name, fromPaise: from, toPaise: to });
        } else {
          if (to < 0 || to > 10_000_000) return { kind: 'clarify', reply: L(lang, { en: 'A deposit must be between ₹0 and ₹1,00,000.', hi: 'डिपॉज़िट ₹0 से ₹1,00,000 के बीच होना चाहिए।', hinglish: 'Deposit ₹0 se ₹1,00,000 ke beech hona chahiye.' }) };
          actions.push({ kind, vehicleId: car.vehicleId, car: car.name, fromPaise: from, toPaise: to });
        }
        break;
      }
      case 'SET_SERVICE_INTERVAL': {
        const toKm = Math.round(kmN!.value);
        if (toKm < 500 || toKm > 100_000) return { kind: 'clarify', reply: L(lang, { en: 'The service interval must be between 500 and 1,00,000 km.', hi: 'सर्विस अंतराल 500 से 1,00,000 किमी के बीच होना चाहिए।', hinglish: 'Service interval 500 se 1,00,000 km ke beech hona chahiye.' }) };
        actions.push({ kind, unitId: car.unitId, car: car.name, fromKm: car.service_interval_km, toKm });
        break;
      }
      case 'RECORD_SERVICE': {
        const serviceType = SERVICE_TYPE_WORDS.find(([, w]) => has(part, w))?.[0] ?? 'ROUTINE';
        const odo = kmN ? Math.round(kmN.value) : car.odometer_km;
        // Same limits as the service form: at most 20,00,000 km and no more than 3,000 km past the car's last reading.
        if (odo > 2_000_000 || (car.odometer_km > 0 && odo - car.odometer_km > 3000)) {
          return { kind: 'clarify', reply: L(lang, { en: `${odo.toLocaleString('en-IN')} km looks wrong for ${car.name} (last reading ${car.odometer_km.toLocaleString('en-IN')} km). Record this service from the car's page so the reading can be checked.`, hi: `${car.name} के लिए ${odo} किमी सही नहीं लगता (पिछली रीडिंग ${car.odometer_km} किमी)। यह सर्विस कार के पेज से दर्ज करें।`, hinglish: `${car.name} ke liye ${odo} km sahi nahi lagta (pichli reading ${car.odometer_km} km). Ye service car ke page se record karein.` }) };
        }
        if (odo <= 0) return { kind: 'clarify', reply: L(lang, { en: `At what odometer reading for ${car.name}? For example "${car.name.split(' (')[0]} ki service 18700 km par hui, 4500 rupaye".`, hi: `${car.name} की मीटर रीडिंग कितनी थी? जैसे "18700 km पर सर्विस हुई, 4500 रुपये"।`, hinglish: `${car.name} ki meter reading kitni thi? Jaise "18700 km par service hui, 4500 rupaye".` }) };
        actions.push({ kind, unitId: car.unitId, car: car.name, serviceType, odometerKm: odo, costPaise: Math.round((money[0]?.value ?? 0) * 100), servicedOn: today, fromOdometerKm: car.odometer_km });
        break;
      }
      case 'ADD_EXPENSE': {
        const category = EXPENSE_WORDS.find(([, w]) => has(part, w))![0];
        const amountPaise = Math.round(money[0]!.value * 100);
        if (amountPaise < 100 || amountPaise > 100_000_000) return { kind: 'clarify', reply: L(lang, { en: 'Say the amount in rupees, for example "insurance 12000 add karo".', hi: 'रकम रुपये में बताइए, जैसे "बीमा 12000 जोड़ो"।', hinglish: 'Amount rupaye mein boliye, jaise "insurance 12000 add karo".' }) };
        actions.push({ kind, unitId: car.unitId, car: car.name, category, amountPaise, spentOn: today });
        break;
      }
      case 'START_MAINTENANCE': {
        let untilDay: string | null = null;
        if (days) untilDay = istDate(new Date(Date.now() + Math.max(0, Math.round(days.value) - 1) * 86_400_000));
        else if (has(part, ['kal', 'tomorrow', 'कल'])) untilDay = istDate(new Date(Date.now() + 86_400_000));
        else if (has(part, ['aaj', 'today', 'आज'])) untilDay = today;
        if (!untilDay) return { kind: 'clarify', reply: L(lang, { en: `Until when? For example "${car.name.split(' (')[0]} ko 2 din maintenance mein daal do".`, hi: 'कब तक? जैसे "2 दिन मेंटेनेंस में डाल दो"।', hinglish: `Kab tak? Jaise "${car.name.split(' (')[0]} ko 2 din maintenance mein daal do".` }) };
        actions.push({ kind, unitId: car.unitId, car: car.name, untilDay, note: 'Under maintenance (set by the assistant)' });
        break;
      }
      case 'END_MAINTENANCE': {
        const blocks = await query<{ id: string }>(db, `SELECT id FROM allocations WHERE unit_id = $1 AND kind = 'MAINTENANCE' AND status <> 'RELEASED' AND upper(period) > now()`, [car.unitId]);
        if (!blocks.length) return { kind: 'clarify', reply: L(lang, { en: `${car.name} is not under maintenance.`, hi: `${car.name} मेंटेनेंस में नहीं है।`, hinglish: `${car.name} maintenance mein nahi hai.` }) };
        actions.push({ kind, unitId: car.unitId, car: car.name, allocationIds: blocks.map((b) => b.id) });
        break;
      }
      case 'SET_STATUS': {
        const to = has(part, W.inactive) ? 'RETIRED' : 'ACTIVE';
        if (car.status === to) return { kind: 'clarify', reply: L(lang, { en: `${car.name} is already ${to === 'RETIRED' ? 'inactive' : 'active'}.`, hi: `${car.name} पहले से ${to === 'RETIRED' ? 'बंद' : 'चालू'} है।`, hinglish: `${car.name} pehle se ${to === 'RETIRED' ? 'inactive' : 'active'} hai.` }) };
        actions.push({ kind, unitId: car.unitId, car: car.name, from: car.status, to });
        break;
      }
      case 'SET_REGISTRATION': {
        const raw = bhReg ? `${bhReg[1]} ${bhReg[2]} ${bhReg[3]} ${bhReg[4]}` : `${reg![1]} ${reg![2]}${reg![3] ? ` ${reg![3]}` : ''} ${reg![4]}`;
        const to = normalizeRegistration(raw);
        if (!INDIAN_REG_PATTERN.test(to)) {
          return { kind: 'clarify', reply: L(lang, { en: `"${to}" is not a valid Indian registration number (like CG 08 AB 1234).`, hi: `"${to}" सही रजिस्ट्रेशन नंबर नहीं है।`, hinglish: `"${to}" valid Indian registration number nahi hai (jaise CG 08 AB 1234).` }) };
        }
        actions.push({ kind, unitId: car.unitId, car: car.name, from: car.registrationNumber, to });
        break;
      }
    }
    if (actions.length > MAX_ACTIONS) return { kind: 'clarify', reply: L(lang, { en: `Up to ${MAX_ACTIONS} changes at a time, please.`, hi: `एक बार में ${MAX_ACTIONS} बदलाव तक।`, hinglish: `Ek baar mein ${MAX_ACTIONS} changes tak.` }) };
  }
  return actions.length ? { kind: 'plan', actions } : { kind: 'none' };
}

// ---------------------------------------------------------------- showing

const SERVICE_LABEL: Record<ServiceType, string> = { ROUTINE: 'Routine service', REPAIR: 'Repair', TYRES: 'Tyres', BATTERY: 'Battery', ACCIDENT: 'Accident repair', INSPECTION: 'Inspection', OTHER: 'Service' };
const EXPENSE_LABEL: Record<ExpenseCategory, string> = { INSURANCE: 'Insurance', ROAD_TAX: 'Road tax', PERMIT: 'Permit', PUC_FITNESS: 'PUC / fitness', FUEL: 'Fuel', CLEANING: 'Cleaning', PARKING_TOLL: 'Parking / toll', FINE: 'Fine', ACCESSORIES: 'Accessories', OTHER: 'Other expense' };
const dayLabel = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function describe(a: PlannedAction): AssistantProposalAction {
  switch (a.kind) {
    case 'SET_PRICE':
      return { kind: a.kind, car: a.car, label: 'Daily price (before GST)', before: formatRupees(a.fromPaise), after: formatRupees(a.toPaise) };
    case 'SET_DEPOSIT':
      return { kind: a.kind, car: a.car, label: 'Security deposit', before: formatRupees(a.fromPaise), after: formatRupees(a.toPaise) };
    case 'SET_SERVICE_INTERVAL':
      return { kind: a.kind, car: a.car, label: 'Service every', before: fmtKm(a.fromKm), after: fmtKm(a.toKm) };
    case 'RECORD_SERVICE':
      return { kind: a.kind, car: a.car, label: `${SERVICE_LABEL[a.serviceType]} recorded`, before: null, after: `${dayLabel(a.servicedOn)} · ${fmtKm(a.odometerKm)} · ${formatRupees(a.costPaise)}` };
    case 'ADD_EXPENSE':
      return { kind: a.kind, car: a.car, label: `${EXPENSE_LABEL[a.category]} expense`, before: null, after: `${formatRupees(a.amountPaise)} · ${dayLabel(a.spentOn)}` };
    case 'START_MAINTENANCE':
      return { kind: a.kind, car: a.car, label: 'Under maintenance (cannot be booked)', before: null, after: `Now until end of ${dayLabel(a.untilDay)}` };
    case 'END_MAINTENANCE':
      return { kind: a.kind, car: a.car, label: 'Maintenance', before: 'Under maintenance', after: 'Available for booking' };
    case 'SET_STATUS':
      return { kind: a.kind, car: a.car, label: 'Status', before: a.from === 'ACTIVE' ? 'Active' : 'Inactive', after: a.to === 'ACTIVE' ? 'Active' : 'Inactive' };
    case 'SET_REGISTRATION':
      return { kind: a.kind, car: a.car, label: 'Registration number', before: a.from ?? 'Not set', after: a.to };
    case 'ADD_VEHICLE': {
      const v = a.vehicle;
      const range = v.minPricePaise || v.maxPricePaise ? ` · range ${formatRupees(v.minPricePaise ?? 0)}–${formatRupees(v.maxPricePaise ?? 0)}` : '';
      return {
        kind: a.kind,
        car: a.car,
        label: `New car model${v.isActive ? '' : ' (hidden from the website)'}`,
        before: null,
        after: `${v.brand} · ${v.category} · ${v.fuel} ${v.transmission} · ${v.seats} seats · ${formatRupees(v.basePricePaise)}/day · deposit ${formatRupees(v.securityDepositPaise)}${range}${a.registration ? ` · first car ${a.registration}` : ''}`,
      };
    }
    case 'ADD_UNIT':
      return { kind: a.kind, car: a.car, label: 'Another car of this model', before: null, after: [a.registration ?? 'Registration to add later', a.color, a.homeCity].filter(Boolean).join(' · ') };
    case 'UPDATE_VEHICLE':
    case 'UPDATE_UNIT':
      return {
        kind: a.kind,
        car: a.car,
        label: a.changes.map((c) => c.label).join(', '),
        before: a.changes.map((c) => showValue(c, c.from)).join(' · '),
        after: a.changes.map((c) => showValue(c, c.to)).join(' · '),
      };
    case 'UPDATE_VEHICLE_FIELDS':
      return {
        kind: a.kind,
        car: a.car,
        label: a.preview.map((p) => p.label).join(', '),
        before: a.preview.map((p) => p.before).join(' · '),
        after: a.preview.map((p) => p.after).join(' · '),
      };
    case 'CORRECT_ODOMETER':
      return {
        kind: a.kind,
        car: a.car,
        label: 'Odometer correction',
        before: fmtKm(a.fromKm),
        after: fmtKm(a.toKm),
      };
    case 'CREATE_TEMP_PRICING': {
      const rule = a.overridePricePaise !== null
        ? `${formatRupees(a.overridePricePaise)}/day`
        : `${a.multiplierBp >= 10000 ? '+' : ''}${Math.round((a.multiplierBp - 10000) / 100)}%`;
      return {
        kind: a.kind,
        car: `${a.car}${a.affectedCount > 1 ? ` (${a.affectedCount} models)` : ''}`,
        label: `Temporary pricing (${dayLabel(a.startsOn)} → ${dayLabel(a.endsOn)})`,
        before: 'Standard price',
        after: rule,
      };
    }
    case 'UPDATE_SETTING':
      return {
        kind: a.kind,
        car: 'App settings',
        label: a.label,
        before: String(a.from ?? 'Default'),
        after: String(a.to),
      };
    case 'CREATE_COUPON':
      return {
        kind: a.kind,
        car: `Coupon ${a.code}`,
        label: `${a.name} · ${a.scopeLabel} · ${a.exposureSummary}`,
        before: null,
        after: a.discountType === 'PERCENTAGE' ? `${a.discountValue}% off${a.maxDiscountPaise ? ` (cap ${formatRupees(a.maxDiscountPaise)})` : ''}` : `${formatRupees(a.discountValue)} off`,
      };
    case 'UPDATE_COUPON':
      return {
        kind: a.kind,
        car: `Coupon ${a.code}`,
        label: a.changesLabel,
        before: a.before,
        after: a.after,
      };
    case 'TOGGLE_COUPON':
      return {
        kind: a.kind,
        car: `Coupon ${a.code}`,
        label: 'Coupon status',
        before: a.fromStatus,
        after: a.toStatus,
      };
    case 'REVIEW_DOCUMENT':
      return {
        kind: a.kind,
        car: a.docLabel,
        label: 'Document review',
        before: a.fromStatus,
        after: a.decision === 'APPROVE' ? 'VERIFIED' : a.decision === 'REUPLOAD' ? `REUPLOAD (${a.reason || 'clearer photo'})` : `REJECTED (${a.reason || ''})`,
      };
    case 'APPROVE_BOOKING':
      return {
        kind: a.kind,
        car: `Booking ${a.reference}`,
        label: 'Approve booking',
        before: 'IN_REVIEW',
        after: 'APPROVED',
      };
    case 'REJECT_BOOKING':
      return {
        kind: a.kind,
        car: `Booking ${a.reference}`,
        label: 'Reject booking',
        before: 'IN_REVIEW / APPROVED',
        after: `REJECTED (${a.reason})`,
      };
    case 'APPROVE_REFUND':
      return {
        kind: a.kind,
        car: `Refund ${a.reference}`,
        label: 'Approve refund',
        before: 'PENDING',
        after: `APPROVED ${formatRupees(a.amountPaise)}`,
      };
    case 'REJECT_REFUND':
      return {
        kind: a.kind,
        car: `Refund ${a.reference}`,
        label: 'Reject refund',
        before: 'PENDING',
        after: `REJECTED (${a.note})`,
      };
    case 'VOID_SERVICE':
      return {
        kind: a.kind,
        car: a.car,
        label: 'Void service record',
        before: 'ACTIVE',
        after: `VOIDED (${a.reason})`,
      };
    case 'VOID_EXPENSE':
      return {
        kind: a.kind,
        car: a.car,
        label: 'Void expense record',
        before: 'ACTIVE',
        after: `VOIDED (${a.reason})`,
      };
  }
}

function showValue(c: FieldChange, v: FieldChange['from']): string {
  if (v === null || v === undefined || v === '') return 'Not set';
  if (c.show === 'money') return formatRupees(Number(v));
  if (c.show === 'bool') return v ? 'Yes' : 'No';
  if (c.show === 'list') return Array.isArray(v) && v.length ? v.join(', ') : 'None';
  return String(v);
}

/** Columns the assistant may change (whitelist: never built from model output). */
export const VEHICLE_FIELDS: Record<string, { column: string; label: string; show: FieldChange['show'] }> = {
  name: { column: 'name', label: 'Name', show: 'text' },
  brand: { column: 'brand', label: 'Brand', show: 'text' },
  category: { column: 'category', label: 'Category', show: 'text' },
  fuel: { column: 'fuel', label: 'Fuel', show: 'text' },
  transmission: { column: 'transmission', label: 'Transmission', show: 'text' },
  seats: { column: 'seats', label: 'Seats', show: 'number' },
  minPricePaise: { column: 'min_price_paise', label: 'Lowest allowed price', show: 'money' },
  maxPricePaise: { column: 'max_price_paise', label: 'Highest allowed price', show: 'money' },
  features: { column: 'features', label: 'Features', show: 'list' },
  description: { column: 'description', label: 'Description', show: 'text' },
  listed: { column: 'is_active', label: 'Shown on the website', show: 'bool' },
  featured: { column: 'is_featured', label: 'Featured on Home', show: 'bool' },
};
export const UNIT_FIELDS: Record<string, { column: string; label: string; show: FieldChange['show'] }> = {
  color: { column: 'color', label: 'Colour', show: 'text' },
  homeCity: { column: 'home_city', label: 'Home branch', show: 'text' },
  notes: { column: 'notes', label: 'Notes', show: 'text' },
};

const CRITICAL_ACTIONS = new Set<AssistantActionKind>([
  'SET_PRICE',
  'SET_DEPOSIT',
  'CORRECT_ODOMETER',
  'CREATE_TEMP_PRICING',
  'UPDATE_SETTING',
  'CREATE_COUPON',
  'UPDATE_COUPON',
  'TOGGLE_COUPON',
  'APPROVE_REFUND',
  'REJECT_REFUND',
]);
const HIGH_ACTIONS = new Set<AssistantActionKind>([
  'ADD_VEHICLE',
  'SET_STATUS',
  'SET_REGISTRATION',
  'UPDATE_VEHICLE_FIELDS',
  'APPROVE_BOOKING',
  'REJECT_BOOKING',
  'VOID_SERVICE',
  'VOID_EXPENSE',
]);

export function classifyProposalRisk(actions: PlannedAction[]): ProposalRiskTier {
  let rank = 0; // 0=LOW, 1=HIGH, 2=CRITICAL
  for (const a of actions) {
    if (CRITICAL_ACTIONS.has(a.kind)) return 'CRITICAL';
    if (HIGH_ACTIONS.has(a.kind)) rank = Math.max(rank, 1);
  }
  return rank === 1 ? 'HIGH' : 'LOW';
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function computePayloadHash(actions: PlannedAction[]): string {
  return crypto.createHash('sha256').update(canonicalJson(actions)).digest('hex');
}

export async function recordProposalEvent(
  db: Db,
  proposalId: string,
  actorId: string | null,
  eventType: ProposalEventType,
  meta: Record<string, unknown> = {},
): Promise<void> {
  await db.query(
    `INSERT INTO assistant_proposal_events (proposal_id, actor_id, event_type, meta) VALUES ($1, $2, $3, $4)`,
    [proposalId, actorId, eventType, JSON.stringify(meta)],
  );
}

function assertPermissionsForActions(auth: AuthContext, actions: PlannedAction[]): void {
  for (const a of actions) {
    if (a.kind === 'APPROVE_REFUND' || a.kind === 'REJECT_REFUND') {
      if (auth.role !== 'ADMIN') {
        throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can approve or reject refund requests (D-037).');
      }
      continue;
    }
    if (a.kind === 'VOID_SERVICE' || a.kind === 'VOID_EXPENSE') {
      if (auth.role !== 'ADMIN') {
        throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can void service or expense entries.');
      }
      continue;
    }
    if (a.kind === 'REVIEW_DOCUMENT') {
      if (!hasPermission(auth, 'documents:view')) {
        throw new AppError(403, 'FORBIDDEN', 'Reviewing customer documents requires documents:view permission.');
      }
      continue;
    }
    if (a.kind === 'APPROVE_BOOKING') {
      if (!hasPermission(auth, 'bookings:review') || !hasPermission(auth, 'documents:view')) {
        throw new AppError(403, 'FORBIDDEN', 'Approving bookings requires bookings:review and documents:view permissions.');
      }
      continue;
    }
    if (a.kind === 'REJECT_BOOKING') {
      if (!hasPermission(auth, 'bookings:review')) {
        throw new AppError(403, 'FORBIDDEN', 'Rejecting bookings requires bookings:review permission.');
      }
      continue;
    }
    if (a.kind === 'UPDATE_SETTING' || a.kind === 'CREATE_TEMP_PRICING' || a.kind === 'CREATE_COUPON' || a.kind === 'UPDATE_COUPON' || a.kind === 'TOGGLE_COUPON') {
      if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
        throw new AppError(403, 'FORBIDDEN', 'Changing app settings or pricing requires the pricing:manage permission.');
      }
      continue;
    }
    if (!hasPermission(auth, 'vehicles:manage')) {
      throw new AppError(403, 'FORBIDDEN', 'Changing cars needs the vehicles permission. Ask an admin.');
    }
  }
}

export async function saveProposal(db: Db, auth: AuthContext, message: string, actions: PlannedAction[]): Promise<AssistantProposal> {
  assertPermissionsForActions(auth, actions);
  const riskTier = classifyProposalRisk(actions);
  const requiresUiTap = riskTier !== 'LOW';
  const payloadHash = computePayloadHash(actions);

  // A new request replaces any earlier one still waiting.
  const replaced = await query<{ id: string }>(
    db,
    `UPDATE assistant_proposals SET decided_at = now(), outcome = 'CANCELLED' WHERE user_id = $1 AND decided_at IS NULL RETURNING id`,
    [auth.userId],
  );
  for (const r of replaced) {
    await recordProposalEvent(db, r.id, auth.userId, 'REJECTED', { reason: 'replaced_by_new_proposal' });
  }
  const row = await one<{ id: string; expires_at: Date }>(
    db,
    `INSERT INTO assistant_proposals (user_id, message, actions, expires_at, risk_tier, payload_hash, requires_ui_tap)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4), $5, $6, $7)
     RETURNING id, expires_at`,
    [auth.userId, message.slice(0, 500), JSON.stringify(actions), PROPOSAL_MINUTES, riskTier, payloadHash, requiresUiTap],
  );
  await recordProposalEvent(db, row!.id, auth.userId, 'CREATED', { riskTier, requiresUiTap, actionCount: actions.length });
  return {
    id: row!.id,
    actions: actions.map(describe),
    expiresAt: row!.expires_at.toISOString(),
    riskTier,
    payloadHash,
    requiresUiTap,
  };
}

export async function listProposals(
  db: Db,
  auth: AuthContext,
  opts: { status?: 'PENDING' | 'EXECUTED' | 'CANCELLED' | 'FAILED' | 'EXPIRED'; riskTier?: ProposalRiskTier; limit?: number } = {},
): Promise<AssistantProposalRecord[]> {
  const limit = Math.max(1, Math.min(opts.limit ?? 25, 100));
  const conds: string[] = ['user_id = $1'];
  const params: unknown[] = [auth.userId];
  if (opts.riskTier) {
    params.push(opts.riskTier);
    conds.push(`risk_tier = $${params.length}`);
  }
  if (opts.status === 'PENDING') {
    conds.push('decided_at IS NULL AND expires_at > now()');
  } else if (opts.status === 'EXPIRED') {
    conds.push(`((decided_at IS NULL AND expires_at <= now()) OR (outcome = 'FAILED' AND result->>'code' = 'EXPIRED'))`);
  } else if (opts.status) {
    params.push(opts.status);
    conds.push(`outcome = $${params.length}`);
  }
  params.push(limit);
  const rows = await query<{
    id: string;
    message: string;
    actions: PlannedAction[];
    created_at: Date;
    expires_at: Date;
    decided_at: Date | null;
    outcome: 'EXECUTED' | 'CANCELLED' | 'FAILED' | null;
    risk_tier: ProposalRiskTier;
    payload_hash: string | null;
    requires_ui_tap: boolean;
    approved_by: string | null;
    approved_at: Date | null;
    approval_channel: ProposalApprovalChannel | null;
    execution_error: string | null;
    result: { code?: string } | null;
  }>(
    db,
    `SELECT id, message, actions, created_at, expires_at, decided_at, outcome, risk_tier, payload_hash, requires_ui_tap,
            approved_by, approved_at, approval_channel, execution_error, result
       FROM assistant_proposals
      WHERE ${conds.join(' AND ')}
      ORDER BY created_at DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => ({
    id: r.id,
    message: r.message,
    actions: (Array.isArray(r.actions) ? r.actions : []).map(describe),
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at.toISOString(),
    decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
    outcome: r.outcome,
    status: r.outcome ?? (r.expires_at.getTime() <= Date.now() ? 'EXPIRED' : 'PENDING'),
    riskTier: r.risk_tier,
    payloadHash: r.payload_hash ?? undefined,
    requiresUiTap: r.requires_ui_tap,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at ? r.approved_at.toISOString() : null,
    approvalChannel: r.approval_channel,
    executionError: r.execution_error,
  }));
}

export async function getProposalById(db: Db, auth: AuthContext, id: string): Promise<AssistantProposalRecord> {
  const row = await one<{
    id: string;
    user_id: string;
    message: string;
    actions: PlannedAction[];
    created_at: Date;
    expires_at: Date;
    decided_at: Date | null;
    outcome: 'EXECUTED' | 'CANCELLED' | 'FAILED' | null;
    risk_tier: ProposalRiskTier;
    payload_hash: string | null;
    requires_ui_tap: boolean;
    approved_by: string | null;
    approved_at: Date | null;
    approval_channel: ProposalApprovalChannel | null;
    execution_error: string | null;
  }>(
    db,
    `SELECT id, user_id, message, actions, created_at, expires_at, decided_at, outcome, risk_tier, payload_hash, requires_ui_tap,
            approved_by, approved_at, approval_channel, execution_error
       FROM assistant_proposals
      WHERE id = $1`,
    [id],
  );
  if (!row || (row.user_id !== auth.userId && auth.role !== 'ADMIN')) {
    throw new AppError(404, 'NOT_FOUND', 'That request was not found.');
  }
  const eventRows = await query<{
    id: string;
    proposal_id: string;
    actor_id: string | null;
    event_type: ProposalEventType;
    meta: Record<string, unknown>;
    created_at: Date;
  }>(
    db,
    `SELECT id, proposal_id, actor_id, event_type, meta, created_at
       FROM assistant_proposal_events
      WHERE proposal_id = $1
      ORDER BY created_at ASC, id ASC`,
    [id],
  );
  const events: AssistantProposalEvent[] = eventRows.map((e) => ({
    id: Number(e.id),
    proposalId: e.proposal_id,
    actorId: e.actor_id,
    eventType: e.event_type,
    meta: e.meta ?? {},
    createdAt: e.created_at.toISOString(),
  }));
  return {
    id: row.id,
    message: row.message,
    actions: (Array.isArray(row.actions) ? row.actions : []).map(describe),
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    decidedAt: row.decided_at ? row.decided_at.toISOString() : null,
    outcome: row.outcome,
    status: row.outcome ?? (row.expires_at.getTime() <= Date.now() ? 'EXPIRED' : 'PENDING'),
    riskTier: row.risk_tier,
    payloadHash: row.payload_hash ?? undefined,
    requiresUiTap: row.requires_ui_tap,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
    approvalChannel: row.approval_channel,
    executionError: row.execution_error,
    events,
  };
}

export async function pendingProposal(db: Db, userId: string): Promise<{ id: string } | undefined> {
  await expireStaleProposals(db);
  return one<{ id: string }>(db, `SELECT id FROM assistant_proposals WHERE user_id = $1 AND decided_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [userId]);
}

export async function cancelProposal(db: Db, auth: AuthContext, id: string, correctionText?: string | null): Promise<boolean> {
  const row = await one<{ id: string; message: string; actions: PlannedAction[] }>(
    db,
    `UPDATE assistant_proposals SET decided_at = now(), outcome = 'CANCELLED' WHERE id = $1 AND user_id = $2 AND decided_at IS NULL RETURNING id, message, actions`,
    [id, auth.userId],
  );
  if (!row) return false;
  await recordProposalEvent(db, row.id, auth.userId, 'REJECTED', { hasCorrection: Boolean(correctionText) });
  await recordProposalFeedback(db, {
    proposalId: row.id,
    adminId: auth.userId,
    utterance: row.message,
    actions: Array.isArray(row.actions) ? row.actions : [],
    outcome: 'rejected',
    correctionText: correctionText ?? null,
  });
  return true;
}

// ---------------------------------------------------------------- applying

const changed = (what: string) => new AppError(409, 'CHANGED_SINCE', `${what} changed after the assistant read it. Nothing was applied; please ask again.`);

/** Applies a confirmed proposal: all changes in one transaction, or none, with post-write verification. */
export async function executeProposalDetailed(
  auth: AuthContext,
  id: string,
  ip: string,
  opts: { approvalChannel?: ProposalApprovalChannel } = {},
): Promise<{ actions: AssistantProposalAction[]; verified: boolean; operationId: string }> {
  const approvalChannel: ProposalApprovalChannel = opts.approvalChannel ?? 'ui_tap';
  try {
    return await tx(async (db) => {
      const p = await one<{
        actions: PlannedAction[];
        expires_at: Date;
        decided_at: Date | null;
        user_id: string;
        message: string;
        risk_tier: ProposalRiskTier;
        payload_hash: string | null;
        requires_ui_tap: boolean;
      }>(
        db,
        `SELECT actions, expires_at, decided_at, user_id, message, risk_tier, payload_hash, requires_ui_tap
           FROM assistant_proposals WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!p || p.user_id !== auth.userId) throw new AppError(404, 'NOT_FOUND', 'That request was not found.');
      if (p.decided_at) throw new AppError(409, 'ALREADY_DECIDED', 'That request was already confirmed or cancelled.');
      if (p.expires_at.getTime() < Date.now()) {
        throw new AppError(410, 'EXPIRED', 'That request expired. Please ask again.');
      }
      assertPermissionsForActions(auth, p.actions);
      if (p.payload_hash) {
        const currentHash = computePayloadHash(p.actions);
        if (currentHash !== p.payload_hash) {
          throw new AppError(409, 'PAYLOAD_HASH_MISMATCH', 'This proposal payload failed integrity verification and was blocked. Please ask again.');
        }
      }
      if (p.requires_ui_tap && approvalChannel !== 'ui_tap') {
        throw new AppError(
          403,
          'UI_CONFIRMATION_REQUIRED',
          `This ${p.risk_tier} risk change requires tapping the Confirm button in the screen preview. Nothing was changed.`,
        );
      }
      const actor = { userId: auth.userId, role: auth.role };
      const via = { via: 'assistant', proposalId: id, riskTier: p.risk_tier, approvalChannel };
      let operationId: string = crypto.randomUUID();
      const refundActions: Extract<PlannedAction, { kind: 'APPROVE_REFUND' | 'REJECT_REFUND' }>[] = [];
      for (const a of p.actions) {
        switch (a.kind) {
          case 'SET_PRICE':
          case 'SET_DEPOSIT': {
            const col = a.kind === 'SET_PRICE' ? 'base_price_paise' : 'security_deposit_paise';
            const r = await one(db, `UPDATE vehicles SET ${col} = $2, version = version + 1, updated_at = now() WHERE id = $1 AND ${col} = $3 RETURNING id`, [a.vehicleId, a.toPaise, a.fromPaise]);
            if (!r) throw changed(`${a.car}'s ${a.kind === 'SET_PRICE' ? 'price' : 'deposit'}`);
            await recordFieldChanges(db, [{
              operationId, entityType: 'vehicle', entityId: a.vehicleId, vehicleId: a.vehicleId, unitId: null,
              fieldKey: a.kind === 'SET_PRICE' ? 'basePricePaise' : 'securityDepositPaise',
              fieldLabel: a.kind === 'SET_PRICE' ? 'Daily rental price' : 'Security deposit',
              oldValue: a.fromPaise, newValue: a.toPaise, source: 'ASSISTANT', adminId: auth.userId, originalCommand: p.message, verified: true,
            }]);
            await audit(db, { actor, action: 'vehicle.updated', entityType: 'vehicle', entityId: a.vehicleId, before: { [col]: a.fromPaise }, after: { [col]: a.toPaise, ...via }, ip });
            break;
          }
          case 'SET_SERVICE_INTERVAL': {
            const r = await one(db, `UPDATE vehicle_units SET service_interval_km = $2, updated_at = now() WHERE id = $1 AND service_interval_km = $3 RETURNING id`, [a.unitId, a.toKm, a.fromKm]);
            if (!r) throw changed(`${a.car}'s service interval`);
            await audit(db, { actor, action: 'unit.updated', entityType: 'unit', entityId: a.unitId, before: { service_interval_km: a.fromKm }, after: { serviceIntervalKm: a.toKm, ...via }, ip });
            break;
          }
          case 'RECORD_SERVICE': {
            const unit = await one<{ odometer_km: number }>(db, 'SELECT odometer_km FROM vehicle_units WHERE id = $1 FOR UPDATE', [a.unitId]);
            const s = await one<{ id: string }>(db, `INSERT INTO unit_services (unit_id, service_type, odometer_km, serviced_on, cost_paise, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [
              a.unitId,
              a.serviceType,
              a.odometerKm,
              a.servicedOn,
              a.costPaise,
              'Recorded by the assistant',
              auth.userId,
            ]);
            await logReading(db, { unitId: a.unitId, serviceId: s!.id, kind: 'SERVICE', km: a.odometerKm, previousKm: unit!.odometer_km, by: auth.userId });
            if (a.odometerKm > unit!.odometer_km) await db.query('UPDATE vehicle_units SET odometer_km = $2, updated_at = now() WHERE id = $1', [a.unitId, a.odometerKm]);
            await refreshServiceDue(db, a.unitId);
            await audit(db, { actor, action: 'unit.serviced', entityType: 'unit', entityId: a.unitId, after: { serviceId: s!.id, serviceType: a.serviceType, odometerKm: a.odometerKm, costPaise: a.costPaise, ...via }, ip });
            break;
          }
          case 'ADD_EXPENSE': {
            const e = await one<{ id: string }>(db, `INSERT INTO vehicle_expenses (unit_id, category, amount_paise, spent_on, description, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [
              a.unitId,
              a.category,
              a.amountPaise,
              a.spentOn,
              'Added by the assistant',
              auth.userId,
            ]);
            await audit(db, { actor, action: 'unit.expense_added', entityType: 'unit', entityId: a.unitId, after: { expenseId: e!.id, category: a.category, amountPaise: a.amountPaise, ...via }, ip });
            break;
          }
          case 'START_MAINTENANCE': {
            await db.query('SAVEPOINT block');
            try {
              const b = await one<{ id: string }>(
                db,
                `INSERT INTO allocations (unit_id, kind, status, period, note, created_by) VALUES ($1, 'MAINTENANCE', 'CONFIRMED', tstzrange(now(), (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'), '[)'), $3, $4) RETURNING id`,
                [a.unitId, a.untilDay, a.note, auth.userId],
              );
              await db.query('RELEASE SAVEPOINT block');
              await audit(db, { actor, action: 'allocation.maintenance_created', entityType: 'unit', entityId: a.unitId, after: { allocationId: b!.id, until: a.untilDay, ...via }, ip });
            } catch (err) {
              if (pgCode(err) === PG_EXCLUSION_VIOLATION) throw new AppError(409, 'NOT_AVAILABLE', `${a.car} has bookings in that period, so it cannot go into maintenance. Nothing was applied.`);
              throw err;
            }
            break;
          }
          case 'END_MAINTENANCE': {
            await db.query(`UPDATE allocations SET status = 'RELEASED', updated_at = now() WHERE id = ANY($1) AND kind = 'MAINTENANCE'`, [a.allocationIds]);
            await audit(db, { actor, action: 'allocation.maintenance_released', entityType: 'unit', entityId: a.unitId, after: { allocationIds: a.allocationIds, ...via }, ip });
            break;
          }
          case 'SET_STATUS': {
            if (a.to === 'RETIRED') {
              const live = await one(db, `SELECT 1 FROM bookings WHERE unit_id = $1 AND status IN ('IN_REVIEW', 'APPROVED', 'CONFIRMED', 'ON_RENT') LIMIT 1`, [a.unitId]);
              if (live) throw new AppError(409, 'UNIT_IN_USE', `${a.car} has open bookings, so it cannot be made inactive. Nothing was applied.`);
            }
            const r = await one(db, `UPDATE vehicle_units SET status = $2, updated_at = now() WHERE id = $1 AND status = $3 RETURNING id`, [a.unitId, a.to, a.from]);
            if (!r) throw changed(`${a.car}'s status`);
            await audit(db, { actor, action: 'unit.updated', entityType: 'unit', entityId: a.unitId, before: { status: a.from }, after: { status: a.to, ...via }, ip });
            break;
          }
          case 'SET_REGISTRATION': {
            try {
              await db.query('SAVEPOINT reg');
              await db.query(`UPDATE vehicle_units SET registration_number = $2, updated_at = now() WHERE id = $1`, [a.unitId, a.to]);
              await db.query('RELEASE SAVEPOINT reg');
            } catch (err) {
              if (pgCode(err) === PG_UNIQUE_VIOLATION) throw new AppError(409, 'REGISTRATION_IN_USE', `Another car already has ${a.to}. Nothing was applied.`);
              throw err;
            }
            await audit(db, { actor, action: 'unit.updated', entityType: 'unit', entityId: a.unitId, before: { registration_number: a.from }, after: { registrationNumber: a.to, ...via }, ip });
            break;
          }
          case 'ADD_VEHICLE': {
            const v = a.vehicle;
            if (await one(db, 'SELECT 1 FROM vehicles WHERE id = $1', [a.vehicleId])) throw new AppError(409, 'VEHICLE_EXISTS', `A car model with the id ${a.vehicleId} already exists. Nothing was applied.`);
            await db.query(
              `INSERT INTO vehicles (id, name, brand, category, fuel, transmission, seats, base_price_paise, min_price_paise, max_price_paise, security_deposit_paise, features, description, is_active, is_featured)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,false)`,
              [a.vehicleId, v.name, v.brand, v.category, v.fuel, v.transmission, v.seats, v.basePricePaise, v.minPricePaise, v.maxPricePaise, v.securityDepositPaise, v.features, v.description, v.isActive],
            );
            try {
              await db.query('SAVEPOINT unit');
              await db.query('INSERT INTO vehicle_units (vehicle_id, registration_number, home_city) VALUES ($1, $2, $3)', [a.vehicleId, a.registration, a.homeCity]);
              await db.query('RELEASE SAVEPOINT unit');
            } catch (err) {
              if (pgCode(err) === PG_UNIQUE_VIOLATION) throw new AppError(409, 'REGISTRATION_IN_USE', `Another car already has ${a.registration}. Nothing was applied.`);
              throw err;
            }
            await audit(db, { actor, action: 'vehicle.created', entityType: 'vehicle', entityId: a.vehicleId, after: { ...v, registration: a.registration, homeCity: a.homeCity, ...via }, ip });
            break;
          }
          case 'ADD_UNIT': {
            let u: { id: string } | undefined;
            try {
              await db.query('SAVEPOINT unit');
              u = await one<{ id: string }>(db, 'INSERT INTO vehicle_units (vehicle_id, registration_number, color, home_city) VALUES ($1, $2, $3, $4) RETURNING id', [a.vehicleId, a.registration, a.color, a.homeCity]);
              await db.query('RELEASE SAVEPOINT unit');
            } catch (err) {
              if (pgCode(err) === PG_UNIQUE_VIOLATION) throw new AppError(409, 'REGISTRATION_IN_USE', `Another car already has ${a.registration}. Nothing was applied.`);
              throw err;
            }
            await audit(db, { actor, action: 'unit.created', entityType: 'vehicle', entityId: a.vehicleId, after: { unitId: u!.id, registration: a.registration, color: a.color, homeCity: a.homeCity, ...via }, ip });
            break;
          }
          case 'UPDATE_VEHICLE':
          case 'UPDATE_UNIT': {
            const table = a.kind === 'UPDATE_VEHICLE' ? 'vehicles' : 'vehicle_units';
            const allowed = new Set(Object.values(a.kind === 'UPDATE_VEHICLE' ? VEHICLE_FIELDS : UNIT_FIELDS).map((f) => f.column));
            const key = a.kind === 'UPDATE_VEHICLE' ? a.vehicleId : a.unitId;
            const row = await one<Record<string, unknown>>(db, `SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [key]);
            if (!row) throw new AppError(404, 'NOT_FOUND', `${a.car} was not found. Nothing was applied.`);
            const sets: string[] = [];
            const params: unknown[] = [key];
            for (const c of a.changes) {
              if (!allowed.has(c.column)) throw new AppError(400, 'NOT_ALLOWED', 'That field cannot be changed by the assistant.');
              if (JSON.stringify(row[c.column] ?? null) !== JSON.stringify(c.from ?? null)) throw changed(`${a.car}'s ${c.label.toLowerCase()}`);
              params.push(c.to);
              sets.push(`${c.column} = $${params.length}`);
            }
            if (a.kind === 'UPDATE_VEHICLE') {
              // The price must stay inside a changed range (same rule as the price screen).
              const min = a.changes.find((c) => c.column === 'min_price_paise')?.to ?? row.min_price_paise;
              const max = a.changes.find((c) => c.column === 'max_price_paise')?.to ?? row.max_price_paise;
              const price = Number(row.base_price_paise);
              if ((min !== null && price < Number(min)) || (max !== null && price > Number(max))) {
                throw new AppError(409, 'PRICE_OUTSIDE_RANGE', `${a.car}'s current price ${formatRupees(price)} would fall outside the new range. Change the price too. Nothing was applied.`);
              }
            }
            await db.query(`UPDATE ${table} SET ${sets.join(', ')}, version = version + 1, updated_at = now() WHERE id = $1`, params);
            await audit(db, {
              actor,
              action: a.kind === 'UPDATE_VEHICLE' ? 'vehicle.updated' : 'unit.updated',
              entityType: a.kind === 'UPDATE_VEHICLE' ? 'vehicle' : 'unit',
              entityId: key,
              before: Object.fromEntries(a.changes.map((c) => [c.column, c.from])),
              after: { ...Object.fromEntries(a.changes.map((c) => [c.column, c.to])), ...via },
              ip,
            });
            break;
          }
          case 'UPDATE_VEHICLE_FIELDS': {
            const res = await updateVehicleFields(db, auth, {
              unitId: a.unitId,
              vehicleId: a.vehicleId,
              updates: a.updates,
              reason: a.reason,
              expectedVersion: a.expectedVersion,
              expectedVehicleVersion: a.expectedVehicleVersion,
              isCorrection: a.isCorrection,
              source: a.isCorrection ? 'CORRECTION' : 'ASSISTANT',
              originalCommand: a.originalCommand ?? p.message,
              ip,
            });
            operationId = res.operationId;
            break;
          }
          case 'CORRECT_ODOMETER': {
            const res = await updateVehicleFields(db, auth, {
              unitId: a.unitId,
              vehicleId: a.vehicleId,
              updates: { odometerKm: a.toKm },
              reason: a.reason,
              expectedVersion: a.expectedVersion,
              isCorrection: true,
              source: 'CORRECTION',
              originalCommand: a.originalCommand ?? p.message,
              ip,
            });
            operationId = res.operationId;
            break;
          }
          case 'CREATE_TEMP_PRICING': {
            if (!hasPermission(auth, 'pricing:manage')) {
              throw new AppError(403, 'FORBIDDEN', 'Temporary pricing rules require the pricing:manage permission.');
            }
            const ev = await one<{ id: string }>(
              db,
              `INSERT INTO pricing_events (name, starts_on, ends_on, multiplier_bp, city_code, vehicle_id, category, override_price_paise, is_active, created_by, reason)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10) RETURNING id`,
              [a.name.slice(0, 60), a.startsOn, a.endsOn, a.multiplierBp, a.cityCode, a.vehicleId, a.category, a.overridePricePaise, auth.userId, a.reason?.slice(0, 300) ?? null],
            );
            // Post-write read-back verification
            const check = await one<{ id: string; starts_on: string; ends_on: string }>(
              db,
              `SELECT id, starts_on::text AS starts_on, ends_on::text AS ends_on FROM pricing_events WHERE id = $1`,
              [ev!.id],
            );
            if (!check || check.starts_on !== a.startsOn || check.ends_on !== a.endsOn) {
              throw new AppError(500, 'VERIFICATION_FAILED', 'Temporary pricing rule could not be verified after saving.');
            }
            await audit(db, {
              actor,
              action: 'pricing_event.created',
              entityType: 'pricing_event',
              entityId: ev!.id,
              after: { ...a, ...via, verified: true },
              ip,
            });
            break;
          }
          case 'UPDATE_SETTING': {
            if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
              throw new AppError(403, 'FORBIDDEN', 'Changing system settings requires pricing:manage permission or Admin role.');
            }
            const current = await getSettings();
            const parts = a.settingPath.split('.');
            const draft: Record<string, unknown> = structuredClone(current) as unknown as Record<string, unknown>;
            if (parts.length === 1) {
              draft[parts[0]!] = a.to;
            } else if (parts.length === 2 && (parts[0] === 'alerts' || parts[0] === 'pricing')) {
              const group = { ...((draft[parts[0]] as Record<string, unknown>) ?? {}) };
              group[parts[1]!] = a.to;
              draft[parts[0]] = group;
            } else {
              throw new AppError(400, 'INVALID_SETTING', `Setting "${a.settingPath}" cannot be changed via assistant.`);
            }
            const validated = settingsSchema.parse(draft);
            const topKey = parts[0]!;
            const nextVal = (validated as Record<string, unknown>)[topKey];
            await db.query(
              `INSERT INTO settings (key, value, updated_by, updated_at)
               VALUES ($1, $2, $3, now())
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
              [topKey, JSON.stringify(nextVal), auth.userId],
            );
            // Post-write read-back verification
            const savedRow = await one<{ value: unknown }>(db, `SELECT value FROM settings WHERE key = $1`, [topKey]);
            const savedVal = parts.length === 2 ? (savedRow?.value as Record<string, unknown> | undefined)?.[parts[1]!] : savedRow?.value;
            if (JSON.stringify(savedVal) !== JSON.stringify(a.to)) {
              throw new AppError(500, 'VERIFICATION_FAILED', `Setting ${a.label} could not be verified after saving.`);
            }
            clearSettingsCache();
            await audit(db, {
              actor,
              action: 'settings.updated',
              entityType: 'settings',
              entityId: a.settingPath,
              before: { [a.settingPath]: a.from },
              after: { [a.settingPath]: a.to, ...via, verified: true },
              ip,
            });
            break;
          }
          case 'CREATE_COUPON': {
            if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
              throw new AppError(403, 'FORBIDDEN', 'Creating coupons requires pricing:manage permission or Admin role.');
            }
            const parsed = couponBodySchema.parse({
              code: a.code,
              name: a.name,
              discountType: a.discountType,
              discountValue: a.discountValue,
              maxDiscountPaise: a.maxDiscountPaise,
              minBookingPaise: a.minBookingPaise,
              scope: a.scope,
              applicableVehicleIds: a.applicableVehicleIds,
              applicableCategories: a.applicableCategories,
              applicableCities: a.applicableCities,
              startsAt: a.startsAt,
              expiresAt: a.expiresAt,
              unlimitedUses: a.unlimitedUses,
              maxTotalRedemptions: a.maxTotalRedemptions,
              maxUsesPerCustomer: a.maxUsesPerCustomer,
              status: 'ACTIVE',
            });
            const created = await createCoupon(db, auth, parsed, ip);
            if (created.status !== 'ACTIVE') {
              throw new AppError(500, 'VERIFICATION_FAILED', `Coupon ${created.code} could not be verified as ACTIVE.`);
            }
            break;
          }
          case 'UPDATE_COUPON': {
            if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
              throw new AppError(403, 'FORBIDDEN', 'Updating coupons requires pricing:manage permission or Admin role.');
            }
            await updateCoupon(db, auth, a.couponId, a.patch as never, ip);
            break;
          }
          case 'TOGGLE_COUPON': {
            if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
              throw new AppError(403, 'FORBIDDEN', 'Changing coupon status requires pricing:manage permission or Admin role.');
            }
            const updated = await updateCoupon(db, auth, a.couponId, { status: a.toStatus }, ip);
            if (updated.status !== a.toStatus) {
              throw new AppError(500, 'VERIFICATION_FAILED', `Coupon ${updated.code} status could not be verified.`);
            }
            break;
          }
          case 'REVIEW_DOCUMENT': {
            if (!hasPermission(auth, 'documents:view')) {
              throw new AppError(403, 'FORBIDDEN', 'Reviewing documents requires documents:view permission.');
            }
            const doc = await one<{ id: string; user_id: string; type: string; status: string }>(
              db,
              `SELECT id, user_id, type, status FROM documents WHERE id = $1 AND status IN ('PENDING', 'VERIFIED', 'REJECTED') FOR UPDATE`,
              [a.documentId],
            );
            if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.');
            if (a.decision === 'REJECT' && (!a.reason || a.reason.trim().length < 3)) {
              throw new AppError(400, 'REASON_REQUIRED', 'Enter a rejection reason for the customer.');
            }
            const nextStatus = a.decision === 'APPROVE' ? 'VERIFIED' : 'REJECTED';
            const nextReason =
              a.decision === 'APPROVE'
                ? null
                : a.decision === 'REUPLOAD'
                  ? `REUPLOAD_REQUIRED: ${a.reason?.trim() || 'Please upload a clearer photo of this document.'}`
                  : a.reason!.trim();
            await db.query(
              `UPDATE documents SET status = $2, rejection_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1`,
              [a.documentId, nextStatus, nextReason, auth.userId],
            );
            const act = a.decision === 'APPROVE' ? 'document.approved' : a.decision === 'REUPLOAD' ? 'document.reupload_requested' : 'document.rejected';
            await audit(db, { actor, action: act, entityType: 'document', entityId: a.documentId, before: { status: doc.status }, after: { status: nextStatus, reason: nextReason, customer: doc.user_id, type: doc.type, ...via }, ip });
            break;
          }
          case 'APPROVE_BOOKING': {
            if (!hasPermission(auth, 'bookings:review') || !hasPermission(auth, 'documents:view')) {
              throw new AppError(403, 'FORBIDDEN', 'Approving bookings requires bookings:review and documents:view permissions.');
            }
            const b = await lockBooking(db, a.bookingId);
            if (!b) throw new AppError(404, 'NOT_FOUND', 'Booking not found.');
            if (b.status !== 'IN_REVIEW') throw new AppError(409, 'INVALID_STATUS', 'Only bookings waiting for review can be approved.');
            if (!b.review_expires_at || b.review_expires_at.getTime() <= Date.now()) {
              throw new AppError(409, 'REVIEW_EXPIRED', 'The review window for this request has passed.');
            }
            const settings = await getSettings();
            await db.query(`UPDATE documents SET status = 'VERIFIED', reviewed_by = $2, reviewed_at = now() WHERE user_id = $1 AND status = 'PENDING'`, [b.user_id, auth.userId]);
            const now = Date.now();
            const paymentExpiresAt = new Date(Math.max(now + 15 * 60_000, Math.min(now + settings.paymentWindowMinutes * 60_000, b.pickup_at.getTime())));
            const updated = await transition(db, b, 'APPROVED', actor, a.note ?? 'Documents verified (via assistant).', { reviewed_by: auth.userId, reviewed_at: new Date(), payment_expires_at: paymentExpiresAt }, ip);
            emitRealtime('booking:updated', { bookingId: updated.id, reference: updated.reference, status: updated.status, cityCode: updated.pickup_city, vehicleId: updated.vehicle_id, unitId: updated.unit_id }, { userId: updated.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
            await notify(updated.user_id, {
              type: 'BOOKING_APPROVED',
              title: 'Approved: complete your payment',
              body: `${updated.reference} is approved. Pay ${formatRupees(updated.total_paise)} to confirm.`,
              link: `/booking/${updated.id}`,
            });
            break;
          }
          case 'REJECT_BOOKING': {
            if (!hasPermission(auth, 'bookings:review')) {
              throw new AppError(403, 'FORBIDDEN', 'Rejecting bookings requires bookings:review permission.');
            }
            const b = await lockBooking(db, a.bookingId);
            if (!b) throw new AppError(404, 'NOT_FOUND', 'Booking not found.');
            if (b.status !== 'IN_REVIEW' && b.status !== 'APPROVED') {
              throw new AppError(409, 'INVALID_STATUS', 'Only unpaid bookings can be rejected.');
            }
            const updated = await transition(db, b, 'REJECTED', actor, a.reason, { rejection_reason: a.reason, reviewed_by: auth.userId, reviewed_at: new Date() }, ip);
            emitRealtime('booking:updated', { bookingId: updated.id, reference: updated.reference, status: updated.status, cityCode: updated.pickup_city, vehicleId: updated.vehicle_id, unitId: updated.unit_id }, { userId: updated.user_id, rooms: ['staff:bookings', 'staff:fleet', 'staff:admin'] });
            break;
          }
          case 'VOID_SERVICE': {
            if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can void a service entry.');
            const s = await one<{ unit_id: string; voided_at: Date | null }>(db, 'SELECT unit_id, voided_at FROM unit_services WHERE id = $1 FOR UPDATE', [a.serviceId]);
            if (!s) throw new AppError(404, 'NOT_FOUND', 'Service entry not found.');
            if (s.voided_at) throw new AppError(409, 'ALREADY_VOIDED', 'This service entry is already voided.');
            await db.query('UPDATE unit_services SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1', [a.serviceId, auth.userId, a.reason]);
            await refreshServiceDue(db, s.unit_id);
            await audit(db, { actor, action: 'unit.service_voided', entityType: 'unit', entityId: s.unit_id, after: { serviceId: a.serviceId, reason: a.reason, ...via }, ip });
            break;
          }
          case 'VOID_EXPENSE': {
            if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can void an expense entry.');
            const e = await one<{ unit_id: string; voided_at: Date | null }>(db, 'SELECT unit_id, voided_at FROM vehicle_expenses WHERE id = $1 FOR UPDATE', [a.expenseId]);
            if (!e) throw new AppError(404, 'NOT_FOUND', 'Expense entry not found.');
            if (e.voided_at) throw new AppError(409, 'ALREADY_VOIDED', 'This expense entry is already voided.');
            await db.query('UPDATE vehicle_expenses SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1', [a.expenseId, auth.userId, a.reason]);
            await audit(db, { actor, action: 'unit.expense_voided', entityType: 'unit', entityId: e.unit_id, after: { expenseId: a.expenseId, reason: a.reason, ...via }, ip });
            break;
          }
          case 'APPROVE_REFUND':
          case 'REJECT_REFUND': {
            if (auth.role !== 'ADMIN') {
              throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can approve or reject refund requests (D-037).');
            }
            refundActions.push(a);
            break;
          }
        }
      }
      for (const ra of refundActions) {
        if (ra.kind === 'APPROVE_REFUND') {
          await approveRefund(auth, ra.refundRequestId, ra.amountPaise, ra.note ?? null, ip);
        } else {
          await rejectRefund(auth, ra.refundRequestId, ra.note, ip);
        }
      }
      await db.query(
        `UPDATE assistant_proposals
            SET decided_at = now(), outcome = 'EXECUTED', result = $2,
                approved_by = $3, approved_at = now(), approval_channel = $4, execution_error = NULL
          WHERE id = $1`,
        [id, JSON.stringify({ verified: true, operationId }), auth.userId, approvalChannel],
      );
      await recordProposalEvent(db, id, auth.userId, 'CONFIRMED', {
        operationId,
        approvalChannel,
        riskTier: p.risk_tier,
      });
      await recordProposalFeedback(db, {
        proposalId: id,
        adminId: auth.userId,
        utterance: p.message,
        actions: Array.isArray(p.actions) ? p.actions : [],
        outcome: 'confirmed',
      });
      await db.query(
        `INSERT INTO assistant_operations (id, user_id, proposal_id, status, risk_level, summary, results)
         VALUES ($1, $2, $3, 'EXECUTED', $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [operationId, auth.userId, id, p.risk_tier, `${p.actions.length} confirmed action(s)`, JSON.stringify(p.actions.map(describe))],
      );
      return { actions: p.actions.map(describe), verified: true, operationId };
    });
  } catch (err) {
    // Record the failure / expiry (outside the rolled-back transaction) so the same request cannot be retried by accident.
    if (err instanceof AppError && !['NOT_FOUND', 'ALREADY_DECIDED', 'FORBIDDEN', 'UI_CONFIRMATION_REQUIRED'].includes(err.code)) {
      const { pool } = await import('../../db/pool.ts');
      const expiredRow = await one<{ id: string; user_id: string; message: string; actions: PlannedAction[] }>(
        pool,
        `UPDATE assistant_proposals
            SET decided_at = now(), outcome = 'FAILED', execution_error = $3, result = $2
          WHERE id = $1 AND decided_at IS NULL
          RETURNING id, user_id, message, actions`,
        [id, JSON.stringify({ code: err.code, message: err.message }), err.message],
      );
      if (expiredRow) {
        const eventType: ProposalEventType =
          err.code === 'EXPIRED' ? 'EXPIRED' : err.code === 'CHANGED_SINCE' ? 'STALE_ABORTED' : 'FAILED';
        await recordProposalEvent(pool, expiredRow.id, auth.userId, eventType, { code: err.code });
      }
      if (err.code === 'EXPIRED' && expiredRow) {
        await recordProposalFeedback(pool, {
          proposalId: expiredRow.id,
          adminId: expiredRow.user_id,
          utterance: expiredRow.message,
          actions: Array.isArray(expiredRow.actions) ? expiredRow.actions : [],
          outcome: 'expired',
        });
      }
    }
    throw err;
  }
}

export async function executeProposal(auth: AuthContext, id: string, ip: string): Promise<AssistantProposalAction[]> {
  return (await executeProposalDetailed(auth, id, ip)).actions;
}
