import React, { useEffect, useRef } from 'react';

/*
 * The big payment moment, as in the app (components/PaymentResult.tsx there):
 *   success: a green disc springs in with a small overshoot, the tick draws itself (short stroke, then long), three
 *            rings ripple out and sparks burst; phones that can vibrate get the success pulse. Then `onContinue`
 *            runs after 2.6 s (or at once with the button or Escape).
 *   failure: a red disc with a cross that draws itself and a short shake, what happens to the money, Try again / Close.
 * Shown only with the answer, never before it.
 */

export interface PaymentOutcome {
  kind: 'success' | 'failure';
  amount: string;
  reference: string;
  title?: string;
  detail?: string;
  message?: string;
  continueLabel?: string;
}

const AUTO_MS = 2600;
const SPARKS = Array.from({ length: 18 }, (_, i) => {
  const a = (i / 18) * Math.PI * 2 + (i % 3) * 0.13;
  const d = 112 + ((i * 37) % 60);
  return { x: Math.cos(a) * d, y: Math.sin(a) * d, size: 5 + ((i * 7) % 5), gold: i % 3 === 0, delay: 140 + (i % 4) * 25 };
});

const CSS = `
@keyframes pr-in { from { opacity: 0 } to { opacity: 1 } }
@keyframes pr-disc { 0% { transform: scale(0) } 60% { transform: scale(1.08) } 80% { transform: scale(0.97) } 100% { transform: scale(1) } }
@keyframes pr-draw { to { stroke-dashoffset: 0 } }
@keyframes pr-ring { from { transform: scale(1); opacity: .55 } to { transform: scale(2.6); opacity: 0 } }
@keyframes pr-spark { 0% { transform: translate(0,0) scale(1); opacity: 1 } 100% { transform: translate(var(--x), calc(var(--y) + 26px)) scale(.5); opacity: 0 } }
@keyframes pr-shake { 0%,100% { transform: translateX(0) } 20% { transform: translateX(-12px) } 40% { transform: translateX(10px) } 60% { transform: translateX(-7px) } 80% { transform: translateX(4px) } }
@keyframes pr-up { from { opacity: 0; transform: translateY(14px) } to { opacity: 1; transform: none } }
@keyframes pr-bar { from { transform: scaleX(0) } to { transform: scaleX(1) } }
`;

export default function PaymentResult({ outcome, onContinue, onRetry, onClose }: { outcome: PaymentOutcome; onContinue?: () => void; onRetry?: () => void; onClose: () => void }) {
  const ok = outcome.kind === 'success';
  const tint = ok ? '#30D158' : '#FF6961';
  const done = useRef(false);
  const go = () => {
    if (done.current) return;
    done.current = true;
    if (ok) (onContinue ?? onClose)();
    else onClose();
  };

  useEffect(() => {
    // The success pulse lands with the disc (Android browsers that support vibration).
    const feel = window.setTimeout(() => navigator.vibrate?.(ok ? [0, 40, 100, 50] : [0, 60, 80, 40]), 130);
    const auto = ok ? window.setTimeout(go, AUTO_MS) : 0;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && go();
    window.addEventListener('keydown', esc);
    return () => {
      clearTimeout(feel);
      clearTimeout(auto);
      window.removeEventListener('keydown', esc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stroke = (d: string, len: number, delay: number, dur: number) => (
    <path d={d} fill="none" stroke="#fff" strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" style={{ strokeDasharray: len, strokeDashoffset: len, animation: `pr-draw ${dur}ms cubic-bezier(.25,.8,.3,1) ${delay}ms forwards` }} />
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="assertive"
      aria-label={ok ? `${outcome.title ?? 'Payment successful'}. ${outcome.amount}.` : `Payment failed. ${outcome.message ?? ''}`}
      className="fixed inset-0 z-[200] flex flex-col items-center justify-between bg-[var(--bg-deep)] text-[var(--text-primary)] px-6 py-16"
      style={{ animation: 'pr-in 180ms ease-out both' }}
    >
      <style>{CSS}</style>
      <div className="relative flex items-center justify-center flex-1 w-full" style={{ minHeight: 320 }}>
        <div className="absolute w-64 h-64 rounded-full" style={{ background: tint, opacity: 0.18, filter: 'blur(40px)' }} />
        {(ok ? [120, 320, 520] : [120]).map((d) => (
          <span key={d} className="absolute w-[136px] h-[136px] rounded-full border-2" style={{ borderColor: tint, opacity: 0, animation: `pr-ring 1300ms cubic-bezier(.2,.7,.3,1) ${d}ms forwards` }} />
        ))}
        {ok &&
          SPARKS.map((s, i) => (
            <span
              key={i}
              className="absolute rounded-full"
              style={{ width: s.size, height: s.size, background: s.gold ? 'var(--accent-amber)' : tint, opacity: 0, ['--x' as string]: `${s.x}px`, ['--y' as string]: `${s.y}px`, animation: `pr-spark 950ms cubic-bezier(.2,.7,.4,1) ${s.delay}ms forwards` }}
            />
          ))}
        <div style={{ animation: ok ? undefined : 'pr-shake 330ms ease-in-out 560ms both' }}>
          <div className="w-[136px] h-[136px] rounded-full grid place-items-center" style={{ background: tint, animation: 'pr-disc 620ms cubic-bezier(.2,.8,.3,1) both' }}>
            <svg viewBox="0 0 136 136" className="w-[136px] h-[136px]" aria-hidden>
              {ok ? (
                <>
                  {stroke('M38 71 L58 91', 29, 200, 170)}
                  {stroke('M58 91 L101 47', 62, 370, 260)}
                </>
              ) : (
                <>
                  {stroke('M45 45 L91 91', 66, 200, 200)}
                  {stroke('M91 45 L45 91', 66, 330, 200)}
                </>
              )}
            </svg>
          </div>
        </div>
      </div>

      <div className="flex flex-col items-center gap-3 text-center max-w-md">
        <h2 className="text-3xl font-extrabold tracking-tight" style={{ animation: 'pr-up 420ms ease-out 380ms both' }}>
          {outcome.title ?? (ok ? 'Payment successful' : 'Payment failed')}
        </h2>
        <p className="text-5xl font-extrabold tracking-tight tabular-nums" style={{ color: ok ? tint : 'var(--text-primary)', animation: 'pr-up 420ms ease-out 480ms both' }}>
          {outcome.amount}
        </p>
        <p className="text-[var(--text-secondary)]" style={{ animation: 'pr-up 420ms ease-out 520ms both' }}>
          {ok ? (outcome.detail ?? `Booking ${outcome.reference} is confirmed. Have a great drive.`) : (outcome.message ?? 'The payment did not go through.')}
        </p>
      </div>

      <div className="w-full max-w-sm flex flex-col gap-3 mt-10" style={{ animation: 'pr-up 420ms ease-out 620ms both' }}>
        {ok ? (
          <>
            <button type="button" onClick={go} className="h-14 rounded-2xl bg-[var(--accent-amber)] text-stone-900 font-bold">
              {outcome.continueLabel ?? 'View my bookings'} →
            </button>
            <div className="h-1 rounded-full bg-[var(--glass-border)] overflow-hidden">
              <div className="h-full origin-left" style={{ background: tint, animation: `pr-bar ${AUTO_MS - 700}ms linear 700ms both` }} />
            </div>
            <p className="text-xs text-[var(--text-secondary)] text-center">Continuing in a moment</p>
          </>
        ) : (
          <>
            {onRetry && (
              <button
                type="button"
                onClick={() => {
                  done.current = true;
                  onClose();
                  onRetry();
                }}
                className="h-14 rounded-2xl bg-[var(--accent-amber)] text-stone-900 font-bold"
              >
                Try again
              </button>
            )}
            <button type="button" onClick={go} className="h-12 rounded-2xl text-[var(--text-primary)] font-semibold hover:bg-[var(--surface-elevated)]">
              Close
            </button>
          </>
        )}
      </div>
    </div>
  );
}
