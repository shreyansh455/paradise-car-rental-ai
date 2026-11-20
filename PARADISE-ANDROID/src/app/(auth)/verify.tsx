import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, errorMessage } from '@/api/client';
import { finishSignIn, useAuthFlow } from '@/auth/flow';
import { deviceInfo, useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { OtpInput } from '@/components/OtpInput';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { space } from '@/theme/tokens';
import type { AuthResponse, OtpChallenge, OtpPurpose } from '@shared/api-types';

type Mode = 'login' | 'register';

export default function Verify() {
  const p = useLocalSearchParams<{ mode: Mode; challengeId: string; destination: string; raw: string; resendAt: string }>();
  const [challengeId, setChallengeId] = useState(p.challengeId);
  const [resendAt, setResendAt] = useState(new Date(p.resendAt).getTime());
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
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
      await completeSignIn(res);
      haptic.success();
      finishSignIn(res.isNewUser && p.mode === 'login');
    } catch (err) {
      haptic.error();
      setError(errorMessage(err));
      setCode('');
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
      setError(undefined);
      toast('New code sent', 'success');
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Screen back footer={<Button label={p.mode === 'register' ? 'Create account' : 'Verify and continue'} onPress={() => submit()} loading={loading} disabled={code.length !== 6} />}>
      <View style={{ gap: space.sm, marginTop: space.md }}>
        <Text variant="hero">Enter the code</Text>
        <Text tone="secondary">
          Sent to <Text weight="bold">{p.destination}</Text>. It expires in 5 minutes.
        </Text>
      </View>
      <OtpInput
        value={code}
        error={Boolean(error)}
        onChange={(v) => {
          setCode(v);
          setError(undefined);
          if (v.length === 6) void submit(v);
        }}
      />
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
