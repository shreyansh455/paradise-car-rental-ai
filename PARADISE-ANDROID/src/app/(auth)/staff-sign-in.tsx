import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Share, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { ApiError, api, errorMessage } from '@/api/client';
import { useAuthFlow } from '@/auth/flow';
import { deviceInfo, useSession } from '@/auth/session';
import { BrandLogo } from '@/components/BrandLogo';
import { Button, IconButton } from '@/components/Button';
import { Field } from '@/components/Input';
import { OtpInput, type OtpStatus } from '@/components/OtpInput';
import { Screen } from '@/components/Screen';
import { StaffOtpDispatchCard, StaffOtpExpiryBar, StaffOtpSentBanner, StaffOtpSuccessPanel } from '@/components/StaffOtpEffects';
import { Text } from '@/components/Text';
import { useReduceMotion } from '@/lib/accessibility';
import { haptic, play } from '@/lib/haptics';
import { enter } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { AuthResponse, StaffLoginResponse, StaffTwoFactorChallenge } from '@shared/api-types';

type Step =
  | { kind: 'password' }
  | { kind: 'dispatch'; challenge: StaffTwoFactorChallenge; expiresAt: number; resendAt: number }
  | { kind: 'code'; challenge: StaffTwoFactorChallenge; expiresAt: number; resendAt: number; resentCount: number }
  | { kind: 'verified'; title: string; roleLabel: 'Admin' | 'Staff' }
  | { kind: 'backup'; codes: string[]; res: AuthResponse };

const RESEND_COOLDOWN_SECONDS = 30;
const AUTHENTICATOR_STORE = 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2';

/**
 * Staff and admin sign-in (D-036 / D-038).
 * Features a smooth charcoal-black & champagne-gold animated OTP flow matching the web admin console.
 */
export default function StaffSignIn() {
  const c = useTheme();
  const reduce = useReduceMotion();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const [useBackup, setUseBackup] = useState(false);
  const [saved, setSaved] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const completeSignIn = useSession((s) => s.completeSignIn);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const schedule = (ms: number, fn: () => void) => {
    const t = setTimeout(fn, ms);
    timers.current.push(t);
    return t;
  };
  useEffect(() => {
    const list = timers.current;
    return () => {
      list.forEach((t) => clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    if (step.kind !== 'code') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [step.kind]);

  const finish = async (res: AuthResponse) => {
    // End any customer session on this phone first (only after the staff sign-in has succeeded).
    if (useSession.getState().status !== 'signedOut') await useSession.getState().signOut({ remote: true });
    await completeSignIn(res);
    useAuthFlow.getState().reset();
    if (router.canDismiss()) router.dismissAll();
    router.replace('/admin');
  };

  const submitPassword = async () => {
    if (!identifier || !password || loading) return;
    setLoading(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const res = await api.post<StaffLoginResponse>('/v1/auth/staff/login', { identifier: identifier.trim(), password, device: deviceInfo() }, { auth: false });
      setPassword('');
      // Test mode only (SMS not set up): the sent code is filled in, as in customer sign-in (D-038).
      setCode(res.twoFactor.devCode ?? '');
      setUseBackup(false);
      const t0 = Date.now();
      const expiresAt = t0 + res.twoFactor.expiresIn * 1000;
      const resendAt = t0 + RESEND_COOLDOWN_SECONDS * 1000;
      setNow(t0);
      play('tick');
      setStep({ kind: 'dispatch', challenge: res.twoFactor, expiresAt, resendAt });
      schedule(reduce ? 220 : 650, () => {
        setStep({ kind: 'code', challenge: res.twoFactor, expiresAt, resendAt, resentCount: 0 });
      });
    } catch (err) {
      haptic.error();
      setPassword('');
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const submitCode = async (value = code) => {
    if (step.kind !== 'code' || loading || resending) return;
    const clean = value.trim();
    if (!clean || (!useBackup && clean.length !== 6)) {
      haptic.error();
      setError(useBackup ? 'Enter one of your backup codes.' : 'Enter all 6 digits of your code.');
      setShakeKey((k) => k + 1);
      return;
    }
    setLoading(true);
    setError(undefined);
    try {
      const res = await api.post<AuthResponse>('/v1/auth/staff/2fa/verify', { challenge: step.challenge.challenge, code: clean }, { auth: false });
      const roleLabel: 'Admin' | 'Staff' = res.user.role === 'ADMIN' ? 'Admin' : 'Staff';
      const title = step.challenge.mode === 'otp' ? 'OTP Verified Successfully' : 'Verification Successful';
      haptic.success();
      // Show success animation strictly AFTER backend confirms verification.
      setStep({ kind: 'verified', title, roleLabel });
      schedule(reduce ? 280 : 1200, () => {
        if (res.backupCodes?.length) {
          setStep({ kind: 'backup', codes: res.backupCodes, res });
        } else {
          void finish(res);
        }
      });
    } catch (err) {
      haptic.error();
      if (err instanceof ApiError && err.code === 'TWO_FACTOR_EXPIRED') {
        setCode('');
        setStep({ kind: 'password' });
      } else {
        setShakeKey((k) => k + 1);
        const wrongVal = clean;
        schedule(450, () => setCode((prev) => (prev === wrongVal ? '' : prev)));
      }
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    if (step.kind !== 'code' || step.challenge.mode !== 'otp' || loading || resending) return;
    if (now < step.resendAt) return;
    setResending(true);
    setError(undefined);
    try {
      const res = await api.post<StaffLoginResponse>('/v1/auth/staff/2fa/resend', { challenge: step.challenge.challenge }, { auth: false });
      const t0 = Date.now();
      setNow(t0);
      setCode(res.twoFactor.devCode ?? '');
      play('tick');
      setStep({
        kind: 'code',
        challenge: res.twoFactor,
        expiresAt: t0 + res.twoFactor.expiresIn * 1000,
        resendAt: t0 + RESEND_COOLDOWN_SECONDS * 1000,
        resentCount: step.resentCount + 1,
      });
    } catch (err) {
      haptic.error();
      if (err instanceof ApiError && err.status === 404) {
        setCode('');
        setNotice('Enter your password again to request a fresh code.');
        setStep({ kind: 'password' });
      } else if (err instanceof ApiError && err.code === 'TWO_FACTOR_EXPIRED') {
        setCode('');
        setStep({ kind: 'password' });
        setError(errorMessage(err));
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setResending(false);
    }
  };

  const openAuthenticator = async (url: string) => {
    try {
      await Linking.openURL(url);
      setNotice('Added? Come back here and type the 6-digit code the app shows for Paradise Car Rental.');
    } catch {
      setNotice('No authenticator app found. Install Google Authenticator (free), then tap the button again.');
      void Linking.openURL(AUTHENTICATOR_STORE).catch(() => undefined);
    }
  };

  const close = <IconButton icon="close" label="Close" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} />;

  if (step.kind === 'dispatch') {
    return (
      <Screen backdrop narrow right={close}>
        <View style={{ flex: 1, justifyContent: 'center', marginTop: space.xxl }}>
          <StaffOtpDispatchCard mode={step.challenge.mode} sentTo={step.challenge.sentTo} />
        </View>
      </Screen>
    );
  }

  if (step.kind === 'verified') {
    return (
      <Screen backdrop narrow>
        <View style={{ flex: 1, justifyContent: 'center', marginTop: space.xxl }}>
          <StaffOtpSuccessPanel title={step.title} roleLabel={step.roleLabel} />
        </View>
      </Screen>
    );
  }

  if (step.kind === 'backup') {
    return (
      <Screen
        backdrop
        narrow
        footer={
          <>
            <Button label="Continue to the staff console" icon="arrow-forward" onPress={() => void finish(step.res)} disabled={!saved} />
            <Text variant="caption" tone="tertiary" align="center">
              Shown only now. Each code works once.
            </Text>
          </>
        }
      >
        <Animated.View entering={enter(0)} style={{ gap: space.md, marginTop: space.md }}>
          <Text variant="hero">Save your backup codes</Text>
          <Text tone="secondary">If your phone is lost or changed, each code signs you in once instead of the app’s code. Keep them somewhere safe, away from this phone.</Text>
        </Animated.View>
        <Animated.View entering={enter(1)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: c.surfaceSunken, borderWidth: 1, borderColor: c.border }}>
          {step.codes.map((k) => (
            <Text key={k} variant="bodyStrong" tabular style={{ width: '47%', textAlign: 'center', letterSpacing: 1.5, paddingVertical: 4 }}>
              {k}
            </Text>
          ))}
        </Animated.View>
        <Animated.View entering={enter(2)} style={{ gap: space.md }}>
          <Button
            label="Save or share the codes"
            icon="share-outline"
            variant="secondary"
            onPress={() => void Share.share({ message: `Paradise Car Rental: staff backup codes\nAccount: ${identifier.trim()}\nEach code works once.\n\n${step.codes.join('\n')}` }).catch(() => undefined)}
          />
          <Pressable
            onPress={() => {
              setSaved((v) => !v);
              haptic.tap();
            }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: saved }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48 }}
          >
            <Ionicons name={saved ? 'checkbox' : 'square-outline'} size={24} color={saved ? c.accent : c.textSecondary} />
            <Text>I have saved these codes</Text>
          </Pressable>
        </Animated.View>
      </Screen>
    );
  }

  if (step.kind === 'code') {
    const enroll = step.challenge.mode === 'enroll' ? step.challenge.enroll : undefined;
    const otp = step.challenge.mode === 'otp';
    const expiresInLeft = Math.max(0, Math.ceil((step.expiresAt - now) / 1000));
    const resendWait = Math.max(0, Math.ceil((step.resendAt - now) / 1000));
    const otpStatus: OtpStatus = loading ? 'checking' : error ? 'error' : 'idle';
    return (
      <Screen
        backdrop
        narrow
        right={close}
        footer={
          <>
            <Button
              label={loading ? 'Verifying code…' : enroll ? 'Turn on and sign in' : 'Verify & sign in'}
              icon="lock-closed"
              onPress={() => void submitCode()}
              loading={loading}
              disabled={resending || (otp && expiresInLeft === 0) || (!useBackup && code.length !== 6) || (useBackup && !code.trim())}
            />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xs }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setStep({ kind: 'password' });
                  setError(undefined);
                  setNotice(undefined);
                  setCode('');
                }}
                hitSlop={8}
              >
                <Text variant="small" tone="secondary" weight="semibold">
                  {otp ? 'Change account' : 'Back'}
                </Text>
              </Pressable>
              {otp ? (
                <Pressable accessibilityRole="button" disabled={resendWait > 0 || resending || loading} onPress={() => void resend()} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {resending ? <ActivityIndicator size="small" color={c.accent} /> : null}
                  <Text variant="small" tone={resendWait > 0 || resending ? 'tertiary' : 'accent'} weight="bold" tabular>
                    {resending ? 'Sending…' : resendWait > 0 ? `Resend OTP in ${resendWait}s` : 'Resend OTP'}
                  </Text>
                </Pressable>
              ) : !enroll ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setUseBackup((b) => !b);
                    setCode('');
                    setError(undefined);
                  }}
                  hitSlop={8}
                >
                  <Text variant="small" tone="accent" weight="bold">
                    {useBackup ? 'Use app code' : 'Use backup code'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </>
        }
      >
        <Animated.View entering={enter(0)} style={{ gap: space.md, marginTop: space.md }}>
          <StaffOtpSentBanner mode={step.challenge.mode} sentTo={step.challenge.sentTo} resentCount={step.resentCount} />
          <Text variant="hero">{enroll ? 'Set up your code' : otp ? 'Verify your identity' : 'Enter your code'}</Text>
          <Text tone="secondary">
            {enroll
              ? 'Every owner and staff sign-in now needs a code from an authenticator app as well as the password. One-time set-up:'
              : otp
                ? `Enter the 6-digit verification code sent to ${step.challenge.sentTo ?? 'your phone'}.`
                : useBackup
                  ? 'Type one of your backup codes. Each one works once.'
                  : 'Open your authenticator app and type the 6-digit code for Paradise Car Rental.'}
          </Text>
        </Animated.View>
        {enroll ? (
          <Animated.View entering={enter(1)} style={{ gap: space.md }}>
            <Text>1. Install Google Authenticator or Microsoft Authenticator (free).</Text>
            <Button label="Open in authenticator app" icon="open-outline" variant="secondary" onPress={() => void openAuthenticator(enroll.otpauthUrl)} />
            <Text variant="small" tone="secondary">
              Or add it by hand in the app (time-based key):
            </Text>
            <Pressable onPress={() => void Share.share({ message: enroll.secretKey.replace(/\s/g, '') }).catch(() => undefined)} accessibilityRole="button" accessibilityLabel="Share the set-up key" style={{ padding: space.md, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: c.accent, backgroundColor: c.accentSoft }}>
              <Text variant="bodyStrong" tabular selectable style={{ letterSpacing: 1.5 }}>
                {enroll.secretKey}
              </Text>
            </Pressable>
            <Text>2. Type the 6-digit code the app shows.</Text>
          </Animated.View>
        ) : null}
        {otp && step.challenge.devCode ? (
          <Text variant="small" tone="accent">
            Test mode: SMS is not set up yet, so the code {step.challenge.devCode} is filled in. Tap “Verify & sign in”.
          </Text>
        ) : null}
        {notice ? (
          <Text variant="small" tone="accent">
            {notice}
          </Text>
        ) : null}
        <Animated.View entering={enter(2)} style={{ gap: space.md }}>
          {useBackup ? (
            <Field
              key="backup"
              label="Backup code"
              icon="keypad-outline"
              value={code}
              onChangeText={(t) => {
                setCode(t.toUpperCase().slice(0, 9));
                setError(undefined);
              }}
              keyboardType="default"
              autoCapitalize="characters"
              autoCorrect={false}
              autoFocus
              placeholder="XXXX-XXXX"
              error={error}
              returnKeyType="go"
              onSubmitEditing={() => void submitCode()}
            />
          ) : (
            <OtpInput
              value={code}
              status={otpStatus}
              variant="staff"
              shakeKey={shakeKey}
              disabled={resending || (otp && expiresInLeft === 0)}
              onChange={(v) => {
                setCode(v);
                setError(undefined);
                if (v.length === 6 && !loading && !resending && (!otp || expiresInLeft > 0)) void submitCode(v);
              }}
            />
          )}
          {otp ? <StaffOtpExpiryBar secondsLeft={expiresInLeft} totalSeconds={step.challenge.expiresIn} /> : null}
          {!useBackup && error ? (
            <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
        </Animated.View>
      </Screen>
    );
  }

  return (
    <Screen
      backdrop
      narrow
      right={close}
      footer={
        <>
          <Button label={loading ? 'Sending code…' : 'Continue'} icon="lock-closed" onPress={submitPassword} loading={loading} disabled={!identifier || !password} />
          <Text variant="caption" tone="tertiary" align="center">
            For the Paradise team only. Two-step sign-in; every staff sign-in is recorded.
          </Text>
        </>
      }
    >
      <Animated.View entering={enter(0)} style={{ gap: space.md, marginTop: space.md }}>
        <BrandLogo size={84} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          <Ionicons name="shield-checkmark" size={16} color={c.accentText} />
          <Text variant="label" tone="accent">
            Paradise team
          </Text>
        </View>
        <Text variant="hero">Staff sign-in</Text>
        <Text tone="secondary">Use the staff ID and password given to you by Paradise, then verify with your one-time code. Customer codes and Google don’t work here.</Text>
      </Animated.View>
      {notice ? (
        <Text variant="small" tone="accent" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
      <Animated.View entering={enter(1)} style={{ gap: space.lg }}>
        <Field
          label="Staff ID"
          icon="id-card-outline"
          value={identifier}
          onChangeText={(t) => {
            setIdentifier(t);
            setError(undefined);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          keyboardType="email-address"
          placeholder="Work email or mobile"
        />
        <Field
          label="Password"
          icon="key-outline"
          value={password}
          onChangeText={(t) => {
            setPassword(t);
            setError(undefined);
          }}
          secure
          autoComplete="current-password"
          textContentType="password"
          error={error}
          returnKeyType="go"
          onSubmitEditing={submitPassword}
        />
      </Animated.View>
    </Screen>
  );
}
