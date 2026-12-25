import { one, query, type Db } from '../../../db/pool.ts';
import type { AssistantConversationDetail, AssistantConversationSummary, AssistantMemoryItem, AssistantPreferences } from '../../../../../shared/api-types.ts';

/**
 * Persistent, admin-isolated Hinglish Conversational Memory Engine.
 *
 * Security & privacy invariants:
 * - Every query strictly filters by `admin_id`. One admin can NEVER access another's memory.
 * - Passwords, OTPs, card/CVV numbers and payment tokens are scrubbed before persistence.
 * - Memory provides context ONLY; it never authorizes sensitive actions or replaces live DB checks.
 */

export interface ActiveEntities {
  unitId?: string;
  vehicleId?: string;
  carLabel?: string;
  bookingId?: string;
  bookingReference?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  branch?: string;
  lastTopic?: 'odometer' | 'service' | 'pricing' | 'insurance' | 'puc' | 'booking' | 'payment' | 'revenue' | 'fleet' | 'coupon';
  lastIntent?: string;
  lastLanguage?: 'en' | 'hi' | 'hinglish';
  lastCouponId?: string;
  lastCouponCode?: string;
}

export interface MemoryConversation {
  id: string;
  title: string | null;
  summary: string | null;
  activeEntities: ActiveEntities;
  pendingState: Record<string, unknown> | null;
}

/** Redacts passwords, OTPs, card numbers, CVVs and payment credentials before writing to memory tables. */
export function scrubSensitiveText(raw: string): string {
  return raw
    .replace(/\b(?:password|passwd|pwd|otp|pin|cvv|secret|token)\s*(?:is|hai|:|=)?\s*[^\s,;]{3,}/gi, '[REDACTED_SECRET]')
    .replace(/\b(?:\d[ -]*?){13,16}\b/g, '[REDACTED_CARD]')
    .replace(/\b(?:pay|order|rfnd)_[a-zA-Z0-9]{6,}\b/g, '[REDACTED_PAYMENT_REF]')
    .slice(0, 4000);
}

// ------------------------------------------------------------------ Hindi/Hinglish spoken number parsing

const SPOKEN_UNITS: Record<string, number> = {
  ek: 1, one: 1, एक: 1,
  do: 2, two: 2, दो: 2,
  teen: 3, three: 3, तीन: 3,
  char: 4, chaar: 4, four: 4, चार: 4,
  paanch: 5, panch: 5, five: 5, पांच: 5, पाँच: 5,
  chhe: 6, che: 6, six: 6, छह: 6,
  saat: 7, seven: 7, सात: 7,
  aath: 8, eight: 8, आठ: 8,
  nau: 9, nine: 9, नौ: 9,
  das: 10, ten: 10, दस: 10,
  gyarah: 11, barah: 12, pandrah: 15, bees: 20,
  pachhis: 25, pachis: 25, baais: 22, bais: 22, teis: 23, chaubis: 24,
  tees: 30, chalis: 40, chaalis: 40, paitalis: 45, paintalis: 45, pachas: 50, pachaas: 50,
};

/**
 * Parses spoken Indian Hinglish/Hindi numbers like:
 * - "chaar hazaar paanch sau" -> 4500
 * - "paitalis hazaar" -> 45000
 * - "baais sau" -> 2200
 * - "ek lakh" -> 100000
 */
export function parseSpokenNumber(raw: string): number | null {
  const tokens = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let total = 0;
  let current = 0;
  let matched = false;

  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      current += Number(tok);
      matched = true;
    } else if (SPOKEN_UNITS[tok] !== undefined) {
      current += SPOKEN_UNITS[tok]!;
      matched = true;
    } else if (tok === 'sau' || tok === 'hundred' || tok === 'सौ') {
      current = (current || 1) * 100;
      matched = true;
    } else if (tok === 'hazaar' || tok === 'hazar' || tok === 'hajar' || tok === 'thousand' || tok === 'हज़ार' || tok === 'हजार') {
      total += (current || 1) * 1000;
      current = 0;
      matched = true;
    } else if (tok === 'lakh' || tok === 'lac' || tok === 'लाख') {
      total += (current || 1) * 100000;
      current = 0;
      matched = true;
    } else if (matched && (total + current) > 0 && !['aur', 'and', 'rs', 'rupaye', 'rupees', 'km'].includes(tok)) {
      // Stop after contiguous number phrase completes
      break;
    }
  }
  const value = total + current;
  return matched && value > 0 ? value : null;
}

// ------------------------------------------------------------------ conversations

export async function getOrCreateConversation(db: Db, adminId: string, conversationId?: string): Promise<MemoryConversation> {
  if (conversationId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)) {
    const existing = await one<{
      id: string;
      title: string | null;
      summary: string | null;
      active_entities: ActiveEntities;
      pending_state: Record<string, unknown> | null;
    }>(
      db,
      `SELECT id, title, summary, active_entities, pending_state FROM assistant_conversations WHERE id = $1 AND admin_id = $2`,
      [conversationId, adminId],
    );
    if (existing) {
      return {
        id: existing.id,
        title: existing.title,
        summary: existing.summary,
        activeEntities: existing.active_entities ?? {},
        pendingState: existing.pending_state,
      };
    }
  }
  const created = await one<{ id: string }>(
    db,
    `INSERT INTO assistant_conversations (admin_id, active_entities) VALUES ($1, '{}') RETURNING id`,
    [adminId],
  );
  return { id: created!.id, title: null, summary: null, activeEntities: {}, pendingState: null };
}

export async function listConversations(
  db: Db,
  adminId: string,
  opts: number | { q?: string; limit?: number } = 20,
): Promise<AssistantConversationSummary[]> {
  const limit = Math.max(1, Math.min(50, typeof opts === 'number' ? opts : (opts.limit ?? 20)));
  const rawQ = typeof opts === 'number' ? '' : (opts.q ?? '').trim();
  const like = rawQ ? `%${rawQ.replace(/[%_\\]/g, '\\$&')}%` : null;
  const rows = await query<{
    id: string;
    title: string | null;
    summary: string | null;
    active_entities: Record<string, unknown>;
    message_count: number;
    last_preview: string | null;
    updated_at: Date;
  }>(
    db,
    `SELECT c.id, c.title, c.summary, c.active_entities,
            (SELECT count(*)::int FROM assistant_messages m WHERE m.conversation_id = c.id AND m.admin_id = $1) AS message_count,
            (SELECT left(m.content, 120) FROM assistant_messages m WHERE m.conversation_id = c.id AND m.admin_id = $1 ORDER BY m.id DESC LIMIT 1) AS last_preview,
            c.updated_at
       FROM assistant_conversations c
      WHERE c.admin_id = $1 AND c.expires_at > now()
        AND ($3::text IS NULL
             OR COALESCE(c.title, '') ILIKE $3
             OR COALESCE(c.summary, '') ILIKE $3
             OR EXISTS (SELECT 1 FROM assistant_messages m WHERE m.conversation_id = c.id AND m.admin_id = $1 AND m.content ILIKE $3))
      ORDER BY c.updated_at DESC LIMIT $2`,
    [adminId, limit, like],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    summary: r.summary,
    activeEntities: r.active_entities ?? {},
    messageCount: r.message_count,
    lastMessagePreview: r.last_preview,
    updatedAt: r.updated_at.toISOString(),
  }));
}

export async function getConversationDetail(
  db: Db,
  adminId: string,
  conversationId: string,
  messageLimit = 120,
): Promise<AssistantConversationDetail | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)) return null;
  const conv = await one<{
    id: string;
    title: string | null;
    summary: string | null;
    active_entities: Record<string, unknown>;
    pending_state: Record<string, unknown> | null;
    updated_at: Date;
  }>(
    db,
    `SELECT id, title, summary, active_entities, pending_state, updated_at
       FROM assistant_conversations
      WHERE id = $1 AND admin_id = $2 AND expires_at > now()`,
    [conversationId, adminId],
  );
  if (!conv) return null;
  const safeLimit = Math.max(1, Math.min(200, messageLimit));
  const msgs = await query<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    intent: string | null;
    entities: Record<string, unknown>;
    created_at: Date;
  }>(
    db,
    `SELECT id::text AS id, role, content, intent, entities, created_at
       FROM assistant_messages
      WHERE conversation_id = $1 AND admin_id = $2
      ORDER BY id DESC LIMIT $3`,
    [conversationId, adminId, safeLimit],
  );
  const ordered = msgs.reverse();
  return {
    id: conv.id,
    title: conv.title,
    summary: conv.summary,
    activeEntities: conv.active_entities ?? {},
    pendingState: conv.pending_state ?? null,
    messageCount: ordered.length,
    lastMessagePreview: ordered.at(-1)?.content.slice(0, 120) ?? null,
    updatedAt: conv.updated_at.toISOString(),
    messages: ordered.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      intent: m.intent,
      entities: m.entities ?? {},
      createdAt: m.created_at.toISOString(),
    })),
  };
}

export async function deleteConversation(db: Db, adminId: string, conversationId: string): Promise<boolean> {
  const r = await db.query(`DELETE FROM assistant_conversations WHERE id = $1 AND admin_id = $2`, [conversationId, adminId]);
  return (r.rowCount ?? 0) > 0;
}

export async function appendMessage(
  db: Db,
  adminId: string,
  conversationId: string,
  role: 'user' | 'assistant',
  content: string,
  meta: { intent?: string; entities?: ActiveEntities } = {},
): Promise<void> {
  const clean = scrubSensitiveText(content);
  await db.query(
    `INSERT INTO assistant_messages (conversation_id, admin_id, role, content, intent, entities)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [conversationId, adminId, role, clean, meta.intent ?? null, JSON.stringify(meta.entities ?? {})],
  );
  // Set conversation title from first user message if unset
  if (role === 'user') {
    await db.query(
      `UPDATE assistant_conversations
          SET title = COALESCE(title, $3), updated_at = now(), expires_at = now() + interval '30 days'
        WHERE id = $1 AND admin_id = $2`,
      [conversationId, adminId, clean.slice(0, 80)],
    );
  }
}

export async function updateConversationContext(
  db: Db,
  adminId: string,
  conversationId: string,
  patchEntities: Partial<ActiveEntities>,
  opts: { summary?: string; pendingState?: Record<string, unknown> | null } = {},
): Promise<ActiveEntities> {
  const row = await one<{ active_entities: ActiveEntities }>(
    db,
    `SELECT active_entities FROM assistant_conversations WHERE id = $1 AND admin_id = $2`,
    [conversationId, adminId],
  );
  const next: ActiveEntities = { ...(row?.active_entities ?? {}), ...patchEntities };
  await db.query(
    `UPDATE assistant_conversations
        SET active_entities = $3,
            summary = COALESCE($4, summary),
            pending_state = CASE WHEN $5::boolean THEN $6::jsonb ELSE pending_state END,
            updated_at = now()
      WHERE id = $1 AND admin_id = $2`,
    [
      conversationId,
      adminId,
      JSON.stringify(next),
      opts.summary ? scrubSensitiveText(opts.summary).slice(0, 2000) : null,
      opts.pendingState !== undefined,
      opts.pendingState !== undefined ? JSON.stringify(opts.pendingState) : null,
    ],
  );
  return next;
}

export async function recentMessages(db: Db, adminId: string, conversationId: string, limit = 10) {
  const rows = await query<{ role: 'user' | 'assistant'; content: string; intent: string | null; created_at: Date }>(
    db,
    `SELECT role, content, intent, created_at
       FROM assistant_messages
      WHERE conversation_id = $1 AND admin_id = $2
      ORDER BY id DESC LIMIT $3`,
    [conversationId, adminId, limit],
  );
  return rows.reverse();
}

// ------------------------------------------------------------------ structured memories

export async function upsertMemory(
  db: Db,
  adminId: string,
  entry: {
    category: AssistantMemoryItem['category'];
    key: string;
    value: unknown;
    summary: string;
    relevanceScore?: number;
    sourceConversationId?: string | null;
    ttlDays?: number | null;
  },
): Promise<void> {
  const cleanSummary = scrubSensitiveText(entry.summary).slice(0, 400);
  await db.query(
    `INSERT INTO assistant_memories (admin_id, category, mem_key, mem_value, summary, relevance_score, source_conversation_id, expires_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::int IS NULL THEN NULL ELSE now() + make_interval(days => $8::int) END, now())
     ON CONFLICT (admin_id, category, mem_key) DO UPDATE
       SET mem_value = EXCLUDED.mem_value,
           summary = EXCLUDED.summary,
           relevance_score = GREATEST(assistant_memories.relevance_score, EXCLUDED.relevance_score),
           source_conversation_id = COALESCE(EXCLUDED.source_conversation_id, assistant_memories.source_conversation_id),
           expires_at = EXCLUDED.expires_at,
           updated_at = now()`,
    [
      adminId,
      entry.category,
      entry.key.slice(0, 100),
      JSON.stringify(entry.value ?? {}),
      cleanSummary,
      entry.relevanceScore ?? 1.0,
      entry.sourceConversationId ?? null,
      entry.ttlDays ?? null,
    ],
  );
}

/** Retrieves top relevant memories for this admin using keyword overlap + recency + relevance score. */
export async function retrieveRelevantMemories(db: Db, adminId: string, queryText: string, limit = 8): Promise<AssistantMemoryItem[]> {
  const rows = await query<{
    id: string;
    category: AssistantMemoryItem['category'];
    mem_key: string;
    mem_value: unknown;
    summary: string;
    relevance_score: number;
    access_count: number;
    updated_at: Date;
    expires_at: Date | null;
  }>(
    db,
    `SELECT id, category, mem_key, mem_value, summary, relevance_score, access_count, updated_at, expires_at
       FROM assistant_memories
      WHERE admin_id = $1 AND (expires_at IS NULL OR expires_at > now())
      ORDER BY updated_at DESC LIMIT 60`,
    [adminId],
  );
  const tokens = queryText
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097f]+/u)
    .filter((w) => w.length >= 3);

  const scored = rows.map((r) => {
    const hay = `${r.category} ${r.mem_key} ${r.summary} ${JSON.stringify(r.mem_value)}`.toLowerCase();
    let score = r.relevance_score;
    for (const tk of tokens) if (hay.includes(tk)) score += 2.5;
    if (/servic|last time|pehle|yaad|discuss|remember/.test(queryText.toLowerCase()) && r.category === 'topic') score += 3;
    const ageHours = Math.max(0, (Date.now() - r.updated_at.getTime()) / 3_600_000);
    score += Math.max(0, 2 - ageHours / 48); // recency boost
    return { r, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, limit).map((x) => x.r);

  if (top.length) {
    await db.query(
      `UPDATE assistant_memories SET access_count = access_count + 1, last_accessed_at = now() WHERE id = ANY($1) AND admin_id = $2`,
      [top.map((t) => t.id), adminId],
    );
  }

  return top.map((r) => ({
    id: r.id,
    category: r.category,
    key: r.mem_key,
    value: r.mem_value,
    summary: r.summary,
    relevanceScore: Number(r.relevance_score),
    accessCount: r.access_count,
    updatedAt: r.updated_at.toISOString(),
    expiresAt: r.expires_at?.toISOString() ?? null,
  }));
}

export async function listMemories(db: Db, adminId: string): Promise<AssistantMemoryItem[]> {
  const rows = await query<{
    id: string;
    category: AssistantMemoryItem['category'];
    mem_key: string;
    mem_value: unknown;
    summary: string;
    relevance_score: number;
    access_count: number;
    updated_at: Date;
    expires_at: Date | null;
  }>(
    db,
    `SELECT id, category, mem_key, mem_value, summary, relevance_score, access_count, updated_at, expires_at
       FROM assistant_memories
      WHERE admin_id = $1 AND (expires_at IS NULL OR expires_at > now())
      ORDER BY updated_at DESC LIMIT 100`,
    [adminId],
  );
  return rows.map((r) => ({
    id: r.id,
    category: r.category,
    key: r.mem_key,
    value: r.mem_value,
    summary: r.summary,
    relevanceScore: Number(r.relevance_score),
    accessCount: r.access_count,
    updatedAt: r.updated_at.toISOString(),
    expiresAt: r.expires_at?.toISOString() ?? null,
  }));
}

export async function updateMemory(
  db: Db,
  adminId: string,
  id: string,
  patch: { summary?: string; value?: unknown },
): Promise<boolean> {
  const r = await db.query(
    `UPDATE assistant_memories
        SET summary = COALESCE($3, summary),
            mem_value = COALESCE($4::jsonb, mem_value),
            updated_at = now()
      WHERE id = $1 AND admin_id = $2`,
    [id, adminId, patch.summary ? scrubSensitiveText(patch.summary).slice(0, 400) : null, patch.value !== undefined ? JSON.stringify(patch.value) : null],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function deleteMemory(db: Db, adminId: string, id: string): Promise<boolean> {
  const r = await db.query(`DELETE FROM assistant_memories WHERE id = $1 AND admin_id = $2`, [id, adminId]);
  return (r.rowCount ?? 0) > 0;
}

// ------------------------------------------------------------------ long-term admin preferences

export async function getPreferences(db: Db, adminId: string): Promise<AssistantPreferences> {
  const row = await one<{
    preferred_language: 'hinglish' | 'en' | 'hi';
    response_style: 'concise' | 'detailed';
    date_format: string;
    number_format: string;
    vehicle_nicknames: Record<string, string>;
    preferred_terminology: Record<string, string>;
    frequent_commands: string[];
    updated_at: Date;
  }>(db, `SELECT * FROM assistant_preferences WHERE admin_id = $1`, [adminId]);

  if (!row) {
    return {
      preferredLanguage: 'hinglish',
      responseStyle: 'concise',
      dateFormat: 'DD Mon YYYY',
      numberFormat: 'en-IN',
      vehicleNicknames: {},
      preferredTerminology: {},
      frequentCommands: [],
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    preferredLanguage: row.preferred_language,
    responseStyle: row.response_style,
    dateFormat: row.date_format,
    numberFormat: row.number_format,
    vehicleNicknames: row.vehicle_nicknames ?? {},
    preferredTerminology: row.preferred_terminology ?? {},
    frequentCommands: row.frequent_commands ?? [],
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function updatePreferences(
  db: Db,
  adminId: string,
  patch: Partial<Pick<AssistantPreferences, 'preferredLanguage' | 'responseStyle' | 'dateFormat' | 'numberFormat' | 'vehicleNicknames' | 'preferredTerminology'>>,
): Promise<AssistantPreferences> {
  const cur = await getPreferences(db, adminId);
  await db.query(
    `INSERT INTO assistant_preferences (admin_id, preferred_language, response_style, date_format, number_format, vehicle_nicknames, preferred_terminology, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,now())
     ON CONFLICT (admin_id) DO UPDATE
       SET preferred_language = EXCLUDED.preferred_language,
           response_style = EXCLUDED.response_style,
           date_format = EXCLUDED.date_format,
           number_format = EXCLUDED.number_format,
           vehicle_nicknames = EXCLUDED.vehicle_nicknames,
           preferred_terminology = EXCLUDED.preferred_terminology,
           updated_at = now()`,
    [
      adminId,
      patch.preferredLanguage ?? cur.preferredLanguage,
      patch.responseStyle ?? cur.responseStyle,
      patch.dateFormat ?? cur.dateFormat,
      patch.numberFormat ?? cur.numberFormat,
      JSON.stringify(patch.vehicleNicknames ?? cur.vehicleNicknames),
      JSON.stringify(patch.preferredTerminology ?? cur.preferredTerminology),
    ],
  );
  return getPreferences(db, adminId);
}

/** Builds a compact memory summary block for the LLM (avoids dumping full transcripts). */
export async function buildMemoryPromptBlock(db: Db, adminId: string, conversationId: string, queryText: string): Promise<string> {
  const [prefs, conv, memories] = await Promise.all([
    getPreferences(db, adminId),
    getOrCreateConversation(db, adminId, conversationId),
    retrieveRelevantMemories(db, adminId, queryText, 6),
  ]);
  const lines = [
    `Preferred style: language=${prefs.preferredLanguage}, style=${prefs.responseStyle}, dateFormat=${prefs.dateFormat}.`,
    Object.keys(conv.activeEntities).length ? `Active conversation entities: ${JSON.stringify(conv.activeEntities)}.` : null,
    conv.summary ? `Conversation summary: ${conv.summary}` : null,
    memories.length ? `Relevant past memories (verify live DB before answering!): ${memories.map((m) => `[${m.category}:${m.key}] ${m.summary}`).join(' | ')}` : null,
  ].filter(Boolean);
  return lines.join('\n');
}
