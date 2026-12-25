/**
 * The Paradise Assistant on Claude (D-039), against a scripted stand-in for the Claude API: the request is what the
 * Anthropic SDK sends (model, tools, cache, fallbacks), tools read the real database, propose_changes validates and
 * stores a proposal that nothing applies until the admin confirms, and the rule-based assistant answers if Claude fails.
 */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { fake, lastToolResults, startFakeAnthropic, text, toolUse } from './fake-anthropic.ts';
import type { Harness } from './helpers.ts';

let h: Harness;
let ai: { base: string; server: Server };
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let admin: { token: string; userId: string };

before(async () => {
  ai = await startFakeAnthropic();
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'sk-ant-test-key', ANTHROPIC_BASE_URL: ai.base });
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h);
});
after(async () => {
  await h.close();
  ai.server.close();
});
beforeEach(() => fake.reset());

type Fleet = { models: { vehicleId: string; name: string; pricePerDay: number; deposit: number }[]; cars: { unitId: string; vehicleId: string; name: string; registration: string | null }[]; branches: { code: string }[] };
const fleetFrom = (body: Record<string, any>): Fleet => JSON.parse(lastToolResults(body)[0]!.content);
const ask = (message: string, token = admin.token, extra: Record<string, unknown> = {}) => api.post('/v1/staff/assistant', { message, ...extra }, { token });

describe('Paradise Assistant on Claude', () => {
  test('a spoken change becomes a proposal with exact before → after; nothing changes until Confirm', async () => {
    let model: Fleet['models'][number] | undefined;
    fake.turns.push(
      () => ({ content: [toolUse('get_fleet', {})] }),
      (body) => {
        model = fleetFrom(body).models.find((m) => /swift/i.test(m.name))!;
        return { content: [toolUse('propose_changes', { changes: [{ kind: 'SET_PRICE', vehicleId: model.vehicleId, newPriceRupees: model.pricePerDay - 200 }, { kind: 'SET_DEPOSIT', vehicleId: model.vehicleId, newDepositRupees: 3000 }] })] };
      },
      (body) => {
        const r = lastToolResults(body)[0]!;
        assert.ok(!r.is_error, r.content);
        assert.match(r.content, /Nothing has changed yet/);
        return { content: [text('Swift ka price ₹200 kam aur deposit ₹3,000 ho jayega. Confirm karein?')] };
      },
    );
    const r = await ask('Swift ka price 200 kam karo aur deposit 3000 kar do');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.intent, 'PROPOSAL');
    assert.equal(r.body.language, 'hinglish');
    assert.match(r.body.reply, /Confirm karein/);
    assert.equal(r.body.proposal.actions.length, 2);
    assert.equal(r.body.proposal.actions[0].after, `₹${(model!.pricePerDay - 200).toLocaleString('en-IN')}`);

    // What the SDK sent: our model, effort, cached system prompt, fallbacks, and the five tools.
    const sent = fake.requests[0]!;
    assert.equal(sent.body.model, 'claude-opus-5-5');
    assert.equal(sent.body.output_config.effort, 'medium');
    assert.equal(sent.body.fallbacks, 'default');
    assert.match(String(sent.headers['anthropic-beta']), /server-side-fallback-2026-07-01/);
    assert.equal(sent.body.thinking, undefined, 'thinking is left to the model default (adaptive)');
    assert.equal(sent.body.system[0].cache_control.type, 'ephemeral');
    assert.deepEqual(
      sent.body.tools.map((t: { name: string }) => t.name),
      [
        'get_fleet',
        'get_car_history',
        'get_business_report',
        'get_bookings',
        'propose_changes',
        'get_vehicle_field_registry',
        'search_vehicles',
        'get_vehicle_details',
        'get_vehicle_history',
        'get_vehicle_service_history',
        'get_vehicle_booking_history',
        'get_vehicle_expiry_alerts',
        'get_pricing_events',
        'check_availability',
        'search_customers',
        'get_live_tracking',
        'list_refund_requests',
        'list_branches',
        'get_app_capabilities',
        'get_system_settings',
        'propose_app_change_request',
      ],
    );
    // The key from ANTHROPIC_API_KEY (this SDK version sends it as a Bearer token).
    assert.ok(sent.headers['x-api-key'] === 'sk-ant-test-key' || sent.headers.authorization === 'Bearer sk-ant-test-key');
    assert.match(sent.body.messages.at(-1).content, /^\[Today is .+ \(IST\)\.[\s\S]*\]\n\nSwift ka price/);

    const price = async () => (await h.db.pool.query(`SELECT base_price_paise, security_deposit_paise FROM vehicles WHERE id = $1`, [model!.vehicleId])).rows[0];
    assert.equal((await price()).base_price_paise, model!.pricePerDay * 100, 'nothing changed before confirming');
    const ok = await api.post(`/v1/staff/assistant/proposals/${r.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
    assert.equal(ok.body.intent, 'EXECUTED', JSON.stringify(ok.body));
    assert.deepEqual(await price(), { base_price_paise: (model!.pricePerDay - 200) * 100, security_deposit_paise: 300000 });
    const audited = await h.db.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND after->>'via' = 'assistant'`, [model!.vehicleId]);
    assert.equal(audited.rows[0].n, 2);
  });

  test('inventory: a new car model, another car of a model and model details, applied together on confirm', async () => {
    let creta: Fleet['models'][number] | undefined;
    fake.turns.push(
      () => ({ content: [toolUse('get_fleet', {})] }),
      (body) => {
        const f = fleetFrom(body);
        creta = f.models.find((m) => /creta/i.test(m.name))!;
        return {
          content: [
            toolUse('propose_changes', {
              changes: [
                { kind: 'ADD_VEHICLE', name: 'Kia Seltos (Automatic) Diesel', brand: 'Kia', category: 'SUV', fuel: 'Diesel', transmission: 'Automatic', seats: 5, newPriceRupees: 3800, newDepositRupees: 5000, features: ['Sunroof', 'Cruise control'], registration: 'cg 07 zz 4321', homeBranch: 'BHILAI' },
                { kind: 'ADD_UNIT', vehicleId: creta.vehicleId, registration: 'CG07ZZ9876', colour: 'White' },
                { kind: 'UPDATE_VEHICLE', vehicleId: creta.vehicleId, seats: 5, featured: true, minPriceRupees: 1000, maxPriceRupees: 9000 },
              ],
            }),
          ],
        };
      },
      (body) => {
        assert.ok(!lastToolResults(body)[0]!.is_error, lastToolResults(body)[0]!.content);
        return { content: [text('Seltos add hogi, ek aur Creta aur Creta ki details update. Confirm?')] };
      },
    );
    const r = await ask('Naya Kia Seltos diesel automatic add karo 3800 roz, 5000 deposit, number CG 07 ZZ 4321. Ek aur white Creta CG07ZZ9876 bhi add karo aur Creta ko featured kar do');
    assert.equal(r.body.intent, 'PROPOSAL', JSON.stringify(r.body));
    assert.deepEqual(r.body.proposal.actions.map((a: { kind: string }) => a.kind), ['ADD_VEHICLE', 'ADD_UNIT', 'UPDATE_VEHICLE']);
    assert.match(r.body.proposal.actions[0].after, /Kia · SUV · Diesel Automatic · 5 seats · ₹3,800\/day · deposit ₹5,000 · first car CG 07 ZZ 4321/);
    assert.equal((await h.db.pool.query(`SELECT count(*)::int AS n FROM vehicles WHERE name LIKE 'Kia Seltos%'`)).rows[0].n, 0);
    const ok = await api.post(`/v1/staff/assistant/proposals/${r.body.proposal.id}/confirm`, {}, { token: admin.token });
    assert.equal(ok.body.intent, 'EXECUTED', JSON.stringify(ok.body));
    const seltos = (await h.db.pool.query(`SELECT v.id, v.base_price_paise, v.is_active, u.registration_number, u.home_city FROM vehicles v JOIN vehicle_units u ON u.vehicle_id = v.id WHERE v.name LIKE 'Kia Seltos%'`)).rows[0];
    assert.deepEqual({ ...seltos, id: undefined }, { id: undefined, base_price_paise: 380000, is_active: true, registration_number: 'CG 07 ZZ 4321', home_city: 'BHILAI' });
    assert.equal((await h.db.pool.query(`SELECT color FROM vehicle_units WHERE registration_number = 'CG07ZZ9876'`)).rows[0].color, 'White');
    assert.equal((await h.db.pool.query(`SELECT is_featured FROM vehicles WHERE id = $1`, [creta!.vehicleId])).rows[0].is_featured, true);
  });

  test('wrong changes are refused with reasons Claude can act on; nothing is proposed', async () => {
    let seen = '';
    fake.turns.push(
      () => ({ content: [toolUse('get_fleet', {})] }),
      (body) => {
        const m = fleetFrom(body).models[0]!;
        return {
          content: [
            toolUse('propose_changes', {
              changes: [
                { kind: 'SET_PRICE', vehicleId: m.vehicleId, newPriceRupees: 50 },
                { kind: 'SET_STATUS', unitId: '00000000-0000-0000-0000-000000000000', status: 'RETIRED' },
                { kind: 'SET_REGISTRATION', unitId: fleetFrom(body).cars[0]!.unitId, registration: 'hello' },
                { kind: 'ADD_VEHICLE', name: 'Mystery' },
              ],
            }),
          ],
        };
      },
      (body) => {
        const r = lastToolResults(body)[0]!;
        seen = r.content;
        assert.equal(r.is_error, true);
        return { content: [text('Price ₹100 se kam nahi ho sakta. Kaunsi car inactive karni hai?')] };
      },
    );
    const r = await ask('price 50 kar do aur gaadi band karo');
    assert.equal(r.body.intent, 'ANSWER');
    assert.equal(r.body.proposal, undefined);
    assert.match(seen, /between ₹100 and ₹1,00,000/);
    assert.match(seen, /is not a car in the fleet/);
    assert.match(seen, /is not a registration number/);
    assert.match(seen, /to add a car model I need brand, category/);
    assert.equal((await h.db.pool.query(`SELECT count(*)::int AS n FROM assistant_proposals WHERE user_id = $1 AND decided_at IS NULL`, [admin.userId])).rows[0].n, 0);
  });

  test('permissions still apply: no vehicles permission → no proposal; no reports permission → no money', async () => {
    const staff = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
    const errors: string[] = [];
    fake.turns.push(
      () => ({ content: [toolUse('get_business_report', { from: '2026-01-01', to: '2026-01-31', unitId: null }), toolUse('propose_changes', { changes: [{ kind: 'SET_STATUS', unitId: 'x', status: 'RETIRED' }] })] }),
      (body) => {
        errors.push(...lastToolResults(body).map((x) => `${x.is_error}:${x.content}`));
        return { content: [text('Iske liye admin se permission lijiye.')] };
      },
    );
    const r = await ask('January ka revenue batao aur Swift band karo', staff.token);
    assert.equal(r.body.intent, 'ANSWER');
    assert.equal(errors.length, 2, 'both calls answered in one message');
    assert.match(errors[0]!, /^true:.*reports permission/);
    assert.match(errors[1]!, /^true:.*vehicles permission/);
  });

  test('the chat history is sent, so follow-ups work; the car being viewed is named', async () => {
    const unit = (await h.db.pool.query(`SELECT u.id FROM vehicle_units u LIMIT 1`)).rows[0].id;
    fake.turns.push(() => ({ content: [text('Uski service 12 Dec ko due hai.')] }));
    const r = await ask('aur uski service kab hai?', admin.token, { unitId: unit, history: [{ role: 'assistant', text: 'Hello' }, { role: 'user', text: 'Thar ka price batao' }, { role: 'assistant', text: 'Thar ₹4,500 roz.' }] });
    assert.equal(r.body.intent, 'ANSWER');
    const msgs = fake.requests[0]!.body.messages;
    assert.deepEqual(msgs.slice(0, 2), [{ role: 'user', content: 'Thar ka price batao' }, { role: 'assistant', content: 'Thar ₹4,500 roz.' }], 'history starts with the user');
    assert.match(msgs[2].content, new RegExp(`unitId ${unit}`));
  });

  test('if Claude fails, the built-in assistant still answers', async () => {
    fake.turns.push(() => ({ status: 401, error: 'invalid x-api-key' }));
    const r = await ask('How many cars are available right now?');
    assert.equal(r.status, 200);
    assert.equal(r.body.intent, 'AVAILABLE_CARS', 'the rule-based answer');
    fake.turns.push(() => ({ content: [], stop_reason: 'refusal' }));
    const r2 = await ask('fleet status');
    assert.equal(r2.body.intent, 'FLEET_STATUS');
  });

  test('a "haan" does not bypass UI tap on CRITICAL deposit changes; Confirm applies without asking Claude', async () => {
    let id = '';
    fake.turns.push(
      () => ({ content: [toolUse('get_fleet', {})] }),
      (body) => {
        const m = fleetFrom(body).models.find((x) => /dzire/i.test(x.name))!;
        id = m.vehicleId;
        return { content: [toolUse('propose_changes', { changes: [{ kind: 'SET_DEPOSIT', vehicleId: m.vehicleId, newDepositRupees: 4321 }] })] };
      },
      () => ({ content: [text('Deposit ₹4,321 ho jayega. Confirm?')] }),
    );
    const r = await ask('Dzire ka deposit 4321 kar do');
    assert.equal(r.body.intent, 'PROPOSAL');
    const before = fake.requests.length;
    const yes = await ask('haan');
    assert.equal(yes.body.intent, 'PROPOSAL');
    assert.match(yes.body.reply, /Confirm button/i);
    assert.equal(fake.requests.length, before, 'no Claude call for a plain yes');
    const tap = await api.post(`/v1/staff/assistant/proposals/${r.body.proposal.id}/confirm`, { language: 'hinglish', approvalChannel: 'ui_tap' }, { token: admin.token });
    assert.equal(tap.body.intent, 'EXECUTED');
    assert.equal((await h.db.pool.query(`SELECT security_deposit_paise FROM vehicles WHERE id = $1`, [id])).rows[0].security_deposit_paise, 432100);
  });
});
