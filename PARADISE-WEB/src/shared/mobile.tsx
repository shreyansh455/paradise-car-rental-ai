import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Check, Loader2 } from 'lucide-react';
import { useBackToClose } from './history';

/*
 * App-like pieces for phones and tablets, shared by the website and the admin panel (styles in fx.css, "mobile kit").
 * They mirror the Android app: SlideToConfirm (payments), a bottom sheet that is dragged down to close, and haptics.
 */

/** A short vibration on phones that support it (Android Chrome); nothing elsewhere. */
export function haptic(kind: 'tap' | 'success' | 'warn' = 'tap') {
  try {
    navigator.vibrate?.(kind === 'success' ? [12, 40, 18] : kind === 'warn' ? [30, 40, 30] : 10);
  } catch {
    /* not allowed here */
  }
}

/** The browser's "install this app" offer (Android Chrome), when it has made one. */
export function useInstallPrompt(): [boolean, () => void] {
  const [evt, setEvt] = useState<{ prompt: () => void; userChoice: Promise<{ outcome: string }> } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      setEvt(e as unknown as { prompt: () => void; userChoice: Promise<{ outcome: string }> });
    };
    window.addEventListener('beforeinstallprompt', on);
    return () => window.removeEventListener('beforeinstallprompt', on);
  }, []);
  const install = () => {
    if (!evt) return;
    evt.prompt();
    void evt.userChoice.then((c) => c.outcome === 'accepted' && setEvt(null));
  };
  return [Boolean(evt), install];
}

/** True on touch screens (phones, tablets): where sliding beats a click. */
export function useTouch() {
  const q = '(hover: none) and (pointer: coarse)';
  const [touch, setTouch] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setTouch(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return touch;
}

/**
 * Slide the gold knob to the end to confirm (as the app's payment slider). Letting go early springs it back.
 * Keyboard and screen readers: the knob is a button; Enter or Space confirms.
 */
export function SlideToConfirm({ label, onConfirm, disabled, busy, done }: { label: string; onConfirm: () => void; disabled?: boolean; busy?: boolean; done?: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ start: number; max: number; x: number } | null>(null);
  const [x, setX] = useState(0);
  const [moving, setMoving] = useState(false);
  const locked = disabled || busy || done;
  const max = () => {
    const t = track.current, k = knob.current;
    return t && k ? t.clientWidth - k.clientWidth - 8 : 1;
  };
  // Back to the start when it becomes usable again (a failed payment, a new booking).
  useEffect(() => {
    if (!busy && !done) setX(0);
  }, [busy, done]);
  const finish = () => {
    setX(max());
    haptic('success');
    onConfirm();
  };
  const pct = Math.min(1, x / Math.max(1, max()));
  return (
    <div
      ref={track}
      className={`slide-confirm ${locked ? 'is-locked' : ''} ${done ? 'is-done' : ''}`}
      style={{ ['--p' as string]: pct }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const nx = Math.min(d.max, Math.max(0, d.x + e.clientX - d.start));
        setX(nx);
      }}
      onPointerUp={() => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        setMoving(false);
        if (x >= d.max * 0.86) finish();
        else setX(0);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setMoving(false);
        setX(0);
      }}
    >
      <div className="slide-fill" />
      <span className="slide-label" aria-hidden>
        {done ? 'Done' : busy ? 'Processing…' : label}
      </span>
      <button
        ref={knob}
        type="button"
        className={`slide-knob ${moving ? 'is-moving' : ''}`}
        style={{ transform: `translateX(${x}px)` }}
        disabled={locked}
        aria-label={`${label}. Slide to the end, or press Enter`}
        onPointerDown={(e) => {
          if (locked) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          track.current?.setPointerCapture?.(e.pointerId);
          drag.current = { start: e.clientX, max: max(), x };
          setMoving(true);
          haptic();
        }}
        onKeyDown={(e) => {
          if (!locked && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            finish();
          }
        }}
      >
        {done ? <Check size={22} /> : busy ? <Loader2 size={22} className="animate-spin" /> : <ChevronRight size={24} />}
      </button>
    </div>
  );
}

/**
 * A bottom sheet as in the app: slides up, has a handle, and closes when dragged down, on a tap outside, Esc or Back.
 * On wide screens it shows as a centred card.
 */
export function BottomSheet({ open, onClose, title, children, label }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; label?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; t: number } | null>(null);
  const [dy, setDy] = useState(0);
  const [leaving, setLeaving] = useState(false);
  useBackToClose(open, onClose);
  useEffect(() => {
    if (!open) return;
    setDy(0);
    setLeaving(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
    };
  }, [open, onClose]);
  if (!open) return null;
  const close = () => {
    setLeaving(true);
    window.setTimeout(onClose, 220);
  };
  return createPortal(
    <div className={`bsheet-root ${leaving ? 'is-leaving' : ''}`} role="dialog" aria-modal="true" aria-label={label ?? (typeof title === 'string' ? title : 'Sheet')}>
      <div className="bsheet-backdrop" onClick={close} />
      <div ref={panel} className="bsheet" style={{ transform: dy ? `translateY(${dy}px)` : undefined, transition: drag.current ? 'none' : undefined }}>
        <div
          className="bsheet-grab"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            drag.current = { y: e.clientY, t: performance.now() };
          }}
          onPointerMove={(e) => {
            if (drag.current) setDy(Math.max(0, e.clientY - drag.current.y));
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            if (!d) return;
            const moved = e.clientY - d.y;
            const speed = moved / Math.max(1, performance.now() - d.t);
            const h = panel.current?.clientHeight ?? 400;
            if (moved > h * 0.28 || speed > 0.7) close();
            else setDy(0);
          }}
        >
          <span className="bsheet-handle" />
          {title ? <div className="bsheet-title">{title}</div> : null}
        </div>
        <div className="bsheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
