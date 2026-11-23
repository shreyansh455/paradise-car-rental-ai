import { query, type Db } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { log } from '../../lib/logger.ts';
import { formatRupees, istDate } from '../../lib/format.ts';
import { hasPermission, type AuthContext } from '../../lib/http.ts';
import { analytics } from './analytics.ts';
import { listFleet, unitDetail } from './fleet.ts';
import { cancelProposal, confirmationOf, executeProposal, pendingProposal, planChanges, saveProposal } from './assistant-actions.ts';
import { claudeAnswer, type ChatTurn } from './assistant-claude.ts';
import type { AdminAssistantIntent, AdminAssistantResponse, FleetUnit } from '../../../../shared/api-types.ts';

/**
 * Admin assistant: answers questions about the business in English, Hindi (Devanagari) and Hinglish.
 *
 * It is deliberately rule-based, not a language model: every figure in a reply is read from the database by the
 * same functions the dashboards use, so it cannot invent numbers. It is read-only: requests to add, change,
 * cancel or delete anything are refused and pointed at the screen where a person confirms the change.
 */

export type Lang = 'en' | 'hi' | 'hinglish';
type Period = 'today' | 'yesterday' | 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'this_year' | 'last_year' | 'all_time';

export interface ParsedCommand {
  intent: AdminAssistantIntent;
  lang: Lang;
  period: Period | null;
  /** Unit ids the message refers to (by name, registration or "this car"). */
  unitIds: string[];
}

const HINGLISH_WORDS = [
  'kaun', 'kaunsi', 'konsi', 'kounsi', 'kitna', 'kitni', 'kitne', 'batao', 'bata', 'btao', 'dikhao', 'dikha', 'sabse', 'zyada', 'jyada', 'jada', 'aaj', 'kal',
  'mahina', 'mahine', 'mahinay', 'hafte', 'hafta', 'saal', 'gaadi', 'gadi', 'gaadiyan', 'kamai', 'kamaai', 'munafa', 'kharcha', 'kharch', 'hai', 'kya', 'ka', 'ki', 'ke',
  'wali', 'wala', 'abhi', 'kab', 'kitni', 'chali', 'khali', 'karo', 'kar', 'nahi', 'pichhle', 'pichle', 'baaki', 'baki', 'de', 'rahi', 'raha', 'mein', 'me',
];

const has = (text: string, words: (string | RegExp)[]) => words.some((w) => (typeof w === 'string' ? new RegExp(`(^|[^\\p{L}\\p{N}])${w}($|[^\\p{L}\\p{N}])`, 'u').test(text) : w.test(text)));

export function detectLanguage(message: string): Lang {
  if (/[ऀ-ॿ]/.test(message)) return 'hi';
  const words = message.toLowerCase().match(/[a-z]+/g) ?? [];
  const hits = words.filter((w) => HINGLISH_WORDS.includes(w)).length;
  // Words that only appear in romanised Hindi settle it on their own.
  const strong = words.some((w) => ['batao', 'btao', 'dikhao', 'karo', 'kardo', 'karde', 'kijiye', 'kitna', 'kitni', 'kaunsi', 'konsi', 'sabse', 'kamai', 'kharcha', 'gaadi', 'badha', 'badhao', 'ghatao', 'daal', 'daalo', 'haan', 'nahi'].includes(w)) || /\bkar\s+do\b/.test(message.toLowerCase());
  return strong || hits >= 2 || (hits === 1 && words.length <= 3) ? 'hinglish' : 'en';
}

const W = {
  revenue: ['revenue', 'revenues', 'income', 'earning', 'earnings', 'earned', 'sales', 'collection', 'kamai', 'kamaai', 'aamdani', 'कमाई', 'आमदनी', 'रेवेन्यू', 'इनकम'],
  profit: ['profit', 'profits', 'profitable', 'munafa', 'munaafa', 'fayda', 'मुनाफा', 'मुनाफ़ा', 'प्रॉफिट', 'फायदा', 'net'],
  most: ['most', 'highest', 'top', 'best', 'maximum', 'max', 'zyada', 'jyada', 'jada', 'ज़्यादा', 'ज्यादा', 'अधिक', 'सबसे'],
  least: ['least', 'lowest', 'worst', 'minimum', 'min', /sabse\s+kam/, /सबसे\s+कम/],
  maintenance: ['maintenance', 'repair', 'repairs', 'expense', 'expenses', 'cost', 'costs', 'spend', 'spent', 'kharcha', 'kharch', 'kharche', 'मेंटेनेंस', 'खर्च', 'खर्चा', 'रिपेयर', 'लागत'],
  service: ['service', 'services', 'servicing', 'सर्विस', 'सर्विसिंग'],
  due: ['due', 'pending', 'overdue', 'upcoming', 'needed', 'needs', 'need', 'kab', 'baaki', 'baki', 'ड्यू', 'बाकी', 'कब', 'होनी'],
  km: ['km', 'kms', 'kilometre', 'kilometres', 'kilometer', 'kilometers', 'distance', 'किलोमीटर', 'कि.मी.', 'chali', 'chalayi'],
  bookings: ['booking', 'bookings', 'trip', 'trips', 'rental', 'rentals', 'बुकिंग', 'ट्रिप'],
  available: ['available', 'free', 'khali', 'idle', 'खाली', 'उपलब्ध', 'फ्री'],
  fleet: ['fleet', 'status', 'inventory', /how many cars/, /kitni\s+(gaadi|gadi|car)/, /कितनी\s+(गाड़ी|गाड़ियाँ|कार)/, 'स्टेटस'],
  overdue: ['overdue', 'late', /not\s+returned/, /wapas\s+nahi/, /वापस\s+नहीं/, 'लेट'],
  schedule: ['pickup', 'pickups', 'pick-up', 'returns', 'return', 'handover', 'पिकअप', 'रिटर्न', 'schedule'],
  thisCar: [/this\s+(car|vehicle)/, /is\s+(car|gaadi|gadi)/, /इस\s+(कार|गाड़ी|गाडी)/],
  read: ['show', 'list', 'what', 'which', 'how', 'tell', 'give', 'display', 'kitna', 'kitni', 'kitne', 'batao', 'btao', 'bata', 'dikhao', 'dikha', 'kaun', 'kaunsi', 'konsi', 'kya', 'बताओ', 'बताइए', 'दिखाओ', 'कौन', 'कौनसी', 'कौन सी', 'क्या', 'कितना', 'कितनी'],
  write: [
    'add', 'create', 'delete', 'remove', 'cancel', 'update', 'change', 'edit', 'mark', 'set', 'approve', 'reject', 'refund', 'retire', 'block',
    'hatao', 'mitao', 'badlo', 'badal', /cancel\s+kar/, /kar\s+do/, 'jodo', 'जोड़ो', 'हटाओ', 'बदलो', 'मिटाओ', 'कैंसिल', 'रद्द', 'अप्रूव',
  ],
};

export function parsePeriod(t: string): Period | null {
  if (has(t, ['today', 'todays', "today's", 'aaj', 'आज'])) return 'today';
  if (has(t, ['yesterday', 'kal', 'कल'])) return 'yesterday';
  if (has(t, [/last\s+week/, /pich+le\s+haft/, /पिछले\s+हफ़?्ते/])) return 'last_week';
  if (has(t, [/this\s+week/, /is\s+haft/, /इस\s+हफ़?्ते/, 'week', 'weekly', 'hafte', 'हफ़्ते', 'हफ्ते'])) return 'this_week';
  if (has(t, [/last\s+month/, /pich+le\s+mahin/, /पिछले\s+महीने/])) return 'last_month';
  if (has(t, [/this\s+month/, /is\s+mahin/, /इस\s+महीने/, 'month', 'monthly', 'mahine', 'mahina', 'महीने', 'महीना'])) return 'this_month';
  if (has(t, [/last\s+year/, /pich+le\s+saal/, /पिछले\s+साल/])) return 'last_year';
  if (has(t, [/this\s+year/, /is\s+saal/, /इस\s+साल/, 'year', 'yearly', 'saal', 'साल'])) return 'this_year';
  if (has(t, [/all\s+time/, 'lifetime', 'overall', 'total', /ab\s+tak/, /अब\s+तक/, 'कुल'])) return 'all_time';
  return null;
}

const NAME_STOPWORDS = new Set(['manual', 'automatic', 'petrol', 'diesel', 'cng', 'electric', 'plus', 'the', 'car', 'new']);

/** Units a message refers to: "this car" (context), a registration number, or a model name. */
export function matchUnits(t: string, units: Pick<FleetUnit, 'unitId' | 'name' | 'brand' | 'registrationNumber'>[], contextUnitId?: string): string[] {
  if (contextUnitId && has(t, W.thisCar)) return [contextUnitId];
  const compact = t.replace(/\s+/g, '').toUpperCase();
  const byReg = units.filter((u) => u.registrationNumber && compact.includes(u.registrationNumber.replace(/\s+/g, '').toUpperCase()));
  if (byReg.length) return byReg.map((u) => u.unitId);
  const words = new Set(t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3));
  let best = 0;
  let hits: string[] = [];
  for (const u of units) {
    const tokens = `${u.name}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !NAME_STOPWORDS.has(w));
    const score = tokens.filter((w) => words.has(w)).length;
    if (score > best) {
      best = score;
      hits = [u.unitId];
    } else if (score === best && score > 0) hits.push(u.unitId);
  }
  return best > 0 ? hits : [];
}

export function parseCommand(message: string, units: Pick<FleetUnit, 'unitId' | 'name' | 'brand' | 'registrationNumber'>[], contextUnitId?: string): ParsedCommand {
  const lang = detectLanguage(message);
  const t = message.toLowerCase().replace(/[?!.,।]/g, ' ').replace(/\s+/g, ' ').trim();
  const period = parsePeriod(t);
  const unitIds = matchUnits(t, units, contextUnitId);
  const done = (intent: AdminAssistantIntent): ParsedCommand => ({ intent, lang, period, unitIds });

  if (has(t, W.write) && !has(t, W.read)) return done('WRITE_REFUSED');
  if (has(t, W.service) && has(t, W.due)) return done('SERVICE_DUE');
  if (/due for servic/.test(t)) return done('SERVICE_DUE');
  if (has(t, W.maintenance) && (unitIds.length || has(t, W.thisCar))) return done('CAR_MAINTENANCE_COST');
  if ((has(t, W.maintenance) || has(t, W.service)) && has(t, W.most) && !has(t, W.profit)) return done('HIGHEST_MAINTENANCE');
  if (has(t, W.profit) && has(t, W.least)) return done('LEAST_PROFITABLE');
  if ((has(t, W.profit) || has(t, W.revenue)) && has(t, W.most) && (has(t, ['car', 'cars', 'gaadi', 'gadi', 'vehicle', 'कार', 'गाड़ी']) || has(t, ['kaunsi', 'konsi', 'which', 'कौनसी', 'कौन']))) return done('MOST_PROFITABLE');
  if (has(t, ['profitable']) || (has(t, W.profit) && has(t, W.most))) return done('MOST_PROFITABLE');
  if (has(t, W.km) && (has(t, W.bookings) || has(t, W.most))) return done('TOP_KM_BOOKINGS');
  if (has(t, W.overdue)) return done('OVERDUE_RETURNS');
  if (has(t, W.schedule) && (period === 'today' || has(t, ['today']))) return done('TODAY_SCHEDULE');
  if (has(t, W.available)) return done('AVAILABLE_CARS');
  if (has(t, W.revenue) || has(t, W.profit)) return done('REVENUE');
  if (has(t, W.maintenance)) return done(unitIds.length ? 'CAR_MAINTENANCE_COST' : 'HIGHEST_MAINTENANCE');
  if (unitIds.length) return done('CAR_SUMMARY');
  if (has(t, W.fleet) || has(t, ['cars', 'gaadiyan', 'गाड़ियाँ'])) return done('FLEET_STATUS');
  return done('HELP');
}

// ---------------------------------------------------------------- periods

function periodRange(p: Period, firstDay: string): { from: string; to: string } {
  const today = istDate(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const add = (x: Date, days: number) => new Date(x.getTime() + days * 86_400_000);
  const monday = add(d, -((d.getUTCDay() + 6) % 7));
  switch (p) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: iso(add(d, -1)), to: iso(add(d, -1)) };
    case 'this_week':
      return { from: iso(monday), to: today };
    case 'last_week':
      return { from: iso(add(monday, -7)), to: iso(add(monday, -1)) };
    case 'this_month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'last_month': {
      const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
      return { from: iso(first), to: iso(add(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)), -1)) };
    }
    case 'this_year':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'last_year': {
      const y = Number(today.slice(0, 4)) - 1;
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    }
    case 'all_time': {
      const fiveYears = iso(add(d, -5 * 365));
      return { from: firstDay > fiveYears ? firstDay : fiveYears, to: today };
    }
  }
}

const PERIOD_LABEL: Record<Period, Record<Lang, string>> = {
  today: { en: 'today', hi: 'आज', hinglish: 'aaj' },
  yesterday: { en: 'yesterday', hi: 'कल', hinglish: 'kal' },
  this_week: { en: 'this week', hi: 'इस हफ़्ते', hinglish: 'is hafte' },
  last_week: { en: 'last week', hi: 'पिछले हफ़्ते', hinglish: 'pichhle hafte' },
  this_month: { en: 'this month', hi: 'इस महीने', hinglish: 'is mahine' },
  last_month: { en: 'last month', hi: 'पिछले महीने', hinglish: 'pichhle mahine' },
  this_year: { en: 'this year', hi: 'इस साल', hinglish: 'is saal' },
  last_year: { en: 'last year', hi: 'पिछले साल', hinglish: 'pichhle saal' },
  all_time: { en: 'so far', hi: 'अब तक', hinglish: 'ab tak' },
};

const SUGGESTIONS: Record<Lang, string[]> = {
  en: ["Show today's revenue", 'Which car is most profitable this year?', 'Show vehicles due for servicing', 'Bookings with the highest km'],
  hi: ['आज की कमाई बताओ', 'कौनसी कार सबसे ज़्यादा मुनाफा दे रही है?', 'किन गाड़ियों की सर्विस बाकी है?', 'सबसे ज़्यादा किलोमीटर वाली बुकिंग दिखाओ'],
  hinglish: ['Aaj ka revenue batao', 'Kaunsi car sabse zyada profit de rahi hai?', 'Kis gaadi ki service due hai?', 'Sabse zyada km wali bookings dikhao'],
};

const L = (lang: Lang, s: Record<Lang, string>) => s[lang];
/** Sentences that start with a period label ("is saal ...") still start with a capital letter. */
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const rs = (paise: number) => formatRupees(paise);
const bk = (n: number) => `${n} ${n === 1 ? 'booking' : 'bookings'}`;
const km = (n: number) => `${n.toLocaleString('en-IN')} km`;
const carName = (u: { name: string; registrationNumber: string | null }) => (u.registrationNumber ? `${u.name} (${u.registrationNumber})` : u.name);

// ---------------------------------------------------------------- answering

/** Reply after the admin confirmed a proposal (button or "haan / yes"). */
export async function confirmReply(auth: AuthContext, proposalId: string, lang: Lang, ip: string): Promise<AdminAssistantResponse> {
  try {
    const done = await executeProposal(auth, proposalId, ip);
    return {
      intent: 'EXECUTED',
      language: lang,
      reply: L(lang, {
        en: `Done. ${done.length} ${done.length === 1 ? 'change was' : 'changes were'} saved and recorded in the audit log.`,
        hi: `हो गया। ${done.length} बदलाव सेव हो गए और ऑडिट लॉग में दर्ज हैं।`,
        hinglish: `Ho gaya. ${done.length} ${done.length === 1 ? 'change' : 'changes'} save ho gaye aur audit log mein record hain.`,
      }),
      speech: L(lang, { en: 'Done. Changes saved.', hi: 'हो गया, बदलाव सेव हो गए।', hinglish: 'Ho gaya, changes save ho gaye.' }),
      rows: done.map((a) => ({ title: a.car, subtitle: a.label, value: a.before ? `${a.before} → ${a.after}` : a.after })),
      suggestions: SUGGESTIONS[lang],
    };
  } catch (err) {
    // Only our own, user-facing errors are shown; anything else (a database error) stays in the log (security review).
    if (!(err instanceof AppError)) log.error('assistant confirm failed', { err: err instanceof Error ? err.message : String(err) });
    const message = err instanceof AppError ? err.message : 'Something went wrong. Nothing was changed.';
    return { intent: 'CANCELLED', language: lang, reply: message, speech: L(lang, { en: 'Nothing was changed.', hi: 'कुछ नहीं बदला।', hinglish: 'Kuch nahi badla.' }), suggestions: SUGGESTIONS[lang] };
  }
}

export async function answer(db: Db, auth: AuthContext, input: { message: string; unitId?: string; history?: ChatTurn[] }, ip = 'unknown'): Promise<AdminAssistantResponse> {
  const lang = detectLanguage(input.message);

  // 1. A short "haan / yes / confirm" or "nahi / cancel" decides the change request waiting for this admin.
  const pending = await pendingProposal(db, auth.userId);
  const decision = pending ? confirmationOf(input.message) : null;
  if (pending && decision === 'confirm') return confirmReply(auth, pending.id, lang, ip);
  if (pending && decision === 'cancel') {
    await cancelProposal(db, auth, pending.id);
    return { intent: 'CANCELLED', language: lang, reply: L(lang, { en: 'Cancelled. Nothing was changed.', hi: 'रद्द कर दिया। कुछ नहीं बदला।', hinglish: 'Cancel kar diya. Kuch nahi badla.' }), speech: L(lang, { en: 'Cancelled.', hi: 'रद्द।', hinglish: 'Cancel kar diya.' }), suggestions: SUGGESTIONS[lang] };
  }

  // 2. Claude (D-039), when set up: reads with tools and prepares changes as a proposal. Falls through when it can't.
  const ai = await claudeAnswer(db, auth, input, lang, ip);
  if (ai) return ai;

  // 3. Rule-based: a change request becomes a proposal the admin must confirm; nothing is written here.
  const plan = await planChanges(db, input.message, lang, input.unitId);
  if (plan.kind === 'clarify') return { intent: 'CLARIFY', language: lang, reply: plan.reply, speech: plan.reply, suggestions: SUGGESTIONS[lang] };
  if (plan.kind === 'plan') {
    if (!hasPermission(auth, 'vehicles:manage')) {
      return { intent: 'WRITE_REFUSED', language: lang, reply: L(lang, { en: 'Changing cars needs the vehicles permission. Ask an admin.', hi: 'कारों में बदलाव के लिए अनुमति चाहिए। किसी एडमिन से पूछें।', hinglish: 'Cars mein changes ke liye vehicles permission chahiye. Admin se puchiye.' }), speech: '', suggestions: SUGGESTIONS[lang] };
    }
    const proposal = await saveProposal(db, auth, input.message, plan.actions);
    const n = proposal.actions.length;
    return {
      intent: 'PROPOSAL',
      language: lang,
      proposal,
      reply: L(lang, {
        en: `I'll make ${n === 1 ? 'this change' : `these ${n} changes`}. Nothing has changed yet: tap Confirm or say "yes".`,
        hi: `ये ${n} बदलाव करूँगा। अभी कुछ नहीं बदला: कन्फर्म दबाएँ या "हाँ" बोलें।`,
        hinglish: `Ye ${n === 1 ? 'change' : `${n} changes`} karunga. Abhi kuch nahi badla: Confirm dabaiye ya "haan" boliye.`,
      }),
      speech: L(lang, { en: `${n === 1 ? 'One change' : `${n} changes`} ready. Shall I go ahead?`, hi: `${n} बदलाव तैयार हैं। कर दूँ?`, hinglish: `${n} ${n === 1 ? 'change' : 'changes'} ready hai. Kar doon?` }),
      rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.before ? `${a.before} → ${a.after}` : a.after })),
      suggestions: [],
    };
  }

  // 3. Everything else: read-only answers from the database.
  const fleet = await listFleet(db, hasPermission(auth, 'reports:view'));
  const cmd = parseCommand(input.message, fleet, input.unitId);
  const canSeeMoney = hasPermission(auth, 'reports:view');
  const reply = (r: Omit<AdminAssistantResponse, 'intent' | 'language' | 'suggestions' | 'speech'> & { speech?: string }): AdminAssistantResponse => ({
    intent: cmd.intent,
    language: lang,
    suggestions: SUGGESTIONS[lang],
    ...r,
    reply: capitalise(r.reply),
    speech: capitalise(r.speech ?? r.reply.split(/(?<=[.।])\s/)[0]!),
  });
  const moneyDenied = () =>
    reply({ reply: L(lang, { en: 'Money figures need the reports permission. Ask an admin to give it to you.', hi: 'पैसों के आंकड़े देखने के लिए रिपोर्ट की अनुमति चाहिए। किसी एडमिन से अनुमति लें।', hinglish: 'Paison ke figures dekhne ke liye reports permission chahiye. Admin se permission le lijiye.' }) });

  const firstDay = (await query<{ d: string }>(db, `SELECT to_char(LEAST(COALESCE((SELECT min(pickup_at AT TIME ZONE 'Asia/Kolkata')::date FROM bookings), now()::date), now()::date), 'YYYY-MM-DD') AS d`))[0]!.d;
  const range = (fallback: Period) => {
    const p = cmd.period ?? fallback;
    return { p, ...periodRange(p, firstDay), label: PERIOD_LABEL[p][lang] };
  };

  switch (cmd.intent) {
    case 'WRITE_REFUSED':
      return reply({
        reply: L(lang, {
          en: 'I can change car prices and deposits, record services and expenses, put cars in or out of maintenance, set registration numbers and mark cars active or inactive, after you confirm. Bookings, refunds and deleting records are done on their own screens.',
          hi: 'मैं आपकी पुष्टि के बाद कार का किराया और डिपॉज़िट, सर्विस और खर्च, मेंटेनेंस, नंबर और कार चालू/बंद बदल सकता हूँ। बुकिंग, रिफंड और रिकॉर्ड मिटाना उनकी अपनी स्क्रीन पर होता है।',
          hinglish: 'Main confirm ke baad car ka price aur deposit, service aur expense, maintenance, registration number aur active/inactive badal sakta hoon. Bookings, refunds aur records delete karna unki apni screen par hota hai.',
        }),
      });

    case 'REVENUE': {
      if (!canSeeMoney) return moneyDenied();
      const r = range('this_month');
      const a = await analytics(db, { from: r.from, to: r.to });
      const t = a.totals;
      return reply({
        period: { from: r.from, to: r.to, label: r.label },
        reply: L(lang, {
          en: `Revenue ${r.label}: ${rs(t.rentalRevenuePaise)} from ${t.bookings} ${t.bookings === 1 ? 'booking' : 'bookings'}. Expenses ${rs(t.totalExpensesPaise)}, so net earnings are ${rs(t.netEarningsPaise)}.${t.refundsPaise ? ` Refunds of ${rs(t.refundsPaise)} are already taken off.` : ''} Figures exclude GST and deposits.`,
          hi: `${r.label} की कमाई: ${rs(t.rentalRevenuePaise)} (${t.bookings} बुकिंग)। खर्च ${rs(t.totalExpensesPaise)}, यानी शुद्ध कमाई ${rs(t.netEarningsPaise)}।${t.refundsPaise ? ` ${rs(t.refundsPaise)} का रिफंड घटा दिया गया है।` : ''} GST और डिपॉज़िट शामिल नहीं हैं।`,
          hinglish: `${r.label} ka revenue: ${rs(t.rentalRevenuePaise)} (${bk(t.bookings)}). Kharcha ${rs(t.totalExpensesPaise)}, to net kamai ${rs(t.netEarningsPaise)}.${t.refundsPaise ? ` ${rs(t.refundsPaise)} refund pehle hi ghata diya hai.` : ''} GST aur deposit shamil nahi hain.`,
        }),
      });
    }

    case 'MOST_PROFITABLE':
    case 'LEAST_PROFITABLE': {
      if (!canSeeMoney) return moneyDenied();
      const r = range('this_year');
      const a = await analytics(db, { from: r.from, to: r.to });
      const ranked = a.byUnit.filter((u) => u.revenuePaise > 0 || u.maintenancePaise + u.otherExpensesPaise > 0);
      if (!ranked.length) {
        return reply({ period: { from: r.from, to: r.to, label: r.label }, reply: L(lang, { en: `No earnings or expenses are recorded ${r.label} yet.`, hi: `${r.label} अभी तक कोई कमाई या खर्च दर्ज नहीं है।`, hinglish: `${r.label} abhi tak koi kamai ya kharcha record nahi hai.` }) });
      }
      const sorted = [...ranked].sort((x, y) => (cmd.intent === 'MOST_PROFITABLE' ? y.netPaise - x.netPaise : x.netPaise - y.netPaise));
      const top = sorted[0]!;
      const most = cmd.intent === 'MOST_PROFITABLE';
      return reply({
        period: { from: r.from, to: r.to, label: r.label },
        reply: L(lang, {
          en: `${most ? 'Most' : 'Least'} profitable car ${r.label}: ${carName(top)}, net ${rs(top.netPaise)} (revenue ${rs(top.revenuePaise)}, expenses ${rs(top.maintenancePaise + top.otherExpensesPaise)}, ${bk(top.bookings)}).`,
          hi: `${r.label} सबसे ${most ? 'ज़्यादा' : 'कम'} मुनाफा: ${carName(top)}, शुद्ध ${rs(top.netPaise)} (कमाई ${rs(top.revenuePaise)}, खर्च ${rs(top.maintenancePaise + top.otherExpensesPaise)}, ${top.bookings} बुकिंग)।`,
          hinglish: `${r.label} sabse ${most ? 'zyada' : 'kam'} profit: ${carName(top)}, net ${rs(top.netPaise)} (revenue ${rs(top.revenuePaise)}, kharcha ${rs(top.maintenancePaise + top.otherExpensesPaise)}, ${bk(top.bookings)}).`,
        }),
        rows: sorted.slice(0, 5).map((u) => ({ title: u.name, subtitle: `${u.registrationNumber ?? '—'} · ${bk(u.bookings)}`, value: rs(u.netPaise), unitId: u.unitId })),
      });
    }

    case 'HIGHEST_MAINTENANCE': {
      if (!canSeeMoney) return moneyDenied();
      const r = range('this_year');
      const a = await analytics(db, { from: r.from, to: r.to });
      const sorted = a.byUnit.filter((u) => u.maintenancePaise > 0).sort((x, y) => y.maintenancePaise - x.maintenancePaise);
      if (!sorted.length) return reply({ period: { from: r.from, to: r.to, label: r.label }, reply: L(lang, { en: `No service or repair costs are recorded ${r.label}.`, hi: `${r.label} सर्विस या रिपेयर का कोई खर्च दर्ज नहीं है।`, hinglish: `${r.label} service ya repair ka koi kharcha record nahi hai.` }) });
      const top = sorted[0]!;
      return reply({
        period: { from: r.from, to: r.to, label: r.label },
        reply: L(lang, {
          en: `Highest maintenance cost ${r.label}: ${carName(top)} at ${rs(top.maintenancePaise)}.${top.maintenanceCostPerKmPaise !== null ? ` That is ${rs(top.maintenanceCostPerKmPaise)} per rental km.` : ''}`,
          hi: `${r.label} सबसे ज़्यादा मेंटेनेंस खर्च: ${carName(top)}, ${rs(top.maintenancePaise)}।${top.maintenanceCostPerKmPaise !== null ? ` यानी ${rs(top.maintenanceCostPerKmPaise)} प्रति किलोमीटर।` : ''}`,
          hinglish: `${r.label} sabse zyada maintenance kharcha: ${carName(top)}, ${rs(top.maintenancePaise)}.${top.maintenanceCostPerKmPaise !== null ? ` Matlab ${rs(top.maintenanceCostPerKmPaise)} per km.` : ''}`,
        }),
        rows: sorted.slice(0, 5).map((u) => ({ title: u.name, subtitle: u.registrationNumber ?? undefined, value: rs(u.maintenancePaise), unitId: u.unitId })),
      });
    }

    case 'CAR_MAINTENANCE_COST':
    case 'CAR_SUMMARY': {
      if (!cmd.unitIds.length) {
        return reply({
          reply: L(lang, { en: 'Which car? Open the car first, or say its name or registration number.', hi: 'कौनसी कार? पहले कार खोलें, या उसका नाम या नंबर बताएं।', hinglish: 'Kaunsi car? Pehle car kholiye, ya naam ya number boliye.' }),
          rows: fleet.filter((u) => u.status === 'ACTIVE').map((u) => ({ title: u.name, subtitle: u.registrationNumber ?? 'No registration', unitId: u.unitId })),
        });
      }
      if (cmd.unitIds.length > 1) {
        const options = fleet.filter((u) => cmd.unitIds.includes(u.unitId));
        return reply({
          reply: L(lang, { en: 'Which car do you mean? Tap one, or say its registration number.', hi: 'कौनसी कार? किसी एक को चुनें या उसका नंबर बताएं।', hinglish: 'Kaunsi car? Ek choose kijiye ya registration number boliye.' }),
          rows: options.map((u) => ({ title: u.name, subtitle: u.registrationNumber ?? 'No registration', unitId: u.unitId })),
        });
      }
      const detail = await unitDetail(db, cmd.unitIds[0]!, canSeeMoney);
      if (!detail) return reply({ reply: L(lang, { en: 'I could not find that car.', hi: 'वह कार नहीं मिली।', hinglish: 'Wo car nahi mili.' }) });
      const services = detail.services.filter((s) => !s.voided);
      if (cmd.intent === 'CAR_MAINTENANCE_COST') {
        if (!canSeeMoney) return moneyDenied();
        const maint = services.reduce((a, s) => a + s.costPaise + s.additionalCostPaise, 0);
        const other = detail.expenses.filter((e) => !e.voided).reduce((a, e) => a + e.amountPaise, 0);
        return reply({
          reply: L(lang, {
            en: `${carName(detail)}: service and repairs ${rs(maint)} over ${services.length} ${services.length === 1 ? 'visit' : 'visits'}, other expenses ${rs(other)}. Total ${rs(maint + other)}.${detail.maintenanceCostPerKmPaise !== null ? ` Maintenance per rental km: ${rs(detail.maintenanceCostPerKmPaise)}.` : ''}`,
            hi: `${carName(detail)}: सर्विस और रिपेयर ${rs(maint)} (${services.length} बार), बाकी खर्च ${rs(other)}। कुल ${rs(maint + other)}।${detail.maintenanceCostPerKmPaise !== null ? ` प्रति किलोमीटर मेंटेनेंस: ${rs(detail.maintenanceCostPerKmPaise)}।` : ''}`,
            hinglish: `${carName(detail)}: service aur repair ${rs(maint)} (${services.length} baar), baaki kharcha ${rs(other)}. Total ${rs(maint + other)}.${detail.maintenanceCostPerKmPaise !== null ? ` Per km maintenance: ${rs(detail.maintenanceCostPerKmPaise)}.` : ''}`,
          }),
          rows: services.slice(0, 5).map((s) => ({ title: `${s.servicedOn} · ${s.serviceType.toLowerCase()}`, subtitle: `${km(s.odometerKm)}${s.serviceCentre ? ` · ${s.serviceCentre}` : ''}`, value: rs(s.costPaise + s.additionalCostPaise), unitId: detail.unitId })),
        });
      }
      const money = canSeeMoney ? L(lang, { en: ` Earned ${rs(detail.revenueTotalPaise ?? 0)}, net ${rs(detail.netEarningsPaise ?? 0)}.`, hi: ` कमाई ${rs(detail.revenueTotalPaise ?? 0)}, शुद्ध ${rs(detail.netEarningsPaise ?? 0)}।`, hinglish: ` Kamai ${rs(detail.revenueTotalPaise ?? 0)}, net ${rs(detail.netEarningsPaise ?? 0)}.` }) : '';
      return reply({
        reply:
          L(lang, {
            en: `${carName(detail)}: odometer ${km(detail.odometerKm)}, ${detail.trips} trips, ${km(detail.totalKmDriven)} on rentals. Next service at ${km(detail.nextServiceDueKm)} (${detail.kmToService >= 0 ? `${km(detail.kmToService)} left` : `${km(-detail.kmToService)} overdue`}).`,
            hi: `${carName(detail)}: मीटर ${km(detail.odometerKm)}, ${detail.trips} ट्रिप, किराये पर ${km(detail.totalKmDriven)}। अगली सर्विस ${km(detail.nextServiceDueKm)} पर (${detail.kmToService >= 0 ? `${km(detail.kmToService)} बाकी` : `${km(-detail.kmToService)} ज़्यादा हो चुकी`})।`,
            hinglish: `${carName(detail)}: meter ${km(detail.odometerKm)}, ${detail.trips} trips, rental par ${km(detail.totalKmDriven)}. Agli service ${km(detail.nextServiceDueKm)} par (${detail.kmToService >= 0 ? `${km(detail.kmToService)} baaki` : `${km(-detail.kmToService)} overdue`}).`,
          }) + money,
        rows: [{ title: detail.name, subtitle: detail.registrationNumber ?? undefined, unitId: detail.unitId }],
      });
    }

    case 'SERVICE_DUE': {
      const active = fleet.filter((u) => u.status === 'ACTIVE');
      const overdue = active.filter((u) => u.serviceAlert === 'OVERDUE');
      const soon = active.filter((u) => u.serviceAlert === 'DUE_SOON');
      const list = [...overdue, ...soon];
      const when = (u: FleetUnit) =>
        u.kmToService < 0 ? L(lang, { en: `${km(-u.kmToService)} overdue`, hi: `${km(-u.kmToService)} ज़्यादा`, hinglish: `${km(-u.kmToService)} overdue` }) : u.nextServiceDueOn && u.kmToService > 1000 ? `${u.nextServiceDueOn}` : L(lang, { en: `in ${km(u.kmToService)}`, hi: `${km(u.kmToService)} में`, hinglish: `${km(u.kmToService)} mein` });
      if (!list.length) return reply({ reply: L(lang, { en: 'No car needs a service right now. Every car is more than 1,000 km and 14 days from its next service.', hi: 'अभी किसी गाड़ी की सर्विस बाकी नहीं है।', hinglish: 'Abhi kisi gaadi ki service due nahi hai.' }) });
      return reply({
        reply: L(lang, {
          en: `${list.length} ${list.length === 1 ? 'car needs' : 'cars need'} a service: ${overdue.length} overdue, ${soon.length} due soon.`,
          hi: `${list.length} गाड़ियों की सर्विस बाकी है: ${overdue.length} समय से ज़्यादा, ${soon.length} जल्द।`,
          hinglish: `${list.length} gaadiyon ki service due hai: ${overdue.length} overdue, ${soon.length} jaldi.`,
        }),
        rows: list.map((u) => ({ title: u.name, subtitle: `${u.registrationNumber ?? '—'} · ${km(u.odometerKm)}`, value: when(u), unitId: u.unitId })),
      });
    }

    case 'TOP_KM_BOOKINGS': {
      const r = cmd.period ? range(cmd.period) : null;
      const rows = await query<{ id: string; reference: string; name: string; driven_by: string | null; customer_name: string; km: number; pickup: string; unit_id: string }>(
        db,
        `SELECT b.id, b.reference, v.name, b.driven_by, b.customer_name, (b.odometer_in_km - b.odometer_out_km) AS km, to_char(b.pickup_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY') AS pickup, b.unit_id
           FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
          WHERE b.odometer_in_km IS NOT NULL AND b.odometer_out_km IS NOT NULL
            AND ($1::date IS NULL OR (b.pickup_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1::date AND $2::date)
          ORDER BY km DESC, b.pickup_at DESC LIMIT 5`,
        [r?.from ?? null, r?.to ?? null],
      );
      if (!rows.length) return reply({ reply: L(lang, { en: 'No completed trips with both odometer readings yet.', hi: 'अभी तक दोनों मीटर रीडिंग वाली कोई पूरी ट्रिप नहीं है।', hinglish: 'Abhi tak dono meter reading wali koi complete trip nahi hai.' }) });
      const top = rows[0]!;
      return reply({
        period: r ? { from: r.from, to: r.to, label: r.label } : undefined,
        reply: L(lang, {
          en: `Longest trip${r ? ` ${r.label}` : ''}: ${top.reference}, ${top.name}, ${km(top.km)} by ${top.driven_by ?? top.customer_name}.`,
          hi: `${r ? `${r.label} ` : ''}सबसे लंबी ट्रिप: ${top.reference}, ${top.name}, ${km(top.km)} (${top.driven_by ?? top.customer_name})।`,
          hinglish: `${r ? `${r.label} ` : ''}sabse lambi trip: ${top.reference}, ${top.name}, ${km(top.km)} (${top.driven_by ?? top.customer_name}).`,
        }),
        rows: rows.map((b) => ({ title: `${b.reference} · ${b.name}`, subtitle: `${b.driven_by ?? b.customer_name} · ${b.pickup}`, value: km(b.km), bookingId: b.id, unitId: b.unit_id })),
      });
    }

    case 'OVERDUE_RETURNS': {
      const late = fleet.filter((u) => u.state === 'OVERDUE');
      if (!late.length) return reply({ reply: L(lang, { en: 'No car is overdue. Every car on a trip is within its drop-off time.', hi: 'कोई गाड़ी लेट नहीं है।', hinglish: 'Koi gaadi late nahi hai.' }) });
      const hours = (u: FleetUnit) => Math.round((Date.now() - Date.parse(u.current!.to)) / 3_600_000);
      return reply({
        reply: L(lang, { en: `${late.length} ${late.length === 1 ? 'car is' : 'cars are'} overdue.`, hi: `${late.length} गाड़ियाँ समय पर वापस नहीं आईं।`, hinglish: `${late.length} gaadiyan time par wapas nahi aayi.` }),
        rows: late.map((u) => ({ title: u.name, subtitle: `${u.current?.reference ?? ''} · ${u.current?.drivenBy ?? u.current?.customerName ?? ''}`, value: `${hours(u)} h`, unitId: u.unitId, bookingId: u.current?.bookingId ?? undefined })),
      });
    }

    case 'TODAY_SCHEDULE': {
      const rows = await query<{ id: string; reference: string; name: string; customer_name: string; kind: 'PICKUP' | 'RETURN'; at: Date; unit_id: string }>(
        db,
        `SELECT b.id, b.reference, v.name, b.customer_name, 'PICKUP' AS kind, b.pickup_at AS at, b.unit_id FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
          WHERE b.status = 'CONFIRMED' AND (b.pickup_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
         UNION ALL
         SELECT b.id, b.reference, v.name, b.customer_name, 'RETURN', b.drop_at, b.unit_id FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
          WHERE b.status = 'ON_RENT' AND (b.drop_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
         ORDER BY at`,
      );
      const p = rows.filter((r) => r.kind === 'PICKUP').length;
      const ret = rows.length - p;
      const time = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
      return reply({
        reply: L(lang, { en: `Today: ${p} ${p === 1 ? 'pickup' : 'pickups'} and ${ret} ${ret === 1 ? 'return' : 'returns'}.`, hi: `आज: ${p} पिकअप और ${ret} रिटर्न।`, hinglish: `Aaj: ${p} pickup aur ${ret} return.` }),
        rows: rows.map((r) => ({ title: `${r.kind === 'PICKUP' ? '↗' : '↘'} ${r.name}`, subtitle: `${r.reference} · ${r.customer_name}`, value: time(r.at), bookingId: r.id, unitId: r.unit_id })),
      });
    }

    case 'AVAILABLE_CARS': {
      const free = fleet.filter((u) => u.state === 'AVAILABLE');
      return reply({
        reply: L(lang, { en: `${free.length} ${free.length === 1 ? 'car is' : 'cars are'} available right now.`, hi: `अभी ${free.length} गाड़ियाँ खाली हैं।`, hinglish: `Abhi ${free.length} gaadiyan available hain.` }),
        rows: free.map((u) => ({ title: u.name, subtitle: u.registrationNumber ?? undefined, value: km(u.odometerKm), unitId: u.unitId })),
      });
    }

    case 'FLEET_STATUS': {
      const c = (s: FleetUnit['state'][]) => fleet.filter((u) => s.includes(u.state)).length;
      const size = fleet.filter((u) => u.status === 'ACTIVE').length;
      return reply({
        reply: L(lang, {
          en: `${size} cars: ${c(['AVAILABLE'])} available, ${c(['BOOKED'])} booked, ${c(['ON_RENT', 'OVERDUE'])} on a trip (${c(['OVERDUE'])} overdue), ${c(['MAINTENANCE'])} in maintenance, ${c(['RETIRED'])} inactive.`,
          hi: `${size} गाड़ियाँ: ${c(['AVAILABLE'])} खाली, ${c(['BOOKED'])} बुक, ${c(['ON_RENT', 'OVERDUE'])} ट्रिप पर (${c(['OVERDUE'])} लेट), ${c(['MAINTENANCE'])} मेंटेनेंस में, ${c(['RETIRED'])} बंद।`,
          hinglish: `${size} gaadiyan: ${c(['AVAILABLE'])} available, ${c(['BOOKED'])} booked, ${c(['ON_RENT', 'OVERDUE'])} trip par (${c(['OVERDUE'])} late), ${c(['MAINTENANCE'])} maintenance mein, ${c(['RETIRED'])} inactive.`,
        }),
      });
    }

    case 'HELP':
    default:
      return reply({
        reply: L(lang, {
          en: 'I can tell you revenue and profit for any period, which car earns the most, maintenance costs, which cars are due for service, available and overdue cars, today’s pickups and returns, and the longest trips. Try one of the suggestions.',
          hi: 'मैं किसी भी समय की कमाई और मुनाफा, सबसे ज़्यादा कमाने वाली गाड़ी, मेंटेनेंस खर्च, सर्विस बाकी वाली गाड़ियाँ, खाली और लेट गाड़ियाँ, आज के पिकअप और रिटर्न, और सबसे लंबी ट्रिप बता सकता हूँ।',
          hinglish: 'Main kisi bhi period ka revenue aur profit, sabse zyada kamane wali gaadi, maintenance kharcha, service due gaadiyan, available aur late gaadiyan, aaj ke pickup-return aur sabse lambi trips bata sakta hoon.',
        }),
      });
  }
}
