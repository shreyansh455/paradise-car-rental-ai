import { GoldBeam } from '../../shared/GoldBeam';
import DriveBackdrop from '../../shared/DriveBackdrop';
import { useState, type FormEvent } from 'react';
import { Check, Eye, EyeOff, KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react';
import { ApiError, changePassword, signIn, signOut } from '../api';
import { Button, Field, Input } from '../ui';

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
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!id.trim() || !pw) return setError('Enter your staff ID and password.');
    setBusy(true);
    setError(null);
    try {
      const u = await signIn(id.trim(), pw);
      if (u.role === 'CUSTOMER') {
        await signOut();
        setError('This is not a staff account.');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        const mins = err.retryAfterSeconds ? Math.ceil(err.retryAfterSeconds / 60) : null;
        setError(`${err.message}${mins ? ` (about ${mins} min)` : ''}`);
      } else setError(err instanceof ApiError ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <DriveBackdrop bgVar="--bg" zIndex={-1} strength={0.85} />
      <div className="auth-aurora" aria-hidden />
      <GoldBeam className="auth-beam" strength={0.85}>
      <GoldBeam className="auth-beam" strength={0.85}>
      <form className="auth-card glass" onSubmit={submit} noValidate>
        <Brand />
        <div>
          <h1 className="auth-title">Staff sign-in</h1>
          <p className="muted">For Paradise staff and admins only.</p>
        </div>
        {notice ? <div className="note note-info">{notice}</div> : null}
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
        {error ? (
          <div className="note note-bad" role="alert">
            <LockKeyhole size={16} /> {error}
          </div>
        ) : null}
        <Button variant="primary" type="submit" busy={busy} className="w-full">
          Sign in
        </Button>
        <p className="muted small center">
          <ShieldCheck size={13} /> Customers sign in on the main Paradise website or app.
        </p>
      </form>
      </GoldBeam>
      </GoldBeam>
    </div>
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
