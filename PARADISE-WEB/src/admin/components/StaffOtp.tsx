import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';

export type StaffOtpStatus = 'idle' | 'checking' | 'verified' | 'error';

const DIGITS = 6;

/**
 * Six-box animated OTP entry for Admin & Staff sign-in.
 * Styled purely via admin.css (no Tailwind required) using Paradise's charcoal-black,
 * champagne-gold and emerald tokens. Respects `prefers-reduced-motion`.
 */
export function StaffOtpInput({
  value,
  onChange,
  status = 'idle',
  shakeKey = 0,
  autoFocus = true,
  disabled = false,
  label = '6-digit verification code',
}: {
  value: string;
  onChange: (next: string) => void;
  status?: StaffOtpStatus;
  shakeKey?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const inp = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [prevKey, setPrevKey] = useState(shakeKey);
  const clean = value.replace(/\D/g, '').slice(0, DIGITS);
  const busy = disabled || status === 'checking' || status === 'verified';
  const activeIdx = Math.min(clean.length, DIGITS - 1);

  if (shakeKey !== prevKey) {
    setPrevKey(shakeKey);
    if (shakeKey > 0) setShaking(true);
  }

  useEffect(() => {
    if (!shaking) return;
    const t = window.setTimeout(() => setShaking(false), 520);
    return () => clearTimeout(t);
  }, [shaking]);

  const merged = status === 'checking' || status === 'verified';

  return (
    <div
      className={`sotp-wrap ${merged ? 'is-merged' : ''} ${status === 'checking' ? 'is-checking' : ''} ${status === 'verified' ? 'is-verified' : ''} ${status === 'error' ? 'is-error' : ''} ${shaking ? 'is-shaking' : ''}`}
      onClick={() => !busy && inp.current?.focus()}
    >
      <div className="sotp-row" aria-hidden="true">
        {Array.from({ length: DIGITS }, (_, i) => {
          const digit = clean[i] ?? '';
          const isActive = focused && !busy && i === activeIdx;
          return (
            <div
              key={i}
              className={`sotp-box ${digit ? 'has-digit' : ''} ${isActive ? 'is-active' : ''}`}
              style={{ animationDelay: `${i * 45}ms` }}
            >
              <span key={`${i}-${digit || 'empty'}`} className={`sotp-digit ${digit ? 'is-in' : ''}`}>
                {digit}
              </span>
              {isActive && !digit ? <span className="sotp-caret" /> : null}
            </div>
          );
        })}
        <div className="sotp-pill-overlay">
          {status === 'checking' ? <span className="sotp-pill-shimmer" /> : null}
          {status === 'verified' ? (
            <span className="sotp-pill-ok">
              <span className="sotp-mini-disc">
                <svg viewBox="0 0 24 24" className="sotp-mini-check" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
              Verified
            </span>
          ) : null}
        </div>
      </div>
      <input
        ref={inp}
        value={clean}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, DIGITS))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={DIGITS}
        autoFocus={autoFocus}
        readOnly={busy}
        aria-label={status === 'verified' ? 'Code verified' : label}
        aria-invalid={status === 'error' || undefined}
        className="sotp-input"
      />
    </div>
  );
}

/** Confirmation chip shown at the top of step 2 (masked mobile/email or authenticator). */
export function StaffOtpSentBanner({
  mode,
  sentTo,
  resentCount = 0,
}: {
  mode: 'otp' | 'verify' | 'enroll';
  sentTo?: string;
  resentCount?: number;
}) {
  return (
    <div key={resentCount} className="sotp-sent" role="status" aria-live="polite">
      <span className="sotp-sent-badge" aria-hidden="true">
        {mode === 'otp' ? (
          <svg viewBox="0 0 24 24" className="sotp-sent-check" fill="none" stroke="currentColor" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        ) : (
          <ShieldCheck size={14} />
        )}
      </span>
      <span className="sotp-sent-copy">
        {mode === 'otp' ? (
          <>
            {resentCount > 0 ? 'New OTP sent to ' : 'OTP sent to '}
            <strong className="num">{sentTo ?? 'your registered contact'}</strong>
          </>
        ) : mode === 'enroll' ? (
          'Authenticator setup ready'
        ) : (
          'Enter the code from your authenticator app'
        )}
      </span>
    </div>
  );
}

/** Subtle champagne-gold expiry progress bar with live MM:SS countdown. */
export function StaffOtpExpiryBar({ secondsLeft, totalSeconds }: { secondsLeft: number; totalSeconds: number }) {
  const safeTotal = Math.max(1, totalSeconds);
  const pct = Math.max(0, Math.min(100, (secondsLeft / safeTotal) * 100));
  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const urgent = secondsLeft > 0 && secondsLeft <= 60;
  const expired = secondsLeft <= 0;
  return (
    <div className={`sotp-expiry ${urgent ? 'is-urgent' : ''} ${expired ? 'is-expired' : ''}`}>
      <div className="sotp-expiry-track" aria-hidden="true">
        <div className="sotp-expiry-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="sotp-expiry-text num" aria-live="off">
        {expired ? 'Code expired — request a new one' : `Code expires in ${mins}:${String(secs).padStart(2, '0')}`}
      </span>
    </div>
  );
}

/** Short animated transition moment shown right after password succeeds and OTP is sent. */
export function StaffOtpDispatchCard({ sentTo, mode }: { sentTo?: string; mode: 'otp' | 'verify' | 'enroll' }) {
  return (
    <div className="sotp-dispatch" role="status" aria-live="polite">
      <div className="sotp-dispatch-ring" aria-hidden="true">
        <span className="sotp-ring-pulse" />
        <div className="sotp-dispatch-core">
          <svg viewBox="0 0 24 24" className="sotp-draw-check" fill="none" stroke="currentColor" strokeWidth={2.7} strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </div>
      </div>
      <h2 className="sotp-status-title">{mode === 'otp' ? 'OTP Sent' : 'Verification Ready'}</h2>
      <p className="muted sotp-status-sub">
        {mode === 'otp' ? (
          <>
            Sent securely to <strong className="num">{sentTo ?? 'your mobile'}</strong>
          </>
        ) : mode === 'enroll' ? (
          'Preparing your authenticator setup…'
        ) : (
          'Opening two-step verification…'
        )}
      </p>
    </div>
  );
}

/** Full premium success overlay shown ONLY after backend confirms OTP verification. */
export function StaffOtpSuccessPanel({
  title,
  roleLabel,
}: {
  title: string;
  roleLabel: 'Admin' | 'Staff';
}) {
  return (
    <div className="sotp-success" role="status" aria-live="polite">
      <div className="sotp-success-orb" aria-hidden="true">
        <span className="sotp-ring-outer" />
        <span className="sotp-ring-gold" />
        <div className="sotp-success-circle">
          <svg viewBox="0 0 24 24" className="sotp-draw-check is-lg" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
            <path d="M4.5 12.5l5 5L19.5 7" />
          </svg>
        </div>
      </div>
      <h2 className="sotp-status-title is-emerald">{title}</h2>
      <p className="muted sotp-status-sub">Opening your {roleLabel} dashboard…</p>
      <div className="sotp-progress-line" aria-hidden="true">
        <span />
      </div>
    </div>
  );
}
