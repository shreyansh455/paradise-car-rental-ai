/**
 * Paradise Intelligence — Hinglish Conversational Memory Engine acceptance tests.
 * Runs ALL 4 final acceptance conversations against real PostgreSQL, plus:
 * - Admin isolation (Admin B cannot read/delete Admin A's conversations or memories)
 * - Sensitive data scrubbing (passwords, OTPs, card numbers never stored in memory)
 * - Spoken Hinglish word-number parsing ("chaar hazaar paanch sau" -> 4500)
 * - Memory & preferences CRUD (view, edit, delete)
 * - Live DB verification (never trusts stale memory over current DB record)
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';
import { parseSpokenNumber, scrubSensitiveText } from '../src/modules/staff/intelligence/memory.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let adminA: { token: string; userId: string };
let adminB: { token: string; userId: string };

before(async () => {
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  adminA = await helpers.staffLogin(h, 'ADMIN', []);
  adminB = await helpers.staffLogin(h, 'ADMIN', []);
});

after(async () => {
  await h.close();
});

const resetProposals = () =>
  h.db.pool.query(`UPDATE assistant_proposals SET decided_at = now(), outcome = 'CANCELLED' WHERE decided_at IS NULL`);

describe('Hinglish Conversational Memory Engine', () => {
  test('spoken Hinglish numbers & sensitive text scrubbing', () => {
    assert.equal(parseSpokenNumber('Creta ka meter chaar hazaar paanch sau kar do'), 4500);
    assert.equal(parseSpokenNumber('paitalis hazaar'), 45000);
    assert.equal(parseSpokenNumber('baais sau'), 2200);
    assert.equal(parseSpokenNumber('ek lakh'), 100000);

    const scrubbed = scrubSensitiveText('password is SecretPass123 otp 654321 card 4111 1111 1111 1111 pay_Abc123456');
    assert.ok(!scrubbed.includes('SecretPass123'));
    assert.ok(!scrubbed.includes('654321'));
    assert.ok(!scrubbed.includes('4111 1111 1111 1111'));
    assert.ok(!scrubbed.includes('pay_Abc123456'));
  });

  test('ACCEPTANCE TEST 1: Creta meter check -> isko 45000 -> Haan -> Ab iska service status batao', async () => {
    await resetProposals();
    // 1. Check meter
    const r1 = await api.post('/v1/staff/assistant', { message: 'Creta ka meter check karo.' }, { token: adminA.token });
    assert.equal(r1.status, 200);
    assert.ok(r1.body.conversationId);
    assert.match(r1.body.reply, /Creta/i);
    const convId = r1.body.conversationId as string;

    // 2. "Isko 45000 kar do." resolves "isko" to Creta
    const r2 = await api.post('/v1/staff/assistant', { message: 'Isko 45000 kar do.', conversationId: convId }, { token: adminA.token });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.intent, 'PROPOSAL', JSON.stringify(r2.body));
    assert.match(r2.body.reply, /Creta/i);
    assert.match(r2.body.reply, /45,000/);

    // 3. "Haan." cannot bypass UI tap for HIGH risk odometer update; Confirm tap applies and verifies in real DB
    const r3Voice = await api.post('/v1/staff/assistant', { message: 'Haan.', conversationId: convId }, { token: adminA.token });
    assert.equal(r3Voice.body.intent, 'PROPOSAL', JSON.stringify(r3Voice.body));
    const r3 = await api.post(`/v1/staff/assistant/proposals/${r2.body.proposal.id}/confirm`, { language: 'hinglish', approvalChannel: 'ui_tap' }, { token: adminA.token });
    assert.equal(r3.body.intent, 'EXECUTED', JSON.stringify(r3.body));
    assert.equal(r3.body.verified, true);
    const dbOdo = (await h.db.pool.query(`SELECT odometer_km FROM vehicle_units WHERE vehicle_id = 'creta-01'`)).rows[0].odometer_km;
    assert.equal(dbOdo, 45000);

    // 4. "Ab iska service status batao." resolves "iska" to Creta and saves last_service_car memory
    const r4 = await api.post('/v1/staff/assistant', { message: 'Ab iska service status batao.', conversationId: convId }, { token: adminA.token });
    assert.equal(r4.status, 200);
    assert.match(r4.body.reply, /Creta/i);
    assert.match(r4.body.reply, /45,000/);
  });

  test('ACCEPTANCE TEST 2: Swift rent 2000 -> Nahi 2200 -> Weekend ka 2500 -> Ab batao dono kya set hua', async () => {
    await resetProposals();
    const r1 = await api.post('/v1/staff/assistant', { message: 'Swift ka rent 2000 karo.' }, { token: adminA.token });
    assert.equal(r1.body.intent, 'PROPOSAL', JSON.stringify(r1.body));
    const convId = r1.body.conversationId as string;

    const r2 = await api.post('/v1/staff/assistant', { message: 'Nahi 2200.', conversationId: convId }, { token: adminA.token });
    assert.equal(r2.body.intent, 'PROPOSAL', JSON.stringify(r2.body));
    assert.match(r2.body.reply, /2,200/);

    const r3 = await api.post('/v1/staff/assistant', { message: 'Weekend ka 2500.', conversationId: convId }, { token: adminA.token });
    assert.equal(r3.body.intent, 'PROPOSAL', JSON.stringify(r3.body));
    assert.match(r3.body.reply, /2,200/);
    assert.match(r3.body.reply, /2,500/);

    const r4 = await api.post('/v1/staff/assistant', { message: 'Ab batao dono kya set hua.', conversationId: convId }, { token: adminA.token });
    assert.equal(r4.status, 200);
    assert.match(r4.body.reply, /2,200/);
    assert.match(r4.body.reply, /2,500/);

    // Voice "Haan." cannot bypass UI tap on HIGH risk price update; Confirm tap applies BOTH
    const r5Voice = await api.post('/v1/staff/assistant', { message: 'Haan.', conversationId: convId }, { token: adminA.token });
    assert.equal(r5Voice.body.intent, 'PROPOSAL', JSON.stringify(r5Voice.body));
    const r5 = await api.post(`/v1/staff/assistant/proposals/${r3.body.proposal.id}/confirm`, { language: 'hinglish', approvalChannel: 'ui_tap' }, { token: adminA.token });
    assert.equal(r5.body.intent, 'EXECUTED', JSON.stringify(r5.body));
    const row = (await h.db.pool.query(`SELECT base_price_paise, weekend_price_paise FROM vehicles WHERE id = 'swift-01'`)).rows[0];
    assert.equal(row.base_price_paise, 220000);
    assert.equal(row.weekend_price_paise, 250000);
  });

  test('ACCEPTANCE TEST 3: Kal wali booking dikhao -> Us customer ka number batao -> Usi booking ki payment status check karo', async () => {
    await resetProposals();
    // Create a booking for tomorrow (IST) ("kal") with an offline payment
    const kal = new Date(Date.now() + 24 * 3_600_000).toISOString();
    const drop = new Date(Date.now() + 48 * 3_600_000).toISOString();
    const bk = await api.post(
      '/v1/staff/bookings',
      {
        vehicleId: 'baleno-01',
        pickupCity: 'BHILAI',
        pickupAt: kal,
        dropAt: drop,
        channel: 'WALK_IN',
        customer: { name: 'Ramesh Verma', phone: '+919827111222', email: 'rv@example.com', address: 'Civil Lines, Durg, CG', emergencyContact: '+919827111333' },
        offlinePayment: { method: 'CASH', reference: 'CASH-MEM-01' },
      },
      { token: adminA.token },
    );
    assert.equal(bk.status, 201, JSON.stringify(bk.body));

    const r1 = await api.post('/v1/staff/assistant', { message: 'Kal wali booking dikhao.' }, { token: adminA.token });
    assert.equal(r1.status, 200);
    assert.match(r1.body.reply, /Ramesh Verma/);
    const convId = r1.body.conversationId as string;

    const r2 = await api.post('/v1/staff/assistant', { message: 'Us customer ka number batao.', conversationId: convId }, { token: adminA.token });
    assert.equal(r2.status, 200);
    assert.match(r2.body.reply, /9827111222/);

    const r3 = await api.post('/v1/staff/assistant', { message: 'Usi booking ki payment status check karo.', conversationId: convId }, { token: adminA.token });
    assert.equal(r3.status, 200);
    assert.match(r3.body.reply, /Paid/i);
  });

  test('ACCEPTANCE TEST 4: New chat remembers last discussed service car and verifies live DB record', async () => {
    await resetProposals();
    // Omit conversationId (simulates app restart + brand-new chat)
    const r = await api.post('/v1/staff/assistant', { message: 'Hum last time kis car ki servicing discuss kar rahe the?' }, { token: adminA.token });
    assert.equal(r.status, 200);
    assert.match(r.body.reply, /Creta/i);
    assert.match(r.body.reply, /45,000/);
    assert.match(r.body.reply, /live DB/i);
  });

  test('memory isolation & preferences CRUD: Admin B cannot access Admin A memories or conversations', async () => {
    const convA = await api.get('/v1/staff/assistant/conversations', { token: adminA.token });
    assert.equal(convA.status, 200);
    assert.ok(convA.body.items.length >= 1);
    const idA = convA.body.items[0].id as string;

    const memA = await api.get('/v1/staff/assistant/memories', { token: adminA.token });
    assert.ok(memA.body.items.length >= 1);
    const memIdA = memA.body.items[0].id as string;

    // Admin B sees NONE of Admin A's data and cannot delete it
    const convB = await api.get('/v1/staff/assistant/conversations', { token: adminB.token });
    assert.ok(!convB.body.items.some((x: any) => x.id === idA));
    const delConvB = await api.del(`/v1/staff/assistant/conversations/${idA}`, undefined, { token: adminB.token });
    assert.equal(delConvB.status, 404);
    const delMemB = await api.del(`/v1/staff/assistant/memories/${memIdA}`, undefined, { token: adminB.token });
    assert.equal(delMemB.status, 404);

    // Preferences update & read back
    const pref = await api.patch('/v1/staff/assistant/preferences', { preferredLanguage: 'hinglish', responseStyle: 'concise', vehicleNicknames: { 'creta-01': 'Boss Creta' } }, { token: adminA.token });
    assert.equal(pref.status, 200);
    assert.equal(pref.body.preferredLanguage, 'hinglish');
    assert.equal(pref.body.vehicleNicknames['creta-01'], 'Boss Creta');

    // Admin A can delete their own memory
    const delMemA = await api.del(`/v1/staff/assistant/memories/${memIdA}`, undefined, { token: adminA.token });
    assert.equal(delMemA.status, 204);
  });
});
