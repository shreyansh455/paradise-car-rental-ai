import { istDate } from '../../../lib/format.ts';

/**
 * Temporal & Numerical Intelligence for Paradise Intelligence (Asia/Kolkata IST).
 * Parses natural English, Hindi, and Hinglish date expressions, durations, relative
 * pricing changes, percentages, currency values, and distances.
 */

const DAY_MS = 86_400_000;

export interface DateRangeResult {
  from: string; // YYYY-MM-DD (IST)
  to: string;   // YYYY-MM-DD (IST)
  label: string;
  days: number;
  startHour?: number;
  isTemporary: boolean;
}

const DEV_DIGITS = '०१२३४५६७८९';
const normalizeDigits = (s: string) => s.replace(/[०-९]/g, (d) => String(DEV_DIGITS.indexOf(d)));

const WORD_NUMBERS: Record<string, number> = {
  one: 1, ek: 1, एक: 1,
  two: 2, do: 2, दो: 2,
  three: 3, teen: 3, तीन: 3,
  four: 4, char: 4, chaar: 4, चार: 4,
  five: 5, paanch: 5, panch: 5, पांच: 5, पाँच: 5,
  six: 6, chhe: 6, che: 6, छह: 6,
  seven: 7, saat: 7, सात: 7,
  eight: 8, aath: 8, आठ: 8,
  nine: 9, nau: 9, नौ: 9,
  ten: 10, das: 10, दस: 10,
  fifteen: 15, pandrah: 15, पंद्रह: 15,
  thirty: 30, tees: 30, तीस: 30,
};

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, ravivar: 0, रविवार: 0,
  monday: 1, mon: 1, somvar: 1, सोमवार: 1,
  tuesday: 2, tue: 2, mangalvar: 2, मंगलवार: 2,
  wednesday: 3, wed: 3, budhvar: 3, बुधवार: 3,
  thursday: 4, thu: 4, guruvar: 4, गुरुवार: 4,
  friday: 5, fri: 5, shukravar: 5, शुक्रवार: 5,
  saturday: 6, sat: 6, shanivar: 6, शनिवार: 6,
};

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, जनवरी: 1,
  feb: 2, february: 2, फरवरी: 2, फ़रवरी: 2,
  mar: 3, march: 3, मार्च: 3,
  apr: 4, april: 4, अप्रैल: 4,
  may: 5, मई: 5,
  jun: 6, june: 6, जून: 6,
  jul: 7, july: 7, जुलाई: 7,
  aug: 8, august: 8, अगस्त: 8,
  sep: 9, sept: 9, september: 9, सितंबर: 9, सितम्बर: 9,
  oct: 10, october: 10, अक्टूबर: 10,
  nov: 11, november: 11, नवंबर: 11, नवम्बर: 11,
  dec: 12, december: 12, दिसंबर: 12, दिसम्बर: 12,
};

export const addDaysIst = (ymd: string, days: number): string =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export const diffDaysInclusive = (from: string, to: string): number =>
  Math.max(1, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1);

function weekdayOf(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay();
}

function endOfMonth(ymd: string): string {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
}

function parseDayNumber(token: string): number | null {
  const t = normalizeDigits(token.toLowerCase()).replace(/(st|nd|rd|th)$/, '');
  if (/^\d+$/.test(t)) return Number(t);
  return WORD_NUMBERS[t] ?? null;
}

/** Extracts a duration in days from phrases like "next 5 days", "agle paanch din", "for 3 days". */
export function extractDurationDays(raw: string): number | null {
  const t = normalizeDigits(raw.toLowerCase());
  const wordAlternation = Object.keys(WORD_NUMBERS).join('|');
  const re = new RegExp(`(?:next|agle|agla|for|ke\\s+liye|tak|aur|extend)?\\s*(\\d{1,3}|${wordAlternation})\\s*(?:days?|din|दिन)(?:\\s+(?:ke\\s+liye|tak|aur|extend|more))?`, 'iu');
  const m = re.exec(t);
  if (m) {
    const n = parseDayNumber(m[1]!);
    if (n && n >= 1 && n <= 365) return n;
  }
  const wk = new RegExp(`(\\d{1,2}|${wordAlternation})\\s*(?:weeks?|hafte|hafta|सप्ताह|हफ्ते)`, 'iu').exec(t);
  if (wk) {
    const n = parseDayNumber(wk[1]!);
    if (n && n >= 1 && n <= 52) return n * 7;
  }
  return null;
}

/** Resolves natural English/Hindi/Hinglish date expressions in Asia/Kolkata timezone. */
export function parseNaturalDateRange(raw: string, now = new Date()): DateRangeResult | null {
  const today = istDate(now);
  const t = normalizeDigits(raw.toLowerCase()).replace(/[.,!।]+/g, ' ').replace(/\s+/g, ' ').trim();
  const startHour = /morning|subah|सुबह/.test(t) ? 8 : /afternoon|dopahar|दोपहर/.test(t) ? 13 : /evening|shaam|शाम/.test(t) ? 18 : undefined;

  // 1. Explicit ISO range: 2026-12-20 to 2026-12-25
  const isoRange = /\b(\d{4}-\d{2}-\d{2})\s*(?:to|se|tak|until|till|-)\s*(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (isoRange) {
    const [from, to] = isoRange[1]! <= isoRange[2]! ? [isoRange[1]!, isoRange[2]!] : [isoRange[2]!, isoRange[1]!];
    return { from, to, label: `${from} to ${to}`, days: diffDaysInclusive(from, to), startHour, isTemporary: true };
  }

  // 2. "from the 20th to the 25th" / "20 se 25 tak"
  const domRange = /(?:from\s+(?:the\s+)?)?(\d{1,2})(?:st|nd|rd|th)?\s*(?:to|se|till|until|-)\s*(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?(?:\s+([\p{L}]+))?/iu.exec(t);
  if (domRange && !/\d{4}/.test(domRange[0]!)) {
    const d1 = Number(domRange[1]);
    const d2 = Number(domRange[2]);
    const monthName = domRange[3]?.toLowerCase();
    const mNum = monthName && MONTHS[monthName] ? MONTHS[monthName]! : Number(today.slice(5, 7));
    if (d1 >= 1 && d1 <= 31 && d2 >= 1 && d2 <= 31) {
      let y = Number(today.slice(0, 4));
      let from = `${y}-${String(mNum).padStart(2, '0')}-${String(d1).padStart(2, '0')}`;
      let to = `${y}-${String(mNum).padStart(2, '0')}-${String(d2).padStart(2, '0')}`;
      if (from < today && !monthName) {
        const nextM = mNum === 12 ? 1 : mNum + 1;
        if (mNum === 12) y += 1;
        from = `${y}-${String(nextM).padStart(2, '0')}-${String(d1).padStart(2, '0')}`;
        to = `${y}-${String(nextM).padStart(2, '0')}-${String(d2).padStart(2, '0')}`;
      }
      if (to < from) to = addDaysIst(to, 30);
      return { from, to, label: `${from} to ${to}`, days: diffDaysInclusive(from, to), startHour, isTemporary: true };
    }
  }

  // 3. Next weekend / this weekend
  if (/next\s+weekend|agle\s+weekend|agla\s+weekend|अगले\s+वीकेंड/.test(t)) {
    const dow = weekdayOf(today);
    const daysToThisSat = (6 - dow + 7) % 7;
    const nextSat = addDaysIst(today, daysToThisSat === 0 ? 7 : daysToThisSat + 7);
    const nextSun = addDaysIst(nextSat, 1);
    return { from: nextSat, to: nextSun, label: 'next weekend', days: 2, startHour, isTemporary: true };
  }
  if (/this\s+weekend|is\s+weekend|weekend|वीकेंड/.test(t)) {
    const dow = weekdayOf(today);
    const daysToSat = dow === 0 ? 0 : (6 - dow + 7) % 7;
    const from = dow === 0 ? today : addDaysIst(today, daysToSat);
    const to = dow === 0 ? today : addDaysIst(from, 1);
    return { from, to, label: 'this weekend', days: diffDaysInclusive(from, to), startHour, isTemporary: true };
  }

  // 4. Until end of month
  if (/end\s+of\s+(?:the\s+)?month|mahine\s+ke\s+(?:end|aakhir|ant)|महीने\s+के\s+अंत/.test(t)) {
    const to = endOfMonth(today);
    return { from: today, to, label: 'until end of month', days: diffDaysInclusive(today, to), startHour, isTemporary: true };
  }

  // 5. Next Monday / Tuesday / etc.
  for (const [name, targetDow] of Object.entries(WEEKDAYS)) {
    if (new RegExp(`(?:next|agle|अगले)?\\s*${name}\\b`, 'iu').test(t)) {
      const dow = weekdayOf(today);
      let delta = (targetDow - dow + 7) % 7;
      if (delta === 0 || new RegExp(`(?:next|agle|अगले)\\s+${name}`, 'iu').test(t)) delta = delta === 0 ? 7 : delta;
      const from = addDaysIst(today, delta);
      const dur = extractDurationDays(t) ?? 1;
      const to = addDaysIst(from, dur - 1);
      return { from, to, label: `${name} (${from})`, days: dur, startHour, isTemporary: true };
    }
  }

  // 6. "from tomorrow" / "kal se" (+ optional duration)
  const duration = extractDurationDays(t);
  if (/parso|day\s+after\s+tomorrow|परसों/.test(t)) {
    const from = addDaysIst(today, 2);
    const dur = duration ?? 1;
    return { from, to: addDaysIst(from, dur - 1), label: 'day after tomorrow', days: dur, startHour, isTemporary: true };
  }
  if (/\b(tomorrow|kal|कल)\b/i.test(t) && !/yesterday|beeta/.test(t)) {
    const from = addDaysIst(today, 1);
    const dur = duration ?? 1;
    return { from, to: addDaysIst(from, dur - 1), label: dur > 1 ? `from tomorrow for ${dur} days` : 'tomorrow', days: dur, startHour, isTemporary: true };
  }
  if (/\b(yesterday|beeta\s+kal)\b/i.test(t)) {
    const d = addDaysIst(today, -1);
    return { from: d, to: d, label: 'yesterday', days: 1, startHour, isTemporary: false };
  }

  // 7. "for the next N days" / "agle N din"
  if (duration) {
    const to = addDaysIst(today, duration - 1);
    return { from: today, to, label: `next ${duration} ${duration === 1 ? 'day' : 'days'}`, days: duration, startHour, isTemporary: true };
  }

  // 8. "today" / "aaj"
  if (/\b(today|aaj|आज)\b/i.test(t)) {
    return { from: today, to: today, label: 'today', days: 1, startHour, isTemporary: false };
  }

  return null;
}

/** Computes new price in paise from a relative/absolute/percentage instruction. */
export function computeAdjustedPrice(
  currentPaise: number,
  opts: { absoluteRupees?: number; deltaRupees?: number; percent?: number; direction?: 'inc' | 'dec' },
): number {
  if (opts.percent !== undefined) {
    const factor = opts.direction === 'dec' ? 1 - opts.percent / 100 : 1 + opts.percent / 100;
    return Math.round((currentPaise * factor) / 1000) * 1000; // round to nearest ₹10
  }
  if (opts.deltaRupees !== undefined) {
    const delta = Math.round(opts.deltaRupees * 100);
    return opts.direction === 'dec' ? currentPaise - delta : currentPaise + delta;
  }
  if (opts.absoluteRupees !== undefined) {
    return Math.round(opts.absoluteRupees * 100);
  }
  return currentPaise;
}
