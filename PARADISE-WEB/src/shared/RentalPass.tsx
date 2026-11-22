import React, { useMemo, useState } from 'react';
import { CarFront } from 'lucide-react';

/*
 * Rental pass: Kokonut UI's "Boarding Pass" (MIT, kokonutui.com, @dorianbaffier) made for a car booking, as in the app.
 * Same timing as the original: only the characters that changed roll over, one after another, like a departures
 * board (0.32 s, ease-out 0.23,1,0.32,1, 0.06 s apart) · a changed value turns orange (0.3 s) and the old one sits
 * under it, struck through (0.24 s after 0.25 s) · the status pill and note slide to their new text (0.22 s).
 * "Changed" = different from what the pass said when the page opened. Notched tear line; below it a barcode drawn
 * from the booking, the driver and the pickup code to show at the counter.
 */

export interface RentalPassData {
  reference: string;
  status: { label: string; tone: 'success' | 'accent' | 'warning' | 'neutral' };
  car: string;
  cityCode: string;
  pickup: string;
  drop: string;
  days: string;
  seats: string;
  fuel: string;
  gear: string;
  driver: string;
  note: string;
}

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const NOTCH = 10;
const CSS = `
@keyframes rp-in { from { transform: translateY(-100%); opacity: 0 } to { transform: none; opacity: 1 } }
@keyframes rp-out { from { transform: none; opacity: 1 } to { transform: translateY(100%); opacity: 0 } }
@keyframes rp-swap { from { transform: translateY(8px); opacity: 0 } to { transform: none; opacity: 1 } }
@keyframes rp-note { from { transform: translateY(4px); opacity: 0 } to { transform: none; opacity: 1 } }
@keyframes rp-struck { from { transform: translateY(-4px); opacity: 0 } to { transform: none; opacity: 1 } }
`;

const TONES = {
  success: 'bg-emerald-500/10 text-emerald-500',
  accent: 'bg-amber-500/10 text-amber-500',
  warning: 'bg-rose-500/10 text-rose-500',
  neutral: 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]',
};
const ORANGE = 'text-orange-500';

function usePrevious(value: string) {
  const [s, setS] = useState({ now: value, was: null as string | null });
  if (s.now !== value) setS({ now: value, was: s.now });
  return s.was;
}

/** A value where only the characters that changed roll over, one after another. */
function Flap({ value, className = '' }: { value: string; className?: string }) {
  const was = usePrevious(value);
  let changed = 0;
  return (
    <span className={`inline-flex ${className}`}>
      <span className="sr-only">{value}</span>
      {[...value].map((ch, i) => {
        const old = was?.[i];
        const moved = was !== null && old !== ch;
        const order = moved ? changed++ : 0;
        const t = `320ms ${EASE} ${order * 60}ms both`;
        return (
          <span aria-hidden key={`${i}-${value.length}`} className="relative inline-block overflow-hidden">
            <span key={`${ch}-${was ?? ''}`} className="inline-block whitespace-pre" style={moved ? { animation: `rp-in ${t}` } : undefined}>
              {ch}
            </span>
            {moved && old !== undefined && (
              <span key={`out-${old}-${value}`} className="absolute left-0 top-0 inline-block whitespace-pre" style={{ animation: `rp-out ${t}` }}>
                {old}
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

function Field({ label, value, issued }: { label: string; value: string; issued: string }) {
  const changed = issued !== value;
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-[var(--text-secondary)]">{label}</p>
      <Flap value={value} className={`text-xl font-semibold tabular-nums tracking-tight transition-colors duration-300 ${changed ? ORANGE : 'text-[var(--text-primary)]'}`} />
      <div className="mt-0.5 h-4">
        {changed && (
          <p className="text-[11px] tabular-nums line-through text-[var(--text-secondary)]" style={{ animation: `rp-struck 240ms ${EASE} 250ms both` }}>
            {issued}
          </p>
        )}
      </div>
    </div>
  );
}

function Barcode({ seed }: { seed: string }) {
  const bars = useMemo(() => {
    let n = 7;
    for (const c of seed) n = (n * 31 + c.charCodeAt(0)) % 2_147_483_647;
    const out: { x: number; w: number }[] = [];
    let x = 0;
    while (x < 200) {
      n = (n * 16_807) % 2_147_483_647;
      const w = 1 + (n % 3);
      n = (n * 16_807) % 2_147_483_647;
      out.push({ x, w });
      x += w + 1 + (n % 3);
    }
    return out;
  }, [seed]);
  return (
    <svg aria-hidden className="h-11 w-full text-[var(--text-primary)]" preserveAspectRatio="none" viewBox="0 0 200 40">
      {bars.map((b) => (
        <rect fill="currentColor" height="40" key={b.x} width={b.w} x={b.x} />
      ))}
    </svg>
  );
}

export default function RentalPass({ pass }: { pass: RentalPassData }) {
  // What the pass said when the page opened: the baseline for "changed".
  const [issued] = useState(pass);
  const notch = (side: 'left' | 'right') => (
    <span className="absolute top-0 w-[11px] h-5 overflow-hidden" style={{ [side]: -1 }}>
      <span className="absolute top-0 w-5 h-5 rounded-full bg-[var(--bg-deep)] border border-[var(--glass-border)]" style={{ left: side === 'left' ? -NOTCH : 0 }} />
    </span>
  );
  return (
    <div className="relative w-full max-w-sm" aria-label={`Rental pass ${pass.reference}, ${pass.status.label}`}>
      <style>{CSS}</style>
      <div className="rounded-3xl border border-[var(--glass-border)] bg-[var(--glass-card-bg)] backdrop-blur-xl text-[var(--text-primary)]">
        <div className="p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 font-semibold text-sm">
              <span className="flex size-6 items-center justify-center rounded-full bg-[var(--accent-amber)] text-stone-900">
                <CarFront aria-hidden className="size-3.5" />
              </span>
              Paradise
              <span className="font-normal text-[var(--text-secondary)] tabular-nums">{pass.reference}</span>
            </p>
            <span className={`relative inline-flex h-6 items-center overflow-hidden rounded-full px-2.5 font-semibold text-[11px] transition-colors duration-300 ${TONES[pass.status.tone]}`}>
              <span key={pass.status.label} style={{ animation: `rp-swap 220ms ${EASE} both` }}>
                {pass.status.label}
              </span>
            </span>
          </div>
          <p className="mt-1.5 truncate text-[13px] font-medium text-[var(--text-secondary)]">{pass.car}</p>

          <div className="mt-5 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="font-extrabold text-4xl tracking-tight">{pass.cityCode}</p>
              <p className="truncate text-xs text-[var(--text-secondary)]">
                Pickup · <Flap value={pass.pickup} className={`tabular-nums transition-colors duration-300 ${pass.pickup === issued.pickup ? '' : ORANGE}`} />
              </p>
            </div>
            <div className="mb-5 flex flex-1 items-center gap-1.5 text-[var(--glass-border)]">
              <span className="h-px flex-1 border-current border-t border-dashed" />
              <CarFront aria-hidden className="size-4 text-[var(--text-secondary)]" />
              <span className="h-px flex-1 border-current border-t border-dashed" />
            </div>
            <div className="min-w-0 text-right">
              <p className="font-extrabold text-4xl tracking-tight">{pass.cityCode}</p>
              <p className="truncate text-xs text-[var(--text-secondary)]">
                <Flap value={pass.drop} className={`tabular-nums transition-colors duration-300 ${pass.drop === issued.drop ? '' : ORANGE}`} /> · Return
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-4 gap-3">
            <Field label="Days" value={pass.days} issued={issued.days} />
            <Field label="Seats" value={pass.seats} issued={issued.seats} />
            <Field label="Fuel" value={pass.fuel} issued={issued.fuel} />
            <Field label="Gear" value={pass.gear} issued={issued.gear} />
          </div>

          <div className="relative mt-2 h-4 text-xs overflow-hidden">
            <p key={pass.note} className="truncate text-[var(--text-secondary)]" style={{ animation: `rp-note 220ms ${EASE} both` }}>
              {pass.note}
            </p>
          </div>
        </div>

        <div className="relative h-5 flex items-center">
          {notch('left')}
          <div className="mx-4 flex-1 border-t-2 border-dashed border-[var(--glass-border)]" />
          {notch('right')}
        </div>

        <div className="flex items-center gap-4 p-5 pt-3">
          <div className="min-w-0 flex-1">
            <Barcode seed={`${pass.driver}${pass.reference}`} />
          </div>
          <div className="shrink-0 text-right leading-tight">
            <p className="text-[11px] text-[var(--text-secondary)]">Driver</p>
            <p className="font-semibold text-sm max-w-[9rem] truncate">{pass.driver}</p>
            <p className="mt-1.5 text-[11px] text-[var(--text-secondary)]">Pickup code</p>
            <p className="font-extrabold text-[15px] tracking-wide tabular-nums text-[var(--accent-amber)]">{pass.reference}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
