import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../src/db/pool.ts';
import { answer, resolveLanguage } from '../src/modules/staff/assistant.ts';
import { geminiAnswerDetailed, setGeminiFactoryForTest } from '../src/modules/staff/assistant-gemini.ts';
import type { AuthContext } from '../src/lib/http.ts';

let adminAuth: AuthContext;
const createdVehicleIds: string[] = [];

before(async () => {
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (phone, name, role) VALUES ('+919800007701', 'Multilingual Admin', 'ADMIN')
     ON CONFLICT (phone) DO UPDATE SET role = 'ADMIN' RETURNING id`,
  );
  adminAuth = { userId: u.rows[0]!.id, sessionId: 'test-session-multilingual', role: 'ADMIN', permissions: [] };
});

after(async () => {
  setGeminiFactoryForTest(null);
  if (createdVehicleIds.length) {
    await pool.query(`DELETE FROM vehicle_units WHERE vehicle_id = ANY($1::text[])`, [createdVehicleIds]);
    await pool.query(`DELETE FROM vehicles WHERE id = ANY($1::text[])`, [createdVehicleIds]);
  }
  await pool.end();
});

async function seedBranchUnit(id: string, name: string, homeCity: string | null) {
  createdVehicleIds.push(id);
  await pool.query(
    `INSERT INTO vehicles (id, name, brand, category, fuel, transmission, seats, base_price_paise, min_price_paise, max_price_paise, security_deposit_paise, is_active)
     VALUES ($1, $2, 'TestBrand', 'Hatchback', 'Petrol', 'Manual', 5, 200000, 100000, 500000, 300000, true)
     ON CONFLICT (id) DO NOTHING`,
    [id, name],
  );
  await pool.query(
    `INSERT INTO vehicle_units (vehicle_id, status, home_city) VALUES ($1, 'ACTIVE', $2)`,
    [id, homeCity],
  );
}

describe('Phase 1 — Multilingual Script Selection & Follow-up Preservation', () => {
  it('resolves Devanagari to hi, Hinglish to hinglish, English to en, and preserves follow-up language', () => {
    assert.equal(resolveLanguage('आज कितने पेंडिंग बुकिंग हैं?', 'en', 'hinglish'), 'hi');
    assert.equal(resolveLanguage('Durg mein kaunsi cars available hain?', 'en', 'en'), 'hinglish');
    assert.equal(resolveLanguage('How many cars are available right now?', 'hinglish', 'hinglish'), 'en');
    assert.equal(resolveLanguage('ok', 'hi', 'hinglish'), 'hi');
    assert.equal(resolveLanguage('yes', 'en', 'hinglish'), 'en');
    assert.equal(resolveLanguage('2500', 'hinglish', 'en'), 'hinglish');
  });

  it('instructs Gemini with strict Devanagari script for hi, Roman for hinglish, and English for en', async () => {
    const capturedPrompts: string[] = [];
    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent(params) {
          const last = params.contents.at(-1)?.parts?.[0];
          if (last && 'text' in last && last.text) capturedPrompts.push(last.text);
          return { text: 'Ok' };
        },
      },
    }));

    const rHi = await geminiAnswerDetailed(pool, adminAuth, { message: 'आज की कमाई बताओ' }, 'hi', '127.0.0.1');
    const rHing = await geminiAnswerDetailed(pool, adminAuth, { message: 'Aaj ki kamai batao' }, 'hinglish', '127.0.0.1');
    const rEn = await geminiAnswerDetailed(pool, adminAuth, { message: 'Show today revenue report' }, 'en', '127.0.0.1');

    assert.equal(rHi.response?.provider, 'gemini');
    assert.equal(rHi.response?.isFallback, false);
    assert.equal(rHing.response?.provider, 'gemini');
    assert.equal(rEn.response?.provider, 'gemini');

    assert.match(capturedPrompts[0]!, /Devanagari script/);
    assert.match(capturedPrompts[1]!, /Hinglish in Roman script/);
    assert.match(capturedPrompts[2]!, /STRICT reply language: English/);
    setGeminiFactoryForTest(null);
  });
});

describe('Phase 2 & 3 — Branch Availability & Fallback Reliability', () => {
  it('tags rule-based fallback honestly on Gemini 429 and explains unassigned home_city instead of faking 0', async () => {
    await pool.query(`UPDATE vehicle_units SET home_city = NULL`);
    await seedBranchUnit('test-unassigned-durg', 'Test Unassigned Car', null);

    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent() {
          const e = Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
          throw e;
        },
      },
    }));

    const res = await answer(pool, adminAuth, { message: 'Durg mein kaunsi cars available hain?' }, '127.0.0.1');
    assert.equal(res.provider, 'rule-based');
    assert.equal(res.isFallback, true);
    assert.equal(res.fallbackReason, 'quota');
    assert.match(res.reply, /home city|branch/i);
    assert.match(res.reply, /not|nahi|verify/i);
    assert.match(res.reply, /busy/i);
    setGeminiFactoryForTest(null);
  });

  it('counts Bhilai, Durg, and Rajnandgaon independently using synthetic branch assignments', async () => {
    await seedBranchUnit('test-bhilai-1', 'Bhilai Hatch 1', 'BHILAI');
    await seedBranchUnit('test-durg-1', 'Durg Sedan 1', 'DURG');
    await seedBranchUnit('test-durg-2', 'Durg SUV 2', 'DURG');
    await seedBranchUnit('test-rjn-1', 'Rajnandgaon Car 1', 'RAJNANDGAON');

    setGeminiFactoryForTest(() => ({
      models: {
        async generateContent() {
          return { text: '' };
        },
      },
    }));

    const rBhilai = await answer(pool, adminAuth, { message: 'Bhilai mein kitni cars available hain?' }, '127.0.0.1');
    const rDurg = await answer(pool, adminAuth, { message: 'Durg mein kaunsi cars available hain?' }, '127.0.0.1');
    const rRjn = await answer(pool, adminAuth, { message: 'Rajnandgaon mein available cars dikhao' }, '127.0.0.1');

    assert.equal(rBhilai.provider, 'rule-based');
    assert.equal(rBhilai.isFallback, true);
    assert.equal(rBhilai.rows?.length, 1);
    assert.match(rBhilai.reply, /BHILAI.*1/);

    assert.equal(rDurg.rows?.length, 2);
    assert.match(rDurg.reply, /DURG.*2/);

    assert.equal(rRjn.rows?.length, 1);
    assert.match(rRjn.reply, /RAJNANDGAON.*1/);
    setGeminiFactoryForTest(null);
  });
});
