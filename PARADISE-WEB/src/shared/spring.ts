/**
 * Tiny spring engine (the motion studies' shared/motion.js, typed): a = −k(x − target) − c·v, mass 1, stepped 4 times
 * per frame with the frame time capped at 1/30 s. One requestAnimationFrame loop drives every registered component and
 * stops itself when nothing is moving.
 */
export interface Spring {
  x: number;
  v: number;
  t: number;
  k: number;
  c: number;
}

export const spring = (x: number, k = 400, c = 30): Spring => ({ x, v: 0, t: x, k, c });

export function step(s: Spring, dt: number) {
  const a = -s.k * (s.x - s.t) - s.c * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
}

export const settled = (s: Spring) => Math.abs(s.x - s.t) < 0.0005 && Math.abs(s.v) < 0.0005;
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

type Loop = { frame: (dt: number) => boolean; render: () => void };
const loops = new Set<Loop>();
let raf = 0;
let last = 0;

function tick(now: number) {
  const dt = Math.min((now - last) / 1000, 1 / 30);
  last = now;
  let busy = false;
  for (const l of loops) {
    for (let i = 0; i < 4; i++) busy = l.frame(dt / 4) || busy;
    l.render();
  }
  raf = busy ? requestAnimationFrame(tick) : 0;
}

/** Registers a component's frame/render pair. `frame` returns true while anything still moves. */
export function register(l: Loop) {
  loops.add(l);
  return () => loops.delete(l);
}

/** Wakes the loop after a target changed. */
export function kick() {
  if (raf) return;
  last = performance.now();
  raf = requestAnimationFrame(tick);
}
