import { usePathname } from 'expo-router';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { toast } from '@/components/Feedback';
import { Screen } from '@/components/Screen';
import { Card, KeyValue, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { applyOtaUpdateNow, checkForOtaUpdate, useOtaState } from '@/lib/updates';
import { space } from '@/theme/tokens';

const STATUS_META = {
  disabled: { label: 'Unavailable', tone: 'warning' as const },
  idle: { label: 'Ready', tone: 'neutral' as const },
  checking: { label: 'Checking…', tone: 'accent' as const },
  downloading: { label: 'Downloading…', tone: 'accent' as const },
  ready: { label: 'Ready to restart', tone: 'success' as const },
  'up-to-date': { label: 'Up to date', tone: 'success' as const },
  error: { label: 'Check failed', tone: 'danger' as const },
};

/**
 * Customer-safe App Updates screen.
 * Checks and downloads compatible Over-The-Air updates via Expo Updates without exposing
 * any admin release-management or rollback controls.
 */
export default function AppUpdates() {
  const pathname = usePathname();
  const ota = useOtaState();
  const meta = STATUS_META[ota.status];
  const busy = ota.status === 'checking' || ota.status === 'downloading';

  const onCheck = async () => {
    await checkForOtaUpdate({ manual: true });
    const next = useOtaState.getState().status;
    if (next === 'up-to-date') toast('You are on the latest version.', 'success');
    else if (next === 'ready') toast('Update downloaded. Tap Restart to apply.', 'success');
  };

  return (
    <Screen back title="App updates" subtitle="Keep Paradise Car Rental up to date">
      <Card style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm }}>
          <Text variant="heading">Current version</Text>
          <Pill label={meta.label} tone={meta.tone} />
        </View>
        <KeyValue label="App version" value={ota.appVersion} />
        <KeyValue label="Channel" value={ota.channel} />
        <KeyValue label="Source" value={ota.isEmbeddedLaunch ? 'Installed APK' : 'OTA update'} />
        <KeyValue label="Update ID" value={ota.currentUpdateId ? ota.currentUpdateId.slice(0, 12) : 'Initial build'} />
        <KeyValue label="Last checked" value={ota.lastCheckedAt ? dateTime(ota.lastCheckedAt) : 'Not checked yet'} />
        {ota.lastUpdatedAt ? <KeyValue label="Last updated" value={dateTime(ota.lastUpdatedAt)} /> : null}
        {ota.status === 'ready' ? (
          <Text variant="small" tone="success">
            A new update has been downloaded and is ready to install. Restart the app to apply it — your account and bookings stay safe.
          </Text>
        ) : null}
        {ota.errorMessage ? (
          <Text variant="caption" tone={ota.status === 'disabled' ? 'warning' : 'danger'} accessibilityLiveRegion="polite">
            {ota.errorMessage}
          </Text>
        ) : null}
        <View style={{ gap: space.sm, marginTop: space.xs }}>
          <Button
            label={ota.status === 'downloading' ? 'Downloading update…' : ota.status === 'checking' ? 'Checking for updates…' : 'Check for updates'}
            icon="refresh-outline"
            variant={ota.status === 'ready' ? 'secondary' : 'primary'}
            loading={busy}
            disabled={busy}
            onPress={() => void onCheck()}
          />
          {ota.status === 'ready' ? (
            <Button label="Restart to apply update" icon="cloud-done-outline" onPress={() => void applyOtaUpdateNow(pathname)} />
          ) : null}
        </View>
      </Card>
      <Text variant="caption" tone="tertiary" align="center">
        Small app improvements install automatically in the background. Active bookings and payments are never interrupted.
      </Text>
    </Screen>
  );
}
