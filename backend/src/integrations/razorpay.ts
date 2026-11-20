import { config } from '../config.ts';
import { hmacHex, safeEqual } from '../lib/security.ts';
import { log } from '../lib/logger.ts';
import { unavailable } from '../lib/errors.ts';

/**
 * Razorpay REST client (no SDK needed). Secrets never leave the server.
 * Docs: Orders API, Payments API (fetch/capture), Refunds API, webhook signatures.
 */

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt: string;
}

export interface RazorpayPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  method: string | null;
  error_description?: string | null;
}

export interface RazorpayRefund {
  id: string;
  payment_id: string;
  amount: number;
  status: 'pending' | 'processed' | 'failed';
}

function ensureEnabled() {
  if (!config.paymentsEnabled) throw unavailable('PAYMENTS_NOT_CONFIGURED', 'Online payments are not available yet. Please contact support.');
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  ensureEnabled();
  const auth = Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch(`${config.RAZORPAY_API_BASE}${path}`, {
    method,
    headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) {
    log.error('razorpay request failed', { path: path.replace(/pay_\w+|order_\w+/g, ':id'), status: res.status, body: text.slice(0, 300) });
    throw unavailable('PAYMENT_PROVIDER_ERROR', 'The payment provider could not process the request. Please try again.');
  }
  return JSON.parse(text) as T;
}

export const razorpay = {
  createOrder: (amountPaise: number, receipt: string, notes: Record<string, string>) =>
    call<RazorpayOrder>('POST', '/v1/orders', { amount: amountPaise, currency: 'INR', receipt, notes }),

  fetchPayment: (paymentId: string) => call<RazorpayPayment>('GET', `/v1/payments/${encodeURIComponent(paymentId)}`),

  capturePayment: (paymentId: string, amountPaise: number) =>
    call<RazorpayPayment>('POST', `/v1/payments/${encodeURIComponent(paymentId)}/capture`, { amount: amountPaise, currency: 'INR' }),

  refund: (paymentId: string, amountPaise: number, notes: Record<string, string>) =>
    call<RazorpayRefund>('POST', `/v1/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, speed: 'normal', notes }),
};

/** Checkout signature: HMAC_SHA256(order_id + "|" + payment_id, key_secret). */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
  if (!config.RAZORPAY_KEY_SECRET) return false;
  return safeEqual(hmacHex(config.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`), signature);
}

/** Webhook signature: HMAC_SHA256(raw request body, webhook_secret). */
export function verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
  if (!config.RAZORPAY_WEBHOOK_SECRET || !signature) return false;
  return safeEqual(hmacHex(config.RAZORPAY_WEBHOOK_SECRET, rawBody), signature);
}
