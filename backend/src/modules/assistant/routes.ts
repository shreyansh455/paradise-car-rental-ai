import { Router } from 'express';
import { z } from 'zod';
import { GoogleGenAI, type Content, type FunctionDeclaration } from '@google/genai';
import { config } from '../../config.ts';
import { one, pool, query } from '../../db/pool.ts';
import { AppError, unavailable } from '../../lib/errors.ts';
import { clientIp, networkKey, parse } from '../../lib/http.ts';
import { consume } from '../../lib/rate-limit.ts';
import { log } from '../../lib/logger.ts';
import { getSettings } from '../../lib/settings.ts';
import { formatIst, formatRupees } from '../../lib/format.ts';
import { blockedRange, validateTrip } from '../bookings/trip.ts';
import { priceTrip } from '../pricing/service.ts';
import { LIVE_ALLOCATION, toSummary, VEHICLE_COLUMNS, type VehicleRow } from '../vehicles/repo.ts';
import type { AssistantReply, VehicleSummary } from '../../../../shared/api-types.ts';

/**
 * Customer assistant. The model can only answer from these read-only tools, which query the same
 * database as the rest of the API. It never sees documents or other customers' data, and it cannot
 * create, change or cancel bookings.
 */
export const assistantRouter = Router();

const tools: FunctionDeclaration[] = [
  {
    name: 'search_vehicles',
    description: 'Find cars in the Paradise fleet. If pickup_at and drop_at are given, also reports whether each car is free for those times.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['Hatchback', 'Sedan', 'SUV', 'Luxury'] },
        transmission: { type: 'string', enum: ['Manual', 'Automatic'] },
        fuel: { type: 'string', enum: ['Petrol', 'Diesel', 'Electric', 'CNG'] },
        min_seats: { type: 'integer' },
        max_price_per_day_rupees: { type: 'integer' },
        pickup_at: { type: 'string', description: 'ISO 8601 with +05:30 offset' },
        drop_at: { type: 'string', description: 'ISO 8601 with +05:30 offset' },
      },
    },
  },
  {
    name: 'get_price_quote',
    description: 'Exact price and availability for one car and trip, including GST and the refundable deposit.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        vehicle_id: { type: 'string' },
        city: { type: 'string', description: 'City code, e.g. BHILAI, DURG, RAJNANDGAON' },
        pickup_at: { type: 'string', description: 'ISO 8601 with +05:30 offset' },
        drop_at: { type: 'string', description: 'ISO 8601 with +05:30 offset' },
      },
      required: ['vehicle_id', 'city', 'pickup_at', 'drop_at'],
    },
  },
  { name: 'get_my_bookings', description: "The signed-in customer's recent bookings and what they need to do next.", parametersJsonSchema: { type: 'object', properties: {} } },
  { name: 'get_policies', description: 'Rental rules: documents, deposit, payment, cancellation, review process, cities served and support contacts.', parametersJsonSchema: { type: 'object', properties: {} } },
];

const NEXT_STEP: Record<string, string> = {
  IN_REVIEW: 'Our team is checking the documents.',
  APPROVED: 'Approved. The customer must pay in the app before the payment deadline.',
  CONFIRMED: 'Confirmed and paid.',
  ON_RENT: 'Trip in progress.',
  COMPLETED: 'Trip finished.',
  REJECTED: 'Not approved.',
  CANCELLED: 'Cancelled.',
  EXPIRED: 'Expired; the car was released.',
};

async function runTool(name: string, args: Record<string, unknown>, userId: string | undefined, mentioned: Map<string, VehicleSummary>): Promise<unknown> {
  const settings = await getSettings();
  switch (name) {
    case 'search_vehicles': {
      const params: unknown[] = [];
      const where = ['v.is_active'];
      const add = (v: unknown) => (params.push(v), `$${params.length}`);
      if (typeof args.category === 'string') where.push(`v.category = ${add(args.category)}`);
      if (typeof args.transmission === 'string') where.push(`v.transmission = ${add(args.transmission)}`);
      if (typeof args.fuel === 'string') where.push(`v.fuel = ${add(args.fuel)}`);
      if (typeof args.min_seats === 'number') where.push(`v.seats >= ${add(args.min_seats)}`);
      if (typeof args.max_price_per_day_rupees === 'number') where.push(`v.base_price_paise <= ${add(Math.round(args.max_price_per_day_rupees * 100))}`);
      let available = 'NULL::boolean';
      if (typeof args.pickup_at === 'string' && typeof args.drop_at === 'string' && !Number.isNaN(Date.parse(args.pickup_at)) && !Number.isNaN(Date.parse(args.drop_at))) {
        const [from, to] = blockedRange({ pickupAt: new Date(args.pickup_at), dropAt: new Date(args.drop_at) }, settings);
        available = `EXISTS (SELECT 1 FROM vehicle_units u WHERE u.vehicle_id = v.id AND u.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM allocations a WHERE a.unit_id = u.id AND ${LIVE_ALLOCATION} AND a.period && tstzrange(${add(from)}, ${add(to)}, '[)')))`;
      }
      const rows = await query<VehicleRow>(pool, `SELECT ${VEHICLE_COLUMNS}, ${available} AS available FROM vehicles v WHERE ${where.join(' AND ')} ORDER BY v.base_price_paise LIMIT 8`, params);
      rows.forEach((r) => mentioned.set(r.id, toSummary(r)));
      return rows.map((r) => ({
        vehicle_id: r.id,
        name: `${r.brand} ${r.name}`,
        category: r.category,
        seats: r.seats,
        fuel: r.fuel,
        transmission: r.transmission,
        base_price_per_day: formatRupees(r.base_price_paise),
        refundable_deposit: formatRupees(r.security_deposit_paise),
        available_for_those_dates: r.available,
      }));
    }
    case 'get_price_quote': {
      try {
        const trip = await validateTrip(pool, { vehicleId: String(args.vehicle_id), pickupCity: String(args.city).toUpperCase(), pickupAt: String(args.pickup_at), dropAt: String(args.drop_at) }, settings);
        const v = await one<VehicleRow>(pool, `SELECT ${VEHICLE_COLUMNS} FROM vehicles v WHERE v.id = $1 AND v.is_active`, [String(args.vehicle_id)]);
        if (!v) return { error: 'No such car.' };
        mentioned.set(v.id, toSummary(v));
        const [from, to] = blockedRange(trip, settings);
        const free = await one<{ ok: boolean }>(pool, `SELECT EXISTS (SELECT 1 FROM vehicle_units u WHERE u.vehicle_id = $1 AND u.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM allocations a WHERE a.unit_id = u.id AND ${LIVE_ALLOCATION} AND a.period && tstzrange($2, $3, '[)'))) AS ok`, [v.id, from, to]);
        const b = await priceTrip(pool, { id: v.id, category: v.category, basePricePaise: v.base_price_paise, minPricePaise: v.min_price_paise, maxPricePaise: v.max_price_paise, securityDepositPaise: v.security_deposit_paise }, String(args.city).toUpperCase(), trip.pickupAt, trip.dropAt);
        return {
          car: `${v.brand} ${v.name}`,
          available: Boolean(free?.ok),
          rental_days: b.rentalDays,
          rental: formatRupees(b.rentalPaise),
          gst: formatRupees(b.gstPaise),
          refundable_deposit: formatRupees(b.securityDepositPaise),
          total_payable: formatRupees(b.payablePaise),
          adjustments: b.factors.map((f) => `${f.label} ${f.percent > 0 ? '+' : ''}${f.percent}% (${f.scope})`),
          note: 'Final price is locked when the customer books in the app.',
        };
      } catch (err) {
        return { error: err instanceof AppError ? err.message : 'Could not price that trip.' };
      }
    }
    case 'get_my_bookings': {
      if (!userId) return { error: 'The customer is not signed in. Ask them to sign in to see bookings.' };
      const rows = await query<{ reference: string; name: string; status: string; pickup_at: Date; drop_at: Date; total_paise: number; payment_expires_at: Date | null }>(
        pool,
        `SELECT b.reference, v.name, b.status, b.pickup_at, b.drop_at, b.total_paise, b.payment_expires_at FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id WHERE b.user_id = $1 ORDER BY b.created_at DESC LIMIT 5`,
        [userId],
      );
      return rows.map((r) => ({
        reference: r.reference,
        car: r.name,
        status: r.status,
        next_step: NEXT_STEP[r.status],
        pickup: formatIst(r.pickup_at),
        drop_off: formatIst(r.drop_at),
        amount: formatRupees(r.total_paise),
        pay_before: r.status === 'APPROVED' && r.payment_expires_at ? formatIst(r.payment_expires_at) : undefined,
      }));
    }
    case 'get_policies': {
      const cities = await query<{ name: string }>(pool, 'SELECT name FROM cities WHERE is_active ORDER BY sort_order');
      return {
        cities: cities.map((c) => c.name),
        documents: settings.requireAadhaar ? 'Driving licence (front and back) and Aadhaar (front and back; masking the first 8 digits is fine), uploaded in the app.' : 'Driving licence (front and back), uploaded in the app.',
        process: `Choose car and times, upload documents, submit. Staff review within ${settings.reviewWindowMinutes} minutes during working hours. After approval, pay within ${settings.paymentWindowMinutes} minutes to confirm.`,
        payment: 'Online by UPI, card or net banking through Razorpay after approval. Amount = rental + GST + refundable deposit.',
        gst: `${settings.gstRateBp / 100}% on the rental amount.`,
        deposit: 'Refunded to the original payment method after return, minus documented damage, fuel or fines.',
        cancellation: `Free before payment. After payment: full refund if cancelled ${settings.freeCancellationHours}+ hours before pickup; otherwise ${settings.lateCancellationRefundPct}% of rental and GST plus the full deposit.`,
        minimum_notice: `Pickup at least ${settings.minLeadMinutes} minutes from now; trips up to ${settings.maxRentalDays} days; book up to ${settings.maxAdvanceDays} days ahead.`,
        support: { phone: config.SUPPORT_PHONE ?? 'Use Help & support in the app', email: config.SUPPORT_EMAIL ?? null, whatsapp: config.SUPPORT_WHATSAPP ?? null },
      };
    }
    default:
      return { error: 'Unknown tool' };
  }
}

function systemPrompt(signedIn: boolean): string {
  const now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' });
  return [
    'You are the customer assistant for Paradise Car Rental, a premium self-drive car rental service in Chhattisgarh, India.',
    `Current date and time in India: ${now}. Interpret dates and times as Indian Standard Time and pass them to tools with a +05:30 offset.`,
    'Reply in the language the customer uses: English, Hindi (Devanagari) or Hinglish (Hindi in Latin script). Keep replies short, warm and plain.',
    'Facts about cars, prices, availability, bookings and policies must come from tool results. Never guess or invent them. If a tool returns an error, explain it simply.',
    'Prices: say rental, GST and refundable deposit separately when quoting. Use ₹ and Indian number formatting.',
    'You cannot create, change, cancel or pay for bookings. Tell the customer which screen in the app to use (Explore to book, Trips to see or cancel bookings, Profile > Documents to upload documents).',
    signedIn ? 'The customer is signed in; you may look up their bookings with get_my_bookings.' : 'The customer is not signed in; for booking questions ask them to sign in first.',
    'Never ask for or repeat Aadhaar numbers, licence numbers, OTPs, passwords or card details. If someone shares them, tell them not to.',
    'For complaints, accidents, breakdowns or anything you cannot resolve, direct them to Help & support in the app or the support contacts from get_policies.',
  ].join('\n');
}

let client: GoogleGenAI | null = null;

// POST /v1/assistant/chat
assistantRouter.post('/chat', async (req, res) => {
  if (!config.GEMINI_API_KEY) throw unavailable('ASSISTANT_NOT_CONFIGURED', 'The assistant is not available right now. Please use Help & support.');
  const body = parse(
    z.object({ messages: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().trim().min(1).max(1000) })).min(1).max(20) }),
    req.body,
  );
  if (body.messages.at(-1)!.role !== 'user') throw new AppError(400, 'VALIDATION_FAILED', 'The last message must be from the customer.');
  await consume(`assistant:${req.auth?.userId ?? networkKey(req)}`, req.auth ? 40 : 15, 3600, 'You have sent a lot of messages. Please try again a little later.');

  client ??= new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
  const contents: Content[] = body.messages.slice(-12).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] }));
  const mentioned = new Map<string, VehicleSummary>();

  try {
    for (let step = 0; step < 5; step++) {
      const response = await client.models.generateContent({
        model: config.GEMINI_MODEL,
        contents,
        config: { systemInstruction: systemPrompt(Boolean(req.auth)), tools: [{ functionDeclarations: tools }], temperature: 0.3, maxOutputTokens: 900 },
      });
      const calls = response.functionCalls ?? [];
      if (!calls.length) {
        const reply = (response.text ?? '').trim() || 'Sorry, I could not answer that. Please try asking another way, or use Help & support.';
        res.json({ reply, vehicles: [...mentioned.values()].slice(0, 4) } satisfies AssistantReply);
        return;
      }
      // Keep the model's own turn (including any thought signatures) before sending tool results.
      const modelTurn = response.candidates?.[0]?.content;
      if (modelTurn) contents.push(modelTurn);
      const parts = [];
      for (const call of calls) {
        const result = await runTool(call.name ?? '', (call.args ?? {}) as Record<string, unknown>, req.auth?.userId, mentioned);
        parts.push({ functionResponse: { id: call.id, name: call.name, response: { result } } });
      }
      contents.push({ role: 'user', parts });
    }
    res.json({ reply: 'That needed more steps than I can take. Could you ask a more specific question?', vehicles: [...mentioned.values()].slice(0, 4) } satisfies AssistantReply);
  } catch (err) {
    log.error('assistant failed', { err: (err as Error).message });
    throw unavailable('ASSISTANT_ERROR', 'The assistant is having trouble right now. Please try again shortly.');
  }
});
