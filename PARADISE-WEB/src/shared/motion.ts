import { useEffect, useState } from 'react';

/*
 * Shared motion helpers for the website and the web admin (styles in ./fx.css). No React state changes per frame:
 * everything here writes attributes and CSS custom properties directly.
 *
 *   initMotion(spotlight)   once per app. Starts:
 *     - one IntersectionObserver for the whole page:
 *         [data-reveal]           its children rise in (staggered) the first time it enters the viewport
 *         [data-reveal-item]      the items on screen when a list first shows rise in, staggered. Items below the
 *                                 fold are shown at once (not hidden), so the browser paints them ahead of the scroll:
 *                                 hidden cards revealed mid-scroll cost frames (fleet: 1-1.7 % of frames over 25 ms)
 *         .reveal-on-scroll       gets .active the first time it enters the viewport (Home's older reveal)
 *         [data-pause-offscreen]  gets [data-offscreen] while it is out of view, which pauses every CSS animation inside
 *                                 (running animations are re-styled every frame, even off-screen)
 *       New elements are picked up by a MutationObserver (scanned at most once per frame).
 *     - the card spotlight: one passive pointermove listener for the document, throttled to one write per frame. The
 *       card under a fine pointer gets [data-hot] and --mx/--my (px inside the card); its ::after glow follows with a
 *       transform (composited, no repaint).
 *   startScrollQuiet()      phones: [data-scrolling] on <html> while a finger scrolls (pauses the gold beams).
 *   useScrolledPast(px)     true once the page is scrolled more than px (a 1 px sentinel watched by an
 *                           IntersectionObserver: no scroll listener, no layout reads while scrolling).
 */

let started = false;
/** List items on screen within this time of being added get the staggered entrance; the rest just appear. */
const ENTRANCE_MS = 1200;

export function initMotion(spotlight: string) {
  if (started || typeof window === 'undefined') return;
  started = true;
  startViewportWatch();
  startSpotlight(spotlight);
  startScrollQuiet();
}

/**
 * Phones and touch screens: while a finger is scrolling, <html> carries [data-scrolling] and the gold border beams
 * pause (fx.css); they resume 180 ms after the page stops. The beam re-styles and repaints its card on every frame,
 * which on a real phone cost scroll frames (T-70). One passive listener; the attribute changes twice per gesture.
 */
function startScrollQuiet() {
  const touch = window.matchMedia('(hover: none), (max-width: 760px)');
  let timer = 0;
  const root = document.documentElement;
  const onScroll = () => {
    if (!touch.matches) return;
    if (!timer) root.setAttribute('data-scrolling', '');
    else window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = 0;
      root.removeAttribute('data-scrolling');
    }, 180);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
}

function startViewportWatch() {
  if (!('IntersectionObserver' in window)) {
    // Very old browsers: show everything, pause nothing.
    document.documentElement.classList.add('fx-no-io');
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      let k = 0;
      for (const e of entries) {
        const el = e.target as HTMLElement;
        if (el.hasAttribute('data-pause-offscreen')) {
          el.toggleAttribute('data-offscreen', !e.isIntersecting);
        }
        if (el.hasAttribute('data-reveal-item')) {
          if (e.isIntersecting && performance.now() - (since.get(el) ?? 0) < ENTRANCE_MS) {
            el.style.animationDelay = `${Math.min(k++, 6) * 70}ms`;
          } else {
            el.setAttribute('data-instant', '');
          }
          el.classList.add('is-in');
          io.unobserve(el);
          continue;
        }
        if (e.isIntersecting && (el.hasAttribute('data-reveal') || el.classList.contains('reveal-on-scroll'))) {
          el.classList.add(el.classList.contains('reveal-on-scroll') ? 'active' : 'is-in');
          if (!el.hasAttribute('data-pause-offscreen')) io.unobserve(el);
        }
      }
    },
    // Any visible pixel counts: a reveal starts as the element comes in, and nothing on screen is ever paused.
    { rootMargin: '0px', threshold: 0 },
  );
  const since = new WeakMap<Element, number>();
  const scan = () => {
    queued = false;
    const now = performance.now();
    document.querySelectorAll('[data-reveal], [data-reveal-item], .reveal-on-scroll, [data-pause-offscreen]').forEach((el) => {
      if (since.has(el)) return;
      since.set(el, now);
      io.observe(el);
    });
  };
  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(scan);
  };
  new MutationObserver(queue).observe(document.body, { childList: true, subtree: true });
  queue();
}

function startSpotlight(selector: string) {
  // Only for a mouse or trackpad; touch screens get the press feedback instead.
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  let card: HTMLElement | null = null;
  let x = 0;
  let y = 0;
  let raf = 0;

  const place = (el: HTMLElement) => {
    // Read first, then write (once per frame): the read finds layout clean, so it costs nothing.
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${Math.round(x - r.left)}px`);
    el.style.setProperty('--my', `${Math.round(y - r.top)}px`);
  };
  const leave = () => {
    card?.removeAttribute('data-hot');
    card = null;
  };
  const write = () => {
    raf = 0;
    if (card) place(card);
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || !fine.matches) return;
    x = e.clientX;
    y = e.clientY;
    const target = (e.target instanceof Element ? e.target.closest(selector) : null) as HTMLElement | null;
    if (target !== card) {
      leave();
      if (target) {
        card = target;
        place(target); // the glow starts under the pointer, never slides in from a corner
        target.setAttribute('data-hot', '');
      }
      return;
    }
    if (card && !raf) raf = requestAnimationFrame(write);
  };
  document.addEventListener('pointermove', onMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', leave, { passive: true });
  window.addEventListener('blur', leave);
}

/** True once the page is scrolled further than `px` (no scroll listener; see the file comment). */
export function useScrolledPast(px: number) {
  const [past, setPast] = useState(() => typeof window !== 'undefined' && window.scrollY > px);
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const s = document.createElement('div');
    s.setAttribute('aria-hidden', 'true');
    s.style.cssText = `position:absolute;left:0;top:${px}px;width:1px;height:1px;pointer-events:none;visibility:hidden`;
    document.body.appendChild(s);
    const io = new IntersectionObserver(([e]) => setPast(e.boundingClientRect.top < 0 && !e.isIntersecting));
    io.observe(s);
    return () => {
      io.disconnect();
      s.remove();
    };
  }, [px]);
  return past;
}

/** For an <img>: fades the picture in once it has loaded (with [data-fade] in fx.css), no blank flash, no pop. */
export const fadeIn = {
  'data-fade': '',
  ref: (img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth) img.setAttribute('data-loaded', '');
  },
  onLoad: (e: { currentTarget: HTMLImageElement }) => e.currentTarget.setAttribute('data-loaded', ''),
  // A broken picture shows its alt text as before instead of staying invisible.
  onError: (e: { currentTarget: HTMLImageElement }) => e.currentTarget.setAttribute('data-loaded', ''),
} as const;
