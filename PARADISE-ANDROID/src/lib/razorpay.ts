import { NativeModules, TurboModuleRegistry } from 'react-native';
import type { PaymentOrder, VerifyPaymentBody } from '@shared/api-types';

/**
 * Razorpay Checkout (UPI, cards, net banking, wallets) through the official native SDK.
 * The app only receives the payment id and signature; the API verifies the signature and
 * re-fetches the payment from Razorpay before confirming anything.
 */

export class PaymentCancelled extends Error {}

interface CheckoutSuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export function razorpayAvailable(): boolean {
  try {
    return TurboModuleRegistry.get('RNRazorpayCheckout') != null || NativeModules.RNRazorpayCheckout != null;
  } catch {
    return false;
  }
}

export async function openCheckout(order: PaymentOrder, accent: string): Promise<VerifyPaymentBody> {
  // Loaded lazily so the app still runs in environments without the native module.
  const RazorpayCheckout = (await import('react-native-razorpay')).default;
  try {
    const res = (await RazorpayCheckout.open({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amountPaise,
      currency: order.currency,
      name: 'Paradise Car Rental',
      description: `Booking ${order.bookingReference}`,
      prefill: { name: order.prefill.name, email: order.prefill.email ?? '', contact: order.prefill.contact },
      theme: { color: accent },
    })) as CheckoutSuccess;
    return { razorpayOrderId: res.razorpay_order_id, razorpayPaymentId: res.razorpay_payment_id, razorpaySignature: res.razorpay_signature };
  } catch (err) {
    const e = err as { code?: number; description?: string; error?: { description?: string } };
    const text = (e.description ?? e.error?.description ?? '').toLowerCase();
    // Razorpay reports a user cancel as code 0 (Android) / 2 (iOS) or with a "cancelled" description.
    if (e.code === 0 || e.code === 2 || text.includes('cancel')) throw new PaymentCancelled('Payment cancelled.');
    throw new Error(e.description ?? e.error?.description ?? 'The payment could not be completed.');
  }
}
