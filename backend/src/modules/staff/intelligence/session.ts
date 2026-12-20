import { one, type Db } from '../../../db/pool.ts';
import type { DateRangeResult } from './temporal.ts';

/**
 * Per-admin conversational session context & follow-up memory.
 *
 * Strictly distinguishes between:
 * - Conversation context (last referenced car/category/city/booking/period/draft)
 * - Pending unconfirmed proposal (proposalId)
 * - Actually executed database changes (lastExecutedOp)
 */

export interface AssistantSessionContext {
  lastUnitIds?: string[];
  lastVehicleIds?: string[];
  lastCarLabel?: string;
  lastCategory?: string;
  lastCity?: string;
  lastBookingId?: string;
  lastCustomerId?: string;
  lastPeriod?: DateRangeResult;
  lastIntent?: string;
  /** Draft awaiting a follow-up answer like "Kitne din ke liye?" -> "Agle paanch din". */
  pendingDraft?: {
    kind: 'TEMP_PRICE' | 'SET_PRICE' | 'MAINTENANCE';
    vehicleId?: string;
    unitId?: string;
    car?: string;
    priceRupees?: number;
    percent?: number;
    category?: string;
    city?: string;
    awaiting: 'duration' | 'vehicle' | 'amount';
    createdAt: string;
  };
  /** Most recent executed operation (for "previous pricing restore kar do" / undo). */
  lastExecuted?: {
    operationId: string;
    kind: string;
    vehicleId?: string;
    unitId?: string;
    car?: string;
    fieldKey?: string;
    previousValue?: unknown;
    newValue?: unknown;
    changeId?: string;
    at: string;
  };
  /** Short rolling transcript (kept only within the authenticated admin session). */
  turns?: { role: 'user' | 'assistant'; text: string }[];
}

export async function loadSessionContext(db: Db, userId: string): Promise<{ context: AssistantSessionContext; pendingProposalId: string | null }> {
  const row = await one<{ context: AssistantSessionContext; pending_proposal_id: string | null; expires_at: Date }>(
    db,
    `SELECT context, pending_proposal_id, expires_at FROM assistant_sessions WHERE user_id = $1`,
    [userId],
  );
  if (!row || row.expires_at.getTime() < Date.now()) {
    return { context: {}, pendingProposalId: null };
  }
  return { context: row.context ?? {}, pendingProposalId: row.pending_proposal_id };
}

export async function saveSessionContext(
  db: Db,
  userId: string,
  patch: Partial<AssistantSessionContext>,
  opts: { pendingProposalId?: string | null; clearDraft?: boolean } = {},
): Promise<AssistantSessionContext> {
  const current = await loadSessionContext(db, userId);
  const next: AssistantSessionContext = {
    ...current.context,
    ...patch,
    ...(opts.clearDraft ? { pendingDraft: undefined } : {}),
  };
  const pendingId = opts.pendingProposalId === undefined ? current.pendingProposalId : opts.pendingProposalId;
  await db.query(
    `INSERT INTO assistant_sessions (user_id, pending_proposal_id, context, updated_at, expires_at)
     VALUES ($1, $2, $3, now(), now() + interval '4 hours')
     ON CONFLICT (user_id) DO UPDATE
       SET pending_proposal_id = EXCLUDED.pending_proposal_id,
           context = EXCLUDED.context,
           updated_at = now(),
           expires_at = now() + interval '4 hours'`,
    [userId, pendingId, JSON.stringify(next)],
  );
  return next;
}

/** Detects conversational references pointing back to the previously discussed vehicle/booking/price. */
export function hasContextualReference(text: string): {
  vehicleRef: boolean;
  bookingRef: boolean;
  priceAdjustRef: boolean;
  restoreRef: boolean;
  correctionRef: boolean;
  extendDays: boolean;
  weekendOnly: boolean;
  cancelPending: boolean;
} {
  const t = text.toLowerCase();
  return {
    vehicleRef: /\b(isko|iske|iski|iska|isse|us\s*wali|uska|uski|uske|same\s+(?:car|vehicle)|this\s+(?:car|vehicle)|is\s+(?:car|gadi|gaadi)|wo\s+(?:car|gadi|gaadi)|woh\s+(?:car|gadi|gaadi))\b|इस\s*(?:कार|गाड़ी)|उसका|उसकी|इसको/u.test(t),
    bookingRef: /\b(wahi\s+booking|same\s+booking|that\s+booking|us\s+booking|pich+li\s+booking)\b/i.test(t),
    priceAdjustRef: /\b(isme|usme|is\s+price\s+me|aur\s+add\s+karo|more|extra)\b/i.test(t) && /\d/.test(t),
    restoreRef: /\b(previous|purana|purani|restore|revert|undo|wapas|vapas|rollback)\b/i.test(t) && /\b(price|rent|pricing|rate|change|setting|value|purana|restore|revert|undo)\b/i.test(t),
    correctionRef: /\bnahi\b.*\bkaro\b|\bnot\s+\d+.*\b\d+\b|\bwrong\s+(?:car|vehicle)\b|\bgalti\s+se\b|\bactually\b/i.test(t),
    extendDays: /\b(extend|badha\s+do|aur\s+ek\s+din|ek\s+din\s+aur|one\s+more\s+day)\b/i.test(t),
    weekendOnly: /\b(sirf|only)\s+(?:the\s+)?weekend\b/i.test(t),
    cancelPending: /\b(is\s+change\s+ko\s+cancel|cancel\s+(?:this|that|it|pending)|rehne\s+do|nahi\s+karna)\b/i.test(t),
  };
}

/** Extracts a "X nahi Y karo" correction like "2500 nahi 2300 karo". */
export function extractNumericCorrection(text: string): { from?: number; to: number } | null {
  const t = text.toLowerCase().replace(/,/g, '');
  const m1 = /(\d{2,7})\s*(?:nahi|not|instead of)\s*(\d{2,7})/i.exec(t);
  if (m1) return { from: Number(m1[1]), to: Number(m1[2]) };
  const m2 = /(?:make\s+it|actually|badal\s*ke)\s*₹?\s*(\d{2,7})/i.exec(t);
  if (m2) return { to: Number(m2[1]) };
  return null;
}

/** Checks idempotency ledger so retried voice/network requests never double-execute. */
export async function checkIdempotentOperation(db: Db, userId: string, idempotencyKey?: string) {
  if (!idempotencyKey) return null;
  return one<{ id: string; status: string; summary: string | null; results: unknown }>(
    db,
    `SELECT id, status, summary, results FROM assistant_operations WHERE idempotency_key = $1 AND user_id = $2`,
    [idempotencyKey, userId],
  );
}
