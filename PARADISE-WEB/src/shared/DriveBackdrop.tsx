import React, { useEffect, useRef, useState } from 'react';

/*
 * The fleet film (the owner's Thar clip) as a living background, as in the app. The blur and grade are baked into the
 * file (brand/backdrop/make_backdrop.sh), so the browser only plays a small muted loop: a widescreen cut for laptops
 * and a portrait cut for phones. A wash in the page's own background colour sits on top (stronger at the top and the
 * bottom) so text keeps its contrast in both themes. It pauses while the tab is hidden.
 * Inline styles only, so it also works in the admin panel (which has its own stylesheet, not Tailwind).
 *   fixed   stays put while the page scrolls (whole-page background); otherwise it fills its positioned parent
 *   wash    false when the page already darkens it
 *   bgVar   the CSS variable holding the page background ('--bg-deep' on the website, '--bg' in the admin panel)
 *   zIndex  0 on pages whose content sits at z-index 10; -1 behind normal content (the admin panel)
 */
const TALL = '(max-aspect-ratio: 4/5)';

export default function DriveBackdrop({
  fixed = true,
  wash = true,
  strength = 1,
  bgVar = '--bg-deep',
  zIndex = 0,
}: {
  fixed?: boolean;
  wash?: boolean;
  /** 1 = normal wash, higher = darker. */
  strength?: number;
  bgVar?: string;
  zIndex?: number;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [tall, setTall] = useState(() => typeof window !== 'undefined' && window.matchMedia(TALL).matches);

  useEffect(() => {
    const mq = window.matchMedia(TALL);
    const on = () => setTall(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  // Pages with the film switch their frosted panels to near-solid (see .has-film in index.html and admin.css).
  // (Only for a whole-page film; the Home hero's film sits behind a few small cards.)
  useEffect(() => {
    if (!fixed) return;
    document.documentElement.classList.add('has-film');
    return () => document.documentElement.classList.remove('has-film');
  }, [fixed]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const sync = () => (document.hidden ? v.pause() : void v.play().catch(() => undefined));
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [tall]);

  const cut = tall ? 'tall' : 'wide';
  const a = (x: number) => `color-mix(in srgb, var(${bgVar}) ${Math.min(100, Math.round(x * 100 * strength))}%, transparent)`;
  const fill: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
  return (
    <div aria-hidden className="drive-backdrop" style={{ position: fixed ? 'fixed' : 'absolute', inset: 0, zIndex, pointerEvents: 'none', overflow: 'hidden', contain: 'strict', transform: 'translateZ(0)' }}>
      <video
        key={cut}
        ref={video}
        style={{ ...fill, objectFit: 'cover' }}
        src={`/brand/drive-loop-${cut}.mp4`}
        poster={`/brand/drive-still-${cut}.jpg`}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        disablePictureInPicture
      />
      {wash && <div style={{ ...fill, background: `linear-gradient(to bottom, ${a(0.84)} 0%, ${a(0.6)} 22%, ${a(0.5)} 50%, ${a(0.7)} 78%, ${a(0.93)} 100%)` }} />}
    </div>
  );
}
