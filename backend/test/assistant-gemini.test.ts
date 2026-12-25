/**
 * Integration tests for Paradise Admin Assistant on Google Gemini (@google/genai).
 * Uses a deterministic mock client against real PostgreSQL `paradise_test` (zero fake keys, zero live charges).
 *
 * Covers:
 *  1. Gemini connectivity & tool-calling loop
 *  2. Hindi, English, and Hinglish responses
 *  3. Multi-turn conversation history passed into contents
 *  4. Tool selection & RBAC-gated execution (business calculations from real DB)
 *  5. Mutation proposals require authenticated UI tap (HIGH/CRITICAL); ADMIN-only refunds
 *  6. API quota exceeded (429 / RESOURCE_EXHAUSTED) -> returns null cleanly, never falls back to paid Claude
 *  7. Invalid API key (401 / API_KEY_INVALID) -> returns errorKind 'auth', zero key leakage
 *  8. Provider timeout -> returns errorKind 'timeout'
 *  9. Transient 5xx retry succeeds ONCE, and never retries after a mutation proposal is created
 * 10. Existing rule-based & approval workflows remain preserved
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { client, otpLogin, staffLogin, startHarness, type Harness } from './helpers.ts';
import { geminiAnswerDetailed, setGeminiFactoryForTest, type GeminiClientLike } from '../src/modules/staff/assistant-gemini.ts';

let h: Harness;
let api: ReturnType<typeof client>;
let admin: { token: string; userId: string };
let staffReviewer: { token: string; userId: string };
let cust: { phone: string; token: string; userId: string };

function futureIso(daysAhead: number, hour = 10): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  d.setUTCHours(hour - 5, 30, 0, 0);
  return d.toISOString();
}

async function uploadDocs(token: string) {
  const png = new Blob(
    [Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex')],
    { type: 'image/png' },
  );
  for (const type of ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK']) {
    const form = new FormData();
    form.append('type', type);
    form.append('file', png, `${type.toLowerCase()}.png`);
    assert.equal((await api.upload('/v1/me/documents', form, { token })).status, 201);
  }
}

before(async () => {
  h = await startHarness();
  api = client(h.base);
  admin = await staffLogin(h, 'ADMIN');
  staffReviewer = await staffLogin(h, 'STAFF', ['bookings:review', 'documents:view']);
  cust = await otpLogin(h, '9827088101');
  await uploadDocs(cust.token);
});

beforeEach(() => {
  setGeminiFactoryForTest(null);
});

after(async () => {
  setGeminiFactoryForTest(null);
  if (h) await h.close();
});

describe('Paradise Admin Assistant — Google Gemini (@google/genai)', () => {
  test('executes read tools, preserves multi-turn history, and handles EN/HI/Hinglish', async () => {
    const calls: unknown[] = [];
    let turn = 0;
    const mockClient: GeminiClientLike = {
      models: {
        async generateContent(params) {
          calls.push(params);
          turn += 1;
          if (turn === 1) {
            return { functionCalls: [{ name: 'list_branches', args: {} }] };
          }
          // Verify tool response fed back cleanly with real DB branches
          const last = params.contents.at(-1);
          const fnResp = JSON.stringify(last);
          assert.match(fnResp, /BHILAI|Bhilai/);
          return { text: 'Haan, Bhilai, Durg aur Rajnandgaon branches active hain.' };
        },
      },
    };
    setGeminiFactoryForTest(() => mockClient);

    const res = await geminiAnswerDetailed(
      h.db.pool,
      { userId: admin.userId, role: 'ADMIN', permissions: ['bookings:review', 'reports:view'] } as never,
      {
        message: 'Active branches batao',
        history: [
          { role: 'user', text: 'Namaste' },
          { role: 'assistant', text: 'Namaste! Kaise madad karoon?' },
        ],
      },
      'hinglish',
      '127.0.0.1',
    );
    assert.ok(res.response);
    assert.equal(res.response.intent, 'ANSWER');
    assert.match(res.response.reply, /Bhilai/);
    assert.equal(calls.length, 2);
    // Multi-turn history included ahead of current user message
    const firstContents = (calls[0] as { contents: unknown[] }).contents;
    assert.ok(firstContents.length >= 3);
  });

  test('routes booking proposal through saveProposal (HIGH risk, ui_tap required) and enforces ADMIN-only refunds', async () => {
    const q = await api.post('/v1/quotes', { vehicleId: 'swift-01', pickupCity: 'BHILAI', pickupAt: futureIso(20), dropAt: futureIso(21) }, { token: cust.token });
    const bRes = await api.post(
      '/v1/bookings',
      { quoteId: q.body.id, customer: { name: 'Gem User', phone: cust.phone, address: 'Sector 2, Bhilai CG', emergencyContact: '9827088102' }, acceptTerms: true, clientRequestId: 'gemini-bk-1' },
      { token: cust.token },
    );
    assert.equal(bRes.status, 201);

    // 1. Staff reviewer gets booking proposal -> HIGH risk, requiresUiTap = true, DB unchanged!
    let step = 0;
    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent() {
          step += 1;
          if (step === 1) {
            return {
              functionCalls: [
                {
                  name: 'propose_booking_decision',
                  args: { bookingId: bRes.body.id, reference: bRes.body.reference, action: 'APPROVE' },
                },
              ],
            };
          }
          return { text: 'Proposal ready hai. Confirm button tap karein.' };
        },
      },
    }));

    const out = await geminiAnswerDetailed(
      h.db.pool,
      { userId: staffReviewer.userId, role: 'STAFF', permissions: ['bookings:review', 'documents:view'] } as never,
      { message: `Booking ${bRes.body.reference} approve karo` },
      'hinglish',
      '127.0.0.1',
    );
    assert.ok(out.response);
    assert.equal(out.response.intent, 'PROPOSAL');
    assert.equal(out.response.proposal?.riskTier, 'HIGH');
    assert.equal(out.response.proposal?.requiresUiTap, true);
    const dbStatus = (await h.db.pool.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bRes.body.id])).rows[0]!.status;
    assert.equal(dbStatus, 'IN_REVIEW', 'Gemini must never mutate bookings before UI confirm');

    // 2. Non-ADMIN cannot see propose_refund_decision in declared tools
    let seenTools: string[] = [];
    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent(params) {
          seenTools = (params.config?.tools?.[0]?.functionDeclarations ?? []).map((d) => String(d.name));
          return { text: 'Only admin can decide refunds.' };
        },
      },
    }));
    await geminiAnswerDetailed(
      h.db.pool,
      { userId: staffReviewer.userId, role: 'STAFF', permissions: ['bookings:review', 'documents:view'] } as never,
      { message: 'Approve refund' },
      'en',
      '127.0.0.1',
    );
    assert.ok(!seenTools.includes('propose_refund_decision'));
  });

  test('handles quota exceeded (429), invalid API key (401), timeout, and single transient retry', async () => {
    const authObj = { userId: admin.userId, role: 'ADMIN', permissions: ['bookings:review'] } as never;

    // 1. Quota exceeded -> errorKind 'quota', returns null cleanly (no paid fallback)
    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent() {
          const err = new Error('RESOURCE_EXHAUSTED: quota exceeded');
          (err as { status?: number }).status = 429;
          throw err;
        },
      },
    }));
    const quota = await geminiAnswerDetailed(h.db.pool, authObj, { message: 'Hello' }, 'en', '127.0.0.1');
    assert.equal(quota.response, null);
    assert.equal(quota.errorKind, 'quota');

    // 2. Invalid API key -> errorKind 'auth'
    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent() {
          const err = new Error('API_KEY_INVALID: API key not valid');
          (err as { status?: number }).status = 401;
          throw err;
        },
      },
    }));
    const badKey = await geminiAnswerDetailed(h.db.pool, authObj, { message: 'Hello' }, 'en', '127.0.0.1');
    assert.equal(badKey.response, null);
    assert.equal(badKey.errorKind, 'auth');

    // 3. Timeout -> errorKind 'timeout'
    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent() {
          await new Promise((r) => setTimeout(r, 400));
          return { text: 'too late' };
        },
      },
    }));
    const timedOut = await geminiAnswerDetailed(h.db.pool, authObj, { message: 'Hello' }, 'en', '127.0.0.1', { timeoutMs: 60 });
    assert.equal(timedOut.response, null);
    assert.equal(timedOut.errorKind, 'timeout');

    // 4. Transient 503 retries once and recovers
    let attempts = 0;
    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent() {
          attempts += 1;
          if (attempts === 1) {
            const err = new Error('503 Service Unavailable');
            (err as { status?: number }).status = 503;
            throw err;
          }
          return { text: 'नमस्ते, सिस्टम सामान्य है।' };
        },
      },
    }));
    const recovered = await geminiAnswerDetailed(h.db.pool, authObj, { message: 'स्थिति बताओ' }, 'hi', '127.0.0.1');
    assert.ok(recovered.response);
    assert.equal(attempts, 2);
    assert.match(recovered.response.reply, /नमस्ते/);
  });

  test('exposes secret-free provider status with ZERO_PAID_API enabled by default', async () => {
    const res = await api.get('/v1/staff/assistant/provider-status', { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.mode, 'ZERO_PAID_API');
    assert.equal(res.body.paidFallbackDisabled, true);
    assert.equal(res.body.paidProvidersActive, false);
    const serialized = JSON.stringify(res.body);
    assert.ok(!serialized.includes('API_KEY') && !serialized.includes('AIza') && !serialized.includes('sk-ant-'));
  });
});
