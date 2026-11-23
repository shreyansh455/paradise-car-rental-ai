import { one, pgCode, PG_EXCLUSION_VIOLATION, PG_UNIQUE_VIOLATION, query, tx, type Db } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { formatRupees, istDate } from '../../lib/format.ts';
import { hasPermission, type AuthContext } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { logReading, refreshServiceDue } from './fleet-ops.ts';
import type { AssistantActionKind, AssistantProposal, AssistantProposalAction, ExpenseCategory, ServiceType } from '../../../../shared/api-types.ts';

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
  | { kind: 'UPDATE_UNIT'; unitId: string; car: string; changes: FieldChange[] };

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
  inc: ['zyada', 'jyada', 'jada', 'jaada', 'badha', 'badhao', 'badhado', 'badhaa', 'increase', 'raise', 'hike', 'more', 'mehnga', 'mehenga', 'ज़्यादा', 'ज्यादा', 'बढ़ा', 'बढ़ाओ', 'बढ़ा दो', 'महंगा'],
  doIt: ['kar', 'karo', 'kardo', 'karde', 'kariye', 'set', 'make', 'change', 'update', 'badal', 'badlo', 'rakho', 'rakh', 'daal', 'daalo', 'dal', 'add', 'record', 'mark', 'put', 'karna', 'chahiye', 'करो', 'कर', 'दो', 'डालो', 'रखो', 'बदलो', 'जोड़ो'],
  question: [/\?/, 'kya', 'what', 'how', 'kitna', 'kitni', 'kaun', 'kaunsi', 'which', 'show', 'batao', 'dikhao', 'क्या', 'कितना', 'बताओ', 'दिखाओ'],
  price: ['price', 'prices', 'rate', 'rates', 'kiraya', 'kiraaya', 'daam', 'dam', 'rent', 'fare', 'charge', 'tariff', 'prize', 'किराया', 'दाम', 'कीमत', 'प्राइस', 'रेट', 'भाड़ा'],
  deposit: ['deposit', 'security', 'jama', 'डिपॉज़िट', 'डिपॉजिट', 'जमा'],
  service: ['service', 'servicing', 'सर्विस', 'सर्विसिंग'],
  serviceDone: ['hui', 'hua', 'ho', 'gayi', 'gai', 'done', 'kiya', 'ki', 'karwai', 'karayi', 'record', 'completed', 'हुई', 'हुआ', 'हो', 'गई', 'की'],
  interval: ['har', 'every', 'interval', 'हर'],
  maintenance: ['maintenance', 'workshop', 'garage', 'मेंटेनेंस', 'वर्कशॉप', 'गैराज'],
  available: ['available', 'wapas', 'vapas', 'back', 'release', 'khatam', 'nikalo', 'hatao', 'उपलब्ध', 'वापस', 'खत्म'],
  inactive: ['inactive', 'deactivate', 'retire', 'band', 'बंद'],
  active: ['active', 'activate', 'chalu', 'shuru', 'चालू'],
  registration: ['number', 'registration', 'reg', 'नंबर', 'रजिस्ट्रेशन'],
};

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
  const wantsChange = has(t, W.dec) || has(t, W.inc) || has(t, W.doIt);
  if (!wantsChange || (has(t, W.question) && !has(t, W.dec) && !has(t, W.inc))) return { kind: 'none' };

  const cars = await query<CarRef & { base_price_paise: number; security_deposit_paise: number; min_price_paise: number | null; max_price_paise: number | null; odometer_km: number; service_interval_km: number }>(
    db,
    `SELECT u.id AS "unitId", v.id AS "vehicleId", v.name, u.registration_number AS "registrationNumber", u.status, v.base_price_paise, v.security_deposit_paise,
            v.min_price_paise, v.max_price_paise, u.odometer_km, u.service_interval_km
       FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id ORDER BY v.sort_order, u.created_at`,
  );
  const today = istDate(new Date());
  const actions: PlannedAction[] = [];
  let lastCars: typeof cars = [];

  for (const part of splitParts(t)) {
    let found = carsIn(part, cars, contextUnitId) as typeof cars;
    if (!found.length && lastCars.length) found = lastCars; // "Thar ka price 200 kam karo aur deposit 5000 kar do"
    const nums = numbersIn(part);
    const money = nums.filter((n) => n.unit === 'money');
    const pct = nums.find((n) => n.unit === 'percent');
    const kmN = nums.find((n) => n.unit === 'km');
    const days = nums.find((n) => n.unit === 'days');
    const dec = has(part, W.dec);
    const inc = has(part, W.inc);

    // What kind of change is this part?
    const reg = /\b([a-z]{2})\s?(\d{1,2})\s?([a-z]{0,3})\s?(\d{1,4})\b/i.exec(part);
    let kind: AssistantActionKind | null = null;
    if (reg && has(part, W.registration)) kind = 'SET_REGISTRATION';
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
        if (odo <= 0) return { kind: 'clarify', reply: L(lang, { en: `At what odometer reading? For example "${car.name.split(' (')[0]} ki service 18700 km par hui, 4500 rupaye".`, hi: 'मीटर रीडिंग कितनी थी? जैसे "18700 km पर सर्विस हुई, 4500 रुपये"।', hinglish: 'Meter reading kitni thi? Jaise "18700 km par service hui, 4500 rupaye".' }) };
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
        const to = `${reg![1]} ${reg![2]}${reg![3] ? ` ${reg![3]}` : ''} ${reg![4]}`.toUpperCase().replace(/\s+/g, ' ');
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

export async function saveProposal(db: Db, auth: AuthContext, message: string, actions: PlannedAction[]): Promise<AssistantProposal> {
  if (!hasPermission(auth, 'vehicles:manage')) throw new AppError(403, 'FORBIDDEN', 'Changing cars needs the vehicles permission. Ask an admin.');
  // A new request replaces any earlier one still waiting.
  await db.query(`UPDATE assistant_proposals SET decided_at = now(), outcome = 'CANCELLED' WHERE user_id = $1 AND decided_at IS NULL`, [auth.userId]);
  const row = await one<{ id: string; expires_at: Date }>(
    db,
    `INSERT INTO assistant_proposals (user_id, message, actions, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4)) RETURNING id, expires_at`,
    [auth.userId, message.slice(0, 500), JSON.stringify(actions), PROPOSAL_MINUTES],
  );
  return { id: row!.id, actions: actions.map(describe), expiresAt: row!.expires_at.toISOString() };
}

export async function pendingProposal(db: Db, userId: string): Promise<{ id: string } | undefined> {
  return one<{ id: string }>(db, `SELECT id FROM assistant_proposals WHERE user_id = $1 AND decided_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [userId]);
}

export async function cancelProposal(db: Db, auth: AuthContext, id: string): Promise<boolean> {
  const r = await db.query(`UPDATE assistant_proposals SET decided_at = now(), outcome = 'CANCELLED' WHERE id = $1 AND user_id = $2 AND decided_at IS NULL`, [id, auth.userId]);
  return (r.rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------- applying

const changed = (what: string) => new AppError(409, 'CHANGED_SINCE', `${what} changed after the assistant read it. Nothing was applied; please ask again.`);

/** Applies a confirmed proposal: all changes in one transaction, or none. */
export async function executeProposal(auth: AuthContext, id: string, ip: string): Promise<AssistantProposalAction[]> {
  if (!hasPermission(auth, 'vehicles:manage')) throw new AppError(403, 'FORBIDDEN', 'Changing cars needs the vehicles permission.');
  try {
    return await tx(async (db) => {
      const p = await one<{ actions: PlannedAction[]; expires_at: Date; decided_at: Date | null; user_id: string }>(db, 'SELECT actions, expires_at, decided_at, user_id FROM assistant_proposals WHERE id = $1 FOR UPDATE', [id]);
      if (!p || p.user_id !== auth.userId) throw new AppError(404, 'NOT_FOUND', 'That request was not found.');
      if (p.decided_at) throw new AppError(409, 'ALREADY_DECIDED', 'That request was already confirmed or cancelled.');
      if (p.expires_at.getTime() < Date.now()) throw new AppError(410, 'EXPIRED', 'That request expired. Please ask again.');
      const actor = { userId: auth.userId, role: auth.role };
      const via = { via: 'assistant', proposalId: id };
      for (const a of p.actions) {
        switch (a.kind) {
          case 'SET_PRICE':
          case 'SET_DEPOSIT': {
            const col = a.kind === 'SET_PRICE' ? 'base_price_paise' : 'security_deposit_paise';
            const r = await one(db, `UPDATE vehicles SET ${col} = $2, updated_at = now() WHERE id = $1 AND ${col} = $3 RETURNING id`, [a.vehicleId, a.toPaise, a.fromPaise]);
            if (!r) throw changed(`${a.car}'s ${a.kind === 'SET_PRICE' ? 'price' : 'deposit'}`);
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
            await db.query(`UPDATE ${table} SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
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
        }
      }
      await db.query(`UPDATE assistant_proposals SET decided_at = now(), outcome = 'EXECUTED' WHERE id = $1`, [id]);
      return p.actions.map(describe);
    });
  } catch (err) {
    // Record the failure (outside the rolled-back transaction) so the same request cannot be retried by accident.
    if (err instanceof AppError && !['NOT_FOUND', 'ALREADY_DECIDED', 'FORBIDDEN'].includes(err.code)) {
      const { pool } = await import('../../db/pool.ts');
      await pool.query(`UPDATE assistant_proposals SET decided_at = now(), outcome = 'FAILED', result = $2 WHERE id = $1 AND decided_at IS NULL`, [id, JSON.stringify({ code: err.code, message: err.message })]);
    }
    throw err;
  }
}
