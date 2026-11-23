import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, Share, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { ApiError, api, errorMessage } from '@/api/client';
import { useAuthFlow } from '@/auth/flow';
import { deviceInfo, useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { BrandLogo } from '@/components/BrandLogo';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { enter } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { AuthResponse, StaffLoginResponse, StaffTwoFactorChallenge } from '@shared/api-types';

type Step = { kind: 'password' } | { kind: 'code'; challenge: StaffTwoFactorChallenge } | { kind: 'backup'; codes: string[]; res: AuthResponse };

const AUTHENTICATOR_STORE = 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2';

/**
 * Staff and admin sign-in. Not linked from anywhere a customer looks: it opens by pressing and holding
 * the PARADISE wordmark on the sign-in screen (or the paradise://staff-sign-in link).
 * Staff use their staff ID (work email or mobile) and password; codes and Google are refused for staff.
 *
 * Two steps (D-036): the password, then a 6-digit code from an authenticator app (or a backup code). The first time,
 * the account is linked to the app: "Open in authenticator app" adds it on this phone (or the key is typed in), the
 * first code turns it on, and ten backup codes are shown once.
 */
export default function StaffSignIn() {
  const c = useTheme();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  const [saved, setSaved] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [loading, setLoading] = useState(false);
  const completeSignIn = useSession((s) => s.completeSignIn);

  const finish = async (res: AuthResponse) => {
    // End any customer session on this phone first (only after the staff sign-in has succeeded).
    if (useSession.getState().status !== 'signedOut') await useSession.getState().signOut({ remote: true });
    await completeSignIn(res);
    haptic.success();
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
      setStep({ kind: 'code', challenge: res.twoFactor });
      haptic.tap();
    } catch (err) {
      haptic.error();
      setPassword('');
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const submitCode = async (value = code) => {
    if (step.kind !== 'code' || loading) return;
    const clean = value.trim();
    if (!clean) return;
    setLoading(true);
    setError(undefined);
    try {
      const res = await api.post<AuthResponse>('/v1/auth/staff/2fa/verify', { challenge: step.challenge.challenge, code: clean }, { auth: false });
      if (res.backupCodes?.length) {
        setStep({ kind: 'backup', codes: res.backupCodes, res });
        haptic.success();
      } else await finish(res);
    } catch (err) {
      haptic.error();
      setCode('');
      if (err instanceof ApiError && err.code === 'TWO_FACTOR_EXPIRED') setStep({ kind: 'password' });
      setError(errorMessage(err));
    } finally {
      setLoading(false);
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
    return (
      <Screen
        backdrop
        narrow
        right={close}
        footer={
          <>
            <Button label={enroll ? 'Turn on and sign in' : 'Sign in'} icon="lock-closed" onPress={() => void submitCode()} loading={loading} disabled={!code.trim()} />
            {!enroll && !otp ? (
              <Button
                label={useBackup ? 'Use the code from the app' : 'Lost your phone? Use a backup code'}
                variant="ghost"
                size="md"
                onPress={() => {
                  setUseBackup((b) => !b);
                  setCode('');
                  setError(undefined);
                }}
              />
            ) : null}
            <Button
              label={otp ? 'No code? Sign in again' : 'Back'}
              variant="ghost"
              size="md"
              onPress={() => {
                setStep({ kind: 'password' });
                setError(undefined);
                setNotice(undefined);
              }}
            />
          </>
        }
      >
        <Animated.View entering={enter(0)} style={{ gap: space.md, marginTop: space.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <Ionicons name="shield-checkmark" size={16} color={c.accentText} />
            <Text variant="label" tone="accent">
              Two-step sign-in
            </Text>
          </View>
          <Text variant="hero">{enroll ? 'Set up your code' : otp ? 'Enter the code we sent' : 'Enter your code'}</Text>
          <Text tone="secondary">
            {enroll
              ? 'Every owner and staff sign-in now needs a code from an authenticator app as well as the password. One-time set-up:'
              : otp
                ? `We sent a 6-digit code to ${step.challenge.sentTo ?? 'your phone'}. It works once, for 5 minutes.`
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
            Test mode: SMS is not set up yet, so the code {step.challenge.devCode} is filled in. Tap “Sign in”.
          </Text>
        ) : null}
        {notice ? (
          <Text variant="small" tone="accent">
            {notice}
          </Text>
        ) : null}
        <Animated.View entering={enter(2)} style={{ gap: space.lg }}>
          <Field
            key={useBackup ? 'backup' : 'totp'}
            label={useBackup ? 'Backup code' : '6-digit code'}
            icon="keypad-outline"
            value={code}
            onChangeText={(t) => {
              const v = useBackup ? t.toUpperCase().slice(0, 9) : t.replace(/\D/g, '').slice(0, 6);
              setCode(v);
              setError(undefined);
              if (!useBackup && v.length === 6) void submitCode(v);
            }}
            keyboardType={useBackup ? 'default' : 'number-pad'}
            autoCapitalize="characters"
            autoCorrect={false}
            textContentType="oneTimeCode"
            autoComplete={useBackup ? 'off' : 'sms-otp'}
            autoFocus
            placeholder={useBackup ? 'XXXX-XXXX' : '123456'}
            error={error}
            returnKeyType="go"
            onSubmitEditing={() => void submitCode()}
          />
        </Animated.View>
      </Screen>
    );
  }

  return (
    <Screen backdrop narrow
      right={close}
      footer={
        <>
          <Button label="Continue" icon="lock-closed" onPress={submitPassword} loading={loading} disabled={!identifier || !password} />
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
        <Text tone="secondary">Use the staff ID and password given to you by Paradise, then the code from your authenticator app. Customer codes and Google don’t work here.</Text>
      </Animated.View>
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
