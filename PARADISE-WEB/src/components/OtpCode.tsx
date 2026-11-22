import React, { useEffect, useRef } from 'react';

/*
 * Six-box code entry: the "OTP code" motion study (designbookmark.com/motion, otp-code) rebuilt in React, with the
 * original spring engine (a = −k(x − target) − c·v, mass 1, 4 sub-steps per frame, frame time capped at 1/30 s)
 * and the original values (stiffness / damping):
 *   a new digit drops 14 px into place 520/16 and fades in 400/28; the active box lights up 300/26;
 *   on a full code the gaps close 260/24 (0.25 s later) and the boxes run into one pill;
 *   it turns green and says "Verified" 220/28 once the server has accepted the code.
 * A wrong code pulls the pill apart, shakes it and tints it red. One hidden input takes the keystrokes, so
 * SMS / email autofill ("one-time-code") and paste work.
 */

export type OtpStatus = 'idle' | 'checking' | 'verified' | 'error';

type Spring = { x: number; v: number; t: number; k: number; c: number };
const S = (x: number, k: number, c: number): Spring => ({ x, v: 0, t: x, k, c });
const N = 6;
const GAP0 = 8;
const H = 60;
const R = 16; // the site's rounded-2xl
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export const OtpCode: React.FC<{ value: string; onChange: (v: string) => void; status?: OtpStatus; autoFocus?: boolean; label?: string }> = ({ value, onChange, status = 'idle', autoFocus, label = '6-digit code' }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const boxesEl = useRef<HTMLDivElement>(null);
  const okEl = useRef<HTMLDivElement>(null);
  const inp = useRef<HTMLInputElement>(null);
  const els = useRef<Array<{ el: HTMLDivElement | null; d: HTMLSpanElement | null; car: HTMLSpanElement | null }>>(Array.from({ length: N }, () => ({ el: null, d: null, car: null })));
  const st = useRef({
    bx: Array.from({ length: N }, () => ({ y: S(0, 520, 16), o: S(0, 400, 28), a: S(0, 300, 26), shown: '' })),
    M: S(0, 260, 24),
    G: S(0, 220, 28),
    E: S(0, 300, 26),
    X: S(0, 520, 12),
    val: '',
    status: 'idle' as OtpStatus,
    focused: false,
    clock: 0,
  });
  const timers = useRef<number[]>([]);
  const later = (ms: number, f: () => void) => timers.current.push(window.setTimeout(f, ms));
  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  // Digits: a new one drops in with a bounce; a removed one fades out (its glyph stays until it is gone).
  useEffect(() => {
    const s = st.current;
    const v = value.replace(/\D/g, '').slice(0, N);
    for (let i = 0; i < N; i++) {
      const c = v[i] || '';
      const b = s.bx[i]!;
      const d = els.current[i]?.d;
      if (c && b.shown !== c) {
        b.shown = c;
        if (d) d.textContent = c;
        b.y.x = -14;
        b.y.v = 0;
        b.o.x = 0;
        b.o.t = 1;
      }
      if (!c && b.shown) {
        b.shown = '';
        b.o.t = 0;
      }
    }
    s.val = v;
  }, [value]);

  // Status: merge while checking, green when verified, apart + shake + red on a wrong code.
  useEffect(() => {
    const s = st.current;
    s.status = status;
    clearTimers();
    if (status === 'checking') {
      s.E.t = 0;
      later(250, () => (s.M.t = 1));
    } else if (status === 'verified') {
      s.M.t = 1;
      later(300, () => (s.G.t = 1));
    } else if (status === 'error') {
      s.M.t = 0;
      s.G.t = 0;
      s.E.t = 1;
      s.X.v += 700;
      later(1000, () => (s.E.t = 0));
    } else {
      s.M.t = 0;
      s.G.t = 0;
    }
    return clearTimers;
  }, [status]);

  // One animation loop, like the original's motion.js.
  useEffect(() => {
    const s = st.current;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const step = (p: Spring, dt: number) => {
      const c = reduce ? 2 * Math.sqrt(p.k) : p.c;
      const a = -p.k * (p.x - p.t) - c * p.v;
      p.v += a * dt;
      p.x += p.v * dt;
    };
    let last = performance.now();
    let raf = 0;
    const loop = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      s.clock += dt;
      const busy = s.status === 'checking' || s.status === 'verified';
      for (let k = 0; k < 4; k++) {
        s.bx.forEach((b, i) => {
          b.a.t = !busy && s.focused && i === Math.min(s.val.length, N - 1) ? 1 : 0;
          step(b.y, dt / 4);
          step(b.o, dt / 4);
          step(b.a, dt / 4);
        });
        [s.M, s.G, s.E, s.X].forEach((p) => step(p, dt / 4));
      }
      render();
      raf = requestAnimationFrame(loop);
    };
    const render = () => {
      const host = wrap.current;
      const row = boxesEl.current;
      if (!host || !row) return;
      const W = host.offsetWidth;
      const bw = Math.min(52, (W - GAP0 * (N - 1)) / N);
      const m = clamp(s.M.x, 0, 1);
      const gap = GAP0 * (1 - m);
      const total = bw * N + gap * (N - 1);
      const left0 = (W - total) / 2;
      const g = clamp(s.G.x, 0, 1);
      const e = clamp(s.E.x, 0, 1);
      row.style.transform = `translateX(${s.X.x.toFixed(2)}px)`;
      // Whole-pixel positions, so joined boxes meet exactly: no overlap (darker seams on see-through glass) and no hairline gaps.
      const lefts = Array.from({ length: N }, (_, i) => Math.round(left0 + i * (bw + gap)));
      els.current.forEach((x, i) => {
        const b = s.bx[i]!;
        if (!x.el || !x.d || !x.car) return;
        x.el.style.left = `${lefts[i]}px`;
        // Each box grows into the closing gap but never past the next box; at m = 1 they meet edge to edge as one pill.
        x.el.style.width = `${i < N - 1 ? Math.min(Math.round(bw + GAP0 * m), lefts[i + 1]! - lefts[i]!) : Math.round(bw)}px`;
        // Inner corners square off as the boxes join; outer corners stay round.
        const r = R * (1 - m);
        x.el.style.borderRadius = i === 0 ? `${R}px ${r}px ${r}px ${R}px` : i === N - 1 ? `${r}px ${R}px ${R}px ${r}px` : `${r}px`;
        const a = clamp(b.a.x, 0, 1);
        const base = a > 0.01 ? `color-mix(in srgb, rgba(245,158,11,0.18) ${(a * 100).toFixed(1)}%, var(--surface-elevated))` : 'var(--surface-elevated)';
        const fill = g > 0.01 ? `color-mix(in srgb, #10b981 ${(g * 100).toFixed(1)}%, var(--surface-elevated))` : base;
        x.el.style.background = e > 0.01 ? `color-mix(in srgb, rgba(244,63,94,0.22) ${(e * 100).toFixed(1)}%, ${fill})` : fill;
        const ring = e > 0.01 ? `rgba(244,63,94,${(0.7 * e).toFixed(3)})` : a > 0.01 ? `rgba(251,191,36,${(0.85 * a * (1 - m)).toFixed(3)})` : `rgba(255,255,255,${(0.08 * (1 - m)).toFixed(3)})`;
        // Outlines fade out as the boxes join, so the pill has no lines inside it.
        x.el.style.boxShadow = m > 0.5 && e < 0.5 ? 'none' : `inset 0 0 0 ${a > 0.5 && e < 0.5 ? 2 : 1}px ${ring}`;
        if (!b.shown && clamp(b.o.x, 0, 1) < 0.01) x.d.textContent = '';
        x.d.style.opacity = (clamp(b.o.x, 0, 1) * (1 - g)).toFixed(3);
        x.d.style.transform = `translateY(${b.y.x.toFixed(2)}px)`;
        x.car.style.opacity = a > 0.5 && !s.val[i] && (s.clock * 1.8) % 2 < 1.2 ? '1' : '0';
      });
      if (okEl.current) {
        okEl.current.style.opacity = clamp(s.G.x * 1.6 - 0.5, 0, 1).toFixed(3);
        okEl.current.style.transform = `translateY(${((1 - g) * 8).toFixed(2)}px)`;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const busy = status === 'checking' || status === 'verified';
  return (
    <div ref={wrap} className="relative w-full" style={{ height: H }} onClick={() => inp.current?.focus()}>
      <div ref={boxesEl} className="absolute inset-0">
        {Array.from({ length: N }, (_, i) => (
          <div
            key={i}
            ref={(el) => {
              els.current[i]!.el = el;
            }}
            className="absolute top-0 grid place-items-center"
            style={{ height: H, background: 'var(--surface-elevated)', willChange: 'transform,width,left' }}
          >
            <span
              ref={(el) => {
                els.current[i]!.d = el;
              }}
              className="block text-[26px] font-bold tabular-nums text-[var(--text-primary)]"
              style={{ opacity: 0, willChange: 'transform,opacity' }}
            />
            <span
              ref={(el) => {
                els.current[i]!.car = el;
              }}
              className="absolute left-1/2 -ml-px w-[2px] rounded-sm bg-[var(--text-primary)]"
              style={{ height: 26, top: (H - 26) / 2, opacity: 0 }}
            />
          </div>
        ))}
        <div ref={okEl} className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-[18px] font-bold text-white" style={{ opacity: 0 }}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          <span>Verified</span>
        </div>
      </div>
      <input
        ref={inp}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, N))}
        onFocus={() => (st.current.focused = true)}
        onBlur={() => (st.current.focused = false)}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={N}
        autoFocus={autoFocus}
        readOnly={busy}
        aria-label={status === 'verified' ? 'Code verified' : label}
        aria-invalid={status === 'error' || undefined}
        className="absolute inset-0 z-[2] h-full w-full cursor-text border-0 opacity-0"
        style={{ caretColor: 'transparent', fontSize: 16 }}
      />
    </div>
  );
};
