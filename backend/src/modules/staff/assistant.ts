import { one, query, type Db } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import { log } from '../../lib/logger.ts';
import { formatRupees, istDate } from '../../lib/format.ts';
import { hasPermission, type AuthContext } from '../../lib/http.ts';
import { analytics } from './analytics.ts';
import { listFleet, unitDetail } from './fleet.ts';
import { cancelProposal, confirmationOf, executeProposalDetailed, pendingProposal, planChanges, saveProposal, type PlannedAction } from './assistant-actions.ts';
import { fleetIntelligence, searchVehicles } from './vehicle-profile.ts';
import { checkIdempotentOperation, extractNumericCorrection, hasContextualReference, loadSessionContext, saveSessionContext } from './intelligence/session.ts';
import { addDaysIst, computeAdjustedPrice, parseNaturalDateRange } from './intelligence/temporal.ts';
import {
  appendMessage,
  getOrCreateConversation,
  getPreferences,
  parseSpokenNumber,
  retrieveRelevantMemories,
  updateConversationContext,
  upsertMemory,
} from './intelligence/memory.ts';
import {
  classifyRequest,
  createChangeRequest,
  getApplicationCapabilities,
  isDevChangeCategory,
  recordLearningExample,
} from './intelligence/capabilities.ts';
import {
  getActiveLearningConfig,
  matchLearnedAvailabilityIntent,
  observeInteraction,
  recordCorrectionFeedback,
} from './intelligence/self-learning.ts';
import { applySttCorrections } from './intelligence/stt-vocabulary.ts';
import { generateUniqueCouponCode, listCoupons } from '../coupons/service.ts';
import { parseNaturalDate } from './vehicle-registry.ts';
import { config } from '../../config.ts';
import { getSettings } from '../../lib/settings.ts';
import { undoVehicleChange } from './vehicle-profile.ts';
import { claudeAnswer, type ChatTurn } from './assistant-claude.ts';
import { geminiAnswerDetailed } from './assistant-gemini.ts';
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
  'wali', 'wala', 'abhi', 'kab', 'kitni', 'chali', 'khali', 'karo', 'krdo', 'kro', 'kar', 'nahi', 'pichhle', 'pichle', 'baaki', 'baki', 'de', 'rahi', 'raha', 'mein', 'me',
  'iska', 'isko', 'iski', 'uska', 'usko', 'uski', 'usi', 'wahi', 'arey', 'achha', 'accha', 'yaad', 'pehle', 'bataya', 'dono', 'hum', 'vo', 'wo', 'maine', 'rakh', 'karna', 'karni',
];

const has = (text: string, words: (string | RegExp)[]) => words.some((w) => (typeof w === 'string' ? new RegExp(`(^|[^\\p{L}\\p{N}])${w}($|[^\\p{L}\\p{N}])`, 'u').test(text) : w.test(text)));

export function resolveLanguage(
  message: string,
  previousLanguage: Lang | undefined,
  preferredLanguage: Lang | undefined,
): Lang {
  const detected = detectLanguage(message);
  if (detected === 'hi') return 'hi';
  if (detected === 'hinglish') return 'hinglish';
  // Short ambiguous follow-ups (e.g. "ok", "yes", "2500", "haan") preserve prior turn / admin preference.
  const wordCount = (message.trim().match(/[a-zA-Z]+/g) ?? []).length;
  if (wordCount < 3 && (previousLanguage || preferredLanguage)) {
    return previousLanguage ?? preferredLanguage ?? 'hinglish';
  }
  return 'en';
}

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
export async function confirmReply(
  auth: AuthContext,
  proposalId: string,
  lang: Lang,
  ip: string,
  approvalChannel: 'ui_tap' | 'voice_confirm' = 'ui_tap',
): Promise<AdminAssistantResponse> {
  try {
    const result = await executeProposalDetailed(auth, proposalId, ip, { approvalChannel });
    const done = result.actions;
    const createdCoupon = done.find((a) => a.kind === 'CREATE_COUPON');
    const toggledCoupon = done.find((a) => a.kind === 'TOGGLE_COUPON');
    const customReply = createdCoupon
      ? `Ho gaya! ${createdCoupon.car.replace(/^Coupon\s+/i, '')} coupon activate ho gaya hai. Customers checkout par iska use kar sakte hain.`
      : toggledCoupon
        ? `Ho gaya! ${toggledCoupon.car.replace(/^Coupon\s+/i, '')} ka status ab ${toggledCoupon.after} hai aur database mein verify ho gaya.`
        : null;
    return {
      intent: 'EXECUTED',
      language: lang,
      verified: result.verified,
      operationId: result.operationId,
      reply:
        customReply ??
        L(lang, {
          en: `Done and verified. ${done.length} ${done.length === 1 ? 'change was' : 'changes were'} saved and recorded in the audit log.`,
          hi: `हो गया और वेरिफाई हो गया। ${done.length} बदलाव सेव हो गए और ऑडिट लॉग में दर्ज हैं।`,
          hinglish: `Ho gaya aur verify ho gaya. ${done.length} ${done.length === 1 ? 'change' : 'changes'} save ho gaye aur audit log mein record hain.`,
        }),
      speech: customReply ?? L(lang, { en: 'Done and verified. Changes saved.', hi: 'हो गया, बदलाव सेव हो गए।', hinglish: 'Ho gaya, changes save ho gaye.' }),
      rows: done.map((a) => ({ title: a.car, subtitle: a.label, value: a.before ? `${a.before} → ${a.after}` : a.after })),
      suggestions: SUGGESTIONS[lang],
    };
  } catch (err) {
    // Only our own, user-facing errors are shown; anything else (a database error) stays in the log (security review).
    if (!(err instanceof AppError)) log.error('assistant confirm failed', { err: err instanceof Error ? err.message : String(err) });
    const message = err instanceof AppError ? err.message : 'Something went wrong. Nothing was changed.';
    if (err instanceof AppError && err.code === 'UI_CONFIRMATION_REQUIRED') {
      return {
        intent: 'PROPOSAL',
        language: lang,
        reply: message,
        speech: L(lang, {
          en: 'Please tap Confirm on screen to apply this change.',
          hi: 'कृपया इस बदलाव के लिए स्क्रीन पर कन्फर्म बटन दबाएँ।',
          hinglish: 'Is change ke liye screen par Confirm button tap karein.',
        }),
        suggestions: SUGGESTIONS[lang],
      };
    }
    return { intent: 'CANCELLED', language: lang, reply: message, speech: L(lang, { en: 'Nothing was changed.', hi: 'कुछ नहीं बदला।', hinglish: 'Kuch nahi badla.' }), suggestions: SUGGESTIONS[lang] };
  }
}

export async function answer(db: Db, auth: AuthContext, rawInput: { message: string; unitId?: string; conversationId?: string; history?: ChatTurn[]; idempotencyKey?: string; channel?: 'web' | 'android' | 'voice' | 'api' }, ip = 'unknown'): Promise<AdminAssistantResponse> {
  const startedAt = Date.now();
  const activeLearning = await getActiveLearningConfig(db);
  // Apply server-side STT post-corrections (e.g. "swif" -> "Swift", "dhai hazaar" -> "2500", "bada do" -> "badha do")
  const correctedMessage = rawInput.channel === 'voice' ? applySttCorrections(rawInput.message) : rawInput.message;
  const input = correctedMessage !== rawInput.message ? { ...rawInput, message: correctedMessage } : rawInput;
  const prefs = await getPreferences(db, auth.userId);
  const conv = await getOrCreateConversation(db, auth.userId, input.conversationId);
  const previousLang = conv.activeEntities.lastLanguage as Lang | undefined;
  const lang: Lang = resolveLanguage(input.message, previousLang, prefs.preferredLanguage);
  const requestCategory = classifyRequest(input.message);

  // Load/create persistent conversation strictly isolated to this admin account
  await appendMessage(db, auth.userId, conv.id, 'user', input.message);

  // Helper to persist assistant reply, capture sanitized learning telemetry & attach conversationId + category
  const finish = async (res: AdminAssistantResponse, entityPatch?: Partial<typeof conv.activeEntities>): Promise<AdminAssistantResponse> => {
    const mergedEntities = entityPatch ? await updateConversationContext(db, auth.userId, conv.id, { ...entityPatch, lastIntent: res.intent }) : conv.activeEntities;
    await appendMessage(db, auth.userId, conv.id, 'assistant', res.reply, { intent: res.intent, entities: mergedEntities });
    const execStatus =
      res.intent === 'EXECUTED'
        ? 'EXECUTED'
        : res.intent === 'CANCELLED'
          ? 'CANCELLED'
          : res.intent === 'PROPOSAL' || res.changeRequest
            ? 'PROPOSED'
            : res.intent === 'CLARIFY'
              ? 'CLARIFIED'
              : res.intent === 'WRITE_REFUSED'
                ? 'BLOCKED'
                : 'ANSWERED';
    const resolvedTool = res.changeRequest ? 'create_change_request' : res.proposal?.actions[0]?.kind ?? res.intent;
    await recordLearningExample(db, {
      command: input.message,
      language: lang,
      classifiedCategory: res.requestCategory ?? requestCategory,
      detectedIntent: res.intent,
      resolvedEntity: entityPatch?.carLabel ?? conv.activeEntities.carLabel,
      selectedTool: resolvedTool,
      executionStatus: execStatus === 'CANCELLED' ? 'ANSWERED' : execStatus,
      clarificationNeeded: res.intent === 'CLARIFY',
    });
    await observeInteraction(db, {
      adminId: auth.userId,
      conversationId: conv.id,
      channel: input.channel ?? 'api',
      command: input.message,
      language: lang,
      classifiedCategory: res.requestCategory ?? requestCategory,
      detectedIntent: res.intent,
      selectedTool: resolvedTool,
      resolvedUnitId: entityPatch?.unitId ?? conv.activeEntities.unitId ?? null,
      resolvedEntity: entityPatch?.carLabel ?? conv.activeEntities.carLabel ?? null,
      executionStatus: execStatus,
      verified: res.intent === 'EXECUTED' && Boolean(res.verified),
      latencyMs: Date.now() - startedAt,
      clarificationNeeded: res.intent === 'CLARIFY',
      configVersion: activeLearning.version,
    });
    return { ...res, requestCategory: res.requestCategory ?? requestCategory, conversationId: conv.id };
  };

  // 0. Idempotency check (prevents duplicate execution from voice recognition retries or flaky networks)
  if (input.idempotencyKey) {
    const prev = await checkIdempotentOperation(db, auth.userId, input.idempotencyKey);
    if (prev && prev.status === 'EXECUTED') {
      return finish({
        intent: 'EXECUTED',
        language: lang,
        verified: true,
        operationId: prev.id,
        riskLevel: 'READ',
        reply: L(lang, {
          en: 'This request was already processed (duplicate ignored).',
          hi: 'यह अनुरोध पहले ही पूरा हो चुका है।',
          hinglish: 'Ye request pehle hi ho chuki hai (duplicate ignore kiya).',
        }),
        speech: 'Already processed.',
        suggestions: SUGGESTIONS[lang],
      });
    }
  }

  // Load persistent session context (per authenticated admin)
  const session = await loadSessionContext(db, auth.userId);
  const ctxUnitId = input.unitId ?? conv.activeEntities.unitId ?? session.context.lastUnitIds?.[0];
  const refs = hasContextualReference(input.message);
  const tLow = input.message.toLowerCase();

  // Normalize Hinglish spoken words & typos for downstream matching
  const spokenVal = parseSpokenNumber(input.message);
  const normalizedMsg =
    spokenVal !== null && !/\d/.test(input.message) && /meter|odometer|reading|rent|price|deposit|kiraya|मीटर|किराया/.test(tLow)
      ? `${input.message} ${spokenVal}`
      : input.message;

  // 1. A short "haan / yes / confirm" or "nahi / cancel" decides the change request waiting for this admin.
  const pending = await pendingProposal(db, auth.userId);
  const decision = pending ? confirmationOf(input.message) : null;
  const isPriceMergeOrCorrection =
    refs.correctionRef ||
    extractNumericCorrection(input.message) !== null ||
    (/^\s*(?:nahi|no|not|arey\s+nahi)\s*,?\s*₹?\s*\d{2,7}\s*[.!।]*\s*$/i.test(input.message.trim())) ||
    (/^\s*(?:aur\s+)?weekend\s+ka\s+₹?\s*\d{2,7}/i.test(input.message.trim()));

  if (pending && decision === 'confirm' && !isPriceMergeOrCorrection) {
    const res = await confirmReply(auth, pending.id, lang, ip, 'voice_confirm');
    await saveSessionContext(db, auth.userId, { lastIntent: res.intent }, res.intent === 'PROPOSAL' ? { pendingProposalId: pending.id } : { pendingProposalId: null, clearDraft: true });
    if (res.intent === 'EXECUTED' && conv.activeEntities.unitId) {
      await upsertMemory(db, auth.userId, {
        category: 'topic',
        key: 'last_updated_car',
        value: { unitId: conv.activeEntities.unitId, carLabel: conv.activeEntities.carLabel },
        summary: `${conv.activeEntities.carLabel ?? 'Car'} update kiya gaya tha: ${res.rows?.map((r) => `${r.subtitle} ${r.value}`).join(', ') ?? ''}`,
        sourceConversationId: conv.id,
        ttlDays: 30,
      });
    }
    return finish(res);
  }
  if (pending && ((decision === 'cancel' && !isPriceMergeOrCorrection) || refs.cancelPending)) {
    await cancelProposal(db, auth, pending.id);
    await saveSessionContext(db, auth.userId, { lastIntent: 'CANCELLED' }, { pendingProposalId: null, clearDraft: true });
    return finish({ intent: 'CANCELLED', language: lang, reply: L(lang, { en: 'Cancelled. Nothing was changed.', hi: 'रद्द कर दिया। कुछ नहीं बदला।', hinglish: 'Cancel kar diya. Kuch nahi badla.' }), speech: L(lang, { en: 'Cancelled.', hi: 'रद्द।', hinglish: 'Cancel kar diya.' }), suggestions: SUGGESTIONS[lang] });
  }

  // 1.0 Booking & refund proposal commands by reference (Hinglish / Hindi / English) — always require Confirm UI tap.
  const refMatch = input.message.match(/\b((?:PCR|PRD)-?[A-Z0-9-]{4,24})\b/i);
  if (refMatch) {
    const ref = refMatch[1]!.toUpperCase();
    const wantsRefund = /\b(refund|paise\s+wapas|रिफंड)\b/i.test(tLow);
    const wantsApprove = /\b(approve|confirm|accept|pass|manzoor|मंजूर|अप्रूव)\b/i.test(tLow);
    const wantsReject = /\b(reject|deny|decline|mana|रिजेक्ट|रद्द)\b/i.test(tLow);

    if (wantsRefund && (wantsApprove || wantsReject)) {
      if (auth.role !== 'ADMIN') {
        return finish({
          intent: 'WRITE_REFUSED',
          language: lang,
          reply: L(lang, {
            en: 'Only an Admin can approve or reject refund requests (D-037).',
            hi: 'सिर्फ़ एडमिन ही रिफंड अप्रूव या रिजेक्ट कर सकता है।',
            hinglish: 'Sirf Admin hi refund approve ya reject kar sakta hai (D-037).',
          }),
          speech: L(lang, { en: 'Only an admin can decide refunds.', hi: 'सिर्फ़ एडमिन रिफंड तय कर सकता है।', hinglish: 'Sirf admin refund decide kar sakta hai.' }),
          suggestions: SUGGESTIONS[lang],
        });
      }
      const rfRow = await one<{ id: string; reference: string; suggested_paise: number }>(
        db,
        `SELECT r.id, b.reference, r.suggested_paise
           FROM refund_requests r JOIN bookings b ON b.id = r.booking_id
          WHERE upper(b.reference) = $1 AND r.status = 'PENDING'
          ORDER BY r.created_at DESC LIMIT 1`,
        [ref],
      );
      if (!rfRow) {
        return finish({
          intent: 'ANSWER',
          language: lang,
          reply: L(lang, {
            en: `No pending refund request found for booking ${ref}.`,
            hi: `बुकिंग ${ref} के लिए कोई पेंडिंग रिफंड नहीं मिला।`,
            hinglish: `Booking ${ref} ke liye koi pending refund request nahi mili.`,
          }),
          speech: `Booking ${ref} ka pending refund nahi mila.`,
          suggestions: SUGGESTIONS[lang],
        });
      }
      const amtMatch = input.message.match(/₹\s*(\d{2,7})|\b(\d{2,7})\s*(?:rs|rupee|rupaye|rupye|रुपये)?\b/i);
      const parsedRupees = amtMatch ? Number(amtMatch[1] ?? amtMatch[2]) : null;
      const reasonMatch = input.message.match(/(?:reason|kyunki|wajah|note)\s*[:=-]?\s*(.+)$/i);
      const action: PlannedAction = wantsApprove
        ? {
            kind: 'APPROVE_REFUND',
            refundRequestId: rfRow.id,
            reference: rfRow.reference,
            amountPaise: parsedRupees && parsedRupees > 0 ? parsedRupees * 100 : Number(rfRow.suggested_paise),
            note: reasonMatch?.[1]?.trim().slice(0, 200),
          }
        : {
            kind: 'REJECT_REFUND',
            refundRequestId: rfRow.id,
            reference: rfRow.reference,
            note: reasonMatch?.[1]?.trim().slice(0, 200) || 'Rejected per policy',
          };
      const proposal = await saveProposal(db, auth, input.message, [action]);
      await saveSessionContext(db, auth.userId, { lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      const actLabel = proposal.actions[0]!.after;
      return finish({
        intent: 'PROPOSAL',
        requestCategory: 'FLEET_OPERATION',
        riskLevel: 'CRITICAL',
        language: lang,
        proposal,
        reply: L(lang, {
          en: `Ready to ${wantsApprove ? 'approve' : 'reject'} refund for ${rfRow.reference} (${actLabel}). Because this moves money, please tap Confirm on screen.`,
          hi: `${rfRow.reference} का रिफंड (${actLabel}) तैयार है। कृपया स्क्रीन पर कन्फर्म बटन दबाएँ।`,
          hinglish: `${rfRow.reference} ka refund (${actLabel}) ready hai. Money action hai, isliye screen par Confirm button tap karein.`,
        }),
        speech: `Please tap Confirm on screen for refund ${rfRow.reference}.`,
        suggestions: SUGGESTIONS[lang],
      });
    }

    if (!wantsRefund && (wantsApprove || wantsReject)) {
      const bRow = await one<{ id: string; reference: string; status: string }>(
        db,
        `SELECT id, reference, status FROM bookings WHERE upper(reference) = $1 LIMIT 1`,
        [ref],
      );
      if (!bRow) {
        return finish({
          intent: 'ANSWER',
          language: lang,
          reply: L(lang, {
            en: `No booking found with reference ${ref}.`,
            hi: `बुकिंग ${ref} नहीं मिली।`,
            hinglish: `Booking ${ref} nahi mili.`,
          }),
          speech: `Booking ${ref} nahi mili.`,
          suggestions: SUGGESTIONS[lang],
        });
      }
      if (wantsApprove && bRow.status !== 'IN_REVIEW') {
        return finish({
          intent: 'ANSWER',
          language: lang,
          reply: `Booking ${bRow.reference} abhi ${bRow.status} status mein hai; sirf IN_REVIEW booking approve ho sakti hai.`,
          speech: `Booking ${bRow.reference} review mein nahi hai.`,
          suggestions: SUGGESTIONS[lang],
        });
      }
      if (wantsReject && bRow.status !== 'IN_REVIEW' && bRow.status !== 'APPROVED') {
        return finish({
          intent: 'ANSWER',
          language: lang,
          reply: `Booking ${bRow.reference} abhi ${bRow.status} status mein hai; sirf unpaid booking reject ho sakti hai.`,
          speech: `Booking ${bRow.reference} reject nahi ho sakti.`,
          suggestions: SUGGESTIONS[lang],
        });
      }
      const reasonMatch = input.message.match(/(?:reason|kyunki|wajah|note)\s*[:=-]?\s*(.+)$/i);
      const action: PlannedAction = wantsApprove
        ? { kind: 'APPROVE_BOOKING', bookingId: bRow.id, reference: bRow.reference, note: reasonMatch?.[1]?.trim().slice(0, 200) }
        : { kind: 'REJECT_BOOKING', bookingId: bRow.id, reference: bRow.reference, reason: reasonMatch?.[1]?.trim().slice(0, 200) || 'Documents need verification' };
      const proposal = await saveProposal(db, auth, input.message, [action]);
      await saveSessionContext(db, auth.userId, { lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      return finish({
        intent: 'PROPOSAL',
        requestCategory: 'FLEET_OPERATION',
        riskLevel: 'HIGH',
        language: lang,
        proposal,
        reply: L(lang, {
          en: `Ready to ${wantsApprove ? 'approve' : 'reject'} booking ${bRow.reference}. Please tap Confirm on screen.`,
          hi: `बुकिंग ${bRow.reference} को ${wantsApprove ? 'अप्रूव' : 'रिजेक्ट'} करने के लिए स्क्रीन पर कन्फर्म बटन दबाएँ।`,
          hinglish: `Booking ${bRow.reference} ko ${wantsApprove ? 'approve' : 'reject'} karne ke liye ready hoon. Screen par Confirm button tap karein.`,
        }),
        speech: `Please tap Confirm on screen for booking ${bRow.reference}.`,
        suggestions: SUGGESTIONS[lang],
      });
    }
  }

  // 1a. Live Application Capability Discovery ("App mein kya supported hai?", "WhatsApp integration connected hai?")
  if (/(kya\s+kya\s+supported|capabilities|supported\s+features|which\s+features|connected\s+hai|integration\s+status)/i.test(tLow)) {
    const caps = await getApplicationCapabilities();
    const wantsWhatsapp = /whatsapp/i.test(tLow);
    if (wantsWhatsapp) {
      const n = caps.find((c) => c.id === 'notifications')!;
      return finish({
        intent: 'ANSWER',
        requestCategory: 'INFORMATION_REQUEST',
        language: lang,
        riskLevel: 'READ',
        reply: `WhatsApp provider abhi connect nahi hai. Current status: ${n.note ?? n.summary}`,
        speech: 'WhatsApp provider abhi connect nahi hai.',
        rows: [{ title: n.name, subtitle: n.note ?? n.summary, value: n.supportStatus }],
        suggestions: SUGGESTIONS[lang],
      });
    }
    return finish({
      intent: 'ANSWER',
      requestCategory: 'INFORMATION_REQUEST',
      language: lang,
      riskLevel: 'READ',
      reply: `Paradise mein ${caps.length} modules registered hain (${caps.filter((c) => c.supportStatus === 'live').length} live, baaki external keys ya dev workflow par hain).`,
      speech: `${caps.length} modules registered hain.`,
      rows: caps.map((c) => ({ title: c.name, subtitle: c.note ?? c.summary, value: c.supportStatus })),
      suggestions: SUGGESTIONS[lang],
    });
  }

  // 1a-2. Undo shortcut ("Jo change kiya tha usko undo kro", "Pichle wale ko restore karo")
  if (/\b(undo|revert|restore|rollback)\b/i.test(tLow) && !pending && !/booking|Booking|password|backup/i.test(input.message)) {
    if (!hasPermission(auth, 'vehicles:manage')) {
      return finish({
        intent: 'WRITE_REFUSED',
        requestCategory: 'DATABASE_UPDATE',
        language: lang,
        riskLevel: 'HIGH',
        reply: L(lang, { en: 'Undo requires the vehicles:manage permission.', hi: 'Undo करने के लिए अनुमति चाहिए।', hinglish: 'Undo karne ke liye vehicles:manage permission chahiye.' }),
        speech: 'Permission chahiye.',
        suggestions: SUGGESTIONS[lang],
      });
    }
    const last = await one<{ id: string; field_label: string; unit_id: string | null; old_value: unknown; new_value: unknown; vehicle_name: string | null }>(
      db,
      `SELECT c.id::text AS id, c.field_label, c.unit_id, c.old_value, c.new_value, v.name AS vehicle_name
         FROM vehicle_field_changes c
         LEFT JOIN vehicles v ON v.id = c.vehicle_id
        WHERE c.admin_id = $1
          AND c.source <> 'UNDO'
          AND ($2::uuid IS NULL OR c.unit_id = $2)
          AND NOT EXISTS (SELECT 1 FROM vehicle_field_changes u WHERE u.reverted_change_id = c.id)
        ORDER BY c.id DESC LIMIT 1`,
      [auth.userId, ctxUnitId ?? null],
    );
    if (!last) {
      return finish({
        intent: 'ANSWER',
        requestCategory: 'DATABASE_UPDATE',
        language: lang,
        riskLevel: 'READ',
        reply: L(lang, { en: 'No recent vehicle change found to undo.', hi: 'Undo करने के लिए कोई हालिया बदलाव नहीं मिला।', hinglish: 'Undo karne ke liye koi recent change nahi mila.' }),
        speech: 'Koi recent change nahi mila.',
        suggestions: SUGGESTIONS[lang],
      });
    }
    const undone = await undoVehicleChange(auth, last.id, 'Undone via Paradise Intelligence assistant', ip);
    return finish({
      intent: 'EXECUTED',
      requestCategory: 'DATABASE_UPDATE',
      language: lang,
      verified: undone.verified,
      operationId: undone.operationId,
      riskLevel: 'HIGH',
      reply: `Ho gaya! ${last.vehicle_name ?? 'Vehicle'} ka ${last.field_label} wapas purani value par restore aur verify kar diya.`,
      speech: `Ho gaya, ${last.field_label} undo ho gaya.`,
      rows: undone.changedFields.map((f) => ({ title: f.label, subtitle: `${f.oldDisplay} → ${f.newDisplay}`, value: 'Verified' })),
      suggestions: SUGGESTIONS[lang],
    });
  }

  // 1a-3. Runtime Configuration Change ("Insurance expire hone se 15 din pehle alert bhejna", "Review window 60 min kar do")
  const alertDaysMatch = /(insurance|puc|fitness|road\s*tax|permit|service).*?(\d{1,3})\s*(?:din|days?)\s*(?:pehle|before|alert)?/i.exec(tLow);
  const serviceKmMatch = /service.*?(\d{3,5})\s*km\s*(?:pehle|before)/i.exec(tLow);
  const reviewWinMatch = /review\s+window.*?(\d{2,4})\s*(?:min|minute|minutes)?/i.exec(tLow);
  if ((alertDaysMatch && /alert|pehle|before|reminder|warning/i.test(tLow)) || serviceKmMatch || reviewWinMatch) {
    if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
      return finish({
        intent: 'WRITE_REFUSED',
        requestCategory: 'CONFIGURATION_CHANGE',
        language: lang,
        riskLevel: 'MODERATE',
        reply: L(lang, { en: 'Changing alert/system settings requires pricing:manage permission or Admin role.', hi: 'सेटिंग बदलने के लिए अनुमति चाहिए।', hinglish: 'Alert ya system settings badalne ke liye pricing:manage permission ya Admin role chahiye.' }),
        speech: 'Permission chahiye.',
        suggestions: SUGGESTIONS[lang],
      });
    }
    const curSettings = await getSettings();
    let settingPath = '';
    let label = '';
    let fromVal: unknown;
    let toVal: unknown;
    if (serviceKmMatch) {
      settingPath = 'alerts.serviceAlertKm';
      label = 'Service alert threshold (km)';
      fromVal = curSettings.alerts.serviceAlertKm;
      toVal = Math.max(100, Math.min(10000, Number(serviceKmMatch[1])));
    } else if (reviewWinMatch) {
      settingPath = 'reviewWindowMinutes';
      label = 'Booking review window (minutes)';
      fromVal = curSettings.reviewWindowMinutes;
      toVal = Math.max(15, Math.min(1440, Number(reviewWinMatch[1])));
    } else if (alertDaysMatch) {
      const kind = alertDaysMatch[1]!.toLowerCase().replace(/\s+/g, '');
      const days = Math.max(1, Math.min(180, Number(alertDaysMatch[2])));
      const map: Record<string, [string, string, number]> = {
        insurance: ['alerts.insuranceAlertDays', 'Insurance expiry alert (days before)', curSettings.alerts.insuranceAlertDays],
        puc: ['alerts.pucAlertDays', 'PUC expiry alert (days before)', curSettings.alerts.pucAlertDays],
        fitness: ['alerts.fitnessAlertDays', 'Fitness expiry alert (days before)', curSettings.alerts.fitnessAlertDays],
        roadtax: ['alerts.roadTaxAlertDays', 'Road tax alert (days before)', curSettings.alerts.roadTaxAlertDays],
        permit: ['alerts.permitAlertDays', 'Permit alert (days before)', curSettings.alerts.permitAlertDays],
        service: ['alerts.serviceAlertDays', 'Service alert (days before)', curSettings.alerts.serviceAlertDays],
      };
      [settingPath, label, fromVal] = map[kind] ?? ['alerts.insuranceAlertDays', 'Insurance expiry alert (days before)', curSettings.alerts.insuranceAlertDays];
      toVal = days;
    }
    if (settingPath) {
      const proposal = await saveProposal(db, auth, input.message, [{ kind: 'UPDATE_SETTING', settingPath, label, from: fromVal, to: toVal, reason: input.message }]);
      await saveSessionContext(db, auth.userId, { lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      return finish({
        intent: 'PROPOSAL',
        requestCategory: 'CONFIGURATION_CHANGE',
        language: lang,
        riskLevel: 'MODERATE',
        affectedCount: 1,
        proposal,
        reply: L(lang, {
          en: `Ready to update ${label}: ${String(fromVal)} → ${String(toVal)}. Tap Confirm or say "yes".`,
          hi: `${label} बदलने के लिए तैयार: ${String(fromVal)} → ${String(toVal)}। कन्फर्म दबाएँ या "हाँ" बोलें।`,
          hinglish: `Ye change karne se pehle ek baar confirm kar do: ${label} ${String(fromVal)} se ${String(toVal)} ho jayega.`,
        }),
        speech: `${label} ${String(toVal)} karne ke liye confirm karo.`,
        rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
        suggestions: [],
      });
    }
  }

  // 1a-4. Software / UI / Feature / Bug-fix / Workflow / Integration requests -> REAL Change Request queue (never fake code edits!)
  const hasRealFleetMutationOnly =
    /\b(odometer|meter|reading|rent|price|kiraya|deposit|colour|color|insurance\s+\d|puc\s+\d|registration|number\s+plate)\b/i.test(tLow) &&
    !/\b(dashboard|homepage|home\s+page|graph|chart|design|premium|bug|crash|whatsapp|notification\s+nahi|filter\s+add|feature\s+add|naya\s+feature|android\s+aur\s+website|documents\s+approve)\b/i.test(tLow);
  if (isDevChangeCategory(requestCategory) && !hasRealFleetMutationOnly) {
    const cr = await createChangeRequest(db, auth, input.message, requestCategory, conv.id, ip);
    return finish({
      intent: 'ANSWER',
      requestCategory,
      language: lang,
      riskLevel: cr.riskLevel,
      changeRequest: cr,
      reply: L(lang, {
        en: `Got it! This is a ${requestCategory.replace(/_/g, ' ').toLowerCase()} (${cr.riskLevel} risk). I prepared an implementation plan with ${cr.affectedFiles.length} affected files and saved it for approval — no source code has been modified yet.`,
        hi: `समझ गया! यह एक ${requestCategory.replace(/_/g, ' ').toLowerCase()} है (${cr.riskLevel} risk)। मैंने ${cr.affectedFiles.length} फ़ाइलों का प्लान approval के लिए सेव कर दिया है — अभी कोड नहीं बदला गया है।`,
        hinglish: `Haan, samajh gaya! Ye ek ${requestCategory.replace(/_/g, ' ').toLowerCase()} hai (${cr.riskLevel} risk). Maine ${cr.affectedFiles.length} affected files aur test checks ke saath implementation plan approval queue mein save kar diya hai — abhi code modify nahi hua hai.`,
      }),
      speech: `Plan ready hai aur approval queue mein save ho gaya. Abhi code change nahi hua.`,
      rows: cr.affectedFiles.slice(0, 6).map((f) => ({ title: f, subtitle: cr.requestCategory.replace(/_/g, ' '), value: cr.riskLevel })),
      suggestions: SUGGESTIONS[lang],
    });
  }

  // 1a-7. Smart Coupon & Discount Management (Hinglish voice/text control, preview + confirm + DB verify)
  // Uppercase code regex has NO /i flag so lowercase English "weekend" never hijacks temporary pricing commands!
  const mentionsCoupon = /\b(coupon|coupons|promo|voucher|discount\s+code|कूपन)\b/i.test(tLow) || /\b(PARADISE[A-Z0-9_-]+|WEEKEND[A-Z0-9_-]+|SAVE[A-Z0-9_-]+)\b/.test(input.message);
  if (mentionsCoupon || (/\b(discount|off)\b/i.test(tLow) && /(sirf|only|lagao|banao|create|karo)/i.test(tLow) && !/booking|confirm/i.test(tLow))) {
    const allCoupons = await listCoupons(db);
    // Read-only list active/all coupons
    if (/(active|saare|sabhi|all|list|show|dikhao|batao|btao)/i.test(tLow) && !/(banao|create|lagao|band|pause|stop|activate|chalu|expiry|limit|maximum)/i.test(tLow)) {
      const onlyActive = /active/i.test(tLow);
      const list = onlyActive ? allCoupons.filter((c) => c.effectiveStatus === 'ACTIVE') : allCoupons;
      return finish({
        intent: 'ANSWER',
        requestCategory: 'INFORMATION_REQUEST',
        language: lang,
        riskLevel: 'READ',
        reply: list.length
          ? `${list.length} ${onlyActive ? 'active ' : ''}coupons mile: ${list.slice(0, 6).map((c) => `${c.code} (${c.discountType === 'PERCENTAGE' ? `${c.discountValue}%` : rs(c.discountValue)})`).join(', ')}.`
          : `Abhi koi ${onlyActive ? 'active ' : ''}coupon nahi hai.`,
        speech: `${list.length} coupons mile.`,
        rows: list.slice(0, 10).map((c) => ({
          title: `${c.code} · ${c.name}`,
          subtitle: `${c.effectiveStatus} · ${c.redeemedCount} redeemed`,
          value: c.discountType === 'PERCENTAGE' ? `${c.discountValue}% off` : c.discountType === 'FIXED' ? `${rs(c.discountValue)} off` : c.addonBenefit ?? 'Add-on',
        })),
        suggestions: SUGGESTIONS[lang],
      });
    }

    // Find explicit coupon code in message (excluding common words) or fall back to conversation context
    const explicitCodeMatch = /\b([A-Z][A-Z0-9_-]{3,23})\b/.exec(input.message);
    const codeInMsg =
      explicitCodeMatch && !/^(PARADISE|CRETA|SCORPIO|SWIFT|BALENO|DZIRE|BREZZA|ERTIGA|INNOVA|THAR|ALCAZAR|HYRYDER|SUV|SUVS|ACTIVE|PAUSED|WEEKEND|BHILAI|DURG|RAJNANDGAON|ADMIN|DECEMBER|JANUARY)$/.test(explicitCodeMatch[1]!)
        ? explicitCodeMatch[1]!.toUpperCase()
        : null;
    const targetCoupon =
      (codeInMsg ? allCoupons.find((c) => c.code.toUpperCase() === codeInMsg) : null) ??
      (conv.activeEntities.lastCouponId ? allCoupons.find((c) => c.id === conv.activeEntities.lastCouponId) : null) ??
      (conv.activeEntities.lastCouponCode ? allCoupons.find((c) => c.code.toUpperCase() === conv.activeEntities.lastCouponCode!.toUpperCase()) : null) ??
      allCoupons[0] ??
      null;

    // Deactivate / pause / reactivate
    if (/(band|deactivate|disable|pause|rok|stop)/i.test(tLow) || /(dobara\s+activate|reactivate|activate|chalu|resume)/i.test(tLow)) {
      if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
        return finish({ intent: 'WRITE_REFUSED', requestCategory: 'CONFIGURATION_CHANGE', language: lang, riskLevel: 'HIGH', reply: 'Coupons manage karne ke liye pricing:manage permission chahiye.', speech: 'Permission chahiye.', suggestions: SUGGESTIONS[lang] });
      }
      if (!targetCoupon) {
        return finish({ intent: 'CLARIFY', requestCategory: 'CONFIGURATION_CHANGE', language: lang, reply: 'Kaunsa coupon band ya activate karna hai? Coupon code batayein.', speech: 'Kaunsa coupon?', suggestions: SUGGESTIONS[lang] });
      }
      const toStatus: 'ACTIVE' | 'PAUSED' | 'INACTIVE' = /pause/i.test(tLow) ? 'PAUSED' : /(band|deactivate|disable|rok|stop)/i.test(tLow) ? 'INACTIVE' : 'ACTIVE';
      const proposal = await saveProposal(db, auth, input.message, [
        { kind: 'TOGGLE_COUPON', couponId: targetCoupon.id, code: targetCoupon.code, fromStatus: targetCoupon.status === 'ARCHIVED' ? 'INACTIVE' : targetCoupon.status, toStatus },
      ]);
      await saveSessionContext(db, auth.userId, { lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      return finish(
        {
          intent: 'PROPOSAL',
          requestCategory: 'CONFIGURATION_CHANGE',
          language: lang,
          riskLevel: 'MODERATE',
          proposal,
          reply: `${targetCoupon.code} coupon ko ${toStatus} karne ke liye confirm kar dein.`,
          speech: `${targetCoupon.code} ko ${toStatus} kar doon?`,
          rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
          suggestions: [],
        },
        { lastCouponId: targetCoupon.id, lastCouponCode: targetCoupon.code, lastTopic: 'coupon' },
      );
    }

    // Update existing coupon: expiry, max uses per customer, max discount cap
    if (/(expiry|expire|valid\s+till|maximum\s+\d+\s+baar|per\s+customer|maximum\s+discount|discount\s+limit|cap)/i.test(tLow) && !/(banao|create|new\s+coupon|ek\s+coupon)/i.test(tLow)) {
      if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
        return finish({ intent: 'WRITE_REFUSED', requestCategory: 'CONFIGURATION_CHANGE', language: lang, riskLevel: 'HIGH', reply: 'Coupons update karne ke liye pricing:manage permission chahiye.', speech: 'Permission chahiye.', suggestions: SUGGESTIONS[lang] });
      }
      if (!targetCoupon) {
        return finish({ intent: 'CLARIFY', requestCategory: 'CONFIGURATION_CHANGE', language: lang, reply: 'Kis coupon ko update karna hai? Coupon code batayein.', speech: 'Kaunsa coupon?', suggestions: SUGGESTIONS[lang] });
      }
      const expiryParsed = /(expiry|expire|valid)/i.test(tLow) ? parseNaturalDate(input.message) : null;
      const perCustMatch = /(?:maximum|max)\s*(\d{1,3})\s*(?:baar|times?)/i.exec(tLow);
      const capMatch = /(?:discount\s+limit|maximum\s+discount|cap).*?(\d{2,6})/i.exec(tLow.replace(/,/g, ''));

      let patch: Record<string, unknown> | null = null;
      let changesLabel = '';
      let before = '';
      let after = '';
      if (expiryParsed) {
        patch = { expiresAt: `${expiryParsed}T23:59:59+05:30` };
        changesLabel = 'Coupon expiry';
        before = targetCoupon.expiresAt ? targetCoupon.expiresAt.slice(0, 10) : 'No expiry';
        after = expiryParsed;
      } else if (perCustMatch) {
        const limit = Number(perCustMatch[1]);
        patch = { maxUsesPerCustomer: limit };
        changesLabel = 'Max uses per customer';
        before = targetCoupon.maxUsesPerCustomer ? `${targetCoupon.maxUsesPerCustomer}×` : 'Unlimited';
        after = `${limit}×`;
      } else if (capMatch) {
        const capPaise = Number(capMatch[1]) * 100;
        patch = { maxDiscountPaise: capPaise };
        changesLabel = 'Max discount cap';
        before = targetCoupon.maxDiscountPaise ? rs(targetCoupon.maxDiscountPaise) : 'No cap';
        after = rs(capPaise);
      }
      if (patch) {
        const proposal = await saveProposal(db, auth, input.message, [
          { kind: 'UPDATE_COUPON', couponId: targetCoupon.id, code: targetCoupon.code, changesLabel, before, after, patch },
        ]);
        await saveSessionContext(db, auth.userId, { lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
        return finish(
          {
            intent: 'PROPOSAL',
            requestCategory: 'CONFIGURATION_CHANGE',
            language: lang,
            riskLevel: 'MODERATE',
            proposal,
            reply: `${targetCoupon.code} ka ${changesLabel} ${before} se ${after} karne ke liye confirm kar dein.`,
            speech: `${targetCoupon.code} update kar doon?`,
            rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
            suggestions: [],
          },
          { lastCouponId: targetCoupon.id, lastCouponCode: targetCoupon.code, lastTopic: 'coupon' },
        );
      }
    }

    // Create coupon ("Saari cars mein 10 percent ka coupon bana do", "PARADISE500 naam se 500 rupaye off", "Sirf Creta aur Scorpio pe 15% discount", "Weekend ke liye 20%")
    if (/(banao|bana\s*do|create|lagao|discount|off)/i.test(tLow)) {
      if (!hasPermission(auth, 'pricing:manage') && auth.role !== 'ADMIN') {
        return finish({ intent: 'WRITE_REFUSED', requestCategory: 'CONFIGURATION_CHANGE', language: lang, riskLevel: 'HIGH', reply: 'Coupon banane ke liye pricing:manage permission chahiye.', speech: 'Permission chahiye.', suggestions: SUGGESTIONS[lang] });
      }
      const pctM = /(\d{1,2})\s*(?:%|percent|pratishat)/i.exec(tLow);
      const rsM = /(?:₹|rs\.?\s*)?(\d{2,5})\s*(?:rupaye|rupees?|rs|off)/i.exec(tLow.replace(/,/g, ''));
      if (!pctM && !rsM) {
        return finish({ intent: 'CLARIFY', requestCategory: 'CONFIGURATION_CHANGE', language: lang, reply: 'Coupon par kitna discount rakhna hai? Jaise "10 percent" ya "500 rupaye off".', speech: 'Kitna discount rakhna hai?', suggestions: SUGGESTIONS[lang] });
      }
      const discountType: 'PERCENTAGE' | 'FIXED' = pctM ? 'PERCENTAGE' : 'FIXED';
      const discountValue = pctM ? Number(pctM[1]) : Number(rsM![1]) * 100;
      const isAutoCode = /automatic\s+code|auto\s+code/i.test(tLow) || !codeInMsg;
      const code = !isAutoCode && codeInMsg ? codeInMsg : await generateUniqueCouponCode(db, { prefix: /weekend/i.test(tLow) ? 'WEEKEND' : 'PARADISE', discountType, discountValue });

      // Scope resolution (ALL vs specific VEHICLES vs CATEGORIES)
      const vehiclesAll = await query<{ id: string; name: string; category: 'Hatchback' | 'Sedan' | 'SUV' | 'Luxury'; base_price_paise: number }>(db, `SELECT id, name, category, base_price_paise FROM vehicles WHERE is_active`);
      const pickedVehicles = vehiclesAll.filter((v) => {
        const firstWord = v.name.split(/\s+/)[0]!.toLowerCase();
        return firstWord.length >= 3 && new RegExp(`\\b${firstWord}\\b`, 'i').test(tLow);
      });
      const catMatches: ('Hatchback' | 'Sedan' | 'SUV' | 'Luxury')[] = [];
      if (/\bsuvs?\b/i.test(tLow)) catMatches.push('SUV');
      if (/\bsedans?\b/i.test(tLow)) catMatches.push('Sedan');
      if (/\bhatchbacks?\b/i.test(tLow)) catMatches.push('Hatchback');
      if (/\bluxury\b/i.test(tLow)) catMatches.push('Luxury');

      const scope: 'ALL' | 'VEHICLES' | 'CATEGORIES' = pickedVehicles.length > 0 ? 'VEHICLES' : catMatches.length > 0 ? 'CATEGORIES' : 'ALL';
      const cities: string[] = [];
      if (/bhilai/i.test(tLow)) cities.push('BHILAI');
      if (/durg/i.test(tLow)) cities.push('DURG');
      if (/rajnandgaon/i.test(tLow)) cities.push('RAJNANDGAON');

      const wkRange = /weekend/i.test(tLow) ? parseNaturalDateRange('this weekend') : null;
      const startsAt = wkRange ? `${wkRange.from}T00:00:00+05:30` : null;
      const expiresAt = wkRange ? `${wkRange.to}T23:59:59+05:30` : null;
      const capM = /(?:cap|limit|maximum).*?(\d{3,6})/i.exec(tLow.replace(/,/g, ''));
      const maxDiscountPaise = capM ? Number(capM[1]) * 100 : null;
      const perCustM = /(?:maximum|max)\s*(\d{1,3})\s*(?:baar|times?)/i.exec(tLow);
      const maxUsesPerCustomer = perCustM ? Number(perCustM[1]) : null;
      const affectedModels = scope === 'VEHICLES' ? pickedVehicles : scope === 'CATEGORIES' ? vehiclesAll.filter((v) => catMatches.includes(v.category)) : vehiclesAll;
      const maxDailyPaise = affectedModels.reduce((m, v) => Math.max(m, v.base_price_paise), 0);
      const exposurePerDay = discountType === 'PERCENTAGE' ? Math.round((maxDailyPaise * discountValue) / 100) : discountValue;
      const cappedExposure = maxDiscountPaise !== null ? Math.min(exposurePerDay, maxDiscountPaise) : exposurePerDay;
      const scopeLabel =
        scope === 'VEHICLES'
          ? pickedVehicles.map((v) => v.name.split(' ')[0]).join(', ')
          : scope === 'CATEGORIES'
            ? catMatches.join(', ')
            : `All ${vehiclesAll.length} eligible cars`;

      const proposal = await saveProposal(db, auth, input.message, [
        {
          kind: 'CREATE_COUPON',
          code,
          name: `${scopeLabel} ${discountType === 'PERCENTAGE' ? `${discountValue}%` : rs(discountValue)} Off`.slice(0, 100),
          discountType,
          discountValue,
          maxDiscountPaise,
          minBookingPaise: 0,
          scope,
          applicableVehicleIds: scope === 'VEHICLES' ? pickedVehicles.map((v) => v.id) : [],
          applicableCategories: scope === 'CATEGORIES' ? catMatches : [],
          applicableCities: cities,
          startsAt,
          expiresAt,
          unlimitedUses: false,
          maxTotalRedemptions: 100,
          maxUsesPerCustomer,
          exposureSummary: `Max ~${rs(cappedExposure)}/day per booking (100 redemptions limit)`,
          scopeLabel,
        },
      ]);
      await saveSessionContext(db, auth.userId, { lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      return finish(
        {
          intent: 'PROPOSAL',
          requestCategory: 'CONFIGURATION_CHANGE',
          language: lang,
          riskLevel: scope === 'ALL' || discountValue >= 20 ? 'HIGH' : 'MODERATE',
          affectedCount: affectedModels.length,
          proposal,
          reply: `Haan, ${scopeLabel} ke liye ${discountType === 'PERCENTAGE' ? `${discountValue}%` : rs(discountValue)} discount coupon ${code} ready hai${wkRange ? ` (${wkRange.from} → ${wkRange.to})` : ''}. Max exposure ~${rs(cappedExposure)}/day per booking (100 uses limit). Kya ise abhi activate kar doon?`,
          speech: `${code} coupon ready hai. Kya activate kar doon?`,
          rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.after })),
          suggestions: [],
        },
        { lastCouponCode: code, lastTopic: 'coupon' },
      );
    }
  }

  // 1a-5. Learned Hinglish availability intent ("Car ko available krdo", "Isko active karna", "Booking ke liye open kro", "Gaadi ab rent pe deni hai")
  // Always checks LIVE DB business rules (active booking / maintenance block / RBAC) before proposing anything!
  if (matchLearnedAvailabilityIntent(input.message, activeLearning.config) && !/nahi|mat|band|unavailable|list|dikhao|batao/i.test(tLow)) {
    const isRef = /\b(isko|iske|iski|iska|same|this|gaadi|gadi|car)\b/i.test(tLow);
    const searchRes = await searchVehicles(db, input.message, auth, { includeRetired: true, contextUnitId: ctxUnitId });
    const picked =
      searchRes.matches.length === 1
        ? searchRes.matches[0]!.unit
        : isRef && ctxUnitId && searchRes.matches.length !== 1 && searchRes.matches.length === 0
          ? await unitDetail(db, ctxUnitId, hasPermission(auth, 'reports:view'))
          : null;
    if (!picked) {
      if (searchRes.matches.length > 1) {
        return finish({
          intent: 'CLARIFY',
          requestCategory: 'FLEET_OPERATION',
          language: lang,
          reply: `Kai cars match hui hain — kaunsi car available karni hai? Registration number ya poora naam batayein.`,
          speech: 'Kaunsi car available karni hai?',
          rows: searchRes.matches.slice(0, 6).map((m) => ({ title: carName(m.unit), subtitle: m.unit.state, value: m.unit.status, unitId: m.unit.unitId })),
          suggestions: SUGGESTIONS[lang],
        });
      }
      return finish({
        intent: 'CLARIFY',
        requestCategory: 'FLEET_OPERATION',
        language: lang,
        reply: `Kaunsi car ko booking ke liye available karna hai? Naam ya registration number batayein.`,
        speech: 'Kaunsi car available karni hai?',
        suggestions: SUGGESTIONS[lang],
      });
    }
    if (picked.state === 'MAINTENANCE') {
      const wantsRelease = /\b(available|release|nikalo|hatao|wapas|vapas|उपलब्ध)\b/i.test(tLow);
      if (wantsRelease) {
        if (!hasPermission(auth, 'vehicles:manage')) {
          return finish(
            {
              intent: 'WRITE_REFUSED',
              requestCategory: 'FLEET_OPERATION',
              language: lang,
              riskLevel: 'HIGH',
              reply: `${carName(picked)} abhi maintenance mein hai. Maintenance release karne ke liye vehicles:manage permission chahiye.`,
              speech: 'Permission chahiye.',
              suggestions: SUGGESTIONS[lang],
            },
            { unitId: picked.unitId, vehicleId: picked.vehicleId, carLabel: picked.name, lastTopic: 'fleet' },
          );
        }
        const blocks = await query<{ id: string }>(
          db,
          `SELECT id FROM allocations WHERE unit_id = $1 AND kind = 'MAINTENANCE' AND status <> 'RELEASED' AND upper(period) > now()`,
          [picked.unitId],
        );
        if (blocks.length) {
          const action: PlannedAction = { kind: 'END_MAINTENANCE', unitId: picked.unitId, car: carName(picked), allocationIds: blocks.map((b) => b.id) };
          const proposal = await saveProposal(db, auth, input.message, [action]);
          await saveSessionContext(db, auth.userId, { lastUnitIds: [picked.unitId], lastVehicleIds: [picked.vehicleId], lastCarLabel: picked.name, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
          return finish(
            {
              intent: 'PROPOSAL',
              requestCategory: 'FLEET_OPERATION',
              language: lang,
              riskLevel: 'HIGH',
              affectedCount: 1,
              proposal,
              reply: `${carName(picked)} abhi maintenance mein hai. Maintenance block release karke ise available karne ke liye confirm kar dein — Confirm dabaiye ya "haan" boliye.`,
              speech: `${picked.name} ka maintenance release karke available kar doon?`,
              rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
              suggestions: [],
            },
            { unitId: picked.unitId, vehicleId: picked.vehicleId, carLabel: picked.name, lastTopic: 'fleet' },
          );
        }
      }
      return finish(
        {
          intent: 'ANSWER',
          requestCategory: 'FLEET_OPERATION',
          language: lang,
          riskLevel: 'HIGH',
          reply: `${carName(picked)} abhi maintenance mein blocked hai (${picked.current?.note ?? 'workshop'}). Maintenance block release karne ke baad hi ye booking ke liye available ho sakti hai.`,
          speech: `${picked.name} abhi maintenance mein hai, available nahi kar sakte.`,
          suggestions: SUGGESTIONS[lang],
        },
        { unitId: picked.unitId, vehicleId: picked.vehicleId, carLabel: picked.name, lastTopic: 'fleet' },
      );
    }
    if (picked.state === 'ON_RENT' || picked.state === 'OVERDUE') {
      return finish(
        {
          intent: 'ANSWER',
          requestCategory: 'FLEET_OPERATION',
          language: lang,
          riskLevel: 'HIGH',
          reply: `${carName(picked)} abhi active trip par hai (${picked.current?.reference ?? picked.state}). Trip return hone tak ise available mark nahi kar sakte.`,
          speech: `${picked.name} abhi trip par hai.`,
          suggestions: SUGGESTIONS[lang],
        },
        { unitId: picked.unitId, vehicleId: picked.vehicleId, carLabel: picked.name, lastTopic: 'fleet' },
      );
    }
    if (picked.status === 'RETIRED') {
      if (!hasPermission(auth, 'vehicles:manage')) {
        return finish({
          intent: 'WRITE_REFUSED',
          requestCategory: 'FLEET_OPERATION',
          language: lang,
          riskLevel: 'HIGH',
          reply: 'Vehicle status change karne ke liye vehicles:manage permission chahiye.',
          speech: 'Permission chahiye.',
          suggestions: SUGGESTIONS[lang],
        });
      }
      const action: PlannedAction = { kind: 'SET_STATUS', unitId: picked.unitId, car: carName(picked), from: 'RETIRED', to: 'ACTIVE' };
      const proposal = await saveProposal(db, auth, input.message, [action]);
      await saveSessionContext(db, auth.userId, { lastUnitIds: [picked.unitId], lastVehicleIds: [picked.vehicleId], lastCarLabel: picked.name, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      return finish(
        {
          intent: 'PROPOSAL',
          requestCategory: 'FLEET_OPERATION',
          language: lang,
          riskLevel: 'HIGH',
          affectedCount: 1,
          proposal,
          reply: `${carName(picked)} abhi RETIRED hai. Ise booking ke liye ACTIVE karne ke liye confirmation chahiye — Confirm dabaiye ya "haan" boliye.`,
          speech: `${picked.name} active kar doon?`,
          rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
          suggestions: [],
        },
        { unitId: picked.unitId, vehicleId: picked.vehicleId, carLabel: picked.name, lastTopic: 'fleet' },
      );
    }
    return finish(
      {
        intent: 'ANSWER',
        requestCategory: 'FLEET_OPERATION',
        language: lang,
        riskLevel: 'READ',
        reply: `${carName(picked)} pehle se ACTIVE hai aur current status ${picked.state} hai (koi maintenance ya trip block nahi hai).`,
        speech: `${picked.name} pehle se available hai.`,
        rows: [{ title: carName(picked), subtitle: picked.state, value: rs(picked.basePricePaise), unitId: picked.unitId }],
        suggestions: SUGGESTIONS[lang],
      },
      { unitId: picked.unitId, vehicleId: picked.vehicleId, carLabel: picked.name, lastTopic: 'fleet' },
    );
  }

  // 1a-6. Explicit context correction learning ("Nahi, maine weekend rent bola tha")
  // Records feedback into assistant_corrections + eval dataset; NEVER silently modifies live DB records!
  if (/(nahi|no|galat).*weekend\s+(rent|price|rate|kiraya)\s+bola|maine\s+weekend\s+(rent|price|rate|kiraya)\s+bola/i.test(tLow)) {
    const lastCar = conv.activeEntities.carLabel ?? session.context.lastCarLabel ?? null;
    await recordCorrectionFeedback(db, auth, {
      originalCommand: lastCar ? `${lastCar} rent correction` : input.message,
      originalIntent: 'SET_PRICE',
      correctedIntent: 'UPDATE_WEEKEND_PRICE',
      originalTool: 'SET_PRICE',
      correctedTool: 'UPDATE_VEHICLE_FIELDS',
      errorType: 'context',
      correctionNote: input.message,
      isTemporary: true,
      promoteToEval: true,
      language: lang,
    });
    const numMatch = /\b(\d{3,6})\b/.exec(input.message.replace(/,/g, ''));
    if (ctxUnitId && numMatch && hasPermission(auth, 'vehicles:manage')) {
      const unit = await unitDetail(db, ctxUnitId, hasPermission(auth, 'reports:view'));
      if (unit) {
        const wkPaise = Math.round(Number(numMatch[1]) * 100);
        const proposal = await saveProposal(db, auth, input.message, [
          {
            kind: 'UPDATE_VEHICLE_FIELDS',
            unitId: unit.unitId,
            vehicleId: unit.vehicleId,
            car: carName(unit),
            expectedVersion: unit.version,
            expectedVehicleVersion: unit.vehicleVersion,
            updates: { weekendPricePaise: wkPaise },
            originalCommand: input.message,
            preview: [{ label: 'Weekend rental price', before: unit.weekendPricePaise !== null ? rs(unit.weekendPricePaise) : 'Not set', after: rs(wkPaise) }],
          },
        ]);
        return finish(
          {
            intent: 'PROPOSAL',
            requestCategory: 'DATABASE_UPDATE',
            language: lang,
            riskLevel: 'CRITICAL',
            proposal,
            reply: `Maaf kijiye, correction note kar liya! ${unit.name} ka weekend rent ${rs(wkPaise)} set karne ke liye confirm kar dein — koi purana record silently change nahi kiya gaya.`,
            speech: `Correction note kar liya. Weekend rent ${rs(wkPaise)} kar doon?`,
            rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
            suggestions: [],
          },
          { unitId: unit.unitId, vehicleId: unit.vehicleId, carLabel: unit.name, lastTopic: 'pricing' },
        );
      }
    }
    return finish({
      intent: 'CLARIFY',
      requestCategory: 'DATABASE_UPDATE',
      language: lang,
      reply: `Samajh gaya, maine ye correction learning log mein record kar liya (weekend pricing vs daily rent).${lastCar ? ` ${lastCar} ka` : ''} weekend rent kitna rakhna hai? Koi record silently change nahi kiya gaya hai.`,
      speech: 'Correction note kar liya. Weekend rent kitna rakhna hai?',
      suggestions: SUGGESTIONS[lang],
    });
  }

  // 1b. Cross-session memory recall ("Hum last time kis car ki servicing discuss kar rahe the?", "Jo maine pehle bataya tha vo yaad hai?")
  if (/last\s+time|pehle\s+bataya|yaad\s+hai|pichli\s+baat|remember|discuss\s+kar\s+rahe/i.test(tLow)) {
    const memories = await retrieveRelevantMemories(db, auth.userId, input.message, 5);
    const serviceMem = /servic/i.test(tLow) ? memories.find((m) => m.key === 'last_service_car' || /servic/i.test(m.summary)) : undefined;
    const picked = serviceMem ?? memories[0];
    if (picked) {
      let liveNote = '';
      let unitId: string | undefined;
      const val = (picked.value ?? {}) as { unitId?: string; carLabel?: string };
      if (val.unitId && /^[0-9a-f-]{36}$/i.test(val.unitId)) {
        const live = await unitDetail(db, val.unitId, hasPermission(auth, 'reports:view'));
        if (live) {
          unitId = live.unitId;
          liveNote = ` Abhi live DB ke hisaab se ${live.name} ki reading ${km(live.odometerKm)} aur next service ${km(live.nextServiceDueKm)} (${live.serviceAlert}) hai.`;
        }
      }
      return finish(
        {
          intent: 'ANSWER',
          language: lang,
          riskLevel: 'READ',
          reply: `Haan, yaad hai! ${picked.summary}${liveNote}`,
          speech: `Haan yaad hai. ${picked.summary}`,
          rows: memories.map((m) => ({ title: m.category, subtitle: m.summary, unitId: (m.value as { unitId?: string })?.unitId })),
          suggestions: SUGGESTIONS[lang],
        },
        unitId ? { unitId, carLabel: val.carLabel } : undefined,
      );
    }
    return finish({
      intent: 'ANSWER',
      language: lang,
      riskLevel: 'READ',
      reply: 'Abhi koi pichli relevant memory save nahi mili. Aap bataiye kis car ya task ke baare mein baat karni hai?',
      speech: 'Abhi koi pichli memory nahi mili.',
      suggestions: SUGGESTIONS[lang],
    });
  }

  // 1c. Contextual "Isko 45000 kar do" / "Ab 2500 kar do" / "Uski price badhao" / "Isko update karo"
  if (ctxUnitId && /\b(isko|iske|iski|iska|same\s+car|this\s+car|wahi\s+car|ab\s+₹?\s*\d+|usko|uska|uski)\b/i.test(tLow)) {
    const numMatch = /\b(\d{3,7})\b/.exec(normalizedMsg.replace(/,/g, ''));
    const unit = await unitDetail(db, ctxUnitId, hasPermission(auth, 'reports:view'));
    if (unit && numMatch && !/rent|price|deposit|kiraya|weekend|service|insurance|puc|meter|reading|km|odo/i.test(tLow) && /^\s*(?:ab|isko|usko|same|is|use)?\s*₹?\s*[\d,]+\s*(?:kar\s*do|krdo|karo|set\s*karo|rupaye|rs)?\s*[.!।]*\s*$/i.test(normalizedMsg.trim())) {
      if (!hasPermission(auth, 'vehicles:manage')) {
        return finish({
          intent: 'WRITE_REFUSED',
          requestCategory: 'DATABASE_UPDATE',
          language: lang,
          riskLevel: 'HIGH',
          reply: 'Is car ko update karne ke liye vehicles:manage permission chahiye.',
          speech: 'Permission chahiye.',
          suggestions: SUGGESTIONS[lang],
        });
      }
      const val = Number(numMatch[1]);
      if (conv.activeEntities.lastTopic === 'odometer') {
        const action: PlannedAction = {
          kind: 'UPDATE_VEHICLE_FIELDS',
          unitId: unit.unitId,
          vehicleId: unit.vehicleId,
          car: carName(unit),
          expectedVersion: unit.version,
          expectedVehicleVersion: unit.vehicleVersion,
          updates: { odometerKm: val },
          originalCommand: input.message,
          preview: [{ label: 'Current odometer', before: km(unit.odometerKm), after: km(val) }],
        };
        const proposal = await saveProposal(db, auth, input.message, [action]);
        await saveSessionContext(db, auth.userId, { lastUnitIds: [unit.unitId], lastVehicleIds: [unit.vehicleId], lastCarLabel: unit.name, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
        return finish(
          {
            intent: 'PROPOSAL',
            requestCategory: 'DATABASE_UPDATE',
            language: lang,
            riskLevel: 'HIGH',
            affectedCount: 1,
            proposal,
            reply: `${unit.name} ki reading ${km(unit.odometerKm)} se ${km(val)} karne ke liye confirmation chahiye. Confirm dabaiye ya "haan" boliye.`,
            speech: `${unit.name} ki reading ${val} km kar doon?`,
            rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
            suggestions: [],
          },
          { unitId: unit.unitId, vehicleId: unit.vehicleId, carLabel: unit.name, lastTopic: 'odometer' },
        );
      }
      const toPaise = Math.round(val * 100);
      if (toPaise >= 10_000 && toPaise <= 10_000_000) {
        const action: PlannedAction = { kind: 'SET_PRICE', vehicleId: unit.vehicleId, car: unit.name, fromPaise: unit.basePricePaise, toPaise };
        const proposal = await saveProposal(db, auth, input.message, [action]);
        await saveSessionContext(db, auth.userId, { lastUnitIds: [unit.unitId], lastVehicleIds: [unit.vehicleId], lastCarLabel: unit.name, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
        return finish(
          {
            intent: 'PROPOSAL',
            requestCategory: 'DATABASE_UPDATE',
            language: lang,
            riskLevel: 'CRITICAL',
            affectedCount: 1,
            proposal,
            reply: `${unit.name} ka daily rent ${rs(unit.basePricePaise)} se ${rs(toPaise)} karne ke liye confirm kar dein. Confirm dabaiye ya "haan" boliye.`,
            speech: `${unit.name} ka rent ${rs(toPaise)} kar doon?`,
            rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
            suggestions: [],
          },
          { unitId: unit.unitId, vehicleId: unit.vehicleId, carLabel: unit.name, lastTopic: 'pricing' },
        );
      }
    }
    if (unit && numMatch && !/rent|price|deposit|kiraya|weekend|service|insurance|puc/i.test(tLow) && (conv.activeEntities.lastTopic === 'odometer' || /meter|reading|km|odo/i.test(tLow))) {
      const targetKm = Number(numMatch[1]);
      if (hasPermission(auth, 'vehicles:manage')) {
        const action: PlannedAction = {
          kind: 'UPDATE_VEHICLE_FIELDS',
          unitId: unit.unitId,
          vehicleId: unit.vehicleId,
          car: unit.registrationNumber ? `${unit.name} (${unit.registrationNumber})` : unit.name,
          expectedVersion: unit.version,
          expectedVehicleVersion: unit.vehicleVersion,
          updates: { odometerKm: targetKm },
          originalCommand: input.message,
          preview: [{ label: 'Current odometer', before: km(unit.odometerKm), after: km(targetKm) }],
        };
        const proposal = await saveProposal(db, auth, input.message, [action]);
        await saveSessionContext(db, auth.userId, { lastUnitIds: [unit.unitId], lastVehicleIds: [unit.vehicleId], lastCarLabel: unit.name, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
        return finish(
          {
            intent: 'PROPOSAL',
            language: lang,
            riskLevel: 'HIGH',
            affectedCount: 1,
            proposal,
            reply: `${unit.name} ki reading ${km(unit.odometerKm)} se ${km(targetKm)} karne ke liye confirmation chahiye. Confirm dabaiye ya "haan" boliye.`,
            speech: `${unit.name} ki reading ${targetKm} km kar doon?`,
            rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
            suggestions: [],
          },
          { unitId: unit.unitId, vehicleId: unit.vehicleId, carLabel: unit.name, lastTopic: 'odometer' },
        );
      }
    }
    // Missing value follow-ups: "Isko update karo" / "Uski price badhao"
    if (unit && !numMatch && !/available|service\s*status|insurance|puc|detail|info|profit|revenue/i.test(tLow) && /\b(update|badhao|badha|kam|ghatao|change|edit|price|rent|rate|kiraya)\b/i.test(tLow)) {
      const asksPrice = /price|rent|rate|kiraya/i.test(tLow);
      return finish(
        {
          intent: 'CLARIFY',
          requestCategory: 'DATABASE_UPDATE',
          language: lang,
          reply: asksPrice
            ? `${unit.name} (abhi ${rs(unit.basePricePaise)}/day) ka price kitna badhana ya set karna hai? Jaise "2500 kar do" ya "10% badhao".`
            : `${unit.name} mein kya update karna hai? Jaise odometer reading, daily rent, deposit, colour ya insurance date.`,
          speech: asksPrice ? `${unit.name} ka price kitna set karna hai?` : `${unit.name} mein kya update karna hai?`,
          suggestions: SUGGESTIONS[lang],
        },
        { unitId: unit.unitId, vehicleId: unit.vehicleId, carLabel: unit.name, lastTopic: asksPrice ? 'pricing' : conv.activeEntities.lastTopic },
      );
    }
  }

  // 1d. "Ab batao dono kya set hua" (summarizes pending or saved weekday + weekend rent together)
  if (/dono\s+kya\s+set|both\s+(?:prices|rates)/i.test(tLow) && ctxUnitId) {
    const unit = await unitDetail(db, ctxUnitId, hasPermission(auth, 'reports:view'));
    const pRow = pending ? await query<{ actions: PlannedAction[] }>(db, `SELECT actions FROM assistant_proposals WHERE id = $1`, [pending.id]) : [];
    const pendingAct = pRow[0]?.actions?.[0];
    if (pendingAct && pendingAct.kind === 'UPDATE_VEHICLE_FIELDS') {
      const summary = pendingAct.preview.map((p) => `${p.label}: ${p.after}`).join(' aur ');
      return finish({
        intent: 'PROPOSAL',
        language: lang,
        proposal: { id: pending!.id, actions: pendingAct.preview.map((p) => ({ kind: 'UPDATE_VEHICLE_FIELDS', car: pendingAct.car, label: p.label, before: p.before, after: p.after })), expiresAt: new Date(Date.now() + 600_000).toISOString() },
        reply: `Abhi confirmation pending hai — ${pendingAct.car} ke liye ${summary} set karne hain. "Haan" bolte hi save ho jayega.`,
        speech: `Pending hai: ${summary}.`,
        suggestions: [],
      });
    }
    if (unit) {
      return finish({
        intent: 'ANSWER',
        language: lang,
        riskLevel: 'READ',
        reply: `${unit.name}: weekday rent ${rs(unit.basePricePaise)}/day aur weekend rent ${unit.weekendPricePaise !== null ? `${rs(unit.weekendPricePaise)}/day` : 'set nahi hai'}.`,
        speech: `Weekday ${rs(unit.basePricePaise)}, weekend ${unit.weekendPricePaise !== null ? rs(unit.weekendPricePaise) : 'not set'}.`,
        suggestions: SUGGESTIONS[lang],
      });
    }
  }

  // 1e. Follow-up on active booking ("Kal wali booking dikhao" -> "Us customer ka number batao" -> "Usi booking ki payment status check karo")
  if (/(kal\s+wali|yesterday|tomorrow).*(booking)/i.test(tLow) || (/(booking\s+dikhao|booking\s+batao)/i.test(tLow) && /kal|yesterday|tomorrow/i.test(tLow))) {
    const yesterday = addDaysIst(istDate(new Date()), -1);
    const tomorrow = addDaysIst(istDate(new Date()), 1);
    const rows = await query<{ id: string; reference: string; status: string; customer_name: string; customer_phone: string; user_id: string; name: string; pickup_at: Date; unit_id: string; total_paise: number }>(
      db,
      `SELECT b.id, b.reference, b.status, b.customer_name, b.customer_phone, b.user_id, v.name, b.pickup_at, b.unit_id, b.total_paise
         FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
        WHERE (b.pickup_at AT TIME ZONE 'Asia/Kolkata')::date IN ($1::date, $2::date)
           OR (b.created_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date
        ORDER BY b.pickup_at DESC LIMIT 5`,
      [yesterday, tomorrow],
    );
    if (!rows.length) {
      return finish({ intent: 'ANSWER', language: lang, riskLevel: 'READ', reply: 'Kal ya tomorrow ki koi booking nahi mili.', speech: 'Kal ki koi booking nahi mili.', suggestions: SUGGESTIONS[lang] });
    }
    const top = rows[0]!;
    return finish(
      {
        intent: 'ANSWER',
        language: lang,
        riskLevel: 'READ',
        reply: `Kal wali booking mil gayi: ${top.reference} — ${top.customer_name}, ${top.name}, status ${top.status}.`,
        speech: `Booking ${top.reference}, ${top.customer_name}, ${top.name}.`,
        rows: rows.map((b) => ({ title: `${b.reference} · ${b.name}`, subtitle: `${b.customer_name} · ${b.status}`, value: rs(b.total_paise), bookingId: b.id, unitId: b.unit_id })),
        suggestions: SUGGESTIONS[lang],
      },
      { bookingId: top.id, bookingReference: top.reference, customerId: top.user_id, customerName: top.customer_name, customerPhone: top.customer_phone, unitId: top.unit_id, carLabel: top.name, lastTopic: 'booking' },
    );
  }

  if (conv.activeEntities.bookingId && /(us\s*customer|usi\s*customer|customer\s*ka\s*number|uska\s*number)/i.test(tLow)) {
    const canPhone = hasPermission(auth, 'bookings:manage') || auth.role === 'ADMIN';
    const b = await one<{ customer_name: string; customer_phone: string; reference: string }>(db, `SELECT customer_name, customer_phone, reference FROM bookings WHERE id = $1`, [conv.activeEntities.bookingId]);
    if (!b) return finish({ intent: 'ANSWER', language: lang, reply: 'Wo booking database mein nahi mili.', speech: 'Booking nahi mili.', suggestions: SUGGESTIONS[lang] });
    const phoneDisplay = canPhone ? b.customer_phone : `•••••${b.customer_phone.slice(-4)} (poora number dekhne ke liye permission chahiye)`;
    return finish({
      intent: 'ANSWER',
      language: lang,
      riskLevel: 'READ',
      reply: `${b.reference} ke customer ${b.customer_name} ka number: ${phoneDisplay}.`,
      speech: `${b.customer_name} ka number mil gaya.`,
      suggestions: SUGGESTIONS[lang],
    });
  }

  if (conv.activeEntities.bookingId && /(usi\s*booking|same\s*booking|us\s*booking).*(payment)|payment\s*status/i.test(tLow)) {
    const b = await one<{ reference: string; status: string; total_paise: number; deposit_paise: number; paid: string }>(
      db,
      `SELECT b.reference, b.status, b.total_paise, b.deposit_paise,
              COALESCE((SELECT sum(amount_paise) FROM payments p WHERE p.booking_id = b.id AND p.status = 'CAPTURED'), 0)::text AS paid
         FROM bookings b WHERE b.id = $1`,
      [conv.activeEntities.bookingId],
    );
    if (!b) return finish({ intent: 'ANSWER', language: lang, reply: 'Wo booking database mein nahi mili.', speech: 'Booking nahi mili.', suggestions: SUGGESTIONS[lang] });
    const paid = Number(b.paid);
    const payLabel = paid >= b.total_paise ? 'Paid (poora payment ho chuka hai)' : paid > 0 ? `Partial (${rs(paid)} received)` : 'Unpaid (abhi payment nahi aaya)';
    return finish({
      intent: 'ANSWER',
      language: lang,
      riskLevel: 'READ',
      reply: `${b.reference} ka payment status: ${payLabel}. Booking total ${rs(b.total_paise)}, status ${b.status}.`,
      speech: `Payment status: ${payLabel}.`,
      suggestions: SUGGESTIONS[lang],
    }, { lastTopic: 'payment' });
  }

  // 2. Follow-up duration completion (e.g. AI asked "Kitne din ke liye?" -> Admin: "Agle paanch din")
  if (session.context.pendingDraft?.kind === 'TEMP_PRICE' && session.context.pendingDraft.awaiting === 'duration') {
    const range = parseNaturalDateRange(input.message);
    if (range && session.context.pendingDraft.vehicleId && session.context.pendingDraft.priceRupees) {
      if (!hasPermission(auth, 'pricing:manage')) {
        return finish({ intent: 'WRITE_REFUSED', language: lang, riskLevel: 'CRITICAL', reply: L(lang, { en: 'Temporary pricing requires pricing:manage permission.', hi: 'अस्थायी किराये के लिए अनुमति चाहिए।', hinglish: 'Temporary pricing ke liye pricing:manage permission chahiye.' }), speech: '', suggestions: SUGGESTIONS[lang] });
      }
      const d = session.context.pendingDraft;
      const action: PlannedAction = {
        kind: 'CREATE_TEMP_PRICING',
        name: `${d.car ?? d.vehicleId} (${range.from} to ${range.to})`.slice(0, 60),
        car: d.car ?? d.vehicleId!,
        vehicleId: d.vehicleId!,
        category: null,
        cityCode: d.city ?? null,
        startsOn: range.from,
        endsOn: range.to,
        multiplierBp: 10000,
        overridePricePaise: Math.round(d.priceRupees! * 100),
        affectedCount: 1,
        reason: input.message,
      };
      const proposal = await saveProposal(db, auth, input.message, [action]);
      await saveSessionContext(db, auth.userId, { lastPeriod: range, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id, clearDraft: true });
      return finish({
        intent: 'PROPOSAL',
        language: lang,
        riskLevel: 'CRITICAL',
        affectedCount: 1,
        proposal,
        reply: L(lang, {
          en: `Ready: ${d.car} at ₹${d.priceRupees!.toLocaleString('en-IN')}/day for ${range.label} (${range.from} → ${range.to}). Tap Confirm or say "yes".`,
          hi: `तैयार: ${d.car} का किराया ${range.from} से ${range.to} तक ₹${d.priceRupees!.toLocaleString('en-IN')}/दिन। कन्फर्म दबाएँ या "हाँ" बोलें।`,
          hinglish: `Samajh gaya! ${d.car} ka rent ${range.label} (${range.from} → ${range.to}) ke liye ₹${d.priceRupees!.toLocaleString('en-IN')}/day karna hai. Confirm dabaiye ya "haan" boliye.`,
        }),
        speech: `${d.car} temporary price ready. Confirm?`,
        rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.after })),
        suggestions: [],
      });
    }
  }

  // 3. Natural correction & merging on pending proposal ("Nahi 2200", "2500 nahi 2300 karo", "Aur weekend ka 2500", "sirf weekend ke liye", "ek din aur extend kar do")
  if (pending && (isPriceMergeOrCorrection || refs.weekendOnly || refs.extendDays)) {
    const pRow = await query<{ actions: PlannedAction[] }>(db, `SELECT actions FROM assistant_proposals WHERE id = $1`, [pending.id]);
    const oldActions = pRow[0]?.actions ?? [];
    const numCorr = extractNumericCorrection(input.message);
    const shortNum = /^\s*(?:nahi|no|not|arey\s+nahi)\s*,?\s*₹?\s*(\d{2,7})\s*[.!।]*\s*$/i.exec(input.message.trim());
    const weekendAdd = /weekend\s+ka\s+₹?\s*(\d{2,7})/i.exec(input.message.trim());
    if (oldActions.length) {
      let updated: PlannedAction[] = oldActions;
      let summaryMsg = 'Pending change update kar diya. Abhi kuch save nahi hua: Confirm dabaiye ya "haan" boliye.';
      if (weekendAdd) {
        const wkPaise = Math.round(Number(weekendAdd[1]) * 100);
        const first = oldActions[0]!;
        if (first.kind === 'SET_PRICE') {
          const v = await one<{ id: string; name: string; base_price_paise: number; weekend_price_paise: number | null; version: number }>(db, `SELECT id, name, base_price_paise, weekend_price_paise, version FROM vehicles WHERE id = $1`, [first.vehicleId]);
          const u = await one<{ id: string; version: number }>(db, `SELECT id, version FROM vehicle_units WHERE vehicle_id = $1 ORDER BY created_at LIMIT 1`, [first.vehicleId]);
          if (v && u) {
            updated = [{
              kind: 'UPDATE_VEHICLE_FIELDS',
              unitId: u.id,
              vehicleId: v.id,
              car: v.name,
              expectedVersion: u.version,
              expectedVehicleVersion: v.version,
              updates: { basePricePaise: first.toPaise, weekendPricePaise: wkPaise },
              originalCommand: input.message,
              preview: [
                { label: 'Daily rental price', before: rs(v.base_price_paise), after: rs(first.toPaise) },
                { label: 'Weekend rental price', before: v.weekend_price_paise !== null ? rs(v.weekend_price_paise) : 'Not set', after: rs(wkPaise) },
              ],
            }];
            summaryMsg = `Samajh gaya. ${v.name} ke liye weekday rent ${rs(first.toPaise)} aur weekend rent ${rs(wkPaise)} set karne hain. Confirm dabaiye ya "haan" boliye.`;
          }
        }
      } else if (numCorr || shortNum) {
        const nextRupees = numCorr ? numCorr.to : Number(shortNum![1]);
        const nextPaise = Math.round(nextRupees * 100);
        updated = oldActions.map((a) => {
          if (a.kind === 'SET_PRICE') return { ...a, toPaise: nextPaise };
          if (a.kind === 'CREATE_TEMP_PRICING') return { ...a, overridePricePaise: nextPaise };
          if (a.kind === 'SET_DEPOSIT') return { ...a, toPaise: nextPaise };
          return a;
        });
        const firstAct = oldActions[0]!;
        const firstLabel = 'car' in firstAct ? firstAct.car : 'code' in firstAct ? firstAct.code : 'label' in firstAct ? firstAct.label : 'docLabel' in firstAct ? firstAct.docLabel : firstAct.reference;
        summaryMsg = `Theek hai, ${firstLabel} ka ${firstAct.kind === 'SET_DEPOSIT' ? 'deposit' : firstAct.kind === 'UPDATE_SETTING' ? 'setting' : 'rent'} ${rs(nextPaise)} karna hai. Confirm dabaiye ya "haan" boliye.`;
      } else if (refs.weekendOnly) {
        const wk = parseNaturalDateRange('this weekend')!;
        updated = oldActions.map((a) => {
          if (a.kind === 'SET_PRICE') {
            return { kind: 'CREATE_TEMP_PRICING', name: `${a.car} weekend`, car: a.car, vehicleId: a.vehicleId, category: null, cityCode: null, startsOn: wk.from, endsOn: wk.to, multiplierBp: 10000, overridePricePaise: a.toPaise, affectedCount: 1, reason: input.message };
          }
          if (a.kind === 'CREATE_TEMP_PRICING') return { ...a, startsOn: wk.from, endsOn: wk.to };
          return a;
        });
      } else if (refs.extendDays) {
        updated = oldActions.map((a) => {
          if (a.kind === 'CREATE_TEMP_PRICING') return { ...a, endsOn: addDaysIst(a.endsOn, 1) };
          if (a.kind === 'START_MAINTENANCE') return { ...a, untilDay: addDaysIst(a.untilDay, 1) };
          return a;
        });
      }
      const proposal = await saveProposal(db, auth, input.message, updated);
      await saveSessionContext(db, auth.userId, { lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      return finish({
        intent: 'PROPOSAL',
        language: lang,
        riskLevel: 'CRITICAL',
        proposal,
        reply: summaryMsg,
        speech: summaryMsg,
        rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.before ? `${a.before} → ${a.after}` : a.after })),
        suggestions: [],
      });
    }
  }

  // 4. Temporary / category-wide pricing rules ("Next weekend sabhi SUVs ka price 15% badhao", "Creta ka rent agle 5 din 2500")
  const tempRange = parseNaturalDateRange(input.message);
  const isTempPricingMsg = tempRange && tempRange.isTemporary && /\b(price|rent|rate|kiraya|kiraaya|daam|किराया|दाम)\b/i.test(tLow) && !/\b(revenue|kamai|earning|profit|munafa|कमाई|मुनाफा)\b/i.test(tLow);
  const pctMatch = /(\d{1,2}(?:\.\d+)?)\s*(?:%|percent|pratishat)/i.exec(tLow);
  if (isTempPricingMsg && hasPermission(auth, 'pricing:manage')) {
    const allModels = await query<{ id: string; name: string; category: 'Hatchback' | 'Sedan' | 'SUV' | 'Luxury'; base_price_paise: number }>(db, `SELECT id, name, category, base_price_paise FROM vehicles WHERE is_active`);
    const catMatch = /\b(suv|suvs|sedan|sedans|hatchback|hatchbacks|luxury)\b/i.exec(tLow);
    const catMap: Record<string, 'Hatchback' | 'Sedan' | 'SUV' | 'Luxury'> = { suv: 'SUV', suvs: 'SUV', sedan: 'Sedan', sedans: 'Sedan', hatchback: 'Hatchback', hatchbacks: 'Hatchback', luxury: 'Luxury' };
    const matchedCategory = catMatch ? catMap[catMatch[1]!.toLowerCase()] ?? null : null;
    const isAllCat = matchedCategory && /\b(all|sabhi|sab|every|saari|sari|सभी)\b/i.test(tLow);
    const cityCode = /rajnandgaon/i.test(tLow) ? 'RAJNANDGAON' : /durg/i.test(tLow) ? 'DURG' : /bhilai/i.test(tLow) ? 'BHILAI' : null;
    const inc = /badha|increase|raise|hike|upar|zyada|jyada|बढ़ा/i.test(tLow);
    const dec = /kam|ghata|reduce|decrease|lower|cut|कम/i.test(tLow);
    const rupeesMatch = /₹?\s*(\d{3,6})(?!\s*%)/.exec(tLow.replace(tempRange.from, '').replace(tempRange.to, ''));
    const numVal = rupeesMatch ? Number(rupeesMatch[1]) : null;

    if (isAllCat && pctMatch) {
      const pct = Number(pctMatch[1]) * (dec && !inc ? -1 : 1);
      const affected = allModels.filter((m) => m.category === matchedCategory);
      if (affected.length) {
        const action: PlannedAction = {
          kind: 'CREATE_TEMP_PRICING',
          name: `${matchedCategory}s ${tempRange.label}`.slice(0, 60),
          car: `All ${matchedCategory}s`,
          vehicleId: null,
          category: matchedCategory,
          cityCode,
          startsOn: tempRange.from,
          endsOn: tempRange.to,
          multiplierBp: Math.round((100 + pct) * 100),
          overridePricePaise: null,
          affectedCount: affected.length,
          reason: input.message,
        };
        const proposal = await saveProposal(db, auth, input.message, [action]);
        await saveSessionContext(db, auth.userId, { lastCategory: matchedCategory, lastPeriod: tempRange, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
        // Also execute any read clause in the same message (multi-intent: "aur available cars ki list dikhao")
        const wantsAvail = /available|khali|खाली/i.test(tLow);
        const partialResults: AdminAssistantResponse['partialResults'] = [
          { label: `Temporary ${pct > 0 ? '+' : ''}${pct}% rule for ${affected.length} ${matchedCategory}s`, status: 'PENDING_CONFIRMATION', detail: `${tempRange.from} → ${tempRange.to}` },
        ];
        const rows: NonNullable<AdminAssistantResponse['rows']> = proposal.actions.map((a) => ({ title: a.car, subtitle: `${a.label}: ${affected.map((m) => m.name).join(', ')}`, value: a.after }));
        if (wantsAvail) {
          const fleetAvail = (await listFleet(db, hasPermission(auth, 'reports:view'))).filter((u) => u.state === 'AVAILABLE' && (!cityCode || u.homeCity === cityCode));
          partialResults.push({ label: 'Available cars', status: 'ANSWERED', detail: `${fleetAvail.length} cars available right now.` });
          rows.push(...fleetAvail.slice(0, 8).map((u) => ({ title: u.name, subtitle: `${u.registrationNumber ?? 'No reg'} · Available`, value: km(u.odometerKm), unitId: u.unitId })));
        }
        return finish({
          intent: 'PROPOSAL',
          language: lang,
          riskLevel: affected.length > 3 ? 'HIGH' : 'CRITICAL',
          affectedCount: affected.length,
          partialResults,
          proposal,
          reply: L(lang, {
            en: `Prepared ${pct > 0 ? '+' : ''}${pct}% temporary pricing for ${affected.length} ${matchedCategory} models (${tempRange.from} → ${tempRange.to}).${wantsAvail ? ` Also listed available cars below.` : ''} Tap Confirm or say "yes".`,
            hi: `${affected.length} ${matchedCategory} मॉडलों के लिए ${pct}% अस्थायी किराया तैयार है (${tempRange.from} → ${tempRange.to})। कन्फर्म दबाएँ या "हाँ" बोलें।`,
            hinglish: `${affected.length} ${matchedCategory} models ke liye ${pct > 0 ? '+' : ''}${pct}% temporary pricing ready hai (${tempRange.from} → ${tempRange.to}).${wantsAvail ? ` Available cars neeche list kiye hain.` : ''} Confirm dabaiye ya "haan" boliye.`,
          }),
          speech: `${affected.length} ${matchedCategory} models pricing ready. Confirm?`,
          rows,
          suggestions: [],
        }, { lastTopic: 'pricing' });
      }
    } else if (numVal !== null && numVal >= 100 && numVal <= 100_000) {
      const s = await searchVehicles(db, input.message, auth, { contextUnitId: ctxUnitId });
      if (s.matches.length === 1) {
        const m = s.matches[0]!.unit;
        const targetPaise = inc && numVal < m.basePricePaise / 200 ? computeAdjustedPrice(m.basePricePaise, { deltaRupees: numVal, direction: 'inc' }) : dec && numVal < m.basePricePaise / 200 ? computeAdjustedPrice(m.basePricePaise, { deltaRupees: numVal, direction: 'dec' }) : numVal * 100;
        const action: PlannedAction = {
          kind: 'CREATE_TEMP_PRICING',
          name: `${m.name} (${tempRange.from} to ${tempRange.to})`.slice(0, 60),
          car: m.name,
          vehicleId: m.vehicleId,
          category: null,
          cityCode,
          startsOn: tempRange.from,
          endsOn: tempRange.to,
          multiplierBp: 10000,
          overridePricePaise: targetPaise,
          affectedCount: 1,
          reason: input.message,
        };
        const proposal = await saveProposal(db, auth, input.message, [action]);
        await saveSessionContext(db, auth.userId, { lastUnitIds: [m.unitId], lastVehicleIds: [m.vehicleId], lastCarLabel: m.name, lastPeriod: tempRange, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
        return finish({
          intent: 'PROPOSAL',
          language: lang,
          riskLevel: 'CRITICAL',
          affectedCount: 1,
          proposal,
          reply: L(lang, {
            en: `Temporary price ready: ${m.name} at ${rs(targetPaise)}/day (${tempRange.from} → ${tempRange.to}). Confirmed bookings stay unchanged. Tap Confirm or say "yes".`,
            hi: `अस्थायी किराया तैयार: ${m.name} का किराया ${tempRange.from} से ${tempRange.to} तक ${rs(targetPaise)}/दिन। कन्फर्म दबाएँ या "हाँ" बोलें।`,
            hinglish: `Temporary price ready: ${m.name} ka rent ${tempRange.label} ke liye ${rs(targetPaise)}/day. Confirmed bookings par asar nahi hoga. Confirm dabaiye ya "haan" boliye.`,
          }),
          speech: `${m.name} temporary price ready. Confirm?`,
          rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.after })),
          suggestions: [],
        }, { unitId: m.unitId, vehicleId: m.vehicleId, carLabel: m.name, lastTopic: 'pricing' });
      }
    }
  }

  // 4b. Bulk permanent price adjustments ("Sabhi SUVs ka rate 10% badhao", "Sabhi cars ka rate 500 rupaye badhao")
  if (
    /\b(sabhi|all|saari|sari|every|सभी)\b/i.test(tLow) &&
    /\b(cars?|gaadi|gaadiyan|vehicles?|suvs?|sedans?|hatchbacks?|luxury)\b/i.test(tLow) &&
    /\b(price|rent|rate|kiraya|daam|किराया|दाम)\b/i.test(tLow) &&
    !isTempPricingMsg &&
    !/(coupon|promo|discount|voucher|कूपन)/i.test(tLow)
  ) {
    const bulkPct = /(\d{1,2}(?:\.\d+)?)\s*(?:%|percent|pratishat)/i.exec(tLow);
    const bulkRs = /(?:₹|rs\.?\s*)?(\d{2,5})\s*(?:rupaye|rupees?|rs)?/i.exec(tLow.replace(/,/g, ''));
    const inc = /badha|increase|raise|hike|upar|zyada|jyada|बढ़ा/i.test(tLow);
    const dec = /kam|ghata|reduce|decrease|lower|cut|कम/i.test(tLow);
    if ((bulkPct || bulkRs) && (inc || dec)) {
      if (!hasPermission(auth, 'vehicles:manage') || !hasPermission(auth, 'pricing:manage')) {
        return finish({
          intent: 'WRITE_REFUSED',
          requestCategory: 'DATABASE_UPDATE',
          language: lang,
          riskLevel: 'HIGH',
          reply: 'Bulk price changes ke liye vehicles:manage aur pricing:manage permission chahiye.',
          speech: 'Bulk price change ke liye permission chahiye.',
          suggestions: SUGGESTIONS[lang],
        });
      }
      const catMatch = /\b(suv|suvs|sedan|sedans|hatchback|hatchbacks|luxury)\b/i.exec(tLow);
      const catMap: Record<string, string> = { suv: 'SUV', suvs: 'SUV', sedan: 'Sedan', sedans: 'Sedan', hatchback: 'Hatchback', hatchbacks: 'Hatchback', luxury: 'Luxury' };
      const targetCat = catMatch ? catMap[catMatch[1]!.toLowerCase()] ?? null : null;
      const allModels = await query<{ id: string; name: string; category: string; base_price_paise: number; min_price_paise: number | null; max_price_paise: number | null }>(
        db,
        `SELECT id, name, category, base_price_paise, min_price_paise, max_price_paise FROM vehicles WHERE is_active AND ($1::text IS NULL OR category = $1) ORDER BY sort_order, name`,
        [targetCat],
      );
      const actions: PlannedAction[] = [];
      for (const m of allModels.slice(0, 20)) {
        const nextPaise = bulkPct
          ? Math.round((m.base_price_paise * (dec && !inc ? 100 - Number(bulkPct[1]) : 100 + Number(bulkPct[1]))) / 100 / 100) * 100
          : dec && !inc
            ? m.base_price_paise - Number(bulkRs![1]) * 100
            : m.base_price_paise + Number(bulkRs![1]) * 100;
        if (nextPaise < 10_000 || nextPaise > 10_000_000 || nextPaise === m.base_price_paise) continue;
        if ((m.min_price_paise && nextPaise < m.min_price_paise) || (m.max_price_paise && nextPaise > m.max_price_paise)) continue;
        actions.push({ kind: 'SET_PRICE', vehicleId: m.id, car: m.name, fromPaise: m.base_price_paise, toPaise: nextPaise });
      }
      if (!actions.length) {
        return finish({
          intent: 'CLARIFY',
          requestCategory: 'DATABASE_UPDATE',
          language: lang,
          reply: `${targetCat ? `Koi ${targetCat}` : 'Koi car'} is price range ke andar update nahi ho sakti.`,
          speech: 'Koi car update nahi ho sakti.',
          suggestions: SUGGESTIONS[lang],
        });
      }
      const proposal = await saveProposal(db, auth, input.message, actions);
      await saveSessionContext(db, auth.userId, { lastCategory: targetCat ?? undefined, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      const label = targetCat ? `${targetCat}s` : 'cars';
      return finish(
        {
          intent: 'PROPOSAL',
          requestCategory: 'DATABASE_UPDATE',
          language: lang,
          riskLevel: 'HIGH',
          affectedCount: actions.length,
          proposal,
          reply: `Bulk preview ready: ${actions.length} ${label} ka daily rate update hoga (${bulkPct ? `${dec && !inc ? '-' : '+'}${bulkPct[1]}%` : `${dec && !inc ? '-' : '+'}${rs(Number(bulkRs![1]) * 100)}`}). Confirmed bookings change nahi hongi. Confirm dabaiye ya "haan" boliye.`,
          speech: `${actions.length} ${label} ka rate change ready hai. Confirm karein?`,
          rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: `${a.before} → ${a.after}` })),
          suggestions: [],
        },
        { lastTopic: 'pricing' },
      );
    }
  }

  // 4c. Single-day / tomorrow unavailability ("Scorpio ko kal ke liye unavailable karo")
  if (/\bunavailable\b|booking\s+band|available\s+mat/i.test(tLow) && !/list|dikhao|batao/i.test(tLow)) {
    if (!hasPermission(auth, 'vehicles:manage')) {
      return finish({ intent: 'WRITE_REFUSED', requestCategory: 'FLEET_OPERATION', language: lang, riskLevel: 'HIGH', reply: 'Car ko unavailable karne ke liye vehicles:manage permission chahiye.', speech: 'Permission chahiye.', suggestions: SUGGESTIONS[lang] });
    }
    const s = await searchVehicles(db, input.message, auth, { includeRetired: false, contextUnitId: ctxUnitId });
    if (s.matches.length > 1) {
      return finish({
        intent: 'CLARIFY',
        requestCategory: 'FLEET_OPERATION',
        language: lang,
        reply: `Multiple cars match hui (${s.matches.map((m) => m.unit.name).join(', ')}). Kaunsi car ko unavailable karna hai? Registration number ya poora naam batayein.`,
        speech: 'Kaunsi car unavailable karni hai?',
        rows: s.matches.slice(0, 6).map((m) => ({ title: carName(m.unit), subtitle: m.unit.state, value: m.unit.homeCity ?? '—', unitId: m.unit.unitId })),
        suggestions: SUGGESTIONS[lang],
      });
    }
    if (s.matches.length === 1) {
      const u = s.matches[0]!.unit;
      const untilDay = /kal|tomorrow/i.test(tLow) ? addDaysIst(istDate(new Date()), 1) : istDate(new Date());
      const proposal = await saveProposal(db, auth, input.message, [
        { kind: 'START_MAINTENANCE', unitId: u.unitId, car: carName(u), untilDay, note: `Unavailable block via assistant: ${input.message.slice(0, 120)}` },
      ]);
      await saveSessionContext(db, auth.userId, { lastUnitIds: [u.unitId], lastVehicleIds: [u.vehicleId], lastCarLabel: u.name, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
      return finish(
        {
          intent: 'PROPOSAL',
          requestCategory: 'FLEET_OPERATION',
          language: lang,
          riskLevel: 'HIGH',
          affectedCount: 1,
          proposal,
          reply: `${carName(u)} ko ${untilDay} tak unavailable (blocked) karne ke liye confirm kar dein. Existing bookings ke saath conflict hoga to backend block kar dega.`,
          speech: `${u.name} ko ${untilDay} tak unavailable kar doon?`,
          rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.after })),
          suggestions: [],
        },
        { unitId: u.unitId, vehicleId: u.vehicleId, carLabel: u.name, lastTopic: 'fleet' },
      );
    }
  }

  // 5. Gemini (primary free-tier provider via @google/genai). Never automatically switches to paid providers.
  const gemResult = await geminiAnswerDetailed(db, auth, { ...input, unitId: ctxUnitId, conversationId: conv.id }, lang, ip);
  if (gemResult.response) return finish(gemResult.response, { lastLanguage: lang });
  const fallbackReason = gemResult.errorKind ?? 'unconfigured';
  const fallbackNote =
    gemResult.errorKind === 'quota' || gemResult.errorKind === 'timeout' || gemResult.errorKind === 'transient'
      ? L(lang, {
          en: '(AI model temporarily busy — showing live database result.) ',
          hi: '(AI मॉडल अभी व्यस्त है — लाइव डेटाबेस परिणाम दिखाया जा रहा है।) ',
          hinglish: '(AI model abhi busy hai — live database result dikhaya ja raha hai.) ',
        })
      : '';
  const tagFallback = (r: AdminAssistantResponse): AdminAssistantResponse => ({
    ...r,
    provider: r.provider ?? 'rule-based',
    isFallback: true,
    fallbackReason,
    reply: fallbackNote && !r.reply.startsWith(fallbackNote) ? `${fallbackNote}${r.reply}` : r.reply,
  });

  // 5b. Paid Claude/Anthropic fallback is completely disabled in ZERO_PAID_API mode (default).
  if (!config.zeroPaidApi && config.claudeAssistant) {
    const ai = await claudeAnswer(db, auth, { ...input, unitId: ctxUnitId, conversationId: conv.id }, lang, ip);
    if (ai) return finish({ ...ai, provider: 'claude', isFallback: false }, { lastLanguage: lang });
  }

  // 6. Rule-based: a change request becomes a proposal the admin must confirm; nothing is written here.
  const plan = await planChanges(db, normalizedMsg, lang, ctxUnitId);
  if (plan.kind === 'clarify') return finish({ intent: 'CLARIFY', language: lang, reply: plan.reply, speech: plan.reply, suggestions: SUGGESTIONS[lang] });
  if (plan.kind === 'plan') {
    if (!hasPermission(auth, 'vehicles:manage')) {
      return finish({ intent: 'WRITE_REFUSED', language: lang, riskLevel: 'CRITICAL', reply: L(lang, { en: 'Changing cars needs the vehicles permission. Ask an admin.', hi: 'कारों में बदलाव के लिए अनुमति चाहिए। किसी एडमिन से पूछें।', hinglish: 'Cars mein changes ke liye vehicles permission chahiye. Admin se puchiye.' }), speech: '', suggestions: SUGGESTIONS[lang] });
    }
    const proposal = await saveProposal(db, auth, input.message, plan.actions);
    const n = proposal.actions.length;
    const firstCar = plan.actions[0]!;
    const unitIdRef = 'unitId' in firstCar ? firstCar.unitId : undefined;
    const vehicleIdRef = 'vehicleId' in firstCar ? firstCar.vehicleId : undefined;
    const firstCarLabel = 'car' in firstCar ? firstCar.car : 'code' in firstCar ? firstCar.code : 'label' in firstCar ? firstCar.label : 'docLabel' in firstCar ? firstCar.docLabel : firstCar.reference;
    await saveSessionContext(db, auth.userId, { ...(unitIdRef ? { lastUnitIds: [unitIdRef] } : {}), ...(vehicleIdRef ? { lastVehicleIds: [vehicleIdRef] } : {}), lastCarLabel: firstCarLabel, lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
    if (unitIdRef) {
      await updateConversationContext(db, auth.userId, conv.id, { unitId: unitIdRef, vehicleId: vehicleIdRef ?? undefined, carLabel: firstCarLabel, lastTopic: 'pricing' });
    }

    // Multi-intent: if the same message ALSO asks for today's revenue / available cars / service due, answer those read parts immediately!
    const partialResults: NonNullable<AdminAssistantResponse['partialResults']> = proposal.actions.map((a) => ({ label: `${a.car}: ${a.label}`, status: 'PENDING_CONFIRMATION', detail: a.before ? `${a.before} → ${a.after}` : a.after }));
    const extraNotes: string[] = [];
    if (/revenue|kamai|earning|कमाई/i.test(tLow) && hasPermission(auth, 'reports:view')) {
      const today = istDate(new Date());
      const rep = await analytics(db, { from: today, to: today });
      extraNotes.push(L(lang, { en: `Today's revenue: ${rs(rep.totals.rentalRevenuePaise)}.`, hi: `आज की कमाई: ${rs(rep.totals.rentalRevenuePaise)}।`, hinglish: `Aaj ka revenue: ${rs(rep.totals.rentalRevenuePaise)}.` }));
      partialResults.push({ label: "Today's revenue", status: 'ANSWERED', detail: rs(rep.totals.rentalRevenuePaise) });
    }
    if (/available|khali|खाली/i.test(tLow)) {
      const cityFilter = /rajnandgaon/i.test(tLow) ? 'RAJNANDGAON' : /durg/i.test(tLow) ? 'DURG' : /bhilai/i.test(tLow) ? 'BHILAI' : null;
      const avail = (await listFleet(db, hasPermission(auth, 'reports:view'))).filter((u) => u.state === 'AVAILABLE' && (!cityFilter || u.homeCity === cityFilter));
      extraNotes.push(`${avail.length} cars available${cityFilter ? ` in ${cityFilter}` : ''}.`);
      partialResults.push({ label: 'Available cars', status: 'ANSWERED', detail: `${avail.length} cars available${cityFilter ? ` in ${cityFilter}` : ''}` });
    }

    return finish({
      intent: 'PROPOSAL',
      language: lang,
      riskLevel: plan.actions.some((a) => a.kind === 'CORRECT_ODOMETER' || a.kind === 'SET_STATUS' || a.kind === 'SET_REGISTRATION') ? 'HIGH' : 'CRITICAL',
      affectedCount: n,
      partialResults,
      proposal,
      reply:
        L(lang, {
          en: `I'll make ${n === 1 ? 'this change' : `these ${n} changes`}. Nothing has changed yet: tap Confirm or say "yes".`,
          hi: `ये ${n} बदलाव करूँगा। अभी कुछ नहीं बदला: कन्फर्म दबाएँ या "हाँ" बोलें।`,
          hinglish: `Ye ${n === 1 ? 'change' : `${n} changes`} karunga. Abhi kuch nahi badla: Confirm dabaiye ya "haan" boliye.`,
        }) + (extraNotes.length ? ` ${extraNotes.join(' ')}` : ''),
      speech: L(lang, { en: `${n === 1 ? 'One change' : `${n} changes`} ready. Shall I go ahead?`, hi: `${n} बदलाव तैयार हैं। कर दूँ?`, hinglish: `${n} ${n === 1 ? 'change' : 'changes'} ready hai. Kar doon?` }),
      rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.before ? `${a.before} → ${a.after}` : a.after })),
      suggestions: [],
    }, unitIdRef ? { unitId: unitIdRef, vehicleId: vehicleIdRef ?? undefined, carLabel: firstCarLabel } : undefined);
  }

  // 7b. Single-car meter check & service status with contextual memory ("Creta ka meter check karo." -> "Ab iska service status batao.")
  if (/meter|odometer|reading|मीटर|ओडोमीटर/i.test(tLow) && /check|kitna|kitni|kya|batao|dikhao|show/i.test(tLow)) {
    const s = await searchVehicles(db, input.message, auth, { includeRetired: true, contextUnitId: ctxUnitId });
    if (s.matches.length === 1) {
      const u = s.matches[0]!.unit;
      await upsertMemory(db, auth.userId, {
        category: 'topic',
        key: 'last_odometer_car',
        value: { unitId: u.unitId, carLabel: u.name },
        summary: `Last time ${u.name} ka odometer (${km(u.odometerKm)}) check kiya tha.`,
        sourceConversationId: conv.id,
        ttlDays: 30,
      });
      return finish(
        {
          intent: 'ANSWER',
          language: lang,
          riskLevel: 'READ',
          reply: `${u.name} ki current reading ${km(u.odometerKm)} hai.`,
          speech: `${u.name} ki reading ${u.odometerKm} km hai.`,
          rows: [{ title: u.name, subtitle: u.registrationNumber ?? 'No registration', value: km(u.odometerKm), unitId: u.unitId }],
          suggestions: SUGGESTIONS[lang],
        },
        { unitId: u.unitId, vehicleId: u.vehicleId, carLabel: u.name, lastTopic: 'odometer' },
      );
    }
  }
  if (/service\s*status|servicing\s*status|servicing\s*kab|service\s*kab/i.test(tLow)) {
    const isRef = /\b(iska|isko|iski|uska|usko|uski|same|this)\b/i.test(tLow);
    const direct = isRef && ctxUnitId ? await unitDetail(db, ctxUnitId, hasPermission(auth, 'reports:view')) : null;
    const s = direct ? null : await searchVehicles(db, input.message, auth, { includeRetired: true, contextUnitId: ctxUnitId });
    const u = direct ?? (s?.matches.length === 1 ? s.matches[0]!.unit : null);
    if (u) {
      await upsertMemory(db, auth.userId, {
        category: 'topic',
        key: 'last_service_car',
        value: { unitId: u.unitId, carLabel: u.name },
        summary: `Last time ${u.name} ki servicing discuss kar rahe the (next due ${km(u.nextServiceDueKm)}, status ${u.serviceAlert}).`,
        sourceConversationId: conv.id,
        ttlDays: 30,
      });
      return finish(
        {
          intent: 'ANSWER',
          language: lang,
          riskLevel: 'READ',
          reply: `${u.name} ka service status: ${u.serviceAlert}. Current meter ${km(u.odometerKm)}, next service ${km(u.nextServiceDueKm)} (${u.kmToService >= 0 ? `${km(u.kmToService)} baaki` : `${km(-u.kmToService)} overdue`}).`,
          speech: `${u.name} ka service status ${u.serviceAlert} hai.`,
          rows: [{ title: u.name, subtitle: `Next at ${km(u.nextServiceDueKm)}`, value: u.serviceAlert, unitId: u.unitId }],
          suggestions: SUGGESTIONS[lang],
        },
        { unitId: u.unitId, vehicleId: u.vehicleId, carLabel: u.name, lastTopic: 'service' },
      );
    }
  }

  // 7. Multi-intent read queries ("Rajnandgaon mein available cars batao aur jo cars service due hain unki list banao")
  const cityInQuery = /rajnandgaon/i.test(tLow) ? 'RAJNANDGAON' : /durg/i.test(tLow) ? 'DURG' : /bhilai/i.test(tLow) ? 'BHILAI' : null;
  if (/available|khali|खाली/i.test(tLow) && /service\s*due|servicing|सर्विस/.test(tLow)) {
    const fleetAll = await listFleet(db, hasPermission(auth, 'reports:view'));
    const avail = fleetAll.filter((u) => u.state === 'AVAILABLE' && (!cityInQuery || u.homeCity === cityInQuery));
    const due = fleetAll.filter((u) => u.status === 'ACTIVE' && u.serviceAlert !== 'OK');
    return finish({
      intent: 'ANSWER',
      language: lang,
      riskLevel: 'READ',
      reply: L(lang, {
        en: `${avail.length} available${cityInQuery ? ` in ${cityInQuery}` : ''} and ${due.length} due for service.`,
        hi: `${cityInQuery ? `${cityInQuery} में ` : ''}${avail.length} गाड़ियाँ खाली हैं और ${due.length} सर्विस के लिए ड्यू हैं।`,
        hinglish: `${cityInQuery ? `${cityInQuery} mein ` : ''}${avail.length} cars available hain aur ${due.length} cars service due hain.`,
      }),
      speech: `${avail.length} available and ${due.length} service due.`,
      partialResults: [
        { label: `Available${cityInQuery ? ` (${cityInQuery})` : ''}`, status: 'ANSWERED', detail: `${avail.length} cars` },
        { label: 'Service due', status: 'ANSWERED', detail: `${due.length} cars` },
      ],
      rows: [
        ...avail.map((u) => ({ title: `Available · ${u.name}`, subtitle: `${u.registrationNumber ?? '—'} · ${u.homeCity ?? '—'}`, value: km(u.odometerKm), unitId: u.unitId })),
        ...due.map((u) => ({ title: `Service due · ${u.name}`, subtitle: `${u.registrationNumber ?? '—'} · ${u.serviceAlert}`, value: km(u.odometerKm), unitId: u.unitId })),
      ],
      suggestions: SUGGESTIONS[lang],
    }, cityInQuery ? { branch: cityInQuery, lastTopic: 'fleet' } : { lastTopic: 'fleet' });
  }

  // 7c. Pending bookings list ("Aaj ki pending bookings ki list do")
  if (/\bpending\b/i.test(tLow) && /\b(booking|bookings|request|requests)\b/i.test(tLow)) {
    const rows = await query<{ id: string; reference: string; name: string; customer_name: string; status: string; total_paise: number; unit_id: string }>(
      db,
      `SELECT b.id, b.reference, v.name, b.customer_name, b.status, b.total_paise, b.unit_id
         FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
        WHERE b.status IN ('IN_REVIEW', 'APPROVED')
        ORDER BY b.created_at DESC LIMIT 20`,
    );
    return finish({
      intent: 'ANSWER',
      requestCategory: 'INFORMATION_REQUEST',
      language: lang,
      riskLevel: 'READ',
      reply: rows.length
        ? `${rows.length} pending ${rows.length === 1 ? 'booking' : 'bookings'} mili (IN_REVIEW / APPROVED).`
        : 'Abhi koi pending booking nahi hai.',
      speech: `${rows.length} pending bookings mili.`,
      rows: rows.map((b) => ({ title: `${b.reference} · ${b.name}`, subtitle: `${b.customer_name} · ${b.status}`, value: rs(b.total_paise), bookingId: b.id, unitId: b.unit_id })),
      suggestions: SUGGESTIONS[lang],
    }, { lastTopic: 'booking' });
  }

  // 7d. Tomorrow's bookings list ("Kal ki saari bookings dikhao")
  if (/\b(kal|tomorrow)\b/i.test(tLow) && /\bbookings\b/i.test(tLow)) {
    const tomorrow = addDaysIst(istDate(new Date()), 1);
    const rows = await query<{ id: string; reference: string; name: string; customer_name: string; status: string; total_paise: number; unit_id: string }>(
      db,
      `SELECT b.id, b.reference, v.name, b.customer_name, b.status, b.total_paise, b.unit_id
         FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
        WHERE (b.pickup_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date
        ORDER BY b.pickup_at ASC LIMIT 20`,
      [tomorrow],
    );
    return finish({
      intent: 'ANSWER',
      requestCategory: 'INFORMATION_REQUEST',
      language: lang,
      riskLevel: 'READ',
      reply: rows.length ? `Kal (${tomorrow}) ke liye ${rows.length} bookings hain.` : `Kal (${tomorrow}) ke liye koi booking nahi hai.`,
      speech: `Kal ${rows.length} bookings hain.`,
      rows: rows.map((b) => ({ title: `${b.reference} · ${b.name}`, subtitle: `${b.customer_name} · ${b.status}`, value: rs(b.total_paise), bookingId: b.id, unitId: b.unit_id })),
      suggestions: SUGGESTIONS[lang],
    }, { lastTopic: 'booking' });
  }

  // 7e. Branch-filtered available cars ("Durg branch ki saari available cars dikhao")
  if (cityInQuery && /available|khali|खाली|उपलब्ध/i.test(tLow)) {
    const fleetAll = await listFleet(db, hasPermission(auth, 'reports:view'));
    const targetCity = cityInQuery.toUpperCase();
    const free = fleetAll.filter((u) => u.state === 'AVAILABLE' && u.homeCity?.toUpperCase() === targetCity);
    const unassigned = fleetAll.filter((u) => u.state === 'AVAILABLE' && !u.homeCity).length;
    if (free.length === 0 && unassigned > 0) {
      const msg = L(lang, {
        en: `${cityInQuery} branch availability cannot be verified right now because ${unassigned} available vehicles have no branch (home city) assigned in the database. Please assign branches in Fleet Management first.`,
        hi: `${cityInQuery} ब्रांच की उपलब्धता अभी सत्यापित नहीं की जा सकती क्योंकि ${unassigned} उपलब्ध गाड़ियों की ब्रांच (home city) डेटाबेस में सेट नहीं है। कृपया पहले Fleet Management में ब्रांच असाइन करें।`,
        hinglish: `${cityInQuery} branch ki availability abhi verify nahi ki ja sakti kyunki ${unassigned} available gaadiyon ki branch (home city) database mein assigned nahi hai. Pehle Fleet Management mein branch assign karein.`,
      });
      return finish(
        tagFallback({
          intent: 'AVAILABLE_CARS',
          requestCategory: 'INFORMATION_REQUEST',
          language: lang,
          riskLevel: 'READ',
          reply: msg,
          speech: msg,
          rows: [],
          suggestions: SUGGESTIONS[lang],
        }),
        { branch: targetCity, lastTopic: 'fleet', lastLanguage: lang },
      );
    }
    return finish(
      tagFallback({
        intent: 'AVAILABLE_CARS',
        requestCategory: 'INFORMATION_REQUEST',
        language: lang,
        riskLevel: 'READ',
        reply: free.length
          ? L(lang, {
              en: `${free.length} ${free.length === 1 ? 'car is' : 'cars are'} available in ${cityInQuery} branch right now.`,
              hi: `${cityInQuery} ब्रांच में अभी ${free.length} गाड़ियाँ उपलब्ध हैं।`,
              hinglish: `${cityInQuery} branch mein abhi ${free.length} cars available hain.`,
            })
          : L(lang, {
              en: `No cars are currently available in ${cityInQuery} branch.`,
              hi: `${cityInQuery} ब्रांच में अभी कोई गाड़ी उपलब्ध नहीं है।`,
              hinglish: `${cityInQuery} branch mein abhi koi available car nahi hai.`,
            }),
        speech: L(lang, {
          en: `${free.length} cars available in ${cityInQuery}.`,
          hi: `${cityInQuery} में ${free.length} गाड़ियाँ उपलब्ध हैं।`,
          hinglish: `${cityInQuery} mein ${free.length} cars available hain.`,
        }),
        rows: free.map((u) => ({ title: carName(u), subtitle: `${u.homeCity ?? cityInQuery} · Available`, value: km(u.odometerKm), unitId: u.unitId })),
        suggestions: SUGGESTIONS[lang],
      }),
      { branch: targetCity, lastTopic: 'fleet', lastLanguage: lang },
    );
  }

  // 7f. Single-car total profit ("Creta ka total profit calculate karo")
  if (/\b(profit|munafa|मुनाफा)\b/i.test(tLow) && !/sabse|most|least|highest|lowest/i.test(tLow) && hasPermission(auth, 'reports:view')) {
    const s = await searchVehicles(db, input.message, auth, { includeRetired: true, contextUnitId: ctxUnitId });
    if (s.matches.length === 1) {
      const u = s.matches[0]!.unit;
      const firstDaySingle = (await query<{ d: string }>(db, `SELECT to_char(LEAST(COALESCE((SELECT min(pickup_at AT TIME ZONE 'Asia/Kolkata')::date FROM bookings), now()::date), now()::date), 'YYYY-MM-DD') AS d`))[0]!.d;
      const rep = await analytics(db, { from: firstDaySingle, to: istDate(new Date()), unitId: u.unitId });
      const t = rep.totals;
      return finish(
        {
          intent: 'ANSWER',
          requestCategory: 'INFORMATION_REQUEST',
          language: lang,
          riskLevel: 'READ',
          reply: `${carName(u)} ka total profit: ${rs(t.netEarningsPaise)} (revenue ${rs(t.rentalRevenuePaise)}, expenses ${rs(t.totalExpensesPaise)}, ${bk(t.bookings)}).`,
          speech: `${u.name} ka net profit ${rs(t.netEarningsPaise)} hai.`,
          rows: [
            { title: `${u.name} — Revenue`, value: rs(t.rentalRevenuePaise), unitId: u.unitId },
            { title: `${u.name} — Expenses`, value: rs(t.totalExpensesPaise), unitId: u.unitId },
            { title: `${u.name} — Net profit`, value: rs(t.netEarningsPaise), unitId: u.unitId },
          ],
          suggestions: SUGGESTIONS[lang],
        },
        { unitId: u.unitId, vehicleId: u.vehicleId, carLabel: u.name, lastTopic: 'revenue' },
      );
    }
  }

  // 7g. Service record add prompt when odometer/cost is missing ("Creta ka service record add karo")
  if (/service\s+record\s+add/i.test(tLow) && !/\d{3,}/.test(tLow)) {
    const s = await searchVehicles(db, input.message, auth, { includeRetired: true, contextUnitId: ctxUnitId });
    const u = s.matches.length === 1 ? s.matches[0]!.unit : null;
    return finish(
      {
        intent: 'CLARIFY',
        requestCategory: 'FLEET_OPERATION',
        language: lang,
        reply: u
          ? `${u.name} ka service record add karne ke liye odometer reading aur cost batayein (jaise "${u.name.split(' ')[0]} ki service ${u.odometerKm + 500} km par hui 3500 rupaye").`
          : 'Kis car ka service record add karna hai? Car naam, odometer reading aur cost batayein.',
        speech: u ? `${u.name} ki service reading aur cost batayein.` : 'Car naam, reading aur cost batayein.',
        suggestions: SUGGESTIONS[lang],
      },
      u ? { unitId: u.unitId, vehicleId: u.vehicleId, carLabel: u.name, lastTopic: 'service' } : undefined,
    );
  }

  // 3. Everything else: read-only answers from the database (including universal fleet intelligence).
  const fleet = await listFleet(db, hasPermission(auth, 'reports:view'));
  const tNorm = input.message.toLowerCase();
  const canSeeMoney = hasPermission(auth, 'reports:view');
  const intel = await fleetIntelligence(db, auth);
  const replySimple = (replyText: string, rows?: AdminAssistantResponse['rows'], entityPatch?: Partial<typeof conv.activeEntities>): Promise<AdminAssistantResponse> =>
    finish(
      {
        intent: 'ANSWER',
        language: lang,
        reply: capitalise(replyText),
        speech: capitalise(replyText.split(/(?<=[.।])\s/)[0]!),
        rows,
        suggestions: SUGGESTIONS[lang],
      },
      entityPatch,
    );

  // Universal fleet-wide intelligence queries (works even without ANTHROPIC_API_KEY)
  if (/insurance|bima|beema|बीमा|इंश्योरेंस/.test(tNorm) && /expir|khatam|due|alert|खत्म|बाकी/.test(tNorm)) {
    const items = intel.insuranceAlerts;
    if (!items.length) return replySimple(L(lang, { en: 'No active car has expiring or expired insurance on record.', hi: 'किसी सक्रिय कार का बीमा एक्सपायर या जल्द खत्म होने वाला नहीं है।', hinglish: 'Kisi active car ka insurance expire hone wala nahi hai.' }));
    return replySimple(
      L(lang, {
        en: `${items.length} ${items.length === 1 ? 'car has' : 'cars have'} insurance expired or expiring soon.`,
        hi: `${items.length} गाड़ियों का बीमा खत्म हो चुका है या जल्द खत्म होने वाला है।`,
        hinglish: `${items.length} gaadiyon ka insurance expire hai ya hone wala hai.`,
      }),
      items.map((x) => ({ title: carName(x.unit), subtitle: x.alert.detail, value: x.alert.status, unitId: x.unit.unitId })),
    );
  }
  if (/puc|pollution|प्रदूषण|पीयूसी/.test(tNorm) && /expir|khatam|due|alert|list|dikhao|batao|खत्म/.test(tNorm)) {
    const items = intel.pucAlerts;
    if (!items.length) return replySimple(L(lang, { en: 'No active car has expiring or expired PUC on record.', hi: 'किसी सक्रिय कार का PUC एक्सपायर नहीं है।', hinglish: 'Kisi active car ka PUC expire hone wala nahi hai.' }));
    return replySimple(
      L(lang, {
        en: `${items.length} ${items.length === 1 ? 'car has' : 'cars have'} PUC expired or expiring soon.`,
        hi: `${items.length} गाड़ियों का PUC खत्म है या जल्द खत्म होने वाला है।`,
        hinglish: `${items.length} gaadiyon ka PUC expire hai ya hone wala hai.`,
      }),
      items.map((x) => ({ title: carName(x.unit), subtitle: x.alert.detail, value: x.alert.status, unitId: x.unit.unitId })),
    );
  }
  if (/incomplete|missing/.test(tNorm) && /reg|registration|number|plate|रजिस्ट्रेशन|नंबर/.test(tNorm)) {
    const items = intel.incompleteRegistration;
    if (!items.length) return replySimple(L(lang, { en: 'Every active car has a registration number.', hi: 'सभी सक्रिय कारों का रजिस्ट्रेशन नंबर दर्ज है।', hinglish: 'Sabhi active cars ka registration number set hai.' }));
    return replySimple(
      L(lang, {
        en: `${items.length} ${items.length === 1 ? 'car has' : 'cars have'} an incomplete registration number.`,
        hi: `${items.length} कारों का रजिस्ट्रेशन नंबर अधूरा है।`,
        hinglish: `${items.length} cars ka registration number missing hai.`,
      }),
      items.map((u) => ({ title: u.name, subtitle: u.homeCity ?? 'No branch', value: 'Missing', unitId: u.unitId })),
    );
  }
  if (/odometer|meter\s+reading|ओडोमीटर|मीटर/.test(tNorm) && /all|sabhi|sab|every|list|dikhao|batao|readings|सभी|दिखाओ/.test(tNorm)) {
    return replySimple(
      L(lang, {
        en: `Current odometer readings for ${intel.byOdometer.length} active cars.`,
        hi: `${intel.byOdometer.length} सक्रिय कारों की वर्तमान मीटर रीडिंग।`,
        hinglish: `${intel.byOdometer.length} active cars ki current odometer readings.`,
      }),
      intel.byOdometer.map((u) => ({ title: carName(u), subtitle: u.homeCity ?? undefined, value: km(u.odometerKm), unitId: u.unitId })),
    );
  }
  if ((/sabse\s+zyada|most|highest|सबसे\s+ज़्यादा/.test(tNorm)) && /km|kilomet|किलोमीटर/.test(tNorm) && !/booking|trip|बुकिंग|ट्रिप/.test(tNorm)) {
    const top = intel.byRentalKm[0];
    if (!top) return replySimple(L(lang, { en: 'No active cars found.', hi: 'कोई सक्रिय कार नहीं मिली।', hinglish: 'Koi active car nahi mili.' }));
    return replySimple(
      L(lang, {
        en: `${carName(top)} has driven the most: ${km(top.totalKmDriven)} on rentals (odometer ${km(top.odometerKm)}).`,
        hi: `सबसे ज़्यादा ${carName(top)} चली है: रेंटल पर ${km(top.totalKmDriven)} (मीटर ${km(top.odometerKm)})।`,
        hinglish: `Sabse zyada ${carName(top)} chali hai: rental par ${km(top.totalKmDriven)} (odometer ${km(top.odometerKm)}).`,
      }),
      intel.byRentalKm.slice(0, 5).map((u) => ({ title: carName(u), subtitle: `Odometer ${km(u.odometerKm)}`, value: km(u.totalKmDriven), unitId: u.unitId })),
    );
  }
  if (/har\s+car|every\s+car|each\s+car|all\s+cars|सभी\s+कार/.test(tNorm) && /maintenance|service|expense|kharch|खर्च/.test(tNorm)) {
    if (!canSeeMoney) return replySimple(L(lang, { en: 'Money figures need the reports permission.', hi: 'पैसों के आंकड़ों के लिए रिपोर्ट अनुमति चाहिए।', hinglish: 'Money figures ke liye reports permission chahiye.' }));
    return replySimple(
      L(lang, {
        en: `Lifetime maintenance expenses per car.`,
        hi: `हर कार का कुल मेंटेनेंस खर्च।`,
        hinglish: `Har car ka total maintenance expense.`,
      }),
      intel.byMaintenanceExpense.map((u) => ({ title: carName(u), subtitle: `Total expenses ${rs(u.expensesTotalPaise ?? 0)}`, value: rs(u.maintenanceTotalPaise ?? 0), unitId: u.unitId })),
    );
  }
  if (/sabhi\s+cars|all\s+cars|saari\s+cars|सभी\s+कार/.test(tNorm) && /detail|info|dikhao|batao|list|दिखाओ/.test(tNorm)) {
    return replySimple(
      L(lang, {
        en: `${fleet.length} vehicles in the fleet (${intel.activeCars} active).`,
        hi: `फ्लीट में ${fleet.length} गाड़ियाँ हैं (${intel.activeCars} सक्रिय)।`,
        hinglish: `Fleet mein ${fleet.length} cars hain (${intel.activeCars} active).`,
      }),
      fleet.map((u) => ({ title: carName(u), subtitle: `${u.brand} · ${u.color ?? '—'} · ${u.homeCity ?? 'No branch'} · ${u.state}`, value: km(u.odometerKm), unitId: u.unitId })),
    );
  }

  // Enhanced single-vehicle lookup for full profile details ("CG 08 AB 1234 ki details dikhao", "Is car ki saari information dikhao")
  if (/detail|info|information|profile|saari|sari|जानकारी/.test(tNorm)) {
    const s = await searchVehicles(db, input.message, auth, { includeRetired: true, contextUnitId: input.unitId });
    if (s.matches.length === 1) {
      const u = s.matches[0]!.unit;
      const lines = [
        `${carName(u)} (${u.brand}, ${u.category}, ${u.fuel}, ${u.transmission}, ${u.seats} seats)`,
        `Colour: ${u.color ?? 'Not set'} · Branch: ${u.homeCity ?? 'Not set'} · Status: ${u.state}`,
        `Odometer: ${km(u.odometerKm)} · Daily rent: ${rs(u.basePricePaise)} · Deposit: ${rs(u.securityDepositPaise)}`,
        u.insuranceExpiryDate ? `Insurance valid until: ${u.insuranceExpiryDate}` : null,
        u.pucExpiryDate ? `PUC valid until: ${u.pucExpiryDate}` : null,
        u.vin ? `VIN: ${u.vin}` : null,
        u.chassisNumber ? `Chassis: ${u.chassisNumber}` : null,
      ].filter(Boolean);
      return replySimple(lines.join('. '), [{ title: u.name, subtitle: u.registrationNumber ?? 'No registration', value: km(u.odometerKm), unitId: u.unitId }], { unitId: u.unitId, vehicleId: u.vehicleId, carLabel: u.name, lastTopic: 'fleet' });
    }
    if (s.matches.length > 1) {
      return replySimple(
        L(lang, {
          en: `Multiple cars matched. Which one do you mean?`,
          hi: `एक से ज़्यादा कारें मिलीं। आप कौनसी कार की बात कर रहे हैं?`,
          hinglish: `Multiple cars match hui. Kaunsi car ki details chahiye?`,
        }),
        s.matches.map((m) => ({ title: m.unit.name, subtitle: `${m.unit.registrationNumber ?? 'No reg'} · ${m.unit.color ?? '—'} · ${m.unit.homeCity ?? '—'}`, value: km(m.unit.odometerKm), unitId: m.unit.unitId })),
      );
    }
  }

  const cmd = parseCommand(input.message, fleet, ctxUnitId);
  const reply = (r: Omit<AdminAssistantResponse, 'intent' | 'language' | 'suggestions' | 'speech'> & { speech?: string }, entityPatch?: Partial<typeof conv.activeEntities>): Promise<AdminAssistantResponse> =>
    finish(
      {
        intent: cmd.intent,
        language: lang,
        suggestions: SUGGESTIONS[lang],
        ...r,
        reply: capitalise(r.reply),
        speech: capitalise(r.speech ?? r.reply.split(/(?<=[.।])\s/)[0]!),
      },
      entityPatch,
    );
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
      const wantsByCar = /vehicle[- ]?wise|car[- ]?wise|har\s+car|per\s+car|per\s+vehicle/i.test(tNorm);
      const rows = wantsByCar
        ? [...a.byUnit].sort((x, y) => y.revenuePaise - x.revenuePaise).slice(0, 20).map((u) => ({ title: carName(u), subtitle: `${bk(u.bookings)} · Net ${rs(u.netPaise)}`, value: rs(u.revenuePaise), unitId: u.unitId }))
        : undefined;
      return reply({
        period: { from: r.from, to: r.to, label: r.label },
        rows,
        reply: L(lang, {
          en: `Revenue ${r.label}: ${rs(t.rentalRevenuePaise)} from ${t.bookings} ${t.bookings === 1 ? 'booking' : 'bookings'}. Expenses ${rs(t.totalExpensesPaise)}, so net earnings are ${rs(t.netEarningsPaise)}.${t.refundsPaise ? ` Refunds of ${rs(t.refundsPaise)} are already taken off.` : ''} Figures exclude GST and deposits.`,
          hi: `${r.label} की कमाई: ${rs(t.rentalRevenuePaise)} (${t.bookings} बुकिंग)। खर्च ${rs(t.totalExpensesPaise)}, यानी शुद्ध कमाई ${rs(t.netEarningsPaise)}।${t.refundsPaise ? ` ${rs(t.refundsPaise)} का रिफंड घटा दिया गया है।` : ''} GST और डिपॉज़िट शामिल नहीं हैं।`,
          hinglish: `${r.label} ka revenue: ${rs(t.rentalRevenuePaise)} (${bk(t.bookings)}). Kharcha ${rs(t.totalExpensesPaise)}, to net kamai ${rs(t.netEarningsPaise)}.${t.refundsPaise ? ` ${rs(t.refundsPaise)} refund pehle hi ghata diya hai.` : ''} GST aur deposit shamil nahi hain.`,
        }),
      }, { lastTopic: 'revenue' });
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
        }, { unitId: detail.unitId, vehicleId: detail.vehicleId, carLabel: detail.name, lastTopic: 'service' });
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
      }, { unitId: detail.unitId, vehicleId: detail.vehicleId, carLabel: detail.name, lastTopic: 'fleet' });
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
