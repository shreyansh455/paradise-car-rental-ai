import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Loader2, Mail, Phone, ShieldCheck } from 'lucide-react';
import { User } from '../types';
import { OtpCode, type OtpStatus } from '../components/OtpCode';
import {
  ApiError,
  getConfig,
  loadGoogleIdentity,
  register,
  requestCode,
  resetPassword,
  signInWithCode,
  signInWithGoogle,
  signInWithPassword,
  toSiteUser,
  updateProfile,
} from '../services/auth';
import type { OtpChallenge, PublicConfig, User as ApiUser } from '../../../shared/api-types';

interface AuthProps {
  onLogin: (user: User) => void;
  onNavigate: (page: string) => void;
}

type Step =
  | { name: 'start' }
  | { name: 'code'; challenge: OtpChallenge; channel: 'SMS' | 'EMAIL'; destination: string }
  | { name: 'register' }
  | { name: 'registerCode'; challenge: OtpChallenge; phone: string }
  | { name: 'forgot' }
  | { name: 'forgotReset'; challenge: OtpChallenge; destination: string; channel: 'SMS' | 'EMAIL' }
  | { name: 'profile'; user: ApiUser };

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
const isPhone = (s: string) => /^[6-9]\d{9}$/.test(s.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''));
const digits = (s: string) => s.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').slice(0, 10);

function message(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'Something went wrong. Please try again.';
}

// ---------------------------------------------------------------- small building blocks

const inputCls =
  'w-full h-14 px-4 rounded-2xl bg-[var(--surface-elevated)] text-[var(--text-primary)] text-[16px] font-medium outline-none ' +
  'ring-1 ring-[var(--glass-border)] focus:ring-2 focus:ring-amber-400/80 transition-shadow placeholder:text-[var(--text-tertiary)]';

const Field: React.FC<{ label: string; error?: string; children: React.ReactNode; hint?: React.ReactNode }> = ({ label, error, children, hint }) => (
  <label className="flex flex-col gap-2">
    <span className="flex justify-between text-[13px] font-semibold text-[var(--text-secondary)]">
      {label}
      {hint}
    </span>
    {children}
    {error && <span className="text-[13px] font-medium text-rose-400">{error}</span>}
  </label>
);

const PrimaryButton: React.FC<{ busy?: boolean; disabled?: boolean; children: React.ReactNode; type?: 'submit' | 'button'; onClick?: () => void }> = ({ busy, disabled, children, type = 'submit', onClick }) => (
  <button
    type={type}
    onClick={onClick}
    disabled={busy || disabled}
    className="h-14 w-full rounded-2xl bg-gradient-to-b from-[#FFD27A] to-[#F2B544] text-[#1A1206] text-[16px] font-bold shadow-[0_10px_30px_rgba(242,181,68,0.25),inset_0_1px_0_rgba(255,255,255,0.45)] transition active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 flex items-center justify-center gap-2"
  >
    {busy && <Loader2 size={18} className="animate-spin" />}
    {children}
  </button>
);

const LinkButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button type="button" onClick={onClick} className="min-h-[44px] px-1 text-[14px] font-semibold text-amber-500 hover:text-amber-400 transition-colors">
    {children}
  </button>
);

const ErrorBox: React.FC<{ text: string | null }> = ({ text }) =>
  text ? (
    <div role="alert" className="rounded-2xl bg-rose-500/10 ring-1 ring-rose-500/25 px-4 py-3 text-[14px] font-medium text-rose-300">
      {text}
    </div>
  ) : null;

function useCountdown(untilIso: string | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!untilIso) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [untilIso]);
  return untilIso ? Math.max(0, Math.ceil((Date.parse(untilIso) - now) / 1000)) : 0;
}

/**
 * Temporary code system (as in the app): while SMS/email sending isn't set up, the development API hands the code
 * back (`devCode`), so it is shown here and filled in. Real codes are never returned once a provider is configured.
 */
const DevHint: React.FC<{ challenge?: OtpChallenge }> = ({ challenge }) =>
  challenge?.devCode ? (
    <div className="rounded-2xl bg-amber-500/10 ring-1 ring-amber-500/30 px-4 py-3 text-[13.5px] leading-5 text-[var(--text-primary)]">
      <span className="font-bold text-amber-500">Test mode</span> · SMS isn’t set up yet, so your code is shown here and filled in:{' '}
      <span className="font-extrabold tracking-[0.2em] tabular-nums">{challenge.devCode}</span>
    </div>
  ) : import.meta.env.DEV ? (
    <p className="text-[12.5px] leading-5 text-[var(--text-tertiary)]">
      Development mode: no SMS or email is sent. The code is printed in the API terminal (<code>[DEV ONLY]</code>).
    </p>
  ) : null;

// ---------------------------------------------------------------- page

const Auth: React.FC<AuthProps> = ({ onLogin, onNavigate }) => {
  const [step, setStep] = useState<Step>({ name: 'start' });
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [method, setMethod] = useState<'phone' | 'email'>('phone');
  const [emailMode, setEmailMode] = useState<'password' | 'code'>('password');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const googleRef = useRef<HTMLDivElement>(null);
  // Press and hold the PARADISE name for owner/staff sign-in (as the app's logo); a long press never also goes home.
  const hold = useRef<{ timer: number | null; fired: boolean }>({ timer: null, fired: false });
  // Owner / staff sign in on the admin panel's own page (its own origin in production, see ADMIN_ORIGINS in the API):
  // the customer site never handles a staff session, so nothing running here can obtain one.
  const ADMIN_URL = (import.meta.env.VITE_ADMIN_URL as string | undefined) || '/admin/';
  // `id` (what the person typed) rides in the URL fragment, which is never sent to a server; the admin sign-in fills it in.
  const openStaff = (id?: string) => window.location.assign(id ? `${ADMIN_URL}#signin?id=${encodeURIComponent(id)}` : ADMIN_URL);
  const holdProps = {
    onPointerDown: () => {
      hold.current.fired = false;
      hold.current.timer = window.setTimeout(() => {
        hold.current.fired = true;
        openStaff();
      }, 700);
    },
    onPointerUp: () => hold.current.timer && clearTimeout(hold.current.timer),
    onPointerLeave: () => hold.current.timer && clearTimeout(hold.current.timer),
    onClick: () => {
      if (hold.current.fired) return;
      onNavigate('home');
    },
  };

  useEffect(() => {
    getConfig().then(setConfig).catch((e) => setConfigError(message(e)));
  }, []);

  const finish = (user: ApiUser, isNewUser: boolean) => {
    if (isNewUser && !user.name) {
      setStep({ name: 'profile', user });
      return;
    }
    onLogin(toSiteUser(user));
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      await fn();
    } catch (e) {
      // An owner or staff account tried a customer sign-in: move to staff sign-in with the same ID.
      // They go straight there with their ID filled in (they used to get an error and had to find the link).
      if (e instanceof ApiError && e.code === 'USE_STAFF_SIGN_IN') {
        setNotice('This is an owner or staff account. Opening the staff sign-in…');
        const id = (email || phone).trim();
        window.setTimeout(() => openStaff(id || undefined), 900);
        return;
      }
      setError(message(e));
      if (e instanceof ApiError && e.fields) setFieldErrors(e.fields);
      // A wrong code: keep the digits for the shake, then clear them for a fresh try.
      if (step.name === 'code' || step.name === 'registerCode') window.setTimeout(() => setCode(''), 450);
    } finally {
      setBusy(false);
    }
  };
  const codeStatus: OtpStatus = verified ? 'verified' : busy ? 'checking' : error ? 'error' : 'idle';

  // Google button (only when the API has Google sign-in configured).
  const googleClientId = config?.signIn.google?.webClientId ?? null;
  useEffect(() => {
    if (!googleClientId || step.name !== 'start' || !googleRef.current) return;
    let cancelled = false;
    loadGoogleIdentity()
      .then((gis) => {
        if (cancelled || !googleRef.current) return;
        gis.initialize({
          client_id: googleClientId,
          ux_mode: 'popup',
          use_fedcm_for_button: true,
          callback: ({ credential }) =>
            void run(async () => {
              const r = await signInWithGoogle(credential);
              finish(r.user, r.isNewUser);
            }),
        });
        googleRef.current.innerHTML = '';
        gis.renderButton(googleRef.current, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', logo_alignment: 'center', width: Math.min(400, googleRef.current.offsetWidth || 360) });
      })
      .catch((e) => setError(message(e)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleClientId, step.name]);

  const resendIn = useCountdown(step.name === 'code' || step.name === 'registerCode' || step.name === 'forgotReset' ? step.challenge.resendAvailableAt : undefined);

  const title = useMemo(() => {
    switch (step.name) {
      case 'start': return { h: 'Welcome to Paradise', p: 'Sign in or create your account in seconds.' };
      case 'code': return { h: 'Enter your code', p: `We sent a 6-digit code to ${step.challenge.maskedDestination}.` };
      case 'register': return { h: 'Create your account', p: 'Use your email and a password. We verify your mobile number once.' };
      case 'registerCode': return { h: 'Verify your number', p: `Enter the code sent to ${step.challenge.maskedDestination}.` };
      case 'forgot': return { h: 'Reset your password', p: 'Enter the mobile number or email on your account.' };
      case 'forgotReset': return { h: 'Choose a new password', p: `Enter the code sent to ${step.challenge.maskedDestination} and your new password.` };
      case 'profile': return { h: 'One last thing', p: 'Tell us your name so we can prepare your bookings.' };
    }
  }, [step]);

  const back = () => {
    setError(null);
    setFieldErrors({});
    setCode('');
    setVerified(false);
    if (step.name === 'registerCode') setStep({ name: 'register' });
    else if (step.name === 'forgotReset') setStep({ name: 'forgot' });
    else setStep({ name: 'start' });
  };

  // ---------------------------------------------------------------- handlers

  const sendLoginCode = (channel: 'SMS' | 'EMAIL') =>
    run(async () => {
      const destination = channel === 'SMS' ? digits(phone) : email.trim();
      if (channel === 'SMS' && !isPhone(destination)) throw new Error('Enter a valid 10-digit mobile number.');
      if (channel === 'EMAIL' && !isEmail(destination)) throw new Error('Enter a valid email address.');
      const challenge = await requestCode(channel, destination, 'LOGIN');
      setCode(challenge.devCode ?? '');
      setVerified(false);
      setStep({ name: 'code', challenge, channel, destination });
    });

  // Let the code boxes become the green "Verified" pill before the next screen takes over.
  const showVerified = async () => {
    setVerified(true);
    await new Promise((r) => setTimeout(r, 750));
  };

  const verifyLoginCode = (value = code) =>
    run(async () => {
      if (step.name !== 'code') return;
      const r = await signInWithCode(step.challenge.challengeId, value);
      await showVerified();
      finish(r.user, r.isNewUser);
    });

  const passwordSignIn = () =>
    run(async () => {
      if (!isEmail(email)) throw new Error('Enter a valid email address.');
      const r = await signInWithPassword(email.trim(), password);
      finish(r.user, false);
    });

  const startRegister = () =>
    run(async () => {
      const errs: Record<string, string> = {};
      if (name.trim().length < 2) errs.name = 'Enter your full name.';
      if (!isEmail(email)) errs.email = 'Enter a valid email address.';
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) errs.password = 'Use at least 8 characters with a letter and a number.';
      if (!isPhone(phone)) errs.phone = 'Enter a valid 10-digit mobile number.';
      if (Object.keys(errs).length) {
        setFieldErrors(errs);
        throw new Error('Please fix the highlighted fields.');
      }
      const challenge = await requestCode('SMS', digits(phone), 'VERIFY_CONTACT');
      setCode(challenge.devCode ?? '');
      setVerified(false);
      setStep({ name: 'registerCode', challenge, phone: digits(phone) });
    });

  const finishRegister = (value = code) =>
    run(async () => {
      if (step.name !== 'registerCode') return;
      const r = await register({ name: name.trim(), email: email.trim(), password, challengeId: step.challenge.challengeId, code: value });
      await showVerified();
      finish(r.user, false);
    });

  const startReset = () =>
    run(async () => {
      const id = identifier.trim();
      const channel = isEmail(id) ? 'EMAIL' : isPhone(id) ? 'SMS' : null;
      if (!channel) throw new Error('Enter a valid mobile number or email address.');
      const destination = channel === 'SMS' ? digits(id) : id;
      const challenge = await requestCode(channel, destination, 'RESET_PASSWORD');
      setCode(challenge.devCode ?? '');
      setVerified(false);
      setPassword('');
      setStep({ name: 'forgotReset', challenge, destination, channel });
    });

  const finishReset = () =>
    run(async () => {
      if (step.name !== 'forgotReset') return;
      await resetPassword(step.challenge.challengeId, code, password);
      setStep({ name: 'start' });
      setMethod(step.channel === 'EMAIL' ? 'email' : 'phone');
      if (step.channel === 'EMAIL') setEmail(step.destination);
      setEmailMode('password');
      setPassword('');
      setNotice('Password changed. Sign in with your new password. You were signed out on every other device.');
    });

  const resend = () =>
    run(async () => {
      let challenge: OtpChallenge | null = null;
      if (step.name === 'code') setStep({ ...step, challenge: (challenge = await requestCode(step.channel, step.destination, 'LOGIN')) });
      if (step.name === 'registerCode') setStep({ ...step, challenge: (challenge = await requestCode('SMS', step.phone, 'VERIFY_CONTACT')) });
      if (step.name === 'forgotReset') setStep({ ...step, challenge: (challenge = await requestCode(step.channel, step.destination, 'RESET_PASSWORD')) });
      setCode(challenge?.devCode ?? '');
      setVerified(false);
      setNotice('A new code is on its way.');
    });

  const saveProfile = () =>
    run(async () => {
      if (step.name !== 'profile') return;
      if (name.trim().length < 2) {
        setFieldErrors({ name: 'Enter your full name.' });
        throw new Error('Please enter your name.');
      }
      const patch: { name: string; email?: string } = { name: name.trim() };
      if (email.trim() && !step.user.email) {
        if (!isEmail(email)) {
          setFieldErrors({ email: 'Enter a valid email address.' });
          throw new Error('Please check your email address.');
        }
        patch.email = email.trim();
      }
      const user = await updateProfile(patch);
      onLogin(toSiteUser(user));
    });

  // ---------------------------------------------------------------- render

  const ResendRow = (
    <div className="flex items-center justify-between text-[14px] text-[var(--text-secondary)]">
      <span>Didn’t get it?</span>
      {resendIn > 0 ? <span className="tabular-nums">Resend in {resendIn}s</span> : <LinkButton onClick={resend}>Send a new code</LinkButton>}
    </div>
  );

  return (
    <div className="relative min-h-screen w-full text-[var(--text-primary)] grid lg:grid-cols-[1.05fr_1fr]">
      {/* The fleet film behind this page comes from App (one film for the whole site). */}
      <aside className="relative z-10 hidden lg:flex flex-col justify-between overflow-hidden p-12 text-white">
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(8,8,10,0.55)_0%,rgba(8,8,10,0.15)_40%,rgba(8,8,10,0.9)_100%)]" />
        <button type="button" {...holdProps} className="relative self-start font-['Syncopate'] font-bold tracking-[0.34em] text-[15px] select-none">
          PARADISE
        </button>
        <div className="relative max-w-[460px]">
          <h2 className="text-[52px] leading-[1.02] font-extrabold tracking-[-0.04em]">
            Your car is ready<br />when you are.
          </h2>
          <ul className="mt-8 space-y-3 text-[15px] text-white/80">
            <li className="flex items-center gap-3"><ShieldCheck size={18} className="text-amber-400" />Documents stored encrypted, uploaded once</li>
            <li className="flex items-center gap-3"><ShieldCheck size={18} className="text-amber-400" />No payment until we approve your booking</li>
            <li className="flex items-center gap-3"><ShieldCheck size={18} className="text-amber-400" />Free cancellation until 24 hours before pickup</li>
          </ul>
        </div>
      </aside>

      {/* Form panel */}
      <main className="relative z-10 flex min-h-screen items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-[420px] flex flex-col gap-7">
          <div className="flex items-center justify-between lg:hidden">
            <button type="button" {...holdProps} className="font-['Syncopate'] font-bold tracking-[0.34em] text-[14px] select-none">PARADISE</button>
          </div>

          {step.name !== 'start' && step.name !== 'profile' ? (
            <button type="button" onClick={back} className="self-start -ml-2 flex items-center gap-1.5 rounded-full px-2 py-1 text-[14px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              <ArrowLeft size={18} /> Back
            </button>
          ) : step.name === 'start' ? (
            <button type="button" onClick={() => onNavigate('home')} className="self-start -ml-2 hidden lg:flex items-center gap-1.5 rounded-full px-2 py-1 text-[14px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              <ArrowLeft size={18} /> Back to home
            </button>
          ) : null}

          <header className="flex flex-col gap-2">
            <h1 className="text-[34px] leading-[1.08] font-extrabold tracking-[-0.035em]">{title.h}</h1>
            <p className="text-[16px] leading-6 text-[var(--text-secondary)]">{title.p}</p>
          </header>

          {notice && <div className="rounded-2xl bg-emerald-500/10 ring-1 ring-emerald-500/25 px-4 py-3 text-[14px] font-medium text-emerald-400">{notice}</div>}
          <ErrorBox text={error ?? configError} />

          {/* ---------- START ---------- */}
          {step.name === 'start' && (
            <>
              {googleClientId ? (
                <div ref={googleRef} className="flex min-h-[44px] w-full justify-center" />
              ) : import.meta.env.DEV ? (
                <div className="flex h-12 w-full items-center justify-center gap-3 rounded-full border border-dashed border-[var(--glass-border)] text-[14px] font-semibold text-[var(--text-tertiary)]" title="Set GOOGLE_WEB_CLIENT_ID in backend/.env to turn this on">
                  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
                  Continue with Google · needs setup
                </div>
              ) : null}

              {(googleClientId || import.meta.env.DEV) && (
                <div className="flex items-center gap-4 text-[13px] font-medium text-[var(--text-tertiary)]">
                  <span className="h-px flex-1 bg-[var(--glass-border)]" />or<span className="h-px flex-1 bg-[var(--glass-border)]" />
                </div>
              )}

              <div role="tablist" aria-label="Sign-in method" className="grid grid-cols-2 gap-1 rounded-2xl bg-[var(--surface-elevated)] p-1">
                {(['phone', 'email'] as const).map((m) => (
                  <button
                    key={m}
                    role="tab"
                    type="button"
                    aria-selected={method === m}
                    onClick={() => { setMethod(m); setError(null); setNotice(null); }}
                    className={`flex h-11 items-center justify-center gap-2 rounded-xl text-[14px] font-semibold transition ${method === m ? 'bg-[var(--bg-deep)] text-[var(--text-primary)] shadow-[0_2px_10px_rgba(0,0,0,0.25)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
                  >
                    {m === 'phone' ? <Phone size={16} /> : <Mail size={16} />}
                    {m === 'phone' ? 'Mobile number' : 'Email'}
                  </button>
                ))}
              </div>

              {method === 'phone' ? (
                <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void sendLoginCode('SMS'); }}>
                  <Field label="Mobile number" error={fieldErrors.destination}>
                    <div className="flex items-stretch gap-2">
                      <span className="flex h-14 items-center rounded-2xl bg-[var(--surface-elevated)] px-4 text-[16px] font-semibold ring-1 ring-[var(--glass-border)]">+91</span>
                      <input className={inputCls} inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d ]/g, '').slice(0, 11))} />
                    </div>
                  </Field>
                  <PrimaryButton busy={busy} disabled={!isPhone(phone)}>Send code</PrimaryButton>
                  <p className="text-[13px] leading-5 text-[var(--text-tertiary)] text-center">New to Paradise? We create your account when you verify your number.</p>
                </form>
              ) : (
                <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void (emailMode === 'password' ? passwordSignIn() : sendLoginCode('EMAIL')); }}>
                  <Field label="Email" error={fieldErrors.identifier}>
                    <input className={inputCls} type="email" autoComplete="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </Field>
                  {emailMode === 'password' && (
                    <Field label="Password" hint={<LinkButton onClick={() => { setIdentifier(email); setStep({ name: 'forgot' }); setError(null); }}>Forgot?</LinkButton>}>
                      <div className="relative">
                        <input className={`${inputCls} pr-12`} type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} />
                        <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]">
                          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </Field>
                  )}
                  <PrimaryButton busy={busy} disabled={!isEmail(email) || (emailMode === 'password' && !password)}>
                    {emailMode === 'password' ? 'Sign in' : 'Email me a code'}
                  </PrimaryButton>
                  <div className="flex flex-col items-center gap-3">
                    <LinkButton onClick={() => { setEmailMode((m) => (m === 'password' ? 'code' : 'password')); setError(null); }}>
                      {emailMode === 'password' ? 'Sign in with a one-time code instead' : 'Sign in with a password instead'}
                    </LinkButton>
                    <span className="text-[14px] text-[var(--text-secondary)]">
                      No account yet? <LinkButton onClick={() => { setStep({ name: 'register' }); setError(null); setNotice(null); }}>Create one</LinkButton>
                    </span>
                  </div>
                </form>
              )}

              <div className="flex items-center justify-center gap-2 pt-1 text-[14px] text-[var(--text-secondary)]">
                Owner or staff? <LinkButton onClick={() => openStaff()}>Sign in here</LinkButton>
              </div>
            </>
          )}

          {/* ---------- CODE (phone or email sign-in) ---------- */}
          {step.name === 'code' && (
            <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void verifyLoginCode(); }}>
              <OtpCode value={code} status={codeStatus} autoFocus onChange={(v) => { setCode(v); setError(null); if (v.length === 6 && !busy) void verifyLoginCode(v); }} />
              <PrimaryButton busy={busy} disabled={code.length !== 6}>Verify and continue</PrimaryButton>
              {ResendRow}
              <DevHint challenge={step.challenge} />
            </form>
          )}

          {/* ---------- REGISTER ---------- */}
          {step.name === 'register' && (
            <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void startRegister(); }}>
              <Field label="Full name" error={fieldErrors.name}>
                <input className={inputCls} autoComplete="name" placeholder="As on your driving licence" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Email" error={fieldErrors.email}>
                <input className={inputCls} type="email" autoComplete="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Field label="Password" error={fieldErrors.password}>
                <div className="relative">
                  <input className={`${inputCls} pr-12`} type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="8+ characters, a letter and a number" value={password} onChange={(e) => setPassword(e.target.value)} />
                  <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]">
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </Field>
              <Field label="Mobile number" error={fieldErrors.phone}>
                <div className="flex items-stretch gap-2">
                  <span className="flex h-14 items-center rounded-2xl bg-[var(--surface-elevated)] px-4 text-[16px] font-semibold ring-1 ring-[var(--glass-border)]">+91</span>
                  <input className={inputCls} inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d ]/g, '').slice(0, 11))} />
                </div>
              </Field>
              <div className="pt-1"><PrimaryButton busy={busy}>Verify mobile number</PrimaryButton></div>
              <p className="text-[13px] leading-5 text-[var(--text-tertiary)] text-center">By creating an account you agree to the rental terms and privacy policy.</p>
            </form>
          )}

          {step.name === 'registerCode' && (
            <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void finishRegister(); }}>
              <OtpCode value={code} status={codeStatus} autoFocus onChange={(v) => { setCode(v); setError(null); if (v.length === 6 && !busy) void finishRegister(v); }} />
              <PrimaryButton busy={busy} disabled={code.length !== 6}>Create account</PrimaryButton>
              {ResendRow}
              <DevHint challenge={step.challenge} />
            </form>
          )}

          {/* ---------- FORGOT PASSWORD ---------- */}
          {step.name === 'forgot' && (
            <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void startReset(); }}>
              <Field label="Mobile number or email">
                <input className={inputCls} autoComplete="username" placeholder="98765 43210 or name@example.com" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
              </Field>
              <PrimaryButton busy={busy} disabled={!identifier.trim()}>Send reset code</PrimaryButton>
              <p className="text-[13px] leading-5 text-[var(--text-tertiary)] text-center">For your privacy we don’t say whether an account exists. If it does, the code arrives within a minute.</p>
            </form>
          )}

          {step.name === 'forgotReset' && (
            <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void finishReset(); }}>
              <OtpCode value={code} status={error ? 'error' : 'idle'} autoFocus onChange={(v) => { setCode(v); setError(null); }} />
              <Field label="New password" error={fieldErrors.newPassword}>
                <input className={inputCls} type="password" autoComplete="new-password" placeholder="8+ characters, a letter and a number" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
              <PrimaryButton busy={busy} disabled={code.length !== 6 || password.length < 8}>Change password</PrimaryButton>
              {ResendRow}
              <DevHint challenge={step.challenge} />
            </form>
          )}

          {/* ---------- PROFILE (new accounts) ---------- */}
          {step.name === 'profile' && (
            <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void saveProfile(); }}>
              <Field label="Full name" error={fieldErrors.name}>
                <input className={inputCls} autoFocus autoComplete="name" placeholder="As on your driving licence" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              {!step.user.email && (
                <Field label="Email (optional)" error={fieldErrors.email}>
                  <input className={inputCls} type="email" autoComplete="email" placeholder="For receipts and booking updates" value={email} onChange={(e) => setEmail(e.target.value)} />
                </Field>
              )}
              <PrimaryButton busy={busy}>Continue</PrimaryButton>
            </form>
          )}
        </div>
      </main>
    </div>
  );
};

export default Auth;
