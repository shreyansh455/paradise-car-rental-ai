import { GoldBeam } from '../../shared/GoldBeam';
import DriveBackdrop from '../../shared/DriveBackdrop';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, Copy, Download, Eye, EyeOff, KeyRound, Loader2, LockKeyhole, RotateCcw, ShieldCheck, Smartphone } from 'lucide-react';
import { ApiError, changePassword, resendTwoFactor, signIn, signOut, verifyTwoFactor } from '../api';
import type { StaffTwoFactorChallenge } from '../../../../shared/api-types';
import { StaffOtpDispatchCard, StaffOtpExpiryBar, StaffOtpInput, StaffOtpSentBanner, StaffOtpSuccessPanel, type StaffOtpStatus } from '../components/StaffOtp';
import { Button, Field, Input } from '../ui';

const RESEND_COOLDOWN_SECONDS = 30;
const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function Brand() {
  return (
    <div className="auth-brand">
      <img className="brand-logo" src="/brand/logo-mark.png" alt="Paradise Car Rental" width={84} height={84} />
      <div>
        <div className="brand-word">PARADISE</div>
        <div className="muted small">Fleet & business console</div>
      </div>
    </div>
  );
}

type Step =
  | { kind: 'password' }
  | { kind: 'dispatch'; challenge: StaffTwoFactorChallenge; expiresAt: number; resendAt: number }
  | { kind: 'code'; challenge: StaffTwoFactorChallenge; expiresAt: number; resendAt: number; resentCount: number }
  | { kind: 'verified'; title: string; roleLabel: 'Admin' | 'Staff'; next: () => void }
  | { kind: 'backup'; codes: string[]; begin: () => void };

/** The authenticator link as a QR code (drawn in the browser; the secret never leaves this page). */
function QrCode({ url }: { url: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void import('qrcode').then((q) => q.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b0b0d', light: '#ffffff' } })).then((s) => live && setSvg(s));
    return () => {
      live = false;
    };
  }, [url]);
  return (
    <div className="tf-qr" aria-label="QR code for your authenticator app">
      {svg ? <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt="QR code: scan it with your authenticator app" width={196} height={196} /> : <span className="muted small">Loading…</span>}
    </div>
  );
}

export function SignIn({ notice }: { notice?: string }) {
  // Sent here from the website's sign-in with the ID already typed (#signin?id=…): fill it in, then tidy the address.
  const [id, setId] = useState(() => {
    const m = /[?&]id=([^&]+)/.exec(window.location.hash);
    if (!m) return '';
    history.replaceState(null, '', window.location.pathname + '#/');
    try {
      return decodeURIComponent(m[1] ?? '');
    } catch {
      return '';
    }
  });
  // With the ID filled in, the cursor starts in the password box.
  const [prefilled] = useState(() => id !== '');
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [code, setCode] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const [useBackup, setUseBackup] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timers = useRef<number[]>([]);

  const schedule = (ms: number, fn: () => void) => {
    const t = window.setTimeout(fn, ms);
    timers.current.push(t);
    return t;
  };
  useEffect(() => {
    const list = timers.current;
    return () => {
      list.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    if (step.kind !== 'code') return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [step.kind]);

  const explain = (err: unknown, fallback: string) => {
    if (err instanceof ApiError && err.status === 429) {
      const mins = err.retryAfterSeconds ? Math.ceil(err.retryAfterSeconds / 60) : null;
      return `${err.message}${mins ? ` (about ${mins} min)` : ''}`;
    }
    return err instanceof ApiError ? err.message : fallback;
  };

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    if (!id.trim() || !pw) return setError('Enter your staff ID and password.');
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const challenge = await signIn(id.trim(), pw);
      setPw('');
      // Test mode only (SMS not set up): the sent code is shown and filled in, as in customer sign-in (D-038).
      setCode(challenge.devCode ?? '');
      setUseBackup(false);
      const t0 = Date.now();
      const expiresAt = t0 + challenge.expiresIn * 1000;
      const resendAt = t0 + RESEND_COOLDOWN_SECONDS * 1000;
      setNow(t0);
      setStep({ kind: 'dispatch', challenge, expiresAt, resendAt });
      schedule(prefersReducedMotion() ? 220 : 620, () => {
        setStep({ kind: 'code', challenge, expiresAt, resendAt, resentCount: 0 });
      });
    } catch (err) {
      setError(explain(err, 'Could not sign in.'));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(value = code) {
    if (step.kind !== 'code' || busy || resending) return;
    const clean = value.trim();
    if (!clean) {
      setError(useBackup ? 'Enter one of your backup codes.' : 'Enter the 6-digit code.');
      setShakeKey((k) => k + 1);
      return;
    }
    if (!useBackup && clean.length !== 6) {
      setError('Enter all 6 digits of your code.');
      setShakeKey((k) => k + 1);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await verifyTwoFactor(step.challenge.challenge, clean);
      if (res.user.role === 'CUSTOMER') {
        setError('This is not a staff account.');
        setShakeKey((k) => k + 1);
        return;
      }
      const roleLabel: 'Admin' | 'Staff' = res.user.role === 'ADMIN' ? 'Admin' : 'Staff';
      const title = step.challenge.mode === 'otp' ? 'OTP Verified Successfully' : 'Verification Successful';
      const next = res.backupCodes?.length
        ? () => setStep({ kind: 'backup', codes: res.backupCodes!, begin: () => void res.begin() })
        : () => void res.begin();
      // Show the verified animation strictly AFTER the backend confirms the code.
      setStep({ kind: 'verified', title, roleLabel, next });
      schedule(prefersReducedMotion() ? 280 : 1200, next);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TWO_FACTOR_EXPIRED') {
        setStep({ kind: 'password' });
        setInfo(null);
        setCode('');
        setError(err.message);
      } else {
        setError(explain(err, 'Could not check the code.'));
        setShakeKey((k) => k + 1);
        schedule(450, () => setCode(''));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    if (step.kind !== 'code' || step.challenge.mode !== 'otp' || busy || resending) return;
    if (now < step.resendAt) return;
    setResending(true);
    setError(null);
    try {
      const next = await resendTwoFactor(step.challenge.challenge);
      const t0 = Date.now();
      setNow(t0);
      setCode(next.devCode ?? '');
      setStep({
        kind: 'code',
        challenge: next,
        expiresAt: t0 + next.expiresIn * 1000,
        resendAt: t0 + RESEND_COOLDOWN_SECONDS * 1000,
        resentCount: step.resentCount + 1,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setStep({ kind: 'password' });
        setCode('');
        setInfo('Enter your password again to request a fresh code.');
      } else if (err instanceof ApiError && err.code === 'TWO_FACTOR_EXPIRED') {
        setStep({ kind: 'password' });
        setCode('');
        setError(err.message);
      } else if (err instanceof ApiError && err.status === 429 && err.retryAfterSeconds) {
        setStep({ ...step, resendAt: Date.now() + err.retryAfterSeconds * 1000 });
        setError(explain(err, 'Please wait before requesting another code.'));
      } else {
        setError(explain(err, 'Could not resend the code. Please try again.'));
      }
    } finally {
      setResending(false);
    }
  }

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null);
    }
  };
  const download = (codes: string[]) => {
    const text = `Paradise Car Rental: staff backup codes\nAccount: ${id.trim()}\nCreated: ${new Date().toLocaleString('en-IN')}\n\nEach code works once, in place of the 6-digit code from your authenticator app.\n\n${codes.join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'paradise-backup-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const card = (children: ReactNode, onSubmit?: (e: FormEvent) => void) => (
    <div className="auth">
      <DriveBackdrop bgVar="--bg" zIndex={-1} strength={0.85} />
      <div className="auth-aurora" aria-hidden />
      <GoldBeam className="auth-beam" strength={0.85}>
        <form className="auth-card glass" onSubmit={onSubmit ?? ((e) => e.preventDefault())} noValidate>
          <Brand />
          {children}
        </form>
      </GoldBeam>
    </div>
  );
  const errorNote = error ? (
    <div className="note note-bad" role="alert">
      <LockKeyhole size={16} /> {error}
    </div>
  ) : null;

  if (step.kind === 'dispatch') {
    return card(<StaffOtpDispatchCard mode={step.challenge.mode} sentTo={step.challenge.sentTo} />);
  }

  if (step.kind === 'verified') {
    return card(<StaffOtpSuccessPanel title={step.title} roleLabel={step.roleLabel} />);
  }

  if (step.kind === 'backup') {
    return card(
      <div className="sotp-step">
        <div>
          <h1 className="auth-title">Save your backup codes</h1>
          <p className="muted">If your phone is lost or changed, each code below signs you in once instead of the app's code. Keep them somewhere safe, away from your phone. They are shown only now.</p>
        </div>
        <ol className="tf-codes" aria-label="Backup codes">
          {step.codes.map((c) => (
            <li key={c} className="num">
              {c}
            </li>
          ))}
        </ol>
        <div className="tf-row">
          <Button type="button" onClick={() => void copy(step.codes.join('\n'), 'codes')}>
            <Copy size={15} /> {copied === 'codes' ? 'Copied' : 'Copy'}
          </Button>
          <Button type="button" onClick={() => download(step.codes)}>
            <Download size={15} /> Download
          </Button>
        </div>
        <label className="tf-check">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have saved these codes
        </label>
        <Button variant="primary" type="button" disabled={!saved} className="w-full" onClick={step.begin}>
          Continue to the admin panel
        </Button>
      </div>,
    );
  }

  if (step.kind === 'code') {
    const enroll = step.challenge.mode === 'enroll' ? step.challenge.enroll : undefined;
    const otp = step.challenge.mode === 'otp';
    const expiresInLeft = Math.max(0, Math.ceil((step.expiresAt - now) / 1000));
    const resendWait = Math.max(0, Math.ceil((step.resendAt - now) / 1000));
    const otpStatus: StaffOtpStatus = busy ? 'checking' : error ? 'error' : 'idle';
    return card(
      <div className="sotp-step">
        <StaffOtpSentBanner mode={step.challenge.mode} sentTo={step.challenge.sentTo} resentCount={step.resentCount} />
        <div>
          <h1 className="auth-title">{enroll ? 'Set up two-step sign-in' : otp ? 'Verify your identity' : 'Enter your code'}</h1>
          <p className="muted">
            {enroll
              ? 'Every owner and staff sign-in now needs a code from an authenticator app as well as the password. This is a one-time set-up.'
              : otp
                ? `Enter the 6-digit verification code sent to ${step.challenge.sentTo ?? 'your phone'}.`
                : useBackup
                  ? 'Type one of your backup codes. Each one works once.'
                  : 'Open your authenticator app and type the 6-digit code for Paradise Car Rental.'}
          </p>
        </div>
        {otp && step.challenge.devCode ? (
          <div className="note note-warn">Test mode: SMS is not set up yet, so the code is shown and filled in here ({step.challenge.devCode}).</div>
        ) : null}
        {enroll ? (
          <ol className="tf-steps">
            <li>
              Install <b>Google Authenticator</b> or <b>Microsoft Authenticator</b> on your phone (free).
            </li>
            <li>
              In the app, tap <b>+</b> and scan this QR code.
              <QrCode url={enroll.otpauthUrl} />
              <a className="btn tf-open" href={enroll.otpauthUrl}>
                <Smartphone size={15} /> On this phone? Open in the app
              </a>
              <span className="muted small">Or type this key in the app (time-based):</span>
              <button type="button" className="tf-key num" onClick={() => void copy(enroll.secretKey.replace(/\s/g, ''), 'key')} aria-label="Copy the set-up key">
                {enroll.secretKey} <Copy size={13} /> {copied === 'key' ? 'Copied' : ''}
              </button>
            </li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
        ) : null}
        {useBackup ? (
          <Field label="Backup code">
            <Input
              key="backup"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase().slice(0, 9));
                setError(null);
              }}
              autoComplete="one-time-code"
              inputMode="text"
              autoFocus
              className="input tf-input num"
              placeholder="XXXX-XXXX"
              aria-label="Backup code"
            />
          </Field>
        ) : (
          <div className="field">
            <span className="field-label">6-digit code</span>
            <StaffOtpInput
              value={code}
              status={otpStatus}
              shakeKey={shakeKey}
              disabled={resending || (otp && expiresInLeft === 0)}
              onChange={(v) => {
                setCode(v);
                setError(null);
                if (v.length === 6 && !busy && !resending && (!otp || expiresInLeft > 0)) void submitCode(v);
              }}
            />
          </div>
        )}
        {otp ? <StaffOtpExpiryBar secondsLeft={expiresInLeft} totalSeconds={step.challenge.expiresIn} /> : null}
        {errorNote}
        <Button variant="primary" type="submit" busy={busy} disabled={resending || (otp && expiresInLeft === 0) || (!useBackup && code.length !== 6)} className="w-full">
          {busy ? 'Verifying code…' : enroll ? 'Turn on and sign in' : 'Verify & sign in'}
        </Button>
        <div className="sotp-meta-row">
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setStep({ kind: 'password' });
              setError(null);
              setInfo(null);
              setCode('');
            }}
          >
            {otp ? 'Change account' : 'Back'}
          </button>
          {otp ? (
            <button type="button" className="sotp-resend-btn num" disabled={resendWait > 0 || resending || busy} onClick={() => void handleResend()}>
              {resending ? (
                <>
                  <Loader2 size={14} className="spin" /> Sending new code…
                </>
              ) : (
                <>
                  <RotateCcw size={14} /> {resendWait > 0 ? `Resend OTP in ${resendWait}s` : 'Resend OTP'}
                </>
              )}
            </button>
          ) : !enroll ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setUseBackup((b) => !b);
                setCode('');
                setError(null);
              }}
            >
              {useBackup ? 'Use authenticator code' : 'Use backup code'}
            </button>
          ) : null}
        </div>
      </div>,
      (e) => {
        e.preventDefault();
        void submitCode();
      },
    );
  }

  return card(
    <>
      <div>
        <h1 className="auth-title">Staff sign-in</h1>
        <p className="muted">For Paradise staff and admins only.</p>
      </div>
      {notice ? <div className="note note-info">{notice}</div> : null}
      {info ? <div className="note note-info">{info}</div> : null}
      <Field label="Staff ID" hint="Your work email or mobile number">
        <Input value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" autoFocus={!prefilled} inputMode="email" placeholder="name@paradise…" aria-label="Staff ID" />
      </Field>
      <Field label="Password">
        <div className="input-wrap">
          <Input type={show ? 'text' : 'password'} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" autoFocus={prefilled} aria-label="Password" />
          <button type="button" className="icon-btn input-icon" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}>
            {show ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
      </Field>
      {errorNote}
      <Button variant="primary" type="submit" busy={busy} className="w-full">
        {busy ? 'Sending code…' : 'Continue'}
      </Button>
      <p className="muted small center">
        <ShieldCheck size={13} /> Two-step sign-in: password, then a one-time code. Customers sign in on the main Paradise website or app.
      </p>
    </>,
    submitPassword,
  );
}

const RULES: { test: (p: string, cur: string) => boolean; label: string }[] = [
  { test: (p) => p.length >= 12, label: 'At least 12 characters' },
  { test: (p) => /[a-z]/.test(p) && /[A-Z]/.test(p), label: 'Upper- and lower-case letters' },
  { test: (p) => /\d/.test(p), label: 'At least one number' },
  { test: (p, cur) => p.length > 0 && p !== cur, label: 'Different from the temporary password' },
];

export function ChangePassword({ onDone }: { onDone: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const ok = RULES.every((r) => r.test(next, cur)) && next === again;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await changePassword(cur, next);
      onDone();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setFields(err.fields ?? {});
      } else setError('Could not change the password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-aurora" aria-hidden />
      <form className="auth-card glass" onSubmit={submit} noValidate>
        <Brand />
        <div>
          <h1 className="auth-title">
            <KeyRound size={22} /> Set your own password
          </h1>
          <p className="muted">You signed in with a temporary password. Choose a new one to open the admin tools. The temporary password stops working right away.</p>
        </div>
        <Field label="Temporary password" error={fields.currentPassword}>
          <Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" aria-label="Temporary password" />
        </Field>
        <Field label="New password" error={fields.newPassword}>
          <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" aria-label="New password" />
        </Field>
        <ul className="rules">
          {RULES.map((r) => (
            <li key={r.label} className={r.test(next, cur) ? 'rule-ok' : ''}>
              <Check size={14} /> {r.label}
            </li>
          ))}
          <li className={next && next === again ? 'rule-ok' : ''}>
            <Check size={14} /> Both new passwords match
          </li>
        </ul>
        <Field label="New password again">
          <Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" aria-label="New password again" />
        </Field>
        {error ? (
          <div className="note note-bad" role="alert">
            {error}
          </div>
        ) : null}
        <Button variant="primary" type="submit" busy={busy} disabled={!ok} className="w-full">
          Save password and continue
        </Button>
        <Button type="button" variant="ghost" onClick={() => void signOut()}>
          Sign out
        </Button>
      </form>
    </div>
  );
}
