/**
 * Paradise Admin Assistant on Google Gemini (@google/genai) — PRIMARY provider.
 *
 * Security & architecture guarantees:
 * - Uses the official `@google/genai` SDK (server-side `GEMINI_API_KEY` only; never sent to clients).
 * - Model ID is configurable via `GEMINI_MODEL` (never hardcoded into business logic).
 * - Preserves Hindi, English, and Hinglish communication, session context, and persistent DB memory.
 * - Zero direct database access: only allowlisted `BUSINESS_TOOLS` (RBAC-enforced) and proposal-only
 *   write tools (`propose_booking_decision`, `propose_refund_decision`, `propose_document_review`).
 * - Every mutation goes through `saveProposal()` (migration 024: risk_tier, canonical SHA-256 payload_hash,
 *   mandatory `ui_tap` for HIGH/CRITICAL). Gemini can NEVER approve its own proposal.
 * - Never automatically falls back to paid providers (e.g. Anthropic/OpenAI).
 * - Never retries an already completed mutation.
 */
import { GoogleGenAI, type Content, type FunctionDeclaration, type Part } from '@google/genai';
import { config } from '../../config.ts';
import { one, type Db } from '../../db/pool.ts';
import { istDate } from '../../lib/format.ts';
import { hasPermission, type AuthContext } from '../../lib/http.ts';
import { log } from '../../lib/logger.ts';
import { saveProposal, type PlannedAction } from './assistant-actions.ts';
import { buildMemoryPromptBlock, recentMessages } from './intelligence/memory.ts';
import { loadSessionContext, saveSessionContext } from './intelligence/session.ts';
import { BUSINESS_TOOLS, executeRegisteredTool } from './intelligence/tool-registry.ts';
import type { AdminAssistantResponse, AssistantProposal } from '../../../../shared/api-types.ts';

export type GeminiLang = 'en' | 'hi' | 'hinglish';
export interface GeminiChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

const MAX_ITERATIONS = 6;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_TRANSIENT_RETRIES = 1;

const SYSTEM = `You are Paradise Assistant, the operations assistant inside the admin panel of Paradise Car Rental (Bhilai, Durg, and Rajnandgaon, Chhattisgarh, India).

Rules:
- Every number, price, count, booking, date, and GPS reading must come strictly from tool results in this turn. Never invent or guess figures.
- You have NO direct database access and can NEVER execute SQL or approve your own proposals.
- For ANY mutation (booking approve/reject, refund approve/reject, document review), call the matching propose_* tool ONLY. It creates a preview proposal that the authenticated admin/owner must confirm on screen (ui_tap for HIGH/CRITICAL).
- Respect permissions strictly: refunds require ADMIN role (D-037); money figures require reports:view.
- Reply language rules (STRICT):
  - When turn language is "hi": write natural Hindi strictly in Devanagari script (देवनागरी). Do NOT write Roman Hindi.
  - When turn language is "hinglish": write natural Indian Hinglish in Roman script.
  - When turn language is "en": write clear, concise English.
- Branch availability rule: never report the total fleet count as a branch-specific count. If vehicles have no home_city/branch assigned in tool results, clearly state that branch assignment data is missing/unassigned and branch-specific availability cannot be verified.
- Never print API keys, cookies, passwords, OTPs, or unnecessary customer personal data.
- Keep spoken summaries brief, clear, and free of markdown tables or emoji.`;

const READ_TOOL_NAMES = new Set([
  'search_vehicles',
  'get_vehicle_details',
  'get_vehicle_field_registry',
  'get_vehicle_history',
  'get_vehicle_expiry_alerts',
  'get_pricing_events',
  'check_availability',
  'get_vehicle_service_history',
  'list_bookings',
  'get_vehicle_booking_history',
  'search_customers',
  'get_live_tracking',
  'get_tracking_history',
  'get_business_report',
  'list_refund_requests',
  'list_branches',
  'list_announcements',
  'get_audit_log',
]);

const TOOL_SCHEMAS: Record<string, FunctionDeclaration> = {
  search_vehicles: {
    name: 'search_vehicles',
    description: 'Search fleet vehicles by name, brand, registration, VIN, chassis, Fleet ID, branch, colour or nickname.',
    parametersJsonSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  get_vehicle_details: {
    name: 'get_vehicle_details',
    description: 'Get full profile of one vehicle including expiry alerts and GPS fix (if verified).',
    parametersJsonSchema: { type: 'object', properties: { identifier: { type: 'string' } }, required: ['identifier'] },
  },
  get_vehicle_expiry_alerts: {
    name: 'get_vehicle_expiry_alerts',
    description: 'List fleet-wide insurance, PUC, fitness, road tax, permit, and service alerts.',
    parametersJsonSchema: { type: 'object', properties: { kind: { type: 'string' }, status: { type: 'string' } } },
  },
  check_availability: {
    name: 'check_availability',
    description: 'Check date-wise vehicle availability for a city or vehicle.',
    parametersJsonSchema: {
      type: 'object',
      properties: { pickupAt: { type: 'string' }, dropAt: { type: 'string' }, cityCode: { type: 'string' }, vehicleId: { type: 'string' } },
      required: ['pickupAt', 'dropAt'],
    },
  },
  list_bookings: {
    name: 'list_bookings',
    description: 'List bookings filtered by status, reference, or date.',
    parametersJsonSchema: { type: 'object', properties: { status: { type: 'string' }, limit: { type: 'integer' } } },
  },
  search_customers: {
    name: 'search_customers',
    description: 'Search customer records (RBAC-gated).',
    parametersJsonSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  get_business_report: {
    name: 'get_business_report',
    description: 'Get revenue, expense, net earnings, and utilization report (requires reports:view).',
    parametersJsonSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, cityCode: { type: 'string' } } },
  },
  list_refund_requests: {
    name: 'list_refund_requests',
    description: 'List pending or decided refund requests.',
    parametersJsonSchema: { type: 'object', properties: { status: { type: 'string' } } },
  },
  get_pricing_events: {
    name: 'get_pricing_events',
    description: 'List pricing and temporary override events.',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  list_branches: {
    name: 'list_branches',
    description: 'List active Paradise Car Rental cities/branches.',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  propose_booking_decision: {
    name: 'propose_booking_decision',
    description: 'Create a HIGH-risk proposal to approve or reject an unpaid booking. Requires UI Confirm tap.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        bookingId: { type: 'string' },
        reference: { type: 'string' },
        action: { type: 'string', enum: ['APPROVE', 'REJECT'] },
        reason: { type: 'string' },
      },
      required: ['bookingId', 'reference', 'action'],
    },
  },
  propose_refund_decision: {
    name: 'propose_refund_decision',
    description: 'Create a CRITICAL-risk proposal to approve or reject a pending refund (ADMIN only, UI Confirm tap required).',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        refundRequestId: { type: 'string' },
        reference: { type: 'string' },
        decision: { type: 'string', enum: ['APPROVE', 'REJECT'] },
        amountPaise: { type: 'integer' },
        note: { type: 'string' },
      },
      required: ['refundRequestId', 'reference', 'decision'],
    },
  },
  propose_document_review: {
    name: 'propose_document_review',
    description: 'Create a LOW-risk proposal to approve, request re-upload, or reject a customer document.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        documentId: { type: 'string' },
        docLabel: { type: 'string' },
        fromStatus: { type: 'string' },
        decision: { type: 'string', enum: ['APPROVE', 'REUPLOAD', 'REJECT'] },
        reason: { type: 'string' },
      },
      required: ['documentId', 'docLabel', 'fromStatus', 'decision'],
    },
  },
};

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: Content[];
      config?: {
        systemInstruction?: string;
        tools?: { functionDeclarations: FunctionDeclaration[] }[];
        temperature?: number;
      };
    }): Promise<{
      text?: string;
      functionCalls?: { name?: string; args?: Record<string, unknown> }[];
      candidates?: { content?: Content }[];
    }>;
  };
}

let cachedClient: GeminiClientLike | null = null;
let testFactory: (() => GeminiClientLike) | null = null;

export function resetGeminiClient(): void {
  cachedClient = null;
}

export function setGeminiFactoryForTest(factory: (() => GeminiClientLike) | null): void {
  testFactory = factory;
  cachedClient = null;
}

function getClient(): GeminiClientLike {
  if (testFactory) return testFactory();
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY }) as unknown as GeminiClientLike;
  }
  return cachedClient;
}

function buildDeclarations(auth: AuthContext): FunctionDeclaration[] {
  const out: FunctionDeclaration[] = [];
  for (const def of BUSINESS_TOOLS) {
    if (!READ_TOOL_NAMES.has(def.name)) continue;
    const decl = TOOL_SCHEMAS[def.name];
    if (!decl) continue;
    if (def.adminOnly && auth.role !== 'ADMIN') continue;
    if (!def.requiredPermissions.every((p) => hasPermission(auth, p))) continue;
    out.push(decl);
  }
  if (hasPermission(auth, 'bookings:review')) out.push(TOOL_SCHEMAS.propose_booking_decision!);
  if (hasPermission(auth, 'documents:view')) out.push(TOOL_SCHEMAS.propose_document_review!);
  if (auth.role === 'ADMIN') out.push(TOOL_SCHEMAS.propose_refund_decision!);
  return out;
}

function classifyGeminiError(err: unknown): { kind: 'auth' | 'quota' | 'timeout' | 'transient' | 'fatal'; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  const low = msg.toLowerCase();
  const status = (err as { status?: number })?.status;
  if (status === 401 || status === 403 || low.includes('api_key_invalid') || low.includes('api key not valid') || low.includes('permission denied')) {
    return { kind: 'auth', message: 'Gemini API key is invalid or unauthorized.' };
  }
  if (status === 429 || low.includes('resource_exhausted') || low.includes('quota') || low.includes('rate limit')) {
    return { kind: 'quota', message: 'Gemini API quota or rate limit exceeded.' };
  }
  if (low.includes('timeout') || low.includes('aborted') || (err as { name?: string })?.name === 'AbortError') {
    return { kind: 'timeout', message: 'Gemini request timed out.' };
  }
  if ((status && status >= 500) || low.includes('econnreset') || low.includes('fetch failed') || low.includes('unavailable')) {
    return { kind: 'transient', message: 'Gemini service temporarily unavailable.' };
  }
  return { kind: 'fatal', message: 'Gemini request failed.' };
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Gemini timeout exceeded')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface GeminiAnswerResult {
  response: AdminAssistantResponse | null;
  errorKind?: 'auth' | 'quota' | 'timeout' | 'transient' | 'fatal';
}

export async function geminiAnswer(
  db: Db,
  auth: AuthContext,
  input: { message: string; unitId?: string; conversationId?: string; history?: GeminiChatTurn[] },
  lang: GeminiLang,
  ip: string,
  opts: { timeoutMs?: number } = {},
): Promise<AdminAssistantResponse | null> {
  return (await geminiAnswerDetailed(db, auth, input, lang, ip, opts)).response;
}

export async function geminiAnswerDetailed(
  db: Db,
  auth: AuthContext,
  input: { message: string; unitId?: string; conversationId?: string; history?: GeminiChatTurn[] },
  lang: GeminiLang,
  ip: string,
  opts: { timeoutMs?: number } = {},
): Promise<GeminiAnswerResult> {
  if (!testFactory && !config.geminiAdminEnabled) return { response: null };

  const today = istDate(new Date());
  const weekday = new Date().toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' });
  let viewing = '';
  if (input.unitId) {
    const u = await one<{ name: string; registration_number: string | null }>(
      db,
      `SELECT v.name, u.registration_number FROM vehicle_units u JOIN vehicles v ON v.id = u.vehicle_id WHERE u.id = $1`,
      [input.unitId],
    );
    if (u) viewing = ` Active car: ${u.name}${u.registration_number ? ` (${u.registration_number})` : ''}, unitId=${input.unitId}.`;
  }

  const session = await loadSessionContext(db, auth.userId);
  const memoryBlock = input.conversationId ? await buildMemoryPromptBlock(db, auth.userId, input.conversationId, input.message) : '';
  const ctxSummary = Object.keys(session.context).length
    ? ` Session context: ${JSON.stringify({ lastCar: session.context.lastCarLabel, lastPeriod: session.context.lastPeriod })}.`
    : '';

  let history = (input.history ?? []).slice(-10).filter((t) => t.text.trim());
  if (input.conversationId && history.length < 2) {
    const stored = await recentMessages(db, auth.userId, input.conversationId, 11);
    const prior =
      stored.length && stored.at(-1)!.role === 'user' && stored.at(-1)!.content.trim() === input.message.trim()
        ? stored.slice(0, -1)
        : stored;
    if (prior.length) history = prior.slice(-10).map((m) => ({ role: m.role, text: m.content }));
  }

  const contents: Content[] = history.map((t) => ({
    role: t.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: t.text.slice(0, 2000) }],
  }));
  const langInstruction =
    lang === 'hi'
      ? 'STRICT reply language: Hindi in Devanagari script (देवनागरी). Do NOT reply in Roman Hindi.'
      : lang === 'en'
        ? 'STRICT reply language: English.'
        : 'STRICT reply language: Natural Indian Hinglish in Roman script.';
  contents.push({
    role: 'user',
    parts: [{ text: `[Today is ${weekday}, ${today} (IST). Turn language="${lang}". ${langInstruction}${viewing}${ctxSummary}${memoryBlock ? `\n${memoryBlock}` : ''}]\n\n${input.message}` }],
  });

  const declarations = buildDeclarations(auth);
  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let proposal: AssistantProposal | null = null;
  let completedMutationProposal = false;

  const callModelOnce = async () => {
    const client = getClient();
    return withTimeout(
      client.models.generateContent({
        model: config.GEMINI_MODEL,
        contents,
        config: {
          systemInstruction: SYSTEM,
          ...(declarations.length ? { tools: [{ functionDeclarations: declarations }] } : {}),
          temperature: 0.2,
        },
      }),
      timeoutMs,
    );
  };

  try {
    for (let iter = 0; iter < MAX_ITERATIONS; iter += 1) {
      let res: Awaited<ReturnType<typeof callModelOnce>> | undefined;
      for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
        try {
          res = await callModelOnce();
          break;
        } catch (err) {
          const info = classifyGeminiError(err);
          // Never retry auth, quota, timeout-after-mutation, or completed mutation proposals.
          if (info.kind !== 'transient' || attempt >= MAX_TRANSIENT_RETRIES || completedMutationProposal) {
            throw err;
          }
        }
      }
      if (!res) break;

      const calls = res.functionCalls ?? [];
      if (!calls.length) {
        const reply = (res.text ?? '').trim();
        if (!reply && !proposal) return { response: null };
        const finalText = reply || 'Proposal ready hai. Apply karne ke liye screen par Confirm button tap karein.';
        const speech = finalText.replace(/\s+/g, ' ').split(/(?<=[.।?!])\s/).slice(0, 2).join(' ').slice(0, 300);
        if (proposal) {
          await saveSessionContext(db, auth.userId, { lastIntent: 'PROPOSAL' }, { pendingProposalId: proposal.id });
        }
        return {
          response: {
            intent: proposal ? 'PROPOSAL' : 'ANSWER',
            language: lang,
            provider: 'gemini',
            isFallback: false,
            reply: finalText,
            speech,
            riskLevel: proposal?.riskTier ?? 'READ',
            ...(proposal
              ? {
                  proposal,
                  rows: proposal.actions.map((a) => ({ title: a.car, subtitle: a.label, value: a.before ? `${a.before} → ${a.after}` : a.after })),
                }
              : {}),
            suggestions: [],
          },
        };
      }

      const fnResponses: Part[] = [];
      for (const call of calls) {
        const name = String(call.name ?? '');
        const args = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown>;
        try {
          let result: unknown;
          if (name === 'propose_booking_decision') {
            const action: PlannedAction =
              args.action === 'APPROVE'
                ? { kind: 'APPROVE_BOOKING', bookingId: String(args.bookingId), reference: String(args.reference), note: args.reason ? String(args.reason) : undefined }
                : { kind: 'REJECT_BOOKING', bookingId: String(args.bookingId), reference: String(args.reference), reason: String(args.reason ?? 'Documents need verification') };
            proposal = await saveProposal(db, auth, input.message, [action]);
            completedMutationProposal = true;
            result = { proposalId: proposal.id, riskTier: proposal.riskTier, requiresUiTap: proposal.requiresUiTap, status: 'PENDING_UI_CONFIRM' };
          } else if (name === 'propose_refund_decision') {
            const action: PlannedAction =
              args.decision === 'APPROVE'
                ? {
                    kind: 'APPROVE_REFUND',
                    refundRequestId: String(args.refundRequestId),
                    reference: String(args.reference),
                    amountPaise: Number(args.amountPaise ?? 0),
                    note: args.note ? String(args.note) : undefined,
                  }
                : {
                    kind: 'REJECT_REFUND',
                    refundRequestId: String(args.refundRequestId),
                    reference: String(args.reference),
                    note: String(args.note ?? 'Rejected per policy'),
                  };
            proposal = await saveProposal(db, auth, input.message, [action]);
            completedMutationProposal = true;
            result = { proposalId: proposal.id, riskTier: proposal.riskTier, requiresUiTap: proposal.requiresUiTap, status: 'PENDING_UI_CONFIRM' };
          } else if (name === 'propose_document_review') {
            const action: PlannedAction = {
              kind: 'REVIEW_DOCUMENT',
              documentId: String(args.documentId),
              docLabel: String(args.docLabel),
              fromStatus: String(args.fromStatus ?? 'PENDING'),
              decision: (args.decision as 'APPROVE' | 'REUPLOAD' | 'REJECT') ?? 'APPROVE',
              reason: args.reason ? String(args.reason) : undefined,
            };
            proposal = await saveProposal(db, auth, input.message, [action]);
            completedMutationProposal = true;
            result = { proposalId: proposal.id, riskTier: proposal.riskTier, requiresUiTap: proposal.requiresUiTap, status: 'PENDING_UI_CONFIRM' };
          } else if (READ_TOOL_NAMES.has(name)) {
            result = (await executeRegisteredTool(name, db, auth, args, { ip, originalCommand: input.message })).result;
          } else {
            result = { error: `Tool '${name}' is not allowlisted.` };
          }
          fnResponses.push({ functionResponse: { name, response: { result } } });
        } catch (toolErr) {
          fnResponses.push({
            functionResponse: {
              name,
              response: { error: toolErr instanceof Error ? toolErr.message : 'Tool execution failed.' },
            },
          });
        }
      }

      const modelContent = res.candidates?.[0]?.content;
      if (modelContent?.parts?.length) {
        // Preserve exact model content (including Gemini 3 `thoughtSignature` on functionCall parts).
        contents.push(modelContent);
      } else {
        contents.push({
          role: 'model',
          parts: calls.map((c) => ({ functionCall: { name: c.name, args: c.args ?? {} } })),
        });
      }
      contents.push({ role: 'user', parts: fnResponses });
    }
    return { response: null };
  } catch (err) {
    const info = classifyGeminiError(err);
    // Never print GEMINI_API_KEY or raw upstream auth headers in logs.
    if (info.kind === 'auth') log.error('assistant gemini: API key rejected', { model: config.GEMINI_MODEL });
    else if (info.kind === 'quota') log.warn('assistant gemini: quota/rate limit exceeded', { model: config.GEMINI_MODEL });
    else if (info.kind === 'timeout') log.warn('assistant gemini: request timed out', { model: config.GEMINI_MODEL, timeoutMs });
    else log.error('assistant gemini failed', { kind: info.kind, model: config.GEMINI_MODEL });
    return { response: null, errorKind: info.kind };
  }
}
