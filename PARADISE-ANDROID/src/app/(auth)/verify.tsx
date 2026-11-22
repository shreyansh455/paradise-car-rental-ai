import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, errorMessage } from '@/api/client';
import { finishSignIn, useAuthFlow } from '@/auth/flow';
import { deviceInfo, useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { OtpInput } from '@/components/OtpInput';
import { Screen } from '@/components/Screen';
import { AuthHero } from '@/components/AuthHero';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import type { AuthResponse, OtpChallenge, OtpPurpose } from '@shared/api-types';

type Mode = 'login' | 'register';

export default function Verify() {
  // From memory only (see PendingCode): nothing here comes from the link that opened the screen.
  const pending = useAuthFlow((s) => s.code);
  const p = pending ?? { mode: 'login' as Mode, challengeId: '', destination: '', raw: '', resendAt: new Date().toISOString(), devCode: undefined };
  const [challengeId, setChallengeId] = useState(p.challengeId);
  const [resendAt, setResendAt] = useState(new Date(p.resendAt).getTime());
  // Development only: the API returns the code only while SMS is not set up (config.devSignIn, which production
  // refuses to start with), so it is filled in for you. Production builds never receive one.
  const [devCode, setDevCode] = useState(p.devCode || '');
  const [code, setCode] = useState(devCode);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [verified, setVerified] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const completeSignIn = useSession((s) => s.completeSignIn);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));

  const submit = async (value = code) => {
    if (value.length !== 6 || loading) return;
    setLoading(true);
    setError(undefined);
    try {
      let res: AuthResponse;
      if (p.mode === 'register') {
        const r = useAuthFlow.getState().register;
        if (!r) throw new Error('Please start again.');
        res = await api.post<AuthResponse>('/v1/auth/register', { ...r, challengeId, code: value, device: deviceInfo() }, { auth: false });
      } else {
        res = await api.post<AuthResponse>('/v1/auth/otp/verify', { challengeId, code: value, device: deviceInfo() }, { auth: false });
      }
      // Let the boxes turn into the green "Verified" pill before the next screen takes over.
      // The boxes merge, turn green, draw their tick and ripple; the code field gives the "verified" double pulse.
      setVerified(true);
      await new Promise((r) => setTimeout(r, 1500));
      await completeSignIn(res);
      finishSignIn(res.isNewUser && p.mode === 'login');
    } catch (err) {
      haptic.error();
      setError(errorMessage(err));
      // Keep the wrong digits for the shake, then clear them for a fresh try.
      setTimeout(() => setCode(''), 450);
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    try {
      const purpose: OtpPurpose = p.mode === 'register' ? 'VERIFY_CONTACT' : 'LOGIN';
      const ch = await api.post<OtpChallenge>('/v1/auth/otp/request', { channel: 'SMS', destination: p.raw, purpose }, { auth: false });
      setChallengeId(ch.challengeId);
      setResendAt(new Date(ch.resendAvailableAt).getTime());
      if (ch.devCode) {
        setDevCode(ch.devCode);
        setCode(ch.devCode);
      }
      setError(undefined);
      toast('New code sent', 'success');
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  // Opened without a code started in this app (e.g. by a link): back to sign-in.
  if (!pending) return <Redirect href="/sign-in" />;

  return (
    <Screen backdrop narrow back footer={<Button label={p.mode === 'register' ? 'Create account' : 'Verify and continue'} onPress={() => submit()} loading={loading} disabled={code.length !== 6} />}>
      <AuthHero
        title="Enter the code"
        subtitle={
          <>
            Sent to <Text weight="bold">{p.destination}</Text>. It expires in 5 minutes.
          </>
        }
      />
      <OtpInput
        value={code}
        status={verified ? 'verified' : loading ? 'checking' : error ? 'error' : 'idle'}
        onChange={(v) => {
          setCode(v);
          setError(undefined);
          if (v.length === 6) void submit(v);
        }}
      />
      {devCode ? (
        <Text variant="caption" tone="accent" weight="semibold">
          Development code {devCode} filled in (SMS is not set up yet). Tap “{p.mode === 'register' ? 'Create account' : 'Verify and continue'}”.
        </Text>
      ) : null}
      {error ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={8}>
          <Text variant="small" tone="secondary" weight="semibold">
            Change number
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={wait > 0} onPress={resend} hitSlop={8}>
          <Text variant="small" tone={wait > 0 ? 'tertiary' : 'accent'} weight="bold">
            {wait > 0 ? `Resend in ${wait}s` : 'Resend code'}
          </Text>
        </Pressable>
      </View>
    </Screen>
  );
}
