/**
 * Universal Vehicle Profile & Fleet Data Management tests:
 * - dynamic field registry & RBAC
 * - all field groups, validation, duplicates, Indian reg / VIN / chassis / dates
 * - odometer decrease protection & authorized admin correction + immutable audit trail
 * - optimistic concurrency protection (VERSION_CONFLICT)
 * - historical booking price & odometer protection
 * - undo workflow (never deletes history)
 * - universal search & multi-match disambiguation
 * - natural language updates & fleet-wide queries (English / Hindi / Hinglish)
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Harness } from './helpers.ts';

let h: Harness;
let helpers: typeof import('./helpers.ts');
let api: ReturnType<typeof import('./helpers.ts').client>;
let admin: { token: string; userId: string };
let staffNoMoney: { token: string; userId: string };
let staffReadOnly: { token: string; userId: string };
let customer: { token: string; userId: string };

before(async () => {
  helpers = await import('./helpers.ts');
  h = await helpers.startHarness();
  api = helpers.client(h.base);
  admin = await helpers.staffLogin(h, 'ADMIN', []);
  staffNoMoney = await helpers.staffLogin(h, 'STAFF', ['bookings:review', 'vehicles:manage']);
  staffReadOnly = await helpers.staffLogin(h, 'STAFF', ['bookings:review']);
  const c = await helpers.otpLogin(h);
  customer = { token: c.token, userId: c.userId };
});

after(async () => {
  await h.close();
});

const getFleet = async () => {
  const r = await api.get('/v1/staff/fleet', { token: admin.token });
  assert.equal(r.status, 200);
  return r.body as Array<Record<string, any>>;
};

describe('Universal Vehicle Profile & Fleet Management', () => {
  test('field registry returns metadata without SQL column names', async () => {
    const r = await api.get('/v1/staff/vehicle-fields', { token: admin.token });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.body.fields) && r.body.fields.length >= 40);
    const reg = r.body.fields.find((f: any) => f.key === 'registrationNumber');
    assert.ok(reg);
    assert.equal(reg.column, undefined, 'SQL column must not be exposed');
    assert.ok(reg.aliases.includes('number plate'));
    assert.ok(reg.aliases.includes('gadi number'));
  });

  test('RBAC: customer and read-only staff cannot edit fields; staff without reports:view cannot edit commercial valuation', async () => {
    const fleet = await getFleet();
    const u = fleet[0]!;

    const cust = await api.patch(`/v1/staff/units/${u.unitId}/fields`, { updates: { color: 'Red' } }, { token: customer.token });
    assert.equal(cust.status, 403);

    const ro = await api.patch(`/v1/staff/units/${u.unitId}/fields`, { updates: { color: 'Red' } }, { token: staffReadOnly.token });
    assert.equal(ro.status, 403);

    const noMoney = await api.patch(
      `/v1/staff/units/${u.unitId}/fields`,
      { updates: { acquisitionCostPaise: 90000000 } },
      { token: staffNoMoney.token },
    );
    assert.equal(noMoney.status, 403);
  });

  test('updates all supported vehicle profile sections with verification and optimistic concurrency', async () => {
    const fleet = await getFleet();
    const swift = fleet.find((c) => /swift/i.test(c.name))!;
    const r = await api.patch(
      `/v1/staff/units/${swift.unitId}/fields`,
      {
        updates: {
          registrationNumber: 'cg08ab1234',
          fleetCode: 'pcr-sw-01',
          nickname: 'White Rocket',
          variant: 'VXI Plus',
          modelYear: 2024,
          manufacturingYear: 2024,
          registrationDate: '2024-03-15',
          color: 'Pearl White',
          chassisNumber: 'MA3EJKD1S00123456',
          engineNumber: 'K12MN1234567',
          vin: 'MA3EJKD1S00123456',
          rcStatus: 'ACTIVE',
          insuranceProvider: 'ICICI Lombard',
          insurancePolicyNumber: 'POL-2026-001',
          insuranceStartDate: '2026-01-01',
          insuranceExpiryDate: '2027-12-20',
          pucNumber: 'PUC-CG-9988',
          pucExpiryDate: '2027-06-30',
          fitnessExpiryDate: '2029-03-15',
          roadTaxValidUntil: '2030-03-15',
          permitValidUntil: '2028-03-15',
          weekendPricePaise: 260000,
          seasonalPricePaise: 300000,
          minRentalDays: 1,
          maxRentalDays: 30,
          acquisitionCostPaise: 85000000,
          estimatedValuePaise: 72000000,
          tyreCondition: 'Good (85%)',
          batteryCondition: 'Healthy',
          parkingLocation: 'Bhilai Bay A1',
          homeCity: 'BHILAI',
          notes: 'Clean showroom car',
        },
        reason: 'Initial complete profile',
        expectedVersion: swift.version,
        expectedVehicleVersion: swift.vehicleVersion,
        source: 'WEB_ADMIN',
      },
      { token: admin.token },
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.verified, true);
    assert.ok(r.body.operationId);
    assert.equal(r.body.unit.registrationNumber, 'CG 08 AB 1234');
    assert.equal(r.body.unit.fleetCode, 'PCR-SW-01');
    assert.equal(r.body.unit.vin, 'MA3EJKD1S00123456');
    assert.equal(r.body.unit.insuranceExpiryDate, '2027-12-20');
    assert.equal(r.body.unit.weekendPricePaise, 260000);
    assert.equal(r.body.unit.acquisitionCostPaise, 85000000);

    // Stale version conflict
    const stale = await api.patch(
      `/v1/staff/units/${swift.unitId}/fields`,
      { updates: { color: 'Silver' }, expectedVersion: swift.version },
      { token: admin.token },
    );
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'VERSION_CONFLICT');
  });

  test('validation & uniqueness: invalid reg, invalid VIN, invalid dates, unknown field, duplicates rejected', async () => {
    const fleet = await getFleet();
    const baleno = fleet.find((c) => /baleno/i.test(c.name))!;

    const badReg = await api.patch(`/v1/staff/units/${baleno.unitId}/fields`, { updates: { registrationNumber: 'NOT-A-PLATE' } }, { token: admin.token });
    assert.equal(badReg.status, 400);

    const badVin = await api.patch(`/v1/staff/units/${baleno.unitId}/fields`, { updates: { vin: 'IOQ12345678901234' } }, { token: admin.token });
    assert.equal(badVin.status, 400);

    const badField = await api.patch(`/v1/staff/units/${baleno.unitId}/fields`, { updates: { hackSqlCol: 'DROP TABLE' } }, { token: admin.token });
    assert.equal(badField.status, 400);

    const badPrice = await api.patch(`/v1/staff/units/${baleno.unitId}/fields`, { updates: { basePricePaise: -500 } }, { token: admin.token });
    assert.equal(badPrice.status, 400);

    const badDates = await api.patch(
      `/v1/staff/units/${baleno.unitId}/fields`,
      { updates: { insuranceStartDate: '2027-05-01', insuranceExpiryDate: '2026-01-01' } },
      { token: admin.token },
    );
    assert.equal(badDates.status, 400);

    const dupReg = await api.patch(`/v1/staff/units/${baleno.unitId}/fields`, { updates: { registrationNumber: 'CG 08 AB 1234' } }, { token: admin.token });
    assert.equal(dupReg.status, 409);
    assert.equal(dupReg.body.error.code, 'REGISTRATION_IN_USE');

    const dupVin = await api.patch(`/v1/staff/units/${baleno.unitId}/fields`, { updates: { vin: 'MA3EJKD1S00123456' } }, { token: admin.token });
    assert.equal(dupVin.status, 409);
    assert.equal(dupVin.body.error.code, 'VIN_IN_USE');

    // BH-series registration accepted
    const bhOk = await api.patch(`/v1/staff/units/${baleno.unitId}/fields`, { updates: { registrationNumber: '22BH1234AA' } }, { token: admin.token });
    assert.equal(bhOk.status, 200);
    assert.equal(bhOk.body.unit.registrationNumber, '22 BH 1234 AA');
  });

  test('odometer decrease protection, authorized correction, immutable history, and undo workflow', async () => {
    const fleet = await getFleet();
    const creta = fleet.find((c) => /creta/i.test(c.name))!;

    // Set initial odometer to 45200
    const up = await api.patch(`/v1/staff/units/${creta.unitId}/fields`, { updates: { odometerKm: 45200 } }, { token: admin.token });
    assert.equal(up.status, 200);
    assert.equal(up.body.unit.odometerKm, 45200);

    // Decreasing without correction flag is blocked
    const decBlocked = await api.patch(`/v1/staff/units/${creta.unitId}/fields`, { updates: { odometerKm: 42000 } }, { token: admin.token });
    assert.equal(decBlocked.status, 400);
    assert.equal(decBlocked.body.error.code, 'ODOMETER_DECREASE_BLOCKED');

    // Staff cannot lower odometer even with correction flag
    const staffDec = await api.patch(
      `/v1/staff/units/${creta.unitId}/fields`,
      { updates: { odometerKm: 42000 }, isCorrection: true, reason: 'Typo corrected by staff' },
      { token: staffNoMoney.token },
    );
    assert.equal(staffDec.status, 403);

    // Admin can lower with correction flag + reason (10+ chars)
    const adminCorr = await api.patch(
      `/v1/staff/units/${creta.unitId}/fields`,
      { updates: { odometerKm: 42000 }, isCorrection: true, reason: 'Instrument cluster replaced and calibrated' },
      { token: admin.token },
    );
    assert.equal(adminCorr.status, 200);
    assert.equal(adminCorr.body.unit.odometerKm, 42000);
    assert.equal(adminCorr.body.unit.previousOdometerKm, 45200);

    // History is immutable (DB trigger forbids update/delete)
    const hist = await api.get(`/v1/staff/units/${creta.unitId}/history`, { token: admin.token });
    assert.equal(hist.status, 200);
    assert.ok(hist.body.items.length >= 2);
    const corrRow = hist.body.items.find((x: any) => x.fieldKey === 'odometerKm' && x.source === 'CORRECTION');
    assert.ok(corrRow);
    await assert.rejects(() => h.db.pool.query(`DELETE FROM vehicle_field_changes WHERE id = $1`, [corrRow.id]));

    // Undo inserts a brand-new UNDO record (original stays intact)
    const undone = await api.post(
      `/v1/staff/vehicle-changes/${corrRow.id}/undo`,
      { reason: 'Restoring previous reading' },
      { token: admin.token },
    );
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.equal(undone.body.unit.odometerKm, 45200);
    const histAfter = await api.get(`/v1/staff/units/${creta.unitId}/history`, { token: admin.token });
    assert.ok(histAfter.body.items.some((x: any) => x.source === 'UNDO' && x.revertedChangeId === corrRow.id));
  });

  test('universal search resolves by reg/VIN/chassis/fleetCode/nickname/colour and flags ambiguity', async () => {
    const byReg = await api.get('/v1/staff/fleet/search?q=CG08AB1234', { token: admin.token });
    assert.equal(byReg.status, 200);
    assert.equal(byReg.body.exact, true);
    assert.equal(byReg.body.matches[0].unit.registrationNumber, 'CG 08 AB 1234');

    const byVin = await api.get('/v1/staff/fleet/search?q=MA3EJKD1S00123456', { token: admin.token });
    assert.equal(byVin.body.exact, true);
    assert.equal(byVin.body.matches[0].unit.fleetCode, 'PCR-SW-01');

    const byNick = await api.get('/v1/staff/fleet/search?q=White+Rocket', { token: admin.token });
    assert.equal(byNick.body.exact, true);

    // Add a second Creta so searching "Creta" becomes ambiguous
    const fleet = await getFleet();
    const cretaModel = fleet.find((c) => /creta/i.test(c.name))!;
    const addUnit = await api.post(`/v1/staff/vehicles/${cretaModel.vehicleId}/units`, { registrationNumber: 'CG 07 XY 5555' }, { token: admin.token });
    assert.equal(addUnit.status, 201);

    const ambig = await api.get('/v1/staff/fleet/search?q=Creta', { token: admin.token });
    assert.equal(ambig.body.ambiguous, true);
    assert.ok(ambig.body.matches.length >= 2);
  });

  test('rule-based AI handles Hinglish multi-field updates, dates, disambiguation, and fleet-wide intelligence', async () => {
    // Disambiguation: multiple Cretas exist, assistant must ask which one instead of updating
    const ambigAsk = await api.post('/v1/staff/assistant', { message: 'Creta ka odometer 48000 kar do.' }, { token: admin.token });
    assert.equal(ambigAsk.status, 200);
    assert.equal(ambigAsk.body.intent, 'CLARIFY');
    assert.match(ambigAsk.body.reply, /zyada|more than one/i);

    // Colour update (Thar Roxx)
    const colourAsk = await api.post('/v1/staff/assistant', { message: 'Thar Roxx ka colour black kar do.' }, { token: admin.token });
    assert.equal(colourAsk.body.intent, 'PROPOSAL', JSON.stringify(colourAsk.body));
    const colourOk = await api.post(`/v1/staff/assistant/proposals/${colourAsk.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
    assert.equal(colourOk.body.intent, 'EXECUTED');
    assert.equal(colourOk.body.verified, true);

    // Insurance expiry with natural date ("20 December 2027")
    const insAsk = await api.post('/v1/staff/assistant', { message: 'Scorpio N ki insurance 20 December 2027 tak valid hai.' }, { token: admin.token });
    assert.equal(insAsk.body.intent, 'PROPOSAL', JSON.stringify(insAsk.body));
    const insOk = await api.post(`/v1/staff/assistant/proposals/${insAsk.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
    assert.equal(insOk.body.intent, 'EXECUTED');
    assert.equal(insOk.body.verified, true);

    // Multi-field update: rent + deposit in one command
    const multiAsk = await api.post('/v1/staff/assistant', { message: 'Dzire ka rent 2900 aur security deposit 4000 kar do.' }, { token: admin.token });
    assert.equal(multiAsk.body.intent, 'PROPOSAL', JSON.stringify(multiAsk.body));
    assert.equal(multiAsk.body.proposal.actions.length, 2);
    const multiOk = await api.post(`/v1/staff/assistant/proposals/${multiAsk.body.proposal.id}/confirm`, { language: 'hinglish' }, { token: admin.token });
    assert.equal(multiOk.body.intent, 'EXECUTED');
    assert.equal(multiOk.body.verified, true);

    // Set expiring PUC on Baleno and query fleet-wide intelligence
    const fleet = await getFleet();
    const baleno = fleet.find((c) => /baleno/i.test(c.name))!;
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await api.patch(`/v1/staff/units/${baleno.unitId}/fields`, { updates: { pucExpiryDate: yesterday } }, { token: admin.token });

    const pucQ = await api.post('/v1/staff/assistant', { message: 'Jin cars ka PUC expire hai unhe list karo.' }, { token: admin.token });
    assert.equal(pucQ.status, 200);
    assert.ok(pucQ.body.rows?.some((r: any) => /baleno/i.test(r.title)));

    const odoQ = await api.post('/v1/staff/assistant', { message: 'Sabhi cars ki current odometer readings dikhao.' }, { token: admin.token });
    assert.equal(odoQ.status, 200);
    assert.ok((odoQ.body.rows?.length ?? 0) >= 5);

    const regQ = await api.post('/v1/staff/assistant', { message: 'Kis car ka registration incomplete hai?' }, { token: admin.token });
    assert.equal(regQ.status, 200);
    assert.ok(Array.isArray(regQ.body.rows));

    const alertsApi = await api.get('/v1/staff/fleet/alerts?kind=PUC&status=EXPIRED', { token: admin.token });
    assert.equal(alertsApi.status, 200);
    assert.ok(alertsApi.body.items.some((x: any) => x.unitId === baleno.unitId));

    // Exact identifier lookup via assistant
    const detailQ = await api.post('/v1/staff/assistant', { message: 'CG 08 AB 1234 ki details dikhao.' }, { token: admin.token });
    assert.equal(detailQ.status, 200);
    assert.match(detailQ.body.reply, /Swift/i);
    assert.match(detailQ.body.reply, /CG 08 AB 1234/);
  });

  test('changing vehicle default price does not alter confirmed booking price', async () => {
    const fleet = await getFleet();
    const swift = fleet.find((c) => /swift/i.test(c.name))!;
    const pickup = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const drop = new Date(Date.now() + 4 * 86_400_000).toISOString();

    const bk = await api.post(
      '/v1/staff/bookings',
      {
        vehicleId: swift.vehicleId,
        pickupCity: 'BHILAI',
        pickupAt: pickup,
        dropAt: drop,
        channel: 'WALK_IN',
        customer: { name: 'Profile Test Customer', phone: '+919827000777', email: 'pt@example.com', address: 'Civic Centre, Bhilai', emergencyContact: '+919827000778' },
        offlinePayment: { method: 'CASH', reference: 'CASH-LOCK-01' },
      },
      { token: admin.token },
    );
    assert.equal(bk.status, 201, JSON.stringify(bk.body));
    const originalTotal = bk.body.breakdown.totalPaise;

    // Change vehicle daily price
    const pChange = await api.patch(`/v1/staff/units/${swift.unitId}/fields`, { updates: { basePricePaise: swift.basePricePaise + 100000 } }, { token: admin.token });
    assert.equal(pChange.status, 200);
    assert.ok(pChange.body.warnings.some((w: string) => /confirmed booking prices remain unchanged/i.test(w)));

    // Verify booking total is untouched
    const bkAfter = await api.get(`/v1/staff/bookings/${bk.body.id}`, { token: admin.token });
    assert.equal(bkAfter.body.breakdown.totalPaise, originalTotal);

    // Cannot retire a car with an active/open booking
    const retireBlocked = await api.patch(`/v1/staff/units/${swift.unitId}/fields`, { updates: { status: 'RETIRED' } }, { token: admin.token });
    assert.equal(retireBlocked.status, 409);
    assert.equal(retireBlocked.body.error.code, 'UNIT_IN_USE');
  });
});
