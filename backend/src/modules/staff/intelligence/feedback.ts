/**
 * Real-usage feedback recorder & defense-in-depth PII scrubber for assistant_feedback.
 *
 * Scrubs:
 * - Phone numbers (+91 / 10-12 digit Indian numbers)
 * - Email addresses
 * - Booking references (PCR...)
 * - Payment/order/refund IDs
 * - Passwords, OTPs, card numbers (via scrubSensitiveText)
 * - Known customer names currently stored in `users` (role='CUSTOMER') and `bookings.customer_name`
 */
import { query, type Db } from '../../../db/pool.ts';
import type { PlannedAction } from '../assistant-actions.ts';
import { scrubSensitiveText } from './memory.ts';
import { sanitizeCommandForEval } from './tool-registry.ts';

const STRIP_JSON_KEYS = new Set([
  'customername', 'customer_name', 'customerphone', 'customer_phone',
  'customeremail', 'customer_email', 'email', 'phone', 'drivenby', 'driven_by',
  'address', 'aadhaar', 'dl', 'originalcommand', 'original_command',
]);

function guessLang(message: string): 'hinglish' | 'en' | 'hi' {
  if (/[\u0900-\u097f]/.test(message)) return 'hi';
  if (/\b(ka|ki|ke|karo|kardo|krdo|batao|btao|dikhao|hai|mera|meri|kitna|kitni|kal|aaj|mahine|gaadi|gadi|nahi|haan|badha|kam|daalo|pe|mein|se)\b/i.test(message)) {
    return 'hinglish';
  }
  return 'en';
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Loads real customer names from DB and redacts any occurrence from exported/stored feedback text. */
export async function scrubFeedbackText(db: Db, raw: string): Promise<string> {
  let clean = sanitizeCommandForEval(scrubSensitiveText(raw));
  clean = clean
    .replace(/\bPCR\d{4,}\b/gi, '[BOOKING_ID]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL]')
    .replace(/(?:\+91[\s-]?)?\b[6-9]\d{9}\b|\b\d{10,12}\b/g, '[PHONE]');

  // Redact customer names stored in users/bookings (skip generic words <= 3 chars or common test words too short)
  const nameRows = await query<{ name: string }>(
    db,
    `SELECT DISTINCT name FROM (
       SELECT name FROM users WHERE role = 'CUSTOMER' AND name IS NOT NULL AND char_length(trim(name)) >= 4
       UNION
       SELECT customer_name AS name FROM bookings WHERE customer_name IS NOT NULL AND char_length(trim(customer_name)) >= 4
     ) n LIMIT 500`,
  );
  for (const { name } of nameRows) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    clean = clean.replace(new RegExp(`\\b${escapeRegExp(trimmed)}\\b`, 'gi'), '[CUSTOMER_NAME]');
    // Also redact individual parts >= 4 chars (first/last name) only if not common fleet/city words
    for (const part of trimmed.split(/\s+/)) {
      if (part.length < 4) continue;
      if (/^(swift|creta|baleno|dzire|brezza|ertiga|hyryder|scorpio|innova|crysta|alcazar|thar|roxx|bhilai|durg|rajnandgaon|test|demo|user|customer|admin|rent|price|white|black|manual|diesel|petrol)$/i.test(part)) {
        continue;
      }
      clean = clean.replace(new RegExp(`\\b${escapeRegExp(part)}\\b`, 'gi'), '[CUSTOMER_NAME]');
    }
  }
  return clean.replace(/\s+/g, ' ').trim();
}

/** Recursively removes customer PII keys from proposed_input_json before saving/exporting. */
export function stripPiiFromJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripPiiFromJson);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (STRIP_JSON_KEYS.has(k.toLowerCase())) continue;
      out[k] = stripPiiFromJson(v);
    }
    return out;
  }
  return value;
}

export async function recordProposalFeedback(
  db: Db,
  params: {
    proposalId: string;
    adminId: string;
    utterance: string;
    actions: PlannedAction[];
    outcome: 'confirmed' | 'rejected' | 'expired';
    correctionText?: string | null;
  },
): Promise<void> {
  const cleanUtterance = (await scrubFeedbackText(db, params.utterance)).slice(0, 500) || '[REDACTED]';
  const cleanCorrection = params.correctionText ? (await scrubFeedbackText(db, params.correctionText)).slice(0, 300) : null;
  const proposedTool = params.actions[0]?.kind ?? 'UNKNOWN';
  const proposedInput = stripPiiFromJson({ actions: params.actions });

  await db.query(
    `INSERT INTO assistant_feedback
       (pending_action_id, admin_id, utterance, language_guess, proposed_tool, proposed_input_json, outcome, user_correction_text)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (pending_action_id, outcome) WHERE pending_action_id IS NOT NULL DO UPDATE
       SET user_correction_text = COALESCE(EXCLUDED.user_correction_text, assistant_feedback.user_correction_text)`,
    [
      params.proposalId,
      params.adminId,
      cleanUtterance,
      guessLang(params.utterance),
      proposedTool.slice(0, 80),
      JSON.stringify(proposedInput),
      params.outcome,
      cleanCorrection,
    ],
  );
}

/** Sweeps undecided proposals whose expires_at has passed and records outcome='expired' feedback rows. */
export async function expireStaleProposals(db: Db): Promise<number> {
  const stale = await query<{ id: string; user_id: string; message: string; actions: PlannedAction[] }>(
    db,
    `UPDATE assistant_proposals
        SET decided_at = now(), outcome = 'FAILED', result = '{"code":"EXPIRED","message":"Proposal expired"}'::jsonb
      WHERE decided_at IS NULL AND expires_at <= now()
      RETURNING id, user_id, message, actions`,
  );
  for (const row of stale) {
    await recordProposalFeedback(db, {
      proposalId: row.id,
      adminId: row.user_id,
      utterance: row.message,
      actions: Array.isArray(row.actions) ? row.actions : [],
      outcome: 'expired',
    });
  }
  return stale.length;
}

/** Admin-only export feed: rejected or corrected rows only, never customer PII. */
export async function listFeedbackForExport(db: Db) {
  await expireStaleProposals(db);
  const rows = await query<{
    id: string;
    language_guess: 'hinglish' | 'en' | 'hi';
    utterance: string;
    proposed_tool: string;
    proposed_input_json: Record<string, unknown>;
    outcome: 'confirmed' | 'rejected' | 'expired';
    user_correction_text: string | null;
    created_at: Date;
  }>(
    db,
    `SELECT id::text AS id, language_guess, utterance, proposed_tool, proposed_input_json, outcome, user_correction_text, created_at
       FROM assistant_feedback
      WHERE outcome = 'rejected' OR user_correction_text IS NOT NULL
      ORDER BY id DESC LIMIT 500`,
  );
  return rows.map((r) => ({
    id: r.id,
    languageGuess: r.language_guess,
    utterance: r.utterance,
    proposedTool: r.proposed_tool,
    proposedInputJson: stripPiiFromJson(r.proposed_input_json) as Record<string, unknown>,
    outcome: r.outcome,
    userCorrectionText: r.user_correction_text,
    createdAt: r.created_at.toISOString(),
  }));
}
