import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Linking, Switch, View } from 'react-native';
import { api, errorMessage } from '@/api/client';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Card, Chip, Divider, ListRow, Pill, SectionHeader } from '@/components/Surface';
import { Text } from '@/components/Text';
import { authenticate, biometricAvailable } from '@/lib/biometric';
import { registerForPush, unregisterPush, type PushStatus } from '@/lib/push';
import { interact } from '@/lib/feedback';
import { usePrefs } from '@/store/prefs';
import { useOtaState } from '@/lib/updates';
import { useReducedMotion } from 'react-native-reanimated';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

export default function Settings() {
  const c = useTheme();
  const { theme, setTheme, biometricLock, setBiometricLock, hapticsEnabled, setHapticsEnabled, reduceMotion, setReduceMotion } = usePrefs();
  const ota = useOtaState();
  const systemReduce = useReducedMotion();
  const [canBio, setCanBio] = useState(false);
  const [push, setPush] = useState<PushStatus | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    void biometricAvailable().then(setCanBio);
    void registerForPush(false).then(setPush);
  }, []);

  const toggleHaptics = (on: boolean) => {
    setHapticsEnabled(on);
    if (on) interact('toggleOn'); // felt only when turning it on
  };
  // A short sample of the feedback ladder: selection, success, then the payment cue.
  const tryHaptics = () => {
    interact('citySelect');
    setTimeout(() => interact('saved'), 450);
    setTimeout(() => interact('paymentSuccess'), 1000);
  };

  const toggleBio = async (on: boolean) => {
    if (on && !(await authenticate('Confirm to turn on fingerprint unlock'))) return;
    setBiometricLock(on);
    toast(on ? 'Fingerprint unlock is on' : 'Fingerprint unlock is off', 'success');
  };

  const enablePush = async () => {
    const r = await registerForPush(true);
    setPush(r);
    if (r === 'denied') Alert.alert('Notifications are off', 'Turn on notifications for Paradise in your phone settings.', [{ text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: () => void Linking.openSettings() }]);
  };

  const deleteAccount = async () => {
    setDeleting(true);
    try {
      await unregisterPush();
      await api.del('/v1/me');
      await useSession.getState().signOut({ remote: false });
      router.replace('/(tabs)');
      toast('Your account has been deleted.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Screen back title="Settings and security">
      <SectionHeader title="Appearance" />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {(['system', 'dark', 'light'] as const).map((t) => (
          <Chip key={t} label={t === 'system' ? 'Automatic' : t === 'dark' ? 'Dark' : 'Light'} icon={t === 'dark' ? 'moon-outline' : t === 'light' ? 'sunny-outline' : 'phone-portrait-outline'} selected={theme === t} onPress={() => setTheme(t)} />
        ))}
      </View>

      <SectionHeader title="Interaction & haptics" />
      <Card padded={false}>
        <ListRow
          icon="pulse-outline"
          title="Haptic feedback"
          subtitle={hapticsEnabled ? 'A light touch for choices, confirmations and payments' : 'Off: the app will not vibrate'}
          trailing={<Switch value={hapticsEnabled} onValueChange={toggleHaptics} trackColor={{ true: c.accent, false: c.border }} thumbColor="#fff" accessibilityLabel="Haptic feedback" />}
        />
        {hapticsEnabled ? (
          <>
            <Divider inset={56} />
            <ListRow icon="hand-left-outline" title="Feel it" subtitle="Selection, success and payment, one after another" onPress={tryHaptics} />
          </>
        ) : null}
      </Card>
      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Motion
        </Text>
        <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
          {(
            [
              ['off', 'Full motion', 'sparkles-outline'],
              ['system', 'Follow phone', 'phone-portrait-outline'],
              ['on', 'Reduce motion', 'remove-circle-outline'],
            ] as const
          ).map(([v, label, icon]) => (
            <Chip key={v} label={label} icon={icon} selected={reduceMotion === v} onPress={() => setReduceMotion(v)} />
          ))}
        </View>
        <Text variant="caption" tone="tertiary">
          {reduceMotion === 'system' ? `Your phone ${systemReduce ? 'removes' : 'keeps'} animations, so Paradise does too. ` : ''}
          {"Android's own Touch feedback and Vibration settings always apply. Paradise has no sound effects of its own; tap sounds follow Android's Touch sounds setting."}
        </Text>
      </View>

      <SectionHeader title="Security" />
      <Card padded={false}>
        <ListRow
          icon="finger-print-outline"
          title="Fingerprint or face unlock"
          subtitle={canBio ? 'Ask for your fingerprint when opening the app' : 'Set up a fingerprint or face on your phone first'}
          trailing={<Switch value={biometricLock} onValueChange={(v) => void toggleBio(v)} disabled={!canBio} trackColor={{ true: c.accent, false: c.border }} thumbColor="#fff" />}
        />
        <Divider inset={64} />
        <ListRow icon="key-outline" title="Change password" onPress={() => router.push('/change-password')} />
        <Divider inset={64} />
        <ListRow
          icon="phone-portrait-outline"
          title="Sign out of all devices"
          onPress={() =>
            Alert.alert('Sign out everywhere?', 'You will need to sign in again on every phone, including this one.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Sign out all',
                style: 'destructive',
                onPress: async () => {
                  await api.post('/v1/auth/logout-all').catch(() => undefined);
                  await useSession.getState().signOut({ remote: false });
                },
              },
            ])
          }
        />
      </Card>

      <SectionHeader title="Notifications" />
      <Card padded={false}>
        <ListRow
          icon="notifications-outline"
          title="Push notifications"
          subtitle={push === 'enabled' ? 'On: approvals, payments and reminders' : push === 'denied' ? 'Off in phone settings' : push === 'unavailable' ? 'Not available in this build. Updates still appear in your inbox.' : 'Checking…'}
          trailing={push === 'enabled' ? undefined : <Button label="Turn on" size="sm" fullWidth={false} variant="secondary" onPress={enablePush} disabled={push === 'unavailable'} />}
        />
      </Card>

      <SectionHeader title="App updates" />
      <Card padded={false}>
        <ListRow
          icon="cloud-download-outline"
          title="Check for updates"
          subtitle={ota.status === 'ready' ? 'Update downloaded — tap to restart and apply' : `Version ${ota.appVersion} · ${ota.channel}`}
          trailing={ota.status === 'ready' ? <Pill label="Ready" tone="success" /> : undefined}
          onPress={() => router.push('/updates' as never)}
        />
      </Card>

      <SectionHeader title="Account" />
      {!deleteOpen ? (
        <Card padded={false}>
          <ListRow icon="trash-outline" title="Delete my account" subtitle="Erases your profile and documents" destructive onPress={() => setDeleteOpen(true)} />
        </Card>
      ) : (
        <Card style={{ gap: space.md, borderColor: c.danger }}>
          <Text variant="bodyStrong" tone="danger">
            Delete your account?
          </Text>
          <Text variant="small" tone="secondary">
            We will erase your profile, documents and saved cars. Records of past paid bookings are kept as required by tax law. Active bookings must be finished or cancelled first.
          </Text>
          <Field label='Type "DELETE" to confirm' value={confirmText} onChangeText={setConfirmText} autoCapitalize="characters" />
          <Button label="Delete account permanently" variant="danger" onPress={deleteAccount} loading={deleting} disabled={confirmText !== 'DELETE'} />
          <Button label="Keep my account" variant="ghost" onPress={() => setDeleteOpen(false)} />
        </Card>
      )}
    </Screen>
  );
}
