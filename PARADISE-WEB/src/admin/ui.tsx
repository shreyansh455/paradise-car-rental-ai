import React, { useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Car, Check, Loader2, X } from 'lucide-react';
import type { FleetUnit } from '../../../shared/api-types';
import { km, type Tone } from './lib';
import { ApiError } from './api';
import { fadeIn } from '../shared/motion';

export function Card({ children, className = '', glow, onClick }: { children: ReactNode; className?: string; glow?: boolean; onClick?: () => void }) {
  return (
    <div className={`card fx-card ${glow ? 'card-glow' : ''} ${onClick ? 'card-click' : ''} ${className}`} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? (e) => (e.key === 'Enter' || e.key === ' ') && onClick() : undefined}>
      {children}
    </div>
  );
}

export const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`pill pill-${tone}`}>{children}</span>;

export function Button({ variant = 'secondary', busy, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; busy?: boolean }) {
  return (
    <button className={`btn btn-${variant} ${className}`} disabled={busy || rest.disabled} {...rest}>
      {busy ? <Loader2 size={16} className="spin" /> : null}
      {children}
    </button>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label className={`field ${error ? 'field-error' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-msg">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input className="input" {...p} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select className="input" {...p} />;
export const TextArea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className="input" rows={3} {...p} />;

export function Modal({ open, onClose, title, subtitle, children, wide }: { open: boolean; onClose: () => void; title: string; subtitle?: string; children: ReactNode; wide?: boolean }) {
  const sheet = useRef<HTMLDivElement>(null);
  const start = useRef<{ y: number; t: number } | null>(null);
  const [dy, setDy] = useState(0);
  useEffect(() => setDy(0), [open]);
  const sheetMode = () => window.matchMedia('(max-width: 760px)').matches;
  const grab = {
    onPointerDown: (e: React.PointerEvent) => {
      if (!sheetMode() || (e.target as HTMLElement).closest('button, a, input')) return;
      start.current = { y: e.clientY, t: performance.now() };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (start.current) setDy(Math.max(0, e.clientY - start.current.y));
    },
    onPointerUp: (e: React.PointerEvent) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const moved = e.clientY - s.y;
      const speed = moved / Math.max(1, performance.now() - s.t);
      if (moved > (sheet.current?.clientHeight ?? 500) * 0.25 || speed > 0.7) onClose();
      else setDy(0);
    },
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
    };
  }, [open, onClose]);
  if (!open) return null;
  // Rendered at the top of the page: inside a page it sat under the phone tab bar and moved with the page (BUG-056).
  return createPortal(
    <div className="modal-root" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-backdrop" onClick={onClose} />
      <div className={`modal glass ${wide ? 'modal-wide' : ''}`} ref={sheet} style={dy ? { transform: `translateY(${dy}px)`, transition: 'none' } : undefined}>
        {/* Phones: a bottom sheet; drag the handle or the title down to close. */}
        <div className="modal-grab" {...grab} aria-hidden>
          <span />
        </div>
        <div className="modal-head" {...grab}>
          <div>
            <h2>{title}</h2>
            {subtitle ? <p className="muted">{subtitle}</p> : null}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Segmented<K extends string>({ options, value, onChange }: { options: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  const i = Math.max(0, options.findIndex((o) => o.key === value));
  return (
    <div className="segmented" role="tablist" style={{ ['--n' as string]: options.length, ['--i' as string]: i }}>
      <span className="segmented-thumb" />
      {options.map((o) => (
        <button key={o.key} role="tab" aria-selected={o.key === value} className={o.key === value ? 'on' : ''} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; icon?: ReactNode }) {
  return (
    <div className={`stat fx-card ${tone ? `stat-${tone}` : ''}`}>
      <div className="stat-label">
        {icon}
        {label}
      </div>
      <div className="stat-value num">{value}</div>
      {sub ? <div className="stat-sub">{sub}</div> : null}
    </div>
  );
}

export const Empty = ({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) => (
  <div className="empty">
    <div className="empty-icon">{icon ?? <Car size={22} />}</div>
    <div className="empty-title">{title}</div>
    {body ? <p className="muted">{body}</p> : null}
    {action}
  </div>
);

export const Skeleton = ({ h = 120, className = '' }: { h?: number; className?: string }) => <div className={`skeleton ${className}`} style={{ height: h }} />;

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof ApiError ? error.message : String(error);
  return (
    <div className="error-box">
      <AlertTriangle size={18} />
      <span>{msg}</span>
      {onRetry ? (
        <Button variant="ghost" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function ServiceBar({ u }: { u: Pick<FleetUnit, 'odometerKm' | 'lastServiceKm' | 'nextServiceDueKm' | 'kmToService' | 'serviceAlert' | 'nextServiceDueOn' | 'serviceIntervalKm'> }) {
  const start = u.lastServiceKm ?? u.nextServiceDueKm - u.serviceIntervalKm;
  const span = Math.max(1, u.nextServiceDueKm - start);
  const used = Math.min(1, Math.max(0, (u.odometerKm - start) / span));
  const tone = u.serviceAlert === 'OVERDUE' ? 'bad' : u.serviceAlert === 'DUE_SOON' ? 'warn' : 'good';
  return (
    <div className="svc">
      <div className="svc-row">
        <span className="muted">Service</span>
        <span className={`svc-txt svc-${tone}`}>{u.kmToService < 0 ? `${km(-u.kmToService)} overdue` : `${km(u.kmToService)} left`}</span>
      </div>
      <div className="svc-track">
        <div className={`svc-fill svc-fill-${tone}`} style={{ width: `${Math.max(3, used * 100)}%` }} />
      </div>
    </div>
  );
}

export function CarThumb({ src, alt, className = '' }: { src: string | null; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`thumb ${className}`}>
      {src && !failed ? <img src={src} alt={alt} loading="lazy" decoding="async" {...fadeIn} onError={() => setFailed(true)} referrerPolicy="no-referrer" /> : <Car size={26} />}
    </div>
  );
}

// ---------------------------------------------------------------- toasts

type Toast = { id: number; text: string; tone: 'good' | 'bad' };
let toasts: Toast[] = [];
const subs = new Set<() => void>();
export function toast(text: string, tone: 'good' | 'bad' = 'good') {
  const t = { id: Date.now() + Math.random(), text, tone };
  toasts = [...toasts, t];
  subs.forEach((s) => s());
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== t.id);
    subs.forEach((s) => s());
  }, 3800);
}
export function Toasts() {
  const list = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => toasts,
  );
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast glass toast-${t.tone}`}>
          {t.tone === 'good' ? <Check size={16} /> : <AlertTriangle size={16} />}
          {t.text}
        </div>
      ))}
    </div>
  );
}
