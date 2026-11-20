/**
 * Test-only stand-in for the Razorpay REST API (orders, payments, capture, refunds).
 * It lets the payment flow run end to end in CI without real keys. Production code talks to
 * https://api.razorpay.com; config.ts refuses to start production with RAZORPAY_API_BASE overridden.
 */
import { createServer, type Server } from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';

export const KEY_ID = 'rzp_test_fake';
export const KEY_SECRET = 'fake_key_secret_for_tests_only';
export const WEBHOOK_SECRET = 'fake_webhook_secret_for_tests_only';

interface Order { id: string; amount: number; currency: string; status: string; receipt: string }
interface Payment { id: string; order_id: string; amount: number; currency: string; status: string; method: string; error_description?: string }

export const state = { orders: new Map<string, Order>(), payments: new Map<string, Payment>(), refunds: [] as { id: string; payment_id: string; amount: number }[] };

const rid = (p: string) => `${p}_${randomBytes(7).toString('hex')}`;

export async function startFakeRazorpay(): Promise<{ base: string; server: Server }> {
  const server = createServer(async (req, res) => {
    const auth = Buffer.from((req.headers.authorization ?? '').replace('Basic ', ''), 'base64').toString();
    if (auth !== `${KEY_ID}:${KEY_SECRET}`) {
      res.writeHead(401).end(JSON.stringify({ error: { description: 'auth' } }));
      return;
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const send = (code: number, obj: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(obj));
    const url = req.url ?? '';
    let m: RegExpMatchArray | null;
    if (req.method === 'POST' && url === '/v1/orders') {
      const o = { id: rid('order'), amount: body.amount, currency: body.currency, status: 'created', receipt: body.receipt };
      state.orders.set(o.id, o);
      return send(200, o);
    }
    if (req.method === 'GET' && (m = url.match(/^\/v1\/payments\/(pay_\w+)$/))) {
      const p = state.payments.get(m[1]!);
      return p ? send(200, p) : send(404, { error: { description: 'not found' } });
    }
    if (req.method === 'POST' && (m = url.match(/^\/v1\/payments\/(pay_\w+)\/capture$/))) {
      const p = state.payments.get(m[1]!)!;
      if (p.amount !== body.amount) return send(400, { error: { description: 'amount mismatch' } });
      p.status = 'captured';
      return send(200, p);
    }
    if (req.method === 'POST' && (m = url.match(/^\/v1\/payments\/(pay_\w+)\/refund$/))) {
      const r = { id: rid('rfnd'), payment_id: m[1]!, amount: body.amount, status: 'processed' };
      state.refunds.push(r);
      return send(200, r);
    }
    send(404, { error: { description: 'unknown route' } });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

/** Simulates the customer completing Razorpay Checkout; returns what the SDK hands back to the app. */
export function simulateCheckout(orderId: string, opts: { status?: 'authorized' | 'captured' | 'failed'; amount?: number } = {}) {
  const order = state.orders.get(orderId)!;
  const p: Payment = { id: rid('pay'), order_id: orderId, amount: opts.amount ?? order.amount, currency: 'INR', status: opts.status ?? 'authorized', method: 'upi' };
  if (p.status === 'failed') p.error_description = 'Payment declined by bank';
  state.payments.set(p.id, p);
  const signature = createHmac('sha256', KEY_SECRET).update(`${orderId}|${p.id}`).digest('hex');
  return { razorpayOrderId: orderId, razorpayPaymentId: p.id, razorpaySignature: signature };
}

export function webhookSignature(raw: string): string {
  return createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
}
