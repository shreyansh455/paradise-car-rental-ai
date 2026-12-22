/**
 * Speech-to-text vocabulary (hotwords + post-correction map) for Web & Android admin voice input.
 *
 * - Hotwords are read live from PostgreSQL: vehicle names/models/brands, active cities,
 *   active pricing event names, and active announcement titles (no promo_codes table exists in this schema).
 * - Post-corrections fix common Indian English/Hinglish STT transcription mistakes
 *   (e.g. "swif" -> "Swift", "dhai hazaar" -> "2500", "das pratishat" -> "10%", "bada do" -> "badha do").
 */
import { query, type Db } from '../../../db/pool.ts';
import type { SttVocabularyResponse } from '../../../../../shared/api-types.ts';

export const STT_CORRECTIONS: SttVocabularyResponse['corrections'] = [
  // Vehicle spelling variants (word-boundary matched)
  { from: 'swif', to: 'Swift', kind: 'spelling' },
  { from: 'swipt', to: 'Swift', kind: 'spelling' },
  { from: 'svift', to: 'Swift', kind: 'spelling' },
  { from: 'sift', to: 'Swift', kind: 'spelling' },
  { from: 'kreta', to: 'Creta', kind: 'spelling' },
  { from: 'creata', to: 'Creta', kind: 'spelling' },
  { from: 'baleeno', to: 'Baleno', kind: 'spelling' },
  { from: 'balano', to: 'Baleno', kind: 'spelling' },
  { from: 'dzayar', to: 'Dzire', kind: 'spelling' },
  { from: 'desire', to: 'Dzire', kind: 'spelling' },
  { from: 'skorpio', to: 'Scorpio', kind: 'spelling' },
  { from: 'scorpios', to: 'Scorpio', kind: 'spelling' },
  { from: 'scorpio enn', to: 'Scorpio N', kind: 'spelling' },
  { from: 'thar roks', to: 'Thar Roxx', kind: 'spelling' },
  { from: 'thar rocks', to: 'Thar Roxx', kind: 'spelling' },
  { from: 'inova', to: 'Innova', kind: 'spelling' },
  { from: 'breza', to: 'Brezza', kind: 'spelling' },
  { from: 'ertika', to: 'Ertiga', kind: 'spelling' },
  { from: 'alkazar', to: 'Alcazar', kind: 'spelling' },
  { from: 'hyraider', to: 'Hyryder', kind: 'spelling' },
  { from: 'high rider', to: 'Hyryder', kind: 'spelling' },

  // City spelling variants
  { from: 'rajnandgaav', to: 'Rajnandgaon', kind: 'spelling' },
  { from: 'rajnandgao', to: 'Rajnandgaon', kind: 'spelling' },
  { from: 'darg', to: 'Durg', kind: 'spelling' },
  { from: 'bhelai', to: 'Bhilai', kind: 'spelling' },

  // Spoken Hinglish numbers & percentages
  { from: 'dedh hazaar', to: '1500', kind: 'number' },
  { from: 'dhai hazaar', to: '2500', kind: 'number' },
  { from: 'dhai hajar', to: '2500', kind: 'number' },
  { from: 'sadhe teen hazaar', to: '3500', kind: 'number' },
  { from: 'saade teen hazaar', to: '3500', kind: 'number' },
  { from: 'sadhe chaar hazaar', to: '4500', kind: 'number' },
  { from: 'saade chaar hazaar', to: '4500', kind: 'number' },
  { from: 'paanch hazaar', to: '5000', kind: 'number' },
  { from: 'panch hazaar', to: '5000', kind: 'number' },
  { from: 'das pratishat', to: '10%', kind: 'percent' },
  { from: 'pandrah pratishat', to: '15%', kind: 'percent' },
  { from: 'bees pratishat', to: '20%', kind: 'percent' },

  // Common Hinglish STT phrase fixes
  { from: 'bada do', to: 'badha do', kind: 'phrase' },
  { from: 'insurence', to: 'insurance', kind: 'spelling' },
  { from: 'odometar', to: 'odometer', kind: 'spelling' },
  { from: 'pi yu si', to: 'PUC', kind: 'spelling' },
  { from: 'ji pi es', to: 'GPS', kind: 'spelling' },
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function applySttCorrections(text: string, rules = STT_CORRECTIONS): string {
  let out = text;
  // Apply longer phrases first so multi-word corrections win cleanly.
  const ordered = [...rules].sort((a, b) => b.from.length - a.from.length);
  for (const r of ordered) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(r.from)}\\b`, 'gi'), r.to);
  }
  return out;
}

export async function getSttVocabulary(db: Db): Promise<SttVocabularyResponse> {
  const [vehicles, cities, events, announcements, coupons] = await Promise.all([
    query<{ name: string; brand: string }>(db, `SELECT name, brand FROM vehicles WHERE is_active ORDER BY sort_order, name`),
    query<{ name: string }>(db, `SELECT name FROM cities WHERE is_active ORDER BY sort_order, name`),
    query<{ name: string }>(db, `SELECT name FROM pricing_events WHERE ends_on >= CURRENT_DATE ORDER BY starts_on LIMIT 30`),
    query<{ title: string }>(db, `SELECT title FROM announcements WHERE is_active ORDER BY created_at DESC LIMIT 20`),
    query<{ code: string }>(db, `SELECT code FROM coupons WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 30`),
  ]);

  const set = new Set<string>();
  for (const v of vehicles) {
    set.add(v.brand);
    set.add(v.name);
    // Short model name without "(Manual) Diesel" noise, plus base model word ("Swift", "Creta", "Scorpio", ...)
    const short = v.name.replace(/\(.*?\)/g, '').replace(/\b(manual|automatic|petrol|diesel|cng|electric)\b/gi, '').replace(/\s+/g, ' ').trim();
    if (short.length >= 2) {
      set.add(short);
      const first = short.split(/\s+/)[0];
      if (first && first.length >= 3) set.add(first);
    }
  }
  for (const c of cities) set.add(c.name);
  for (const cp of coupons) set.add(cp.code);
  for (const e of events) if (e.name.trim().length <= 40) set.add(e.name.trim());
  for (const a of announcements) {
    const codeMatch = /\b[A-Z]{3,12}\d{0,4}\b/g.exec(a.title);
    if (codeMatch) set.add(codeMatch[0]);
  }
  // Core Hinglish fleet terms
  for (const term of ['odometer', 'insurance', 'PUC', 'fitness', 'road tax', 'permit', 'deposit', 'maintenance', 'servicing', 'weekend rent']) {
    set.add(term);
  }

  return {
    hotwords: [...set].slice(0, 120),
    corrections: STT_CORRECTIONS,
    note: 'Hotwords sourced from live vehicles, cities, active coupon codes, active pricing events, and announcement titles.',
  };
}
