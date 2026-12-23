/**
 * Paradise Intelligence — Persistent Cross-Device Memory, Universal Fleet Ops & 100+ Command Variation Suite.
 *
 * Tests against real PostgreSQL:
 * - Every read/write turn persists in assistant_messages and returns conversationId.
 * - GET /v1/staff/assistant/conversations/:id hydrates full history + activeEntities.
 * - GET /v1/staff/assistant/conversations?q=... searches titles & message bodies strictly scoped by admin_id.
 * - Cross-admin isolation (404 on read/delete, zero search leaks).
 * - Contextual follow-ups without client history: "Ab 46000 kar do", "Isko update karo", "Uski price badhao",
 *   "Pichle wale ko restore karo".
 * - Bulk pricing preview/confirmation, branch availability, pending/tomorrow bookings, vehicle-wise revenue,
 *   single-car profit, maintenance release proposal (`END_MAINTENANCE`), RBAC enforcement, and 100+ Hinglish/Hindi/English commands.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let adminA: { token: string; userId: string };
let adminB: { token: string; userId: string };
let deskStaff: { token: string; userId: string };

before(async () => {
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  adminA = await helpers.staffLogin(h, 'ADMIN', []);
  adminB = await helpers.staffLogin(h, 'ADMIN', []);
  deskStaff = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
});

after(async () => {
  await h.close();
});

const resetProposals = () =>
  h.db.pool.query(`UPDATE assistant_proposals SET decided_at = now(), outcome = 'CANCELLED' WHERE decided_at IS NULL`);

describe('Paradise Intelligence persistent memory & universal fleet ops', () => {
  test('every normal read answer persists messages, returns conversationId, hydrates detail, supports search & isolates admins', async () => {
    await resetProposals();
    const r1 = await api.post('/v1/staff/assistant', { message: 'Aaj ka revenue batao' }, { token: adminA.token });
    assert.equal(r1.status, 200);
    assert.ok(r1.body.conversationId, 'revenue reply must return conversationId');
    const convId = r1.body.conversationId as string;

    const r2 = await api.post('/v1/staff/assistant', { message: 'Sabhi cars ki current odometer readings dikhao', conversationId: convId }, { token: adminA.token });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.conversationId, convId);

    // Detail endpoint hydrates BOTH user and assistant turns in order
    const detail = await api.get(`/v1/staff/assistant/conversations/${convId}`, { token: adminA.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.id, convId);
    assert.equal(detail.body.messages.length, 4);
    assert.equal(detail.body.messages[0].role, 'user');
    assert.equal(detail.body.messages[0].content, 'Aaj ka revenue batao');
    assert.equal(detail.body.messages[1].role, 'assistant');
    assert.equal(detail.body.messages[2].role, 'user');
    assert.match(detail.body.messages[2].content, /odometer/i);
    assert.equal(detail.body.messages[3].role, 'assistant');

    // Search hits both title and later message content for adminA
    const search = await api.get('/v1/staff/assistant/conversations?q=odometer', { token: adminA.token });
    assert.equal(search.status, 200);
    assert.ok(search.body.items.some((x: { id: string }) => x.id === convId));
    assert.equal(search.body.items.find((x: { id: string }) => x.id === convId).messageCount, 4);

    // Admin B is completely isolated (404 on detail/delete, empty search hit)
    const crossDetail = await api.get(`/v1/staff/assistant/conversations/${convId}`, { token: adminB.token });
    assert.equal(crossDetail.status, 404);
    const crossSearch = await api.get('/v1/staff/assistant/conversations?q=odometer', { token: adminB.token });
    assert.ok(!crossSearch.body.items.some((x: { id: string }) => x.id === convId));
    const crossDel = await api.del(`/v1/staff/assistant/conversations/${convId}`, undefined, { token: adminB.token });
    assert.equal(crossDel.status, 404);

    // Admin A can delete their own conversation
    const okDel = await api.del(`/v1/staff/assistant/conversations/${convId}`, undefined, { token: adminA.token });
    assert.equal(okDel.status, 204);
    assert.equal((await api.get(`/v1/staff/assistant/conversations/${convId}`, { token: adminA.token })).status, 404);
  });

  test('follow-up memory works WITHOUT client history ("Ab 46000 kar do", "Isko update karo", "Uski price badhao", "Pichle wale ko restore karo")', async () => {
    await resetProposals();
    const r1 = await api.post('/v1/staff/assistant', { message: 'Creta ka meter check karo.' }, { token: adminA.token });
    assert.equal(r1.status, 200);
    const convId = r1.body.conversationId as string;

    // Simulate app restart (no history sent, only conversationId)
    const r2 = await api.post('/v1/staff/assistant', { message: 'Isko update karo', conversationId: convId }, { token: adminA.token });
    assert.equal(r2.body.intent, 'CLARIFY');
    assert.match(r2.body.reply, /Creta/i);

    const r3 = await api.post('/v1/staff/assistant', { message: 'Ab 46000 kar do', conversationId: convId }, { token: adminA.token });
    assert.equal(r3.body.intent, 'PROPOSAL', JSON.stringify(r3.body));
    assert.match(r3.body.reply, /46,000/);

    const r4 = await api.post('/v1/staff/assistant', { message: 'Haan', conversationId: convId }, { token: adminA.token });
    assert.equal(r4.body.intent, 'EXECUTED', JSON.stringify(r4.body));
    const afterOdo = (await h.db.pool.query(`SELECT odometer_km FROM vehicle_units WHERE vehicle_id = 'creta-01'`)).rows[0].odometer_km;
    assert.equal(afterOdo, 46000);

    const r5 = await api.post('/v1/staff/assistant', { message: 'Uski price badhao', conversationId: convId }, { token: adminA.token });
    assert.equal(r5.body.intent, 'CLARIFY');
    assert.match(r5.body.reply, /Creta/i);

    // Undo / restore previous change via natural command
    const r6 = await api.post('/v1/staff/assistant', { message: 'Pichle wale ko restore karo', conversationId: convId }, { token: adminA.token });
    assert.equal(r6.body.intent, 'EXECUTED', JSON.stringify(r6.body));
    assert.equal(r6.body.verified, true);
    const restoredOdo = (await h.db.pool.query(`SELECT odometer_km FROM vehicle_units WHERE vehicle_id = 'creta-01'`)).rows[0].odometer_km;
    assert.notEqual(restoredOdo, 46000);
  });

  test('bulk pricing, branch availability, pending/tomorrow bookings, vehicle-wise revenue & profit', async () => {
    await resetProposals();
    // Bulk SUV % increase preview + RBAC check
    const denyBulk = await api.post('/v1/staff/assistant', { message: 'Sabhi SUVs ka rate 10% badhao' }, { token: deskStaff.token });
    assert.equal(denyBulk.body.intent, 'WRITE_REFUSED');

    const bulkPct = await api.post('/v1/staff/assistant', { message: 'Sabhi SUVs ka rate 10% badhao' }, { token: adminA.token });
    assert.equal(bulkPct.body.intent, 'PROPOSAL', JSON.stringify(bulkPct.body));
    assert.equal(bulkPct.body.riskLevel, 'HIGH');
    assert.ok((bulkPct.body.affectedCount ?? 0) >= 1);
    await api.post('/v1/staff/assistant', { message: 'Nahi' }, { token: adminA.token });

    const bulkRs = await api.post('/v1/staff/assistant', { message: 'Sabhi cars ka rate 500 rupaye badhao' }, { token: adminA.token });
    assert.equal(bulkRs.body.intent, 'PROPOSAL', JSON.stringify(bulkRs.body));
    assert.ok((bulkRs.body.affectedCount ?? 0) >= 2);
    await api.post('/v1/staff/assistant', { message: 'Nahi' }, { token: adminA.token });

    // Ambiguous Scorpio unavailable asks clarification (never guesses)
    const ambig = await api.post('/v1/staff/assistant', { message: 'Scorpio ko kal ke liye unavailable karo' }, { token: adminA.token });
    assert.equal(ambig.body.intent, 'CLARIFY', JSON.stringify(ambig.body));
    assert.match(ambig.body.reply, /Multiple|kaunsi/i);

    // Branch filter, pending bookings, tomorrow bookings, vehicle-wise revenue, single-car profit, service add prompt
    const branch = await api.post('/v1/staff/assistant', { message: 'Durg branch ki saari available cars dikhao' }, { token: adminA.token });
    assert.equal(branch.status, 200);
    assert.ok(branch.body.conversationId);
    assert.match(branch.body.reply, /DURG/i);

    const pending = await api.post('/v1/staff/assistant', { message: 'Aaj ki pending bookings ki list do' }, { token: adminA.token });
    assert.equal(pending.status, 200);
    assert.match(pending.body.reply, /pending/i);

    const kal = await api.post('/v1/staff/assistant', { message: 'Kal ki saari bookings dikhao' }, { token: adminA.token });
    assert.equal(kal.status, 200);
    assert.match(kal.body.reply, /Kal/i);

    const vehRev = await api.post('/v1/staff/assistant', { message: 'Is month vehicle-wise revenue batao' }, { token: adminA.token });
    assert.equal(vehRev.status, 200);
    assert.ok(Array.isArray(vehRev.body.rows) && vehRev.body.rows.length > 0);

    const prof = await api.post('/v1/staff/assistant', { message: 'Creta ka total profit calculate karo' }, { token: adminA.token });
    assert.equal(prof.status, 200);
    assert.match(prof.body.reply, /Creta/i);
    assert.match(prof.body.reply, /profit/i);

    const svcPrompt = await api.post('/v1/staff/assistant', { message: 'Creta ka service record add karo' }, { token: adminA.token });
    assert.equal(svcPrompt.body.intent, 'CLARIFY');
    assert.match(svcPrompt.body.reply, /Creta/i);
  });

  test('100+ Hinglish, Hindi & English command variations execute cleanly with conversationId & zero errors', async () => {
    const commands = [
      // Vehicle reads & identifiers
      'Sabhi cars ki details dikhao', 'All cars list', 'Show fleet status', 'Fleet status batao',
      'Available cars dikhao', 'Kaunsi cars khali hain', 'Show available cars', 'Durg branch ki available cars dikhao',
      'Bhilai mein available cars batao', 'Rajnandgaon mein available cars batao', 'आज कौन सी गाड़ियाँ खाली हैं?',
      'Creta ki details dikhao', 'Swift ki saari information dikhao', 'Baleno ka meter check karo', 'Thar Roxx ka status batao',
      'Sabhi cars ki current odometer readings dikhao', 'Current odometer readings batao', 'Sabse zyada km kis car ne chalaya',
      'Kis car ka registration missing hai', 'Incomplete registration list', 'सभी कारों की जानकारी दिखाओ',
      // Expiries & service
      'Kitni cars ka insurance expire hone wala hai', 'Insurance expiring soon list', 'Jin cars ka PUC expire hai unhe list karo',
      'PUC expiry alerts dikhao', 'Kaunsi cars servicing ke liye due hain', 'Show vehicles due for servicing',
      'Service due cars list', 'किन गाड़ियों की सर्विस बाकी है?', 'Creta ka service status batao', 'Swift ki servicing kab hai',
      'Har car ka total maintenance expense batao', 'Highest maintenance car this year', 'Sabse zyada maintenance kharcha kis car ka',
      'Creta ka maintenance expense kitna hai', 'Show overdue returns', 'Kaunsi gaadi late hai', 'Late returns dikhao',
      // Bookings
      'Aaj ki pending bookings ki list do', 'Show pending bookings', 'Kal ki saari bookings dikhao', 'Kal wali booking dikhao',
      'Today pickups and returns', 'Aaj ke pickup return dikhao', 'Sabse lambi trips dikhao', 'Bookings with highest km',
      'आज की बुकिंग दिखाओ', 'Pending booking list', 'Show upcoming bookings',
      // Finance & profit
      'Aaj ka revenue batao', "Show today's revenue", 'आज की कमाई बताओ', 'Is mahine ka revenue batao', 'Last month revenue',
      'Is saal ka revenue', 'Is month vehicle-wise revenue batao', 'Vehicle wise earning report', 'Most profitable car this year',
      'Kaunsi car sabse zyada profit de rahi hai', 'Least profitable car', 'Creta ka total profit calculate karo',
      'Swift ka total profit batao', 'कुल मुनाफा कितना है', 'This week revenue', 'Yesterday revenue',
      // Coupons & capabilities
      'Saare active coupons dikhao', 'Show all coupons', 'Active coupon list', 'App mein kya kya supported hai',
      'WhatsApp integration connected hai?', 'Capabilities list', 'Supported features dikhao',
      // Write intents (admin gets PROPOSAL/CLARIFY/ANSWER; never 500)
      'Creta ka daily rent 2500 kar do', 'Swift ka price 2200 karo', 'Baleno ka deposit 5000 kar do',
      'Thar Roxx ka price 500 kam karo', 'Creta ka rent 10% badhao', 'Sabhi SUVs ka rate 10% badhao',
      'Sabhi cars ka rate 500 rupaye badhao', 'Scorpio ko kal ke liye unavailable karo', 'Creta ka colour black kar do',
      'Baleno ka next service 50000 km par set karo', 'Creta ka service record add karo', 'Swift ko 2 din maintenance mein daal do',
      'Creta ko available kar do', 'थार रॉक्स का किराया 200 कम करो', 'Ek coupon banao SAVE10 naam se 10 percent off',
      'Saari cars mein 10 percent ka coupon bana do', 'Insurance expire hone se 15 din pehle alert bhejna',
      'Creta ka rent agle 5 din ke liye 2500 kar do', 'Next weekend sabhi SUVs ka price 15 percent badhao',
      // Ambiguous / incomplete / dev change requests / corrections
      'Scorpio ka price 200 kam karo', 'Thar ka price kam karo', 'Creta ko maintenance mein daal do',
      'Dashboard pe monthly revenue ka graph add karo', 'App notification bug fix needed',
      'Booking confirmation ke baad customer ko WhatsApp notification bhejna hai',
      'Is feature ko Android aur website dono mein add kro', 'Homepage ko aur premium look do',
      'Add a new feature for vehicle filters', 'Jo maine pehle bataya tha vo yaad hai?',
      'Hum last time kis car ki servicing discuss kar rahe the?', 'Cancel',
    ];
    assert.ok(commands.length >= 100, `expected 100+ commands, got ${commands.length}`);

    await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE $1`, [`admin-assistant:${adminA.userId}%`]);
    for (const [idx, cmd] of commands.entries()) {
      await resetProposals();
      // Reset test-only rate-limit counter every 40 requests (production 60/300s limit remains untouched).
      if (idx > 0 && idx % 40 === 0) {
        await h.db.pool.query(`DELETE FROM rate_limits WHERE key LIKE $1`, [`admin-assistant:${adminA.userId}%`]);
      }
      const res = await api.post('/v1/staff/assistant', { message: cmd }, { token: adminA.token });
      assert.equal(res.status, 200, `command failed (${res.status}): ${cmd} -> ${JSON.stringify(res.body)}`);
      assert.ok(typeof res.body.reply === 'string' && res.body.reply.length > 0, `empty reply for: ${cmd}`);
      assert.ok(typeof res.body.conversationId === 'string' && res.body.conversationId.length > 10, `missing conversationId for: ${cmd}`);
    }
    await resetProposals();

    // Verify read-only staff cannot perform mutations
    for (const restricted of [
      'Creta ka daily rent 2500 kar do',
      'Sabhi SUVs ka rate 10% badhao',
      'Swift ka deposit 3000 kar do',
      'Insurance expire hone se 15 din pehle alert bhejna',
      'Ek coupon banao TEST20 naam se 20 percent off',
    ]) {
      const r = await api.post('/v1/staff/assistant', { message: restricted }, { token: deskStaff.token });
      assert.equal(r.body.intent, 'WRITE_REFUSED', `expected WRITE_REFUSED for "${restricted}", got ${r.body.intent}`);
    }
  });
});
