import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { BorderBeam, type BorderBeamProps } from 'border-beam';

const readPageTheme = (): 'dark' | 'light' =>
  typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';

let cachedTheme: 'dark' | 'light' = readPageTheme();
const themeListeners = new Set<() => void>();
let themeObserver: MutationObserver | null = null;

function subscribePageTheme(cb: () => void) {
  themeListeners.add(cb);
  if (typeof document !== 'undefined' && !themeObserver) {
    cachedTheme = readPageTheme();
    themeObserver = new MutationObserver(() => {
      const next = readPageTheme();
      if (next !== cachedTheme) {
        cachedTheme = next;
        themeListeners.forEach((fn) => fn());
      }
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  return () => {
    themeListeners.delete(cb);
    if (themeListeners.size === 0 && themeObserver) {
      themeObserver.disconnect();
      themeObserver = null;
    }
  };
}

/** Single shared observer for `<html data-theme>` across all GoldBeam instances. */
function usePageTheme(): 'dark' | 'light' {
  return useSyncExternalStore(subscribePageTheme, () => cachedTheme, () => 'dark');
}

/**
 * The owner chose (21 Nov 2026) to animate the beam for every visitor, including those whose device asks for
 * reduced motion. In that case the library stops its own rotation and fade-in, so the rotation is driven here
 * by a plain CSS animation of the beam angle instead (a slow, thin edge light).
 */
const ALWAYS_MOVE = `
@keyframes paradise-beam-spin-{id} { from { --beam-angle-{id}: 0deg; } to { --beam-angle-{id}: 360deg; } }
@media (prefers-reduced-motion: reduce) {
  [data-beam="{id}"][data-active] { --beam-opacity-{id}: 1; animation: paradise-beam-spin-{id} 4s linear infinite !important; }
}`;

/**
 * Paradise's cards are large, solid glass, and the library's default beam (a 1 px white line at ~26% opacity,
 * with its glow painted underneath the card) was nearly invisible on them. Here the travelling line is a
 * 2.5 px champagne-gold light with a bright head and a long fading tail, drawn above the card's edge, and the
 * glow is lifted above the card with a screen blend (it only adds light at the edge, never covers text).
 */
const ON_SOLID_CARDS = `
[data-beam="{id}"][data-active]::before, [data-beam="{id}"][data-fading]::before { z-index: 1; mix-blend-mode: screen; pointer-events: none; }
[data-beam="{id}"][data-active]::after, [data-beam="{id}"][data-fading]::after { z-index: 2; padding: 3px; pointer-events: none; animation: none;
  opacity: var(--beam-opacity-{id});
  background: conic-gradient(from var(--beam-angle-{id}),
    transparent 0%, transparent 52%,
    rgba(201,163,106,0.25) 64%, rgba(217,188,134,0.7) 76%, rgba(243,221,174,0.95) 84%,
    #fff3d6 87%, rgba(243,221,174,0.9) 89%, rgba(201,163,106,0.2) 94%, transparent 100%);
  filter: drop-shadow(0 0 6px rgba(243,200,120,0.85)); }`;

/**
 * The library animates its beam angle on the card wrapper as an *inherited* registered property, so every element of
 * the card was re-styled on every frame (the whole booking form, the whole sign-in card). The beam itself is drawn by
 * the wrapper's own ::before/::after (and the bloom layer), which still inherit the moving value; the card's content
 * gets a fixed value here, so its style stays unchanged and the per-frame style work stops at the wrapper.
 * Measured (admin sign-in, phone CPU): 38 → 13 elements re-styled per frame.
 */
const KEEP_CONTENT_STILL = `
[data-beam="{id}"] > :not([data-beam-bloom]) { --beam-angle-{id}: 0deg; --beam-opacity-{id}: 0; }`;

/**
 * Phones and touch screens keep the travelling gold line but not its glow: the glow is a blurred copy of the card
 * (blur + brightness + an animated hue filter) repainted on every frame, which made scrolling stutter on phones
 * (T-70: home page, phone CPU, 12.5% of frames slow).
 */
const LIGHT_ON_PHONES = `
@media (hover: none), (max-width: 760px) {
  [data-beam="{id}"] [data-beam-bloom] { display: none !important; }
}`;

/**
 * Paradise's border beam (border-beam by Libraries.dev): a slow gold light travelling around a card's edge.
 * Used sparingly, on the one card per page that matters most.
 */
export function GoldBeam({
  children,
  size = 'md',
  strength = 1,
  brightness = 1.8,
  glowSize = 1.25,
  hueRange = 8,
  hover = false,
  active,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  ...rest
}: { children: ReactNode; /** Light up only while the pointer is over the card or it has keyboard focus (lists of cards). */ hover?: boolean } & Omit<BorderBeamProps, 'children' | 'theme' | 'colorVariant' | 'css'>) {
  const theme = usePageTheme();
  const [hovered, setHovered] = useState(false);
  return (
    <BorderBeam
      size={size}
      colorVariant="gold"
      theme={theme}
      strength={strength}
      brightness={brightness}
      glowSize={glowSize}
      hueRange={hueRange}
      css={ALWAYS_MOVE + ON_SOLID_CARDS + KEEP_CONTENT_STILL + LIGHT_ON_PHONES}
      active={hover ? hovered : (active ?? true)}
      onMouseEnter={(e) => {
        if (hover) setHovered(true);
        onMouseEnter?.(e);
      }}
      onMouseLeave={(e) => {
        if (hover) setHovered(false);
        onMouseLeave?.(e);
      }}
      onFocus={(e) => {
        if (hover) setHovered(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        if (hover && !e.currentTarget.contains(e.relatedTarget as Node | null)) setHovered(false);
        onBlur?.(e);
      }}
      {...rest}
    >
      {children}
    </BorderBeam>
  );
}
