import React, { useEffect, useRef } from 'react';
import { clamp, kick, register, settled, spring, step, type Spring } from './spring';

/*
 * Step progress: the "Step Progress" motion study (designbookmark.com/motion, step-progress), the same springs as the
 * app and the original (stiffness / damping, mass 1):
 *   the amber line runs to the current step 160/22 · a finished step fills 260/24 and its tick draws itself 140/20
 *   (0.12 s later) · the step you arrive at pops (from 70 % with a kick, 500/14) · the current step lights up 300/26.
 * Finished steps and the line in amber with a dark tick; the current step in the text colour (the original's
 * "inverse" dot). Earlier steps can be clicked to go back.
 */

interface Dot {
  f: Spring;
  c: Spring;
  p: Spring;
  on: Spring;
}

export default function StepProgress({ steps, current, complete = false, onStep }: { steps: string[]; current: number; complete?: boolean; onStep?: (i: number) => void }) {
  const n = steps.length;
  const bar = useRef<HTMLSpanElement>(null);
  const dotEls = useRef<(HTMLButtonElement | null)[]>([]);
  const numEls = useRef<(HTMLSpanElement | null)[]>([]);
  const tickEls = useRef<(SVGPathElement | null)[]>([]);
  const model = useRef<{ L: Spring; dots: Dot[]; timers: number[] } | null>(null);
  if (!model.current) {
    model.current = {
      L: spring(0, 160, 22),
      dots: steps.map(() => ({ f: spring(0, 260, 24), c: spring(0, 140, 20), p: spring(1, 500, 14), on: spring(0, 300, 26) })),
      timers: [],
    };
  }

  useEffect(() => {
    const m = model.current!;
    return register({
      frame(dt) {
        let busy = false;
        for (const s of [m.L, ...m.dots.flatMap((d) => [d.f, d.c, d.p, d.on])]) {
          step(s, dt);
          busy = busy || !settled(s);
        }
        return busy;
      },
      render() {
        if (bar.current) bar.current.style.transform = `scaleX(${clamp(m.L.x, 0, 1).toFixed(4)})`;
        m.dots.forEach((d, i) => {
          const el = dotEls.current[i];
          if (!el) return;
          const f = clamp(d.f.x, 0, 1);
          const o = clamp(d.on.x, 0, 1);
          el.style.background =
            f > 0.01
              ? `color-mix(in srgb, var(--accent-amber) ${(f * 100).toFixed(1)}%, var(--surface-elevated))`
              : o > 0.01
                ? `color-mix(in srgb, var(--text-primary) ${(o * 100).toFixed(1)}%, var(--surface-elevated))`
                : '';
          el.style.color = o > 0.5 ? 'var(--bg-deep)' : '';
          el.style.transform = `scale(${d.p.x.toFixed(4)})`;
          const num = numEls.current[i];
          if (num) num.style.opacity = (1 - f).toFixed(3);
          const t = tickEls.current[i];
          if (t) t.style.strokeDashoffset = (22 * (1 - clamp(d.c.x, 0, 1))).toFixed(2);
        });
      },
    });
  }, []);

  useEffect(() => {
    const m = model.current!;
    m.timers.forEach((t) => clearTimeout(t));
    m.timers = [];
    m.L.t = current / (n - 1);
    m.dots.forEach((d, k) => {
      const done = complete || k < current;
      d.f.t = done ? 1 : 0;
      d.on.t = k === current && !done ? 1 : 0;
      if (done) m.timers.push(window.setTimeout(() => ((d.c.t = 1), kick()), 120));
      else d.c.t = 0;
    });
    const arrived = m.dots[current];
    if (arrived) {
      arrived.p.x = 0.7;
      arrived.p.v = 6;
    }
    kick();
  }, [current, complete, n]);

  return (
    <div className="w-full max-w-xl mx-auto select-none" role="progressbar" aria-valuemin={1} aria-valuemax={n} aria-valuenow={current + 1} aria-label={`Step ${current + 1} of ${n}: ${steps[current]}`}>
      <div className="relative h-8 mx-4">
        <span className="absolute left-0 right-0 top-[14px] h-1 rounded-full bg-[var(--glass-border)]" />
        <span ref={bar} className="absolute left-0 right-0 top-[14px] h-1 rounded-full bg-[var(--accent-amber)] origin-left" style={{ transform: 'scaleX(0)' }} />
        {steps.map((s, i) => (
          <button
            key={s}
            type="button"
            ref={(el) => {
              dotEls.current[i] = el;
            }}
            disabled={!(onStep && i < current)}
            onClick={() => onStep?.(i)}
            aria-label={i < current ? `Back to ${s}` : s}
            className="absolute top-0 w-8 h-8 -ml-4 rounded-full grid place-items-center text-[13px] font-bold text-[var(--text-secondary)] bg-[var(--surface-elevated)] border border-[var(--glass-border)] disabled:cursor-default enabled:cursor-pointer"
            style={{ left: `${(i / (n - 1)) * 100}%` }}
          >
            <span
              ref={(el) => {
                numEls.current[i] = el;
              }}
              className="absolute"
            >
              {i + 1}
            </span>
            <svg viewBox="0 0 24 24" className="absolute w-4 h-4" fill="none" stroke="#1A1206" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path
                ref={(el) => {
                  tickEls.current[i] = el;
                }}
                d="M5 12.5l4.5 4.5L19 7.5"
                style={{ strokeDasharray: 22, strokeDashoffset: 22 }}
              />
            </svg>
          </button>
        ))}
      </div>
      <div className="relative h-[18px] mt-2.5 mx-4">
        {steps.map((s, i) => (
          <span
            key={s}
            className={`absolute top-0 -translate-x-1/2 whitespace-nowrap text-xs font-semibold transition-colors duration-300 ${i <= current || complete ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}
            style={{ left: `${(i / (n - 1)) * 100}%` }}
          >
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}

