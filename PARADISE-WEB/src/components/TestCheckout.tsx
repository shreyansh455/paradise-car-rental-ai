import React, { useEffect, useMemo, useState } from 'react';
import { Building2, CreditCard, FlaskConical, Loader2, QrCode, X } from 'lucide-react';
import type { Booking } from '../../../shared/api-types';
import { demoPayment, errorMessage, type DemoMethod } from '../services/rental';
import { rupees } from '../shared/format';
import { SlideToConfirm, haptic, useTouch } from '../shared/mobile';

/*
 * TEMPORARY test checkout (D-027), as in the app (components/TestCheckout.tsx). Shown only while the API runs with
 * DEMO_PAYMENTS=true in development (`demoPayments` in /v1/config) and no Razorpay keys are set. No money moves: the
 * server records a 'DEMO' payment. The QR below only LOOKS like a QR code; it encodes nothing and cannot be paid.
 * The card fields are never sent anywhere.
 */

const METHODS: { id: DemoMethod; label: string; icon: typeof QrCode }[] = [
  { id: 'upi', label: 'UPI', icon: QrCode },
  { id: 'card', label: 'Card', icon: CreditCard },
  { id: 'netbanking', label: 'Net banking', icon: Building2 },
];
const BANKS = ['SBI', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak', 'PNB'];
const N = 29;

function seeded(text: string) {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A QR-looking pattern (finder squares, timing lines, random modules). Not a real code: it can't be scanned to pay. */
function FakeQr({ seed }: { seed: string }) {
  const cells = useMemo(() => {
    const rand = seeded(seed);
    const dark: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false));
    const reserved = (r: number, c: number) => (r < 8 && c < 8) || (r < 8 && c >= N - 8) || (r >= N - 8 && c < 8) || r === 6 || c === 6;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (!reserved(r, c)) dark[r]![c] = rand() < 0.48;
    for (let i = 8; i < N - 8; i++) {
      dark[6]![i] = i % 2 === 0;
      dark[i]![6] = i % 2 === 0;
    }
    const finder = (r0: number, c0: number) => {
      for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) dark[r0 + r]![c0 + c] = r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
    };
    finder(0, 0);
    finder(0, N - 7);
    finder(N - 7, 0);
    const out: { r: number; c: number }[] = [];
    dark.forEach((row, r) => row.forEach((on, c) => on && out.push({ r, c })));
    return out;
  }, [seed]);
  return (
    <div className="relative w-[196px] h-[196px]" aria-label="Test QR code (not a real payment code)" role="img">
      <svg viewBox={`0 0 ${N} ${N}`} className="w-full h-full" shapeRendering="crispEdges" aria-hidden>
        {cells.map((x) => (
          <rect key={`${x.r}-${x.c}`} x={x.c} y={x.r} width={1.02} height={1.02} fill="#111" />
        ))}
      </svg>
      <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-3 py-1 rounded-md bg-[#F3DDAE] border-2 border-white text-[11px] font-black tracking-widest text-[#111]">TEST</span>
    </div>
  );
}

export interface CheckoutResult {
  kind: 'success' | 'failure';
  message?: string;
}

export default function TestCheckout({ booking, onClose, onResult }: { booking: Booking; onClose: () => void; onResult: (r: CheckoutResult) => void }) {
  const [method, setMethod] = useState<DemoMethod>('upi');
  const [card, setCard] = useState({ number: '4111 1111 1111 1111', expiry: '12/30', cvv: '123', name: booking.customer.name });
  const [bank, setBank] = useState<string | null>(null);
  const [processing, setProcessing] = useState<null | 'SUCCESS' | 'FAILURE'>(null);
  // Touch screens slide to pay, as in the app; a mouse keeps the button.
  const touch = useTouch();
  const amount = rupees(booking.breakdown.payablePaise);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !processing && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [processing, onClose]);

  const cardOk = card.number.replace(/\D/g, '').length >= 12 && /^\d{2}\/\d{2}$/.test(card.expiry) && card.cvv.length >= 3;
  const canPay = booking.canPay && (method === 'upi' || (method === 'card' ? cardOk : Boolean(bank)));

  const run = async (outcome: 'SUCCESS' | 'FAILURE') => {
    setProcessing(outcome);
    // A short pause so the flow feels like a real gateway.
    await new Promise((r) => setTimeout(r, 1200));
    try {
      const after = await demoPayment(booking.id, method, outcome);
      // Success only when the server says the booking is now confirmed.
      if (outcome === 'SUCCESS' && after.status === 'CONFIRMED') onResult({ kind: 'success' });
      else onResult({ kind: 'failure', message: 'The bank declined this test payment. No money was taken.' });
    } catch (err) {
      onResult({ kind: 'failure', message: `${errorMessage(err)} No money was taken (test mode).` });
    } finally {
      setProcessing(null);
    }
  };

  const field = 'w-full bg-[var(--input-bg)] border-2 border-[var(--input-border)] rounded-2xl px-4 py-3 text-[var(--text-primary)] outline-none focus:border-amber-500 font-bold';

  return (
    <div className="fixed inset-0 z-[180] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-6" role="dialog" aria-modal="true" aria-label={`Test checkout for ${booking.reference}`} onClick={() => !processing && onClose()}>
      <div
        className="w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-[2rem] sm:rounded-[2rem] border border-[var(--glass-border)] bg-[var(--bg-deep)] text-[var(--text-primary)] shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
        data-testid="test-checkout"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-2xl font-[900] tracking-tight">Pay {amount}</p>
            <p className="text-xs font-bold text-[var(--text-secondary)] uppercase tracking-widest mt-1">Booking {booking.reference}</p>
          </div>
          <button type="button" aria-label="Close" disabled={Boolean(processing)} onClick={onClose} className="w-10 h-10 rounded-full bg-[var(--surface-elevated)] grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            <X size={18} />
          </button>
        </div>

        <div className="flex items-center gap-3 p-4 rounded-2xl border border-amber-500/50 bg-amber-500/10">
          <FlaskConical size={18} className="text-amber-500 shrink-0" />
          <p className="text-xs font-bold leading-relaxed">Test mode: no real money is charged. Real UPI, card and bank payments start once Razorpay is connected.</p>
        </div>

        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Payment method">
          {METHODS.map((m) => {
            const on = method === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={on}
                data-method={m.id}
                disabled={Boolean(processing)}
                onClick={() => setMethod(m.id)}
                className={`flex flex-col items-center justify-center gap-1 min-h-[72px] rounded-2xl border transition-all text-xs font-black ${on ? 'border-2 border-amber-500 bg-amber-500/10 text-amber-500' : 'border-[var(--glass-border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'}`}
              >
                <m.icon size={22} />
                {m.label}
              </button>
            );
          })}
        </div>

        {method === 'upi' ? (
          <div className="flex flex-col items-center gap-3">
            <div className="bg-white p-3.5 rounded-2xl">
              <FakeQr seed={booking.reference} />
            </div>
            <p className="text-xs text-center text-[var(--text-secondary)] font-bold">Test QR for {booking.reference}. Scanning it with a UPI app does nothing.</p>
          </div>
        ) : method === 'card' ? (
          <div className="space-y-3">
            <input className={field} aria-label="Card number (test)" value={card.number} onChange={(e) => setCard({ ...card, number: e.target.value })} inputMode="numeric" autoComplete="off" />
            <div className="flex gap-3">
              <input className={field} aria-label="Expiry" placeholder="MM/YY" maxLength={5} value={card.expiry} onChange={(e) => setCard({ ...card, expiry: e.target.value })} autoComplete="off" />
              <input className={field} aria-label="CVV" type="password" maxLength={4} value={card.cvv} onChange={(e) => setCard({ ...card, cvv: e.target.value.replace(/\D/g, '') })} autoComplete="off" />
            </div>
            <input className={field} aria-label="Name on card" value={card.name} onChange={(e) => setCard({ ...card, name: e.target.value })} autoComplete="off" />
            <p className="text-[11px] text-[var(--text-tertiary)] font-bold">Test card details stay in this page. They are never sent anywhere. Do not type a real card here.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">Choose your bank (test)</p>
            <div className="flex flex-wrap gap-2">
              {BANKS.map((x) => (
                <button key={x} type="button" onClick={() => setBank(x)} className={`px-4 py-2.5 rounded-xl border text-xs font-black ${bank === x ? 'border-amber-500 bg-amber-500/10 text-amber-500' : 'border-[var(--glass-border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'}`}>
                  {x}
                </button>
              ))}
            </div>
          </div>
        )}

        {touch ? (
          <div className="space-y-2">
            <SlideToConfirm label={`Slide to pay ${amount}`} onConfirm={() => void run('SUCCESS')} disabled={!canPay} busy={processing === 'SUCCESS'} />
            <button type="button" disabled={!canPay || Boolean(processing)} onClick={() => { haptic('warn'); void run('FAILURE'); }} className="w-full h-12 rounded-2xl font-bold text-[var(--text-secondary)] disabled:opacity-40">
              {processing === 'FAILURE' ? 'Processing…' : 'Simulate a failed payment'}
            </button>
          </div>
        ) : (processing ? (
          <div className="flex items-center justify-center gap-3 py-5 text-sm font-bold text-[var(--text-secondary)]">
            <Loader2 className="animate-spin text-amber-500" size={20} /> Processing test payment…
          </div>
        ) : (
          <div className="space-y-2">
            <button type="button" disabled={!canPay} onClick={() => void run('SUCCESS')} className="w-full h-14 rounded-2xl bg-[var(--accent-amber)] text-stone-900 font-black disabled:opacity-40">
              Pay {amount} (test)
            </button>
            <button type="button" disabled={!canPay} onClick={() => void run('FAILURE')} className="w-full h-12 rounded-2xl font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)] disabled:opacity-40">
              Simulate a failed payment
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
