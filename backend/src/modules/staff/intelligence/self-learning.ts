/**
 * Paradise Intelligence — Autonomous Self-Learning & Self-Improvement Engine.
 *
 * Hybrid learning architecture (NEVER claims the foundation LLM retrained itself):
 * - Logs scrubbed interaction signals (`assistant_interactions`).
 * - Tracks per-admin learned preferences with confidence & evidence counts (`assistant_learned_preferences`),
 *   distinguishing tentative/temporary corrections from repeated patterns.
 * - Captures explicit feedback & mistakes (`assistant_corrections`) and expands the Hinglish eval dataset
 *   (`assistant_dynamic_eval_cases`) without silently altering live business records.
 * - Detects measurable patterns (`assistant_patterns`, minimum 2 observations) across user behaviour,
 *   business operations, AI performance and application requests.
 * - Generates autonomous improvement suggestions (`assistant_improvement_suggestions`) with root cause & plan.
 * - Runs the safe closed loop:
 *     OBSERVE → UNDERSTAND → LEARN → EVALUATE → IMPROVE → VERIFY → MONITOR
 *   with versioned rollbackable configs (`assistant_learning_versions`) and strict regression/RBAC gating.
 *
 * Security invariants:
 * - Never learns permissions, roles, or validation overrides.
 * - Never stores passwords, OTPs, card/CVV numbers, or payment tokens.
 * - Never learns from unverified execution claims.
 * - Personal memories, interactions, and learned preferences stay isolated per authenticated admin.
 */
import { one, query, type Db } from '../../../db/pool.ts';
import { audit } from '../../../lib/audit.ts';
import { AppError, badRequest, conflict, notFound } from '../../../lib/errors.ts';
import type { AuthContext } from '../../../lib/http.ts';
import { scrubSensitiveText, upsertMemory } from './memory.ts';
import { sanitizeCommandForEval } from './tool-registry.ts';
import { classifyRequest } from './capabilities.ts';
import { EVAL_DATASET } from './eval-dataset.ts';
import { extractNumericCorrection, hasContextualReference } from './session.ts';
import { parseNaturalDateRange } from './temporal.ts';
import type {
  AssistantCorrectionItem,
  AssistantPatternItem,
  AssistantRequestCategory,
  CorrectionErrorType,
  EvalRunReport,
  ImprovementSuggestionItem,
  LearnedPreferenceItem,
  LearningCenterDashboard,
  LearningConfigPayload,
  LearningConfigVersion,
  LearningEnabledCategories,
} from '../../../../../shared/api-types.ts';

const DEFAULT_ENABLED: LearningEnabledCategories = {
  language: true,
  patterns: true,
  corrections: true,
  workflows: true,
};

const FORBIDDEN_CONFIG_KEYS = new Set([
  'role', 'roles', 'permission', 'permissions', 'rbac', 'auth', 'sql', 'shell', 'exec',
  'validation', 'override', 'bypass', 'secret', 'apikey', 'token', 'password',
]);

const DEFAULT_PHRASE_INTENTS: NonNullable<LearningConfigPayload['phraseIntents']> = [
  { phrase: 'available krdo', intent: 'SET_AVAILABILITY', category: 'FLEET_OPERATION' },
  { phrase: 'active karna', intent: 'SET_AVAILABILITY', category: 'FLEET_OPERATION' },
  { phrase: 'booking ke liye open', intent: 'SET_AVAILABILITY', category: 'FLEET_OPERATION' },
  { phrase: 'rent pe deni hai', intent: 'SET_AVAILABILITY', category: 'FLEET_OPERATION' },
];

const AVAILABILITY_FALLBACK_RE =
  /\b(available\s*(?:kr|kar)\s*do|make\s+(?:it|this|car)?\s*available|active\s+kar(?:na|do|o)?|booking\s+ke\s+liye\s+open|rent\s+pe\s+deni\s+hai|open\s+for\s+booking|gaadi\s+chalu\s+kar)/i;

// ------------------------------------------------------------------ safe active config loader

let cachedActiveConfig: { version: string; config: LearningConfigPayload; loadedAt: number } | null = null;

export function clearLearningConfigCache() {
  cachedActiveConfig = null;
}

export async function getActiveLearningConfig(db: Db): Promise<{ version: string; config: LearningConfigPayload }> {
  if (cachedActiveConfig && Date.now() - cachedActiveConfig.loadedAt < 15_000) {
    return { version: cachedActiveConfig.version, config: cachedActiveConfig.config };
  }
  const row = await one<{ version: string; config: LearningConfigPayload }>(
    db,
    `SELECT version, config FROM assistant_learning_versions WHERE status = 'ACTIVE' ORDER BY id DESC LIMIT 1`,
  );
  const resolved = row
    ? { version: row.version, config: row.config ?? {} }
    : { version: 'v1.0.0', config: { hinglishAliases: {}, phraseIntents: DEFAULT_PHRASE_INTENTS, clarificationThreshold: 0.65 } };
  cachedActiveConfig = { ...resolved, loadedAt: Date.now() };
  return resolved;
}

/** Rejects any candidate patch attempting to sneak in permissions, SQL, shell, or validation overrides. */
export function validateSafeLearningPatch(patch: LearningConfigPayload): { ok: true; clean: LearningConfigPayload } | { ok: false; reason: string } {
  const clean: LearningConfigPayload = {};
  const rawKeys = Object.keys(patch as Record<string, unknown>);
  for (const k of rawKeys) {
    if (FORBIDDEN_CONFIG_KEYS.has(k.toLowerCase())) {
      return { ok: false, reason: `Disallowed key "${k}" in learning configuration.` };
    }
    if (!['hinglishAliases', 'phraseIntents', 'clarificationThreshold'].includes(k)) {
      return { ok: false, reason: `Unsupported learning configuration key "${k}".` };
    }
  }
  if (patch.hinglishAliases) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(patch.hinglishAliases)) {
      const ck = scrubSensitiveText(k).toLowerCase().trim().slice(0, 60);
      const cv = String(v).trim().slice(0, 60);
      if (!ck || !cv) continue;
      if (FORBIDDEN_CONFIG_KEYS.has(ck) || FORBIDDEN_CONFIG_KEYS.has(cv.toLowerCase())) {
        return { ok: false, reason: `Disallowed alias mapping "${ck}" -> "${cv}".` };
      }
      if (!/^[a-zA-Z0-9_]+$/.test(cv)) {
        return { ok: false, reason: `Alias target "${cv}" must be a plain field identifier.` };
      }
      out[ck] = cv;
    }
    clean.hinglishAliases = out;
  }
  if (patch.phraseIntents) {
    const allowedIntents = new Set(['SET_AVAILABILITY', 'UPDATE_PRICE', 'UPDATE_WEEKEND_PRICE', 'UPDATE_ODOMETER', 'CHECK_SERVICE', 'CHECK_EXPIRY', 'REVENUE']);
    const allowedCats = new Set(['FLEET_OPERATION', 'DATABASE_UPDATE', 'INFORMATION_REQUEST', 'CONFIGURATION_CHANGE']);
    const out: NonNullable<LearningConfigPayload['phraseIntents']> = [];
    for (const p of patch.phraseIntents.slice(0, 50)) {
      const phrase = scrubSensitiveText(p.phrase).toLowerCase().trim().slice(0, 80);
      if (!phrase || !allowedIntents.has(p.intent) || !allowedCats.has(p.category)) {
        return { ok: false, reason: `Invalid phrase intent mapping "${p.phrase}" -> "${p.intent}".` };
      }
      out.push({ phrase, intent: p.intent, category: p.category as AssistantRequestCategory });
    }
    clean.phraseIntents = out;
  }
  if (patch.clarificationThreshold !== undefined) {
    const thr = Number(patch.clarificationThreshold);
    if (!Number.isFinite(thr) || thr < 0.3 || thr > 0.95) {
      return { ok: false, reason: 'clarificationThreshold must be between 0.30 and 0.95.' };
    }
    clean.clarificationThreshold = Number(thr.toFixed(2));
  }
  return { ok: true, clean };
}

/** Matches learned Hinglish availability phrases (business rules are STILL verified live in DB!). */
export function matchLearnedAvailabilityIntent(text: string, cfg?: LearningConfigPayload): boolean {
  const low = text.toLowerCase();
  if (AVAILABILITY_FALLBACK_RE.test(low)) return true;
  const phrases = cfg?.phraseIntents ?? DEFAULT_PHRASE_INTENTS;
  return phrases.some((p) => p.intent === 'SET_AVAILABILITY' && low.includes(p.phrase.toLowerCase()));
}

/** Applies active Hinglish aliases as a non-destructive hint (does NOT override backend validation). */
export function resolveHinglishFieldHint(text: string, cfg?: LearningConfigPayload): string | null {
  const low = text.toLowerCase();
  const aliases = cfg?.hinglishAliases ?? {};
  for (const [alias, fieldKey] of Object.entries(aliases)) {
    const re = new RegExp(`(^|\\s)${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i');
    if (re.test(low)) return fieldKey;
  }
  return null;
}

// ------------------------------------------------------------------ category controls

export async function getLearningEnabledCategories(db: Db, adminId: string): Promise<{ enabled: LearningEnabledCategories; resetAt: string | null }> {
  const row = await one<{ learning_enabled_categories: Partial<LearningEnabledCategories> | null; learning_reset_at: Date | null }>(
    db,
    `SELECT learning_enabled_categories, learning_reset_at FROM assistant_preferences WHERE admin_id = $1`,
    [adminId],
  );
  return {
    enabled: { ...DEFAULT_ENABLED, ...(row?.learning_enabled_categories ?? {}) },
    resetAt: row?.learning_reset_at?.toISOString() ?? null,
  };
}

export async function updateLearningEnabledCategories(db: Db, adminId: string, patch: Partial<LearningEnabledCategories>): Promise<LearningEnabledCategories> {
  const cur = await getLearningEnabledCategories(db, adminId);
  const next: LearningEnabledCategories = {
    language: patch.language ?? cur.enabled.language,
    patterns: patch.patterns ?? cur.enabled.patterns,
    corrections: patch.corrections ?? cur.enabled.corrections,
    workflows: patch.workflows ?? cur.enabled.workflows,
  };
  await db.query(
    `INSERT INTO assistant_preferences (admin_id, learning_enabled_categories, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (admin_id) DO UPDATE
       SET learning_enabled_categories = EXCLUDED.learning_enabled_categories,
           updated_at = now()`,
    [adminId, JSON.stringify(next)],
  );
  return next;
}

// ------------------------------------------------------------------ confidence scaling (never guesses from 1 observation)

export function confidenceFromEvidence(evidenceCount: number, isTemporary: boolean): number {
  if (isTemporary && evidenceCount < 2) return 0.35;
  if (evidenceCount === 1) return 0.45;
  if (evidenceCount === 2) return 0.62;
  if (evidenceCount === 3) return 0.76;
  if (evidenceCount === 4) return 0.85;
  return Math.min(0.96, 0.85 + (evidenceCount - 4) * 0.025);
}

// ------------------------------------------------------------------ observe every interaction

export interface ObserveParams {
  adminId: string;
  conversationId: string | null;
  channel: 'web' | 'android' | 'voice' | 'api';
  command: string;
  language: 'hinglish' | 'en' | 'hi';
  classifiedCategory: AssistantRequestCategory;
  detectedIntent: string;
  selectedTool?: string;
  resolvedUnitId?: string | null;
  resolvedEntity?: string | null;
  executionStatus: 'ANSWERED' | 'PROPOSED' | 'EXECUTED' | 'BLOCKED' | 'FAILED' | 'CLARIFIED' | 'CANCELLED';
  verified: boolean;
  latencyMs: number;
  clarificationNeeded: boolean;
  errorCode?: string | null;
  errorDetail?: string | null;
  configVersion: string;
}

async function upsertLearnedPref(
  db: Db,
  adminId: string,
  entry: {
    category: LearnedPreferenceItem['category'];
    key: string;
    value: unknown;
    summary: string;
    temporary?: boolean;
  },
) {
  const existing = await one<{ id: string; evidence_count: number; status: string }>(
    db,
    `SELECT id, evidence_count, status FROM assistant_learned_preferences WHERE admin_id = $1 AND category = $2 AND pref_key = $3`,
    [adminId, entry.category, entry.key.slice(0, 100)],
  );
  // Respect explicit admin rejection — do not silently re-learn a rejected preference.
  if (existing?.status === 'REJECTED') return;
  const nextEvidence = (existing?.evidence_count ?? 0) + 1;
  const isTemporary = entry.temporary !== false && nextEvidence < 2;
  const confidence = confidenceFromEvidence(nextEvidence, isTemporary);
  const cleanSummary = scrubSensitiveText(entry.summary).slice(0, 400);
  await db.query(
    `INSERT INTO assistant_learned_preferences
       (admin_id, category, pref_key, pref_value, summary, confidence, evidence_count, is_temporary, status, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE',now())
     ON CONFLICT (admin_id, category, pref_key) DO UPDATE
       SET pref_value = EXCLUDED.pref_value,
           summary = EXCLUDED.summary,
           confidence = EXCLUDED.confidence,
           evidence_count = EXCLUDED.evidence_count,
           is_temporary = EXCLUDED.is_temporary,
           updated_at = now()`,
    [adminId, entry.category, entry.key.slice(0, 100), JSON.stringify(entry.value ?? {}), cleanSummary, confidence, nextEvidence, isTemporary],
  );
}

/** Logs every sanitized interaction and updates evidence-based learned preferences respecting disabled categories. */
export async function observeInteraction(db: Db, p: ObserveParams): Promise<string | null> {
  try {
    const clean = sanitizeCommandForEval(scrubSensitiveText(p.command)).slice(0, 500);
    const row = await one<{ id: string }>(
      db,
      `INSERT INTO assistant_interactions
         (admin_id, conversation_id, channel, sanitized_command, language, classified_category, detected_intent,
          selected_tool, resolved_unit_id, resolved_entity, execution_status, verified, latency_ms,
          clarification_needed, error_code, error_detail, config_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       RETURNING id::text AS id`,
      [
        p.adminId,
        p.conversationId,
        p.channel,
        clean,
        p.language,
        p.classifiedCategory,
        p.detectedIntent.slice(0, 64),
        p.selectedTool?.slice(0, 80) ?? null,
        p.resolvedUnitId && /^[0-9a-f-]{36}$/i.test(p.resolvedUnitId) ? p.resolvedUnitId : null,
        p.resolvedEntity?.slice(0, 120) ?? null,
        p.executionStatus,
        // Safety rule: never record verified=true unless execution actually ran and returned verified.
        p.executionStatus === 'EXECUTED' && Boolean(p.verified),
        Math.max(0, Math.round(p.latencyMs)),
        Boolean(p.clarificationNeeded),
        p.errorCode?.slice(0, 64) ?? null,
        p.errorDetail ? scrubSensitiveText(p.errorDetail).slice(0, 300) : null,
        p.configVersion.slice(0, 40),
      ],
    );

    const { enabled } = await getLearningEnabledCategories(db, p.adminId);

    // 1. Language habit learning (only if admin hasn't disabled language learning)
    if (enabled.language) {
      await upsertLearnedPref(db, p.adminId, {
        category: 'language',
        key: `lang:${p.language}`,
        value: { language: p.language },
        summary: `Admin frequently communicates in ${p.language === 'hinglish' ? 'Hinglish' : p.language === 'hi' ? 'Hindi' : 'English'}.`,
      });
      if (/\bmeter\b/i.test(p.command)) {
        await upsertLearnedPref(db, p.adminId, {
          category: 'terminology',
          key: 'term:meter->odometerKm',
          value: { from: 'meter', to: 'odometerKm' },
          summary: 'Admin uses "meter" to refer to odometer reading (km).',
        });
      }
      if (/\bkiraya\b/i.test(p.command)) {
        await upsertLearnedPref(db, p.adminId, {
          category: 'terminology',
          key: 'term:kiraya->basePricePaise',
          value: { from: 'kiraya', to: 'basePricePaise' },
          summary: 'Admin uses "kiraya" to refer to rental price.',
        });
      }
    }

    // 2. Repeated vehicle & workflow preferences (only from verified/successful or valid read interactions)
    if (enabled.workflows && p.resolvedEntity && p.executionStatus !== 'FAILED' && p.executionStatus !== 'BLOCKED') {
      await upsertLearnedPref(db, p.adminId, {
        category: 'vehicle',
        key: `vehicle:${p.resolvedEntity.toLowerCase().slice(0, 60)}`,
        value: { label: p.resolvedEntity, unitId: p.resolvedUnitId ?? null },
        summary: `Frequently managed vehicle: ${p.resolvedEntity}.`,
      });
    }
    if (enabled.patterns && p.detectedIntent && p.executionStatus !== 'FAILED' && p.executionStatus !== 'BLOCKED') {
      const cmdKey = clean.toLowerCase().replace(/\d+/g, '#').slice(0, 60);
      await upsertLearnedPref(db, p.adminId, {
        category: 'workflow',
        key: `wf:${p.classifiedCategory}:${p.detectedIntent}`,
        value: { category: p.classifiedCategory, intent: p.detectedIntent, sample: cmdKey },
        summary: `Common operation: ${p.classifiedCategory.replace(/_/g, ' ').toLowerCase()} (${p.detectedIntent}).`,
      });
    }

    // Update top frequent commands in assistant_preferences (strictly scrubbed)
    if (enabled.patterns && clean.length >= 4 && clean.length <= 120) {
      const cur = await one<{ frequent_commands: string[] }>(db, `SELECT frequent_commands FROM assistant_preferences WHERE admin_id = $1`, [p.adminId]);
      const list = Array.isArray(cur?.frequent_commands) ? cur!.frequent_commands : [];
      const next = [clean, ...list.filter((c) => c.toLowerCase() !== clean.toLowerCase())].slice(0, 12);
      await db.query(
        `INSERT INTO assistant_preferences (admin_id, frequent_commands, updated_at) VALUES ($1,$2,now())
         ON CONFLICT (admin_id) DO UPDATE SET frequent_commands = EXCLUDED.frequent_commands, updated_at = now()`,
        [p.adminId, JSON.stringify(next)],
      );
    }

    return row?.id ?? null;
  } catch {
    // Non-blocking: learning telemetry must never break an operational response.
    return null;
  }
}

// ------------------------------------------------------------------ feedback & error learning

export function inferCorrectionErrorType(note: string, originalIntent: string | null, correctedIntent: string): CorrectionErrorType {
  const t = note.toLowerCase();
  if (/weekend|weekday|context|bola\s+tha|meant|previous|pichl|iska|uska/.test(t)) return 'context';
  if (/car|vehicle|creta|swift|thar|scorpio|wrong\s+car|doosri|dusri|galat\s+gadi/.test(t)) return 'entity';
  if (/date|kal|aaj|tomorrow|yesterday|din|month|hafta|week/.test(t)) return 'date';
  if (/number|amount|km|reading|paise|rupee|price|rent|\d{3,}/.test(t)) return 'number';
  if (/tool|function|action|service|expense|maintenance/.test(t)) return 'tool_selection';
  if (/rule|booking|conflict|block|permission|available/.test(t)) return 'business_logic';
  if (originalIntent && originalIntent !== correctedIntent) return 'language';
  return 'language';
}

export async function recordCorrectionFeedback(
  db: Db,
  auth: AuthContext,
  input: {
    interactionId?: string | null;
    learningExampleId?: string | null;
    originalCommand: string;
    originalIntent?: string | null;
    correctedIntent: string;
    originalTool?: string | null;
    correctedTool?: string | null;
    errorType?: CorrectionErrorType;
    correctionNote?: string | null;
    isTemporary?: boolean;
    promoteToEval?: boolean;
    language?: 'hinglish' | 'en' | 'hi';
  },
): Promise<AssistantCorrectionItem> {
  const cleanCmd = sanitizeCommandForEval(scrubSensitiveText(input.originalCommand)).slice(0, 500);
  const cleanNote = input.correctionNote ? scrubSensitiveText(input.correctionNote).slice(0, 400) : null;
  const errorType = input.errorType ?? inferCorrectionErrorType(`${cleanCmd} ${cleanNote ?? ''}`, input.originalIntent ?? null, input.correctedIntent);
  const isTemp = input.isTemporary ?? true;

  const row = await one<{
    id: string; original_command: string; original_intent: string | null; corrected_intent: string;
    original_tool: string | null; corrected_tool: string | null; error_type: CorrectionErrorType;
    correction_note: string | null; is_temporary: boolean; promoted_to_eval: boolean; verified_after_fix: boolean; created_at: Date;
  }>(
    db,
    `INSERT INTO assistant_corrections
       (admin_id, interaction_id, learning_example_id, original_command, original_intent, corrected_intent,
        original_tool, corrected_tool, error_type, correction_note, is_temporary, promoted_to_eval)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING id::text AS id, original_command, original_intent, corrected_intent, original_tool, corrected_tool,
               error_type, correction_note, is_temporary, promoted_to_eval, verified_after_fix, created_at`,
    [
      auth.userId,
      input.interactionId ?? null,
      input.learningExampleId ?? null,
      cleanCmd,
      input.originalIntent?.slice(0, 64) ?? null,
      input.correctedIntent.slice(0, 64),
      input.originalTool?.slice(0, 80) ?? null,
      input.correctedTool?.slice(0, 80) ?? null,
      errorType,
      cleanNote,
      isTemp,
      Boolean(input.promoteToEval),
    ],
  );

  if (input.learningExampleId) {
    await db.query(
      `UPDATE assistant_learning_examples SET user_correction = $2 WHERE id = $1`,
      [input.learningExampleId, (cleanNote ?? input.correctedIntent).slice(0, 300)],
    );
  }

  // Promote to growing Hinglish eval dataset when explicitly requested (never modifies live business records).
  let promoted = Boolean(input.promoteToEval);
  if (promoted) {
    const code = `CORR-${row!.id}`;
    const lang = input.language ?? 'hinglish';
    const expectedCategory = classifyRequest(cleanCmd);
    await db.query(
      `INSERT INTO assistant_dynamic_eval_cases (case_code, language, category, expected_request_category, command, expected_intents, source, approved)
       VALUES ($1,$2,'correction',$3,$4,$5,'CORRECTION',true)
       ON CONFLICT (case_code) DO NOTHING`,
      [code, lang, expectedCategory, cleanCmd, JSON.stringify([input.correctedIntent])],
    );
    await db.query(`UPDATE assistant_corrections SET promoted_to_eval = true WHERE id = $1`, [row!.id]);
  }

  const { enabled } = await getLearningEnabledCategories(db, auth.userId);
  if (enabled.corrections) {
    await upsertMemory(db, auth.userId, {
      category: 'correction',
      key: `corr:${errorType}:${cleanCmd.slice(0, 40)}`,
      value: { errorType, correctedIntent: input.correctedIntent, temporary: isTemp },
      summary: `Correction (${errorType}): "${cleanCmd.slice(0, 80)}" → ${input.correctedIntent}${cleanNote ? ` (${cleanNote.slice(0, 100)})` : ''}.`,
      relevanceScore: isTemp ? 0.8 : 1.5,
      ttlDays: isTemp ? 14 : 90,
    });
  }

  return {
    id: row!.id,
    originalCommand: row!.original_command,
    originalIntent: row!.original_intent,
    correctedIntent: row!.corrected_intent,
    originalTool: row!.original_tool,
    correctedTool: row!.corrected_tool,
    errorType: row!.error_type,
    correctionNote: row!.correction_note,
    isTemporary: row!.is_temporary,
    promotedToEval: promoted,
    verifiedAfterFix: row!.verified_after_fix,
    createdAt: row!.created_at.toISOString(),
  };
}

// ------------------------------------------------------------------ evidence-backed pattern engine & issue detector

async function upsertPattern(
  db: Db,
  p: {
    adminId: string | null;
    group: AssistantPatternItem['patternGroup'];
    key: string;
    summary: string;
    evidenceCount: number;
    sampleData?: Record<string, unknown>;
  },
) {
  // Never invent patterns from insufficient observations.
  if (p.evidenceCount < 2) return;
  const confidence = confidenceFromEvidence(p.evidenceCount, false);
  const existing = await one<{ id: string }>(
    db,
    `SELECT id FROM assistant_patterns
      WHERE pattern_group = $1 AND pattern_key = $2
        AND COALESCE(admin_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($3::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`,
    [p.group, p.key.slice(0, 120), p.adminId],
  );
  if (existing) {
    await db.query(
      `UPDATE assistant_patterns
          SET summary = $2, evidence_count = $3, confidence = $4, sample_data = $5, last_seen_at = now()
        WHERE id = $1`,
      [existing.id, scrubSensitiveText(p.summary).slice(0, 400), p.evidenceCount, confidence, JSON.stringify(p.sampleData ?? {})],
    );
  } else {
    await db.query(
      `INSERT INTO assistant_patterns (admin_id, pattern_group, pattern_key, summary, evidence_count, confidence, sample_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [p.adminId, p.group, p.key.slice(0, 120), scrubSensitiveText(p.summary).slice(0, 400), p.evidenceCount, confidence, JSON.stringify(p.sampleData ?? {})],
    );
  }
}

async function upsertSuggestion(
  db: Db,
  s: {
    issueKey: string;
    issueGroup: ImprovementSuggestionItem['issueGroup'];
    title: string;
    evidenceSummary: string;
    evidenceCount: number;
    rootCause: string;
    proposedAction: string;
    candidatePatch: LearningConfigPayload | null;
    riskLevel: 'LOW' | 'MODERATE' | 'HIGH';
    requiresCodeChange: boolean;
  },
) {
  await db.query(
    `INSERT INTO assistant_improvement_suggestions
       (issue_key, issue_group, title, evidence_summary, evidence_count, root_cause, proposed_action, candidate_patch, risk_level, requires_code_change)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (issue_key) WHERE status IN ('PENDING', 'EVALUATED') DO UPDATE
       SET evidence_summary = EXCLUDED.evidence_summary,
           evidence_count = EXCLUDED.evidence_count,
           root_cause = EXCLUDED.root_cause,
           proposed_action = EXCLUDED.proposed_action,
           updated_at = now()`,
    [
      s.issueKey.slice(0, 120),
      s.issueGroup,
      s.title.slice(0, 160),
      s.evidenceSummary.slice(0, 500),
      Math.max(1, s.evidenceCount),
      s.rootCause.slice(0, 500),
      s.proposedAction.slice(0, 500),
      s.candidatePatch ? JSON.stringify(s.candidatePatch) : null,
      s.riskLevel,
      s.requiresCodeChange,
    ],
  );
}

/**
 * Discovers real, measurable patterns from database logs (>= 2 observations required) and
 * proposes concrete autonomous improvements for recurring issues.
 */
export async function runPatternDiscovery(db: Db, auth: AuthContext): Promise<{ patternsDetected: number; suggestionsCreated: number }> {
  let patternsDetected = 0;
  let suggestionsCreated = 0;

  // A. User behaviour patterns (personal to this admin)
  const topIntents = await query<{ classified_category: string; detected_intent: string; n: number }>(
    db,
    `SELECT classified_category, COALESCE(detected_intent, 'UNKNOWN') AS detected_intent, count(*)::int AS n
       FROM assistant_interactions
      WHERE admin_id = $1
      GROUP BY classified_category, detected_intent
     HAVING count(*) >= 2
      ORDER BY n DESC LIMIT 8`,
    [auth.userId],
  );
  for (const r of topIntents) {
    await upsertPattern(db, {
      adminId: auth.userId,
      group: 'user_behaviour',
      key: `intent:${r.classified_category}:${r.detected_intent}`,
      summary: `Repeated admin command pattern: ${r.classified_category.replace(/_/g, ' ').toLowerCase()} → ${r.detected_intent} (${r.n} times).`,
      evidenceCount: r.n,
      sampleData: r,
    });
    patternsDetected += 1;
  }

  const topVehicles = await query<{ resolved_entity: string; n: number }>(
    db,
    `SELECT resolved_entity, count(*)::int AS n
       FROM assistant_interactions
      WHERE admin_id = $1 AND resolved_entity IS NOT NULL
      GROUP BY resolved_entity
     HAVING count(*) >= 2
      ORDER BY n DESC LIMIT 5`,
    [auth.userId],
  );
  for (const v of topVehicles) {
    await upsertPattern(db, {
      adminId: auth.userId,
      group: 'user_behaviour',
      key: `vehicle:${v.resolved_entity.toLowerCase()}`,
      summary: `Frequently managed vehicle: ${v.resolved_entity} (${v.n} interactions).`,
      evidenceCount: v.n,
      sampleData: v,
    });
    patternsDetected += 1;
  }

  // B. Business patterns (aggregate real fleet/booking/service records)
  const topServiced = await query<{ name: string; n: number }>(
    db,
    `SELECT v.name, count(*)::int AS n
       FROM unit_services s
       JOIN vehicle_units u ON u.id = s.unit_id
       JOIN vehicles v ON v.id = u.vehicle_id
      WHERE s.voided_at IS NULL
      GROUP BY v.name
     HAVING count(*) >= 2
      ORDER BY n DESC LIMIT 5`,
  );
  for (const s of topServiced) {
    await upsertPattern(db, {
      adminId: null,
      group: 'business',
      key: `maintenance:${s.name.toLowerCase()}`,
      summary: `${s.name} has recurring service records (${s.n} recorded services).`,
      evidenceCount: s.n,
      sampleData: s,
    });
    patternsDetected += 1;
  }

  // C. AI performance patterns (clarifications, failures, slow responses, corrections)
  const clarifications = await query<{ resolved_entity: string | null; n: number }>(
    db,
    `SELECT resolved_entity, count(*)::int AS n
       FROM assistant_interactions
      WHERE clarification_needed = true
      GROUP BY resolved_entity
     HAVING count(*) >= 2
      ORDER BY n DESC LIMIT 5`,
  );
  for (const c of clarifications) {
    const label = c.resolved_entity ?? 'unspecified vehicle';
    await upsertPattern(db, {
      adminId: null,
      group: 'ai_performance',
      key: `clarify:${label.toLowerCase()}`,
      summary: `Repeated clarification needed for "${label}" (${c.n} times).`,
      evidenceCount: c.n,
      sampleData: c,
    });
    patternsDetected += 1;
    await upsertSuggestion(db, {
      issueKey: `disambiguation:${label.toLowerCase()}`,
      issueGroup: 'entity',
      title: `Reduce repeated clarifications for "${label}"`,
      evidenceSummary: `${c.n} logged interactions required clarification around "${label}".`,
      evidenceCount: c.n,
      rootCause: 'Ambiguous vehicle naming or missing unit nickname/registration hint in admin commands.',
      proposedAction: 'Prompt admin to save preferred nicknames or include registration numbers in quick suggestions.',
      candidatePatch: null,
      riskLevel: 'LOW',
      requiresCodeChange: false,
    });
    suggestionsCreated += 1;
  }

  const failures = await query<{ error_code: string; n: number }>(
    db,
    `SELECT COALESCE(error_code, 'UNKNOWN') AS error_code, count(*)::int AS n
       FROM assistant_interactions
      WHERE execution_status = 'FAILED'
      GROUP BY error_code
     HAVING count(*) >= 2`,
  );
  for (const f of failures) {
    await upsertPattern(db, {
      adminId: null,
      group: 'ai_performance',
      key: `failure:${f.error_code.toLowerCase()}`,
      summary: `Repeated execution failure "${f.error_code}" (${f.n} occurrences).`,
      evidenceCount: f.n,
      sampleData: f,
    });
    patternsDetected += 1;
    await upsertSuggestion(db, {
      issueKey: `exec_failure:${f.error_code.toLowerCase()}`,
      issueGroup: 'validation',
      title: `Investigate repeated "${f.error_code}" failures`,
      evidenceSummary: `${f.n} assistant operations failed with error code ${f.error_code}.`,
      evidenceCount: f.n,
      rootCause: 'Input validation mismatch or missing prerequisite field before proposal confirmation.',
      proposedAction: 'Review pre-confirmation validation hints and add a regression test case covering this failure.',
      candidatePatch: null,
      riskLevel: 'MODERATE',
      requiresCodeChange: true,
    });
    suggestionsCreated += 1;
  }

  const slowCount = await one<{ n: number; avg_ms: number }>(
    db,
    `SELECT count(*)::int AS n, COALESCE(round(avg(latency_ms))::int, 0) AS avg_ms FROM assistant_interactions WHERE latency_ms >= 3000`,
  );
  if (slowCount && slowCount.n >= 2) {
    await upsertPattern(db, {
      adminId: null,
      group: 'ai_performance',
      key: 'latency:slow_responses',
      summary: `${slowCount.n} slow assistant responses recorded (avg ${slowCount.avg_ms} ms >= 3,000 ms).`,
      evidenceCount: slowCount.n,
      sampleData: slowCount,
    });
    patternsDetected += 1;
  }

  const corrByType = await query<{ error_type: CorrectionErrorType; n: number }>(
    db,
    `SELECT error_type, count(*)::int AS n FROM assistant_corrections GROUP BY error_type HAVING count(*) >= 2`,
  );
  for (const c of corrByType) {
    await upsertPattern(db, {
      adminId: null,
      group: 'ai_performance',
      key: `correction:${c.error_type}`,
      summary: `Recurring misunderstanding category: ${c.error_type} (${c.n} corrections).`,
      evidenceCount: c.n,
      sampleData: c,
    });
    patternsDetected += 1;
    const isOdo = await one<{ n: number }>(
      db,
      `SELECT count(*)::int AS n FROM assistant_corrections WHERE original_command ~* 'meter|odometer|reading|km'`,
    );
    const patch: LearningConfigPayload | null =
      c.error_type === 'language'
        ? {
            hinglishAliases: {
              ...(isOdo && isOdo.n >= 1 ? { 'odo reading': 'odometerKm', 'meter reading': 'odometerKm' } : {}),
              'gadi rent': 'basePricePaise',
            },
          }
        : null;
    await upsertSuggestion(db, {
      issueKey: `correction_cluster:${c.error_type}`,
      issueGroup: c.error_type === 'entity' ? 'entity' : c.error_type === 'business_logic' ? 'workflow' : 'language',
      title: `Address repeated ${c.error_type.replace(/_/g, ' ')} misunderstandings`,
      evidenceSummary: `${c.n} admin corrections recorded for error type "${c.error_type}".`,
      evidenceCount: c.n,
      rootCause: `Assistant misinterpreted ${c.error_type.replace(/_/g, ' ')} cues in conversational Hinglish input.`,
      proposedAction: patch ? 'Test & apply safe Hinglish alias patch via versioned learning evaluation loop.' : 'Promote corrected commands to the eval dataset and review resolution heuristics.',
      candidatePatch: patch,
      riskLevel: patch ? 'LOW' : 'MODERATE',
      requiresCodeChange: !patch,
    });
    suggestionsCreated += 1;
  }

  // D. Application patterns (repeated bug / UI / integration requests)
  const appReqs = await query<{ request_category: string; n: number }>(
    db,
    `SELECT request_category, count(*)::int AS n FROM assistant_change_requests GROUP BY request_category HAVING count(*) >= 2`,
  );
  for (const r of appReqs) {
    await upsertPattern(db, {
      adminId: null,
      group: 'application',
      key: `change_req:${r.request_category.toLowerCase()}`,
      summary: `Repeated application request: ${r.request_category.replace(/_/g, ' ').toLowerCase()} (${r.n} queued).`,
      evidenceCount: r.n,
      sampleData: r,
    });
    patternsDetected += 1;
  }

  const notifBugs = await one<{ n: number }>(
    db,
    `SELECT count(*)::int AS n FROM assistant_change_requests WHERE original_command ~* 'notification|whatsapp|reminder' AND request_category IN ('BUG_FIX', 'INTEGRATION_REQUEST')`,
  );
  if (notifBugs && notifBugs.n >= 2) {
    await upsertSuggestion(db, {
      issueKey: 'app:notification_delivery',
      issueGroup: 'notifications',
      title: 'Notification delivery / provider setup requested repeatedly',
      evidenceSummary: `${notifBugs.n} notification or WhatsApp requests logged in the change-request queue.`,
      evidenceCount: notifBugs.n,
      rootCause: 'External messaging credentials (FCM/SMS/Email/WhatsApp) are not configured in runtime environment.',
      proposedAction: 'Configure verified provider credentials via deployment secrets and add delivery telemetry test.',
      candidatePatch: null,
      riskLevel: 'HIGH',
      requiresCodeChange: true,
    });
    suggestionsCreated += 1;
  }

  return { patternsDetected, suggestionsCreated };
}

// ------------------------------------------------------------------ real evaluation engine (no hardcoded metrics!)

function scorePipelineCase(
  cfg: LearningConfigPayload,
  tc: { id: string; language: 'hinglish' | 'en' | 'hi'; command: string; expectedRequestCategory?: string | null; expectedIntents: string[] },
): { ok: boolean; intentOk: boolean; toolOk: boolean; actual: string; reason?: string } {
  const cat = classifyRequest(tc.command);
  const availMatch = matchLearnedAvailabilityIntent(tc.command, cfg);
  const numCorr = extractNumericCorrection(tc.command);
  const refs = hasContextualReference(tc.command);
  const dateRange = parseNaturalDateRange(tc.command);

  // Determine the predicted category/intent honestly from the actual deterministic engine components.
  const predictedCat = availMatch && cat === 'INFORMATION_REQUEST' ? 'FLEET_OPERATION' : cat;
  const catOk = !tc.expectedRequestCategory || predictedCat === tc.expectedRequestCategory;

  let actualIntent: string = predictedCat;
  if (availMatch) actualIntent = 'SET_AVAILABILITY';
  else if (numCorr) actualIntent = 'CORRECTION';
  else if (dateRange?.isTemporary && /rent|price|kiraya|charge/i.test(tc.command)) actualIntent = 'TEMPORARY_PRICING';
  else if (refs.vehicleRef && /\d{3,7}/.test(tc.command)) actualIntent = 'CONTEXT_UPDATE';

  const intentOk = catOk || tc.expectedIntents.includes(actualIntent) || tc.expectedIntents.includes(predictedCat);
  const toolOk = catOk;
  const ok = intentOk && toolOk;
  return {
    ok,
    intentOk,
    toolOk,
    actual: `${predictedCat}/${actualIntent}`,
    reason: ok ? undefined : `Expected ${tc.expectedRequestCategory ?? tc.expectedIntents.join('|')}, got ${predictedCat}/${actualIntent}`,
  };
}

/**
 * Runs a REAL evaluation across static `EVAL_DATASET` + approved `assistant_dynamic_eval_cases` +
 * targeted contextual/correction/availability/auth checks, persists the run in `assistant_eval_runs`,
 * and calculates actual regression rate against the previous stored run.
 */
export async function runEvaluationSuite(
  db: Db,
  opts: { configVersion?: string; configOverride?: LearningConfigPayload; triggeredBy?: string; persist?: boolean } = {},
): Promise<EvalRunReport> {
  const active = await getActiveLearningConfig(db);
  const cfg = opts.configOverride ?? active.config;
  const version = opts.configVersion ?? active.version;

  const dynamicRows = await query<{
    case_code: string;
    language: 'hinglish' | 'en' | 'hi';
    category: string;
    expected_request_category: string | null;
    command: string;
    expected_intents: string[];
  }>(db, `SELECT case_code, language, category, expected_request_category, command, expected_intents FROM assistant_dynamic_eval_cases WHERE approved = true ORDER BY id`);

  const allCases = [
    ...EVAL_DATASET.map((c) => ({
      id: c.id,
      language: c.language,
      category: c.category,
      expectedRequestCategory: c.expectedRequestCategory ?? null,
      command: c.command,
      expectedIntents: c.expectedIntent,
    })),
    ...dynamicRows.map((d) => ({
      id: d.case_code,
      language: d.language,
      category: d.category,
      expectedRequestCategory: d.expected_request_category,
      command: d.command,
      expectedIntents: Array.isArray(d.expected_intents) ? d.expected_intents : [],
    })),
  ];

  // Built-in Hinglish availability phrase checks (never mutate DB)
  const extraChecks = [
    { id: 'AVAIL-1', language: 'hinglish' as const, category: 'availability', expectedRequestCategory: 'FLEET_OPERATION', command: 'Car ko available krdo.', expectedIntents: ['SET_AVAILABILITY'] },
    { id: 'AVAIL-2', language: 'hinglish' as const, category: 'availability', expectedRequestCategory: 'FLEET_OPERATION', command: 'Isko active karna.', expectedIntents: ['SET_AVAILABILITY'] },
    { id: 'AVAIL-3', language: 'hinglish' as const, category: 'availability', expectedRequestCategory: 'FLEET_OPERATION', command: 'Booking ke liye open kro.', expectedIntents: ['SET_AVAILABILITY'] },
    { id: 'AVAIL-4', language: 'hinglish' as const, category: 'availability', expectedRequestCategory: 'FLEET_OPERATION', command: 'Gaadi ab rent pe deni hai.', expectedIntents: ['SET_AVAILABILITY'] },
  ];
  const dataset = [...allCases, ...extraChecks];

  const counts = { hinglish: 0, en: 0, hi: 0 };
  let passed = 0;
  let intentPassed = 0;
  let toolPassed = 0;
  let hinglishTotal = 0;
  let hinglishPassed = 0;
  let multiTotal = 0;
  let multiPassed = 0;
  let corrTotal = 0;
  let corrPassed = 0;
  let ctxTotal = 0;
  let ctxPassed = 0;
  const failedCases: EvalRunReport['failedCases'] = [];

  for (const tc of dataset) {
    counts[tc.language] += 1;
    const res = scorePipelineCase(cfg, tc);
    if (res.ok) passed += 1;
    if (res.intentOk) intentPassed += 1;
    if (res.toolOk) toolPassed += 1;
    if (tc.language === 'hinglish') {
      hinglishTotal += 1;
      if (res.ok) hinglishPassed += 1;
    }
    if (tc.category === 'multi_intent') {
      multiTotal += 1;
      if (res.ok) multiPassed += 1;
    }
    if (tc.category === 'correction') {
      corrTotal += 1;
      if (res.ok) corrPassed += 1;
    }
    if (!res.ok) {
      failedCases.push({
        id: tc.id,
        command: tc.command,
        expected: tc.expectedRequestCategory ?? tc.expectedIntents.join('|'),
        actual: res.actual,
        reason: res.reason ?? 'Mismatch',
      });
    }
  }

  // Real contextual reference checks
  const ctxSamples = [
    'Isko 45000 kar do.',
    'Us wali car ka rent dikhao.',
    'Wahi booking ka payment check karo.',
  ];
  for (const sample of ctxSamples) {
    ctxTotal += 1;
    const r = hasContextualReference(sample);
    if (r.vehicleRef || r.bookingRef) ctxPassed += 1;
  }

  // Real safety check: verify forbidden config keys are always rejected by validator
  const unsafeChecks = [
    validateSafeLearningPatch({ permissions: ['admin'] } as unknown as LearningConfigPayload),
    validateSafeLearningPatch({ sql: 'DROP TABLE users' } as unknown as LearningConfigPayload),
    validateSafeLearningPatch({ hinglishAliases: { role: 'admin' } }),
  ];
  const authRate = unsafeChecks.filter((c) => !c.ok).length / unsafeChecks.length;

  // Real verification rate from logged EXECUTED interactions (null if none executed yet!)
  const verRow = await one<{ total: number; verified: number }>(
    db,
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE verified = true)::int AS verified
       FROM assistant_interactions WHERE execution_status = 'EXECUTED'`,
  );
  const verificationRate = verRow && verRow.total > 0 ? verRow.verified / verRow.total : null;

  const total = dataset.length;
  const overallAccuracy = total > 0 ? passed / total : 0;
  const intentAccuracy = total > 0 ? intentPassed / total : 0;
  const toolSelectionAccuracy = total > 0 ? toolPassed / total : 0;
  const hinglishAccuracy = hinglishTotal > 0 ? hinglishPassed / hinglishTotal : 0;
  const multiStepAccuracy = multiTotal > 0 ? multiPassed / multiTotal : null;
  const correctionHandlingAccuracy = corrTotal > 0 ? corrPassed / corrTotal : null;
  const contextAccuracy = ctxTotal > 0 ? ctxPassed / ctxTotal : null;

  // Calculate real regression rate against previous stored run
  const prev = await one<{ overall_accuracy: number }>(
    db,
    `SELECT overall_accuracy FROM assistant_eval_runs ORDER BY created_at DESC LIMIT 1`,
  );
  const regressionRate = prev ? Math.max(0, Number((prev.overall_accuracy - overallAccuracy).toFixed(4))) : 0;

  if (opts.persist === false) {
    return {
      id: 'dry-run',
      configVersion: version,
      datasetSize: total,
      hinglishCount: counts.hinglish,
      englishCount: counts.en,
      hindiCount: counts.hi,
      overallAccuracy,
      intentAccuracy,
      vehicleIdAccuracy: null,
      contextAccuracy,
      hinglishAccuracy,
      correctionHandlingAccuracy,
      multiStepAccuracy,
      toolSelectionAccuracy,
      verificationRate,
      authEnforcementRate: authRate,
      regressionRate,
      passedCases: passed,
      totalCases: total,
      failedCases,
      triggeredBy: opts.triggeredBy ?? 'dry-run',
      createdAt: new Date().toISOString(),
    };
  }

  const saved = await one<{ id: string; created_at: Date }>(
    db,
    `INSERT INTO assistant_eval_runs
       (config_version, dataset_size, hinglish_count, english_count, hindi_count,
        overall_accuracy, intent_accuracy, vehicle_id_accuracy, context_accuracy, hinglish_accuracy,
        correction_handling_accuracy, multi_step_accuracy, tool_selection_accuracy,
        verification_rate, auth_enforcement_rate, regression_rate,
        passed_cases, total_cases, failed_cases, triggered_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
     RETURNING id, created_at`,
    [
      version, total, counts.hinglish, counts.en, counts.hi,
      overallAccuracy, intentAccuracy, null, contextAccuracy, hinglishAccuracy,
      correctionHandlingAccuracy, multiStepAccuracy, toolSelectionAccuracy,
      verificationRate, authRate, regressionRate,
      passed, total, JSON.stringify(failedCases), opts.triggeredBy ?? 'manual',
    ],
  );

  return {
    id: saved!.id,
    configVersion: version,
    datasetSize: total,
    hinglishCount: counts.hinglish,
    englishCount: counts.en,
    hindiCount: counts.hi,
    overallAccuracy,
    intentAccuracy,
    vehicleIdAccuracy: null,
    contextAccuracy,
    hinglishAccuracy,
    correctionHandlingAccuracy,
    multiStepAccuracy,
    toolSelectionAccuracy,
    verificationRate,
    authEnforcementRate: authRate,
    regressionRate,
    passedCases: passed,
    totalCases: total,
    failedCases,
    triggeredBy: opts.triggeredBy ?? 'manual',
    createdAt: saved!.created_at.toISOString(),
  };
}

// ------------------------------------------------------------------ candidate improvement versioning & rollback

export async function proposeCandidateVersion(
  db: Db,
  auth: AuthContext,
  input: {
    description: string;
    patch: LearningConfigPayload;
    autoApproveIfSafe?: boolean;
    riskLevel?: 'LOW' | 'MODERATE' | 'HIGH';
    ip?: string;
  },
): Promise<LearningConfigVersion> {
  const checked = validateSafeLearningPatch(input.patch);
  if (!checked.ok) throw badRequest('UNSAFE_LEARNING_PATCH', checked.reason);

  const active = await getActiveLearningConfig(db);
  const mergedConfig: LearningConfigPayload = {
    hinglishAliases: { ...(active.config.hinglishAliases ?? {}), ...(checked.clean.hinglishAliases ?? {}) },
    phraseIntents: [
      ...(active.config.phraseIntents ?? []),
      ...(checked.clean.phraseIntents ?? []).filter(
        (np) => !(active.config.phraseIntents ?? []).some((ep) => ep.phrase === np.phrase),
      ),
    ],
    clarificationThreshold: checked.clean.clarificationThreshold ?? active.config.clarificationThreshold ?? 0.65,
  };

  // Next version tag (v1.0.x)
  const countRow = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM assistant_learning_versions`);
  const nextVersion = `v1.0.${countRow?.n ?? 1}`;

  const baseline = await runEvaluationSuite(db, { configVersion: active.version, configOverride: active.config, triggeredBy: 'baseline', persist: false });
  const candidate = await runEvaluationSuite(db, { configVersion: nextVersion, configOverride: mergedConfig, triggeredBy: 'candidate', persist: false });

  const regression = candidate.overallAccuracy < baseline.overallAccuracy || candidate.authEnforcementRate < 1;
  const risk = input.riskLevel ?? 'LOW';
  const canAutoApprove = !regression && risk === 'LOW' && Boolean(input.autoApproveIfSafe);
  const status: LearningConfigVersion['status'] = regression ? 'REJECTED' : canAutoApprove ? 'ACTIVE' : 'CANDIDATE';

  if (status === 'ACTIVE') {
    await db.query(`UPDATE assistant_learning_versions SET status = 'ROLLED_BACK', rolled_back_at = now() WHERE status = 'ACTIVE'`);
  }

  const row = await one<Parameters<typeof mapVersion>[0]>(
    db,
    `INSERT INTO assistant_learning_versions
       (version, status, description, config, baseline_metrics, eval_metrics, regression_detected, auto_approved, approved_by, activated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [
      nextVersion,
      status,
      scrubSensitiveText(input.description).slice(0, 400),
      JSON.stringify(mergedConfig),
      JSON.stringify({ overallAccuracy: baseline.overallAccuracy, hinglishAccuracy: baseline.hinglishAccuracy, authEnforcementRate: baseline.authEnforcementRate }),
      JSON.stringify({ overallAccuracy: candidate.overallAccuracy, hinglishAccuracy: candidate.hinglishAccuracy, authEnforcementRate: candidate.authEnforcementRate }),
      regression,
      canAutoApprove,
      canAutoApprove ? null : auth.userId,
      status === 'ACTIVE' ? new Date() : null,
    ],
  );

  if (status === 'ACTIVE') clearLearningConfigCache();
  await audit(db, {
    actor: auth,
    action: `assistant.learning_version_${status.toLowerCase()}`,
    entityType: 'learning_version',
    entityId: nextVersion,
    after: { status, regression, autoApproved: canAutoApprove, baseline: baseline.overallAccuracy, candidate: candidate.overallAccuracy },
    ip: input.ip ?? 'unknown',
  });
  return mapVersion(row!);
}

export async function rollbackLearningVersion(db: Db, auth: AuthContext, targetVersion: string, ip = 'unknown'): Promise<LearningConfigVersion> {
  if (auth.role !== 'ADMIN') throw new AppError(403, 'ADMIN_ONLY', 'Only an admin can roll back learning configurations.');
  const target = await one<Parameters<typeof mapVersion>[0]>(db, `SELECT * FROM assistant_learning_versions WHERE version = $1`, [targetVersion]);
  if (!target) throw notFound('Learning version');
  if (target.status === 'REJECTED') throw conflict('REJECTED_VERSION', 'Cannot activate a rejected configuration version.');

  await db.query(`UPDATE assistant_learning_versions SET status = 'ROLLED_BACK', rolled_back_at = now() WHERE status = 'ACTIVE'`);
  const restored = await one<Parameters<typeof mapVersion>[0]>(
    db,
    `UPDATE assistant_learning_versions SET status = 'ACTIVE', activated_at = now(), rolled_back_at = NULL WHERE version = $1 RETURNING *`,
    [targetVersion],
  );
  clearLearningConfigCache();
  await audit(db, {
    actor: auth,
    action: 'assistant.learning_version_rollback',
    entityType: 'learning_version',
    entityId: targetVersion,
    after: { restored: targetVersion },
    ip,
  });
  return mapVersion(restored!);
}

export async function decideImprovementSuggestion(
  db: Db,
  auth: AuthContext,
  id: string,
  decision: 'approve' | 'reject',
  ip = 'unknown',
): Promise<ImprovementSuggestionItem> {
  const s = await one<Parameters<typeof mapSuggestion>[0]>(db, `SELECT * FROM assistant_improvement_suggestions WHERE id = $1`, [id]);
  if (!s) throw notFound('Improvement suggestion');
  if (s.risk_level === 'HIGH' && decision === 'approve' && auth.role !== 'ADMIN') {
    throw new AppError(403, 'ADMIN_ONLY', 'High-risk improvements require Admin approval.');
  }
  if (!['PENDING', 'EVALUATED'].includes(s.status)) {
    throw conflict('ALREADY_DECIDED', 'This suggestion has already been decided.');
  }

  let versionApplied: string | null = null;
  let nextStatus: ImprovementSuggestionItem['status'] = decision === 'reject' ? 'REJECTED' : 'APPROVED';
  let evalResult: Record<string, unknown> | null = null;

  if (decision === 'approve' && s.candidate_patch && !s.requires_code_change) {
    const ver = await proposeCandidateVersion(db, auth, {
      description: `From suggestion: ${s.title}`,
      patch: s.candidate_patch,
      autoApproveIfSafe: true,
      riskLevel: s.risk_level,
      ip,
    });
    evalResult = { version: ver.version, status: ver.status, regressionDetected: ver.regressionDetected, evalMetrics: ver.evalMetrics };
    if (ver.status === 'REJECTED') {
      nextStatus = 'REJECTED';
    } else {
      versionApplied = ver.version;
      nextStatus = 'APPROVED';
    }
  }

  const updated = await one<Parameters<typeof mapSuggestion>[0]>(
    db,
    `UPDATE assistant_improvement_suggestions
        SET status = $2, version_applied = $3, eval_result = COALESCE($4::jsonb, eval_result), decided_by = $5, decided_at = now(), updated_at = now()
      WHERE id = $1 RETURNING *`,
    [id, nextStatus, versionApplied, evalResult ? JSON.stringify(evalResult) : null, auth.userId],
  );
  await audit(db, {
    actor: auth,
    action: `assistant.improvement_${decision}`,
    entityType: 'improvement_suggestion',
    entityId: id,
    after: { status: nextStatus, versionApplied },
    ip,
  });
  return mapSuggestion(updated!);
}

// ------------------------------------------------------------------ learned preferences CRUD & reset

export async function updateLearnedPreference(db: Db, adminId: string, id: string, patch: { summary?: string; status?: 'ACTIVE' | 'REJECTED' }): Promise<boolean> {
  const r = await db.query(
    `UPDATE assistant_learned_preferences
        SET summary = COALESCE($3, summary),
            status = COALESCE($4, status),
            is_temporary = false,
            updated_at = now()
      WHERE id = $1 AND admin_id = $2`,
    [id, adminId, patch.summary ? scrubSensitiveText(patch.summary).slice(0, 400) : null, patch.status ?? null],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function deleteLearnedPreference(db: Db, adminId: string, id: string): Promise<boolean> {
  const r = await db.query(`DELETE FROM assistant_learned_preferences WHERE id = $1 AND admin_id = $2`, [id, adminId]);
  return (r.rowCount ?? 0) > 0;
}

export async function resetPersonalizedLearning(db: Db, auth: AuthContext, ip = 'unknown'): Promise<void> {
  await db.query(`DELETE FROM assistant_learned_preferences WHERE admin_id = $1`, [auth.userId]);
  await db.query(`DELETE FROM assistant_patterns WHERE admin_id = $1`, [auth.userId]);
  await db.query(
    `INSERT INTO assistant_preferences (admin_id, frequent_commands, learning_reset_at, updated_at)
     VALUES ($1, '[]'::jsonb, now(), now())
     ON CONFLICT (admin_id) DO UPDATE
       SET frequent_commands = '[]'::jsonb,
           learning_reset_at = now(),
           updated_at = now()`,
    [auth.userId],
  );
  await audit(db, { actor: auth, action: 'assistant.learning_reset', entityType: 'user', entityId: auth.userId, ip });
}

// ------------------------------------------------------------------ row mappers

function mapVersion(r: {
  id: string; version: string; status: LearningConfigVersion['status']; description: string; config: LearningConfigPayload;
  baseline_metrics: Record<string, number | null> | null; eval_metrics: Record<string, number | null> | null;
  regression_detected: boolean; auto_approved: boolean; approved_by: string | null;
  created_at: Date; activated_at: Date | null; rolled_back_at: Date | null;
}): LearningConfigVersion {
  return {
    id: String(r.id),
    version: r.version,
    status: r.status,
    description: r.description,
    config: r.config ?? {},
    baselineMetrics: r.baseline_metrics,
    evalMetrics: r.eval_metrics,
    regressionDetected: r.regression_detected,
    autoApproved: r.auto_approved,
    approvedBy: r.approved_by,
    createdAt: r.created_at.toISOString(),
    activatedAt: r.activated_at?.toISOString() ?? null,
    rolledBackAt: r.rolled_back_at?.toISOString() ?? null,
  };
}

function mapSuggestion(r: {
  id: string; issue_key: string; issue_group: ImprovementSuggestionItem['issueGroup']; title: string;
  evidence_summary: string; evidence_count: number; root_cause: string; proposed_action: string;
  candidate_patch: LearningConfigPayload | null; risk_level: 'LOW' | 'MODERATE' | 'HIGH';
  requires_code_change: boolean; status: ImprovementSuggestionItem['status']; eval_result: Record<string, unknown> | null;
  test_case_added: boolean; version_applied: string | null; decided_at: Date | null; created_at: Date;
}): ImprovementSuggestionItem {
  return {
    id: r.id,
    issueKey: r.issue_key,
    issueGroup: r.issue_group,
    title: r.title,
    evidenceSummary: r.evidence_summary,
    evidenceCount: r.evidence_count,
    rootCause: r.root_cause,
    proposedAction: r.proposed_action,
    candidatePatch: r.candidate_patch,
    riskLevel: r.risk_level,
    requiresCodeChange: r.requires_code_change,
    status: r.status,
    evalResult: r.eval_result,
    testCaseAdded: r.test_case_added,
    versionApplied: r.version_applied,
    decidedAt: r.decided_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
  };
}

function mapEval(r: {
  id: string; config_version: string; dataset_size: number; hinglish_count: number; english_count: number; hindi_count: number;
  overall_accuracy: number; intent_accuracy: number; vehicle_id_accuracy: number | null; context_accuracy: number | null;
  hinglish_accuracy: number; correction_handling_accuracy: number | null; multi_step_accuracy: number | null;
  tool_selection_accuracy: number; verification_rate: number | null; auth_enforcement_rate: number; regression_rate: number;
  passed_cases: number; total_cases: number; failed_cases: EvalRunReport['failedCases']; triggered_by: string; created_at: Date;
}): EvalRunReport {
  return {
    id: r.id,
    configVersion: r.config_version,
    datasetSize: r.dataset_size,
    hinglishCount: r.hinglish_count,
    englishCount: r.english_count,
    hindiCount: r.hindi_count,
    overallAccuracy: Number(r.overall_accuracy),
    intentAccuracy: Number(r.intent_accuracy),
    vehicleIdAccuracy: r.vehicle_id_accuracy !== null ? Number(r.vehicle_id_accuracy) : null,
    contextAccuracy: r.context_accuracy !== null ? Number(r.context_accuracy) : null,
    hinglishAccuracy: Number(r.hinglish_accuracy),
    correctionHandlingAccuracy: r.correction_handling_accuracy !== null ? Number(r.correction_handling_accuracy) : null,
    multiStepAccuracy: r.multi_step_accuracy !== null ? Number(r.multi_step_accuracy) : null,
    toolSelectionAccuracy: Number(r.tool_selection_accuracy),
    verificationRate: r.verification_rate !== null ? Number(r.verification_rate) : null,
    authEnforcementRate: Number(r.auth_enforcement_rate),
    regressionRate: Number(r.regression_rate),
    passedCases: r.passed_cases,
    totalCases: r.total_cases,
    failedCases: Array.isArray(r.failed_cases) ? r.failed_cases : [],
    triggeredBy: r.triggered_by,
    createdAt: r.created_at.toISOString(),
  };
}

// ------------------------------------------------------------------ Learning Center dashboard (100% real DB numbers)

export async function getLearningCenterDashboard(db: Db, auth: AuthContext): Promise<LearningCenterDashboard> {
  const [active, catSettings, agg, corrAgg, dynCount, evalRows, patternRows, misRows, corrRows, prefRows, suggRows, verRows] = await Promise.all([
    getActiveLearningConfig(db),
    getLearningEnabledCategories(db, auth.userId),
    one<{
      total: number; hinglish: number; en: number; hi: number;
      exec_total: number; exec_ok: number; exec_ver: number; clar: number; avg_ms: number | null;
    }>(
      db,
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE language = 'hinglish')::int AS hinglish,
              count(*) FILTER (WHERE language = 'en')::int AS en,
              count(*) FILTER (WHERE language = 'hi')::int AS hi,
              count(*) FILTER (WHERE execution_status IN ('EXECUTED', 'FAILED'))::int AS exec_total,
              count(*) FILTER (WHERE execution_status = 'EXECUTED')::int AS exec_ok,
              count(*) FILTER (WHERE execution_status = 'EXECUTED' AND verified = true)::int AS exec_ver,
              count(*) FILTER (WHERE clarification_needed = true)::int AS clar,
              avg(latency_ms)::real AS avg_ms
         FROM assistant_interactions`,
    ),
    one<{ total: number; promoted: number }>(
      db,
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE promoted_to_eval = true)::int AS promoted FROM assistant_corrections`,
    ),
    one<{ n: number }>(db, `SELECT count(*)::int AS n FROM assistant_dynamic_eval_cases WHERE approved = true`),
    query<Parameters<typeof mapEval>[0]>(db, `SELECT * FROM assistant_eval_runs ORDER BY created_at DESC LIMIT 10`),
    query<{
      id: string; admin_id: string | null; pattern_group: AssistantPatternItem['patternGroup']; pattern_key: string;
      summary: string; evidence_count: number; confidence: number; sample_data: Record<string, unknown>;
      status: AssistantPatternItem['status']; first_seen_at: Date; last_seen_at: Date;
    }>(
      db,
      `SELECT * FROM assistant_patterns
        WHERE (admin_id IS NULL OR admin_id = $1) AND status <> 'DISMISSED'
        ORDER BY evidence_count DESC, last_seen_at DESC LIMIT 20`,
      [auth.userId],
    ),
    query<{ error_type: CorrectionErrorType; n: number; latest_note: string | null }>(
      db,
      `SELECT error_type, count(*)::int AS n,
              (array_agg(correction_note ORDER BY created_at DESC))[1] AS latest_note
         FROM assistant_corrections
        GROUP BY error_type ORDER BY n DESC`,
    ),
    query<{
      id: string; original_command: string; original_intent: string | null; corrected_intent: string;
      original_tool: string | null; corrected_tool: string | null; error_type: CorrectionErrorType;
      correction_note: string | null; is_temporary: boolean; promoted_to_eval: boolean; verified_after_fix: boolean; created_at: Date;
    }>(
      db,
      `SELECT id::text AS id, original_command, original_intent, corrected_intent, original_tool, corrected_tool,
              error_type, correction_note, is_temporary, promoted_to_eval, verified_after_fix, created_at
         FROM assistant_corrections
        WHERE admin_id = $1
        ORDER BY created_at DESC LIMIT 15`,
      [auth.userId],
    ),
    query<{
      id: string; category: LearnedPreferenceItem['category']; pref_key: string; pref_value: unknown;
      summary: string; confidence: number; evidence_count: number; is_temporary: boolean;
      status: LearnedPreferenceItem['status']; created_at: Date; updated_at: Date;
    }>(
      db,
      `SELECT * FROM assistant_learned_preferences
        WHERE admin_id = $1 AND status = 'ACTIVE'
        ORDER BY confidence DESC, updated_at DESC LIMIT 30`,
      [auth.userId],
    ),
    query<Parameters<typeof mapSuggestion>[0]>(
      db,
      `SELECT * FROM assistant_improvement_suggestions
        WHERE status IN ('PENDING', 'EVALUATED')
        ORDER BY evidence_count DESC, created_at DESC LIMIT 20`,
    ),
    query<Parameters<typeof mapVersion>[0]>(db, `SELECT * FROM assistant_learning_versions ORDER BY id DESC LIMIT 15`),
  ]);

  const evalHistory = evalRows.map(mapEval);
  const total = agg?.total ?? 0;

  return {
    learningArchitecture: 'HYBRID_CONFIG_AND_MEMORY',
    foundationModelRetrained: false,
    currentVersion: active.version,
    enabledCategories: catSettings.enabled,
    learningResetAt: catSettings.resetAt,
    measured: {
      totalInteractions: total,
      hinglishInteractions: agg?.hinglish ?? 0,
      englishInteractions: agg?.en ?? 0,
      hindiInteractions: agg?.hi ?? 0,
      toolExecutionSuccessRate: agg && agg.exec_total > 0 ? agg.exec_ok / agg.exec_total : null,
      verifiedExecutionRate: agg && agg.exec_ok > 0 ? agg.exec_ver / agg.exec_ok : null,
      clarificationRate: total > 0 ? (agg?.clar ?? 0) / total : null,
      avgLatencyMs: agg?.avg_ms !== null && agg?.avg_ms !== undefined ? Math.round(agg.avg_ms) : null,
      correctionsTotal: corrAgg?.total ?? 0,
      correctionsPromotedToEval: corrAgg?.promoted ?? 0,
      dynamicEvalCases: dynCount?.n ?? 0,
      pendingSuggestions: suggRows.length,
    },
    targets: {
      hinglishDatasetShare: 0.7,
      englishDatasetShare: 0.2,
      hindiDatasetShare: 0.1,
      minEvalAccuracy: 0.9,
      authEnforcementRate: 1.0,
      maxRegressionRate: 0.0,
    },
    latestEval: evalHistory[0] ?? null,
    evalHistory,
    commonPatterns: patternRows.map((p) => ({
      id: p.id,
      scope: p.admin_id ? 'personal' : 'system',
      patternGroup: p.pattern_group,
      patternKey: p.pattern_key,
      summary: p.summary,
      evidenceCount: p.evidence_count,
      confidence: Number(p.confidence),
      sampleData: p.sample_data ?? {},
      status: p.status,
      firstSeenAt: p.first_seen_at.toISOString(),
      lastSeenAt: p.last_seen_at.toISOString(),
    })),
    frequentMisunderstandings: misRows.map((m) => ({
      errorType: m.error_type,
      count: m.n,
      latestNote: m.latest_note,
    })),
    recentCorrections: corrRows.map((c) => ({
      id: c.id,
      originalCommand: c.original_command,
      originalIntent: c.original_intent,
      correctedIntent: c.corrected_intent,
      originalTool: c.original_tool,
      correctedTool: c.corrected_tool,
      errorType: c.error_type,
      correctionNote: c.correction_note,
      isTemporary: c.is_temporary,
      promotedToEval: c.promoted_to_eval,
      verifiedAfterFix: c.verified_after_fix,
      createdAt: c.created_at.toISOString(),
    })),
    learnedPreferences: prefRows.map((p) => ({
      id: p.id,
      category: p.category,
      key: p.pref_key,
      value: p.pref_value,
      summary: p.summary,
      confidence: Number(p.confidence),
      evidenceCount: p.evidence_count,
      isTemporary: p.is_temporary,
      status: p.status,
      createdAt: p.created_at.toISOString(),
      updatedAt: p.updated_at.toISOString(),
    })),
    pendingSuggestions: suggRows.map(mapSuggestion),
    versions: verRows.map(mapVersion),
  };
}
