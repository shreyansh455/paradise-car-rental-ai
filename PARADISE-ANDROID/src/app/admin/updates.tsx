import { useState } from 'react';
import { Alert, View } from 'react-native';
import { usePathname } from 'expo-router';
import { errorMessage } from '@/api/client';
import { useAppUpdates, useRecordAppUpdateRollback } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { EmptyState, Skeleton, toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Card, KeyValue, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime } from '@/lib/format';
import { applyOtaUpdateNow, checkForOtaUpdate, useOtaState } from '@/lib/updates';
import { radius, space } from '@/theme/tokens';

const STATUS_META = {
  disabled: { label: 'Setup required', tone: 'warning' as const },
  idle: { label: 'Ready', tone: 'neutral' as const },
  checking: { label: 'Checking…', tone: 'accent' as const },
  downloading: { label: 'Downloading…', tone: 'accent' as const },
  ready: { label: 'Ready to restart', tone: 'success' as const },
  'up-to-date': { label: 'Up to date', tone: 'success' as const },
  error: { label: 'Check failed', tone: 'danger' as const },
};

/**
 * Super Admin App Updates screen (role === ADMIN only).
 * Shows live Expo Updates diagnostics, server-tracked release notes, OTA vs APK guide,
 * safe check/restart controls, and audited rollback marker recording (never holds EAS tokens).
 */
export default function AdminAppUpdates() {
  const user = useSession((s) => s.user);
  const pathname = usePathname();
  const ota = useOtaState();
  const releasesQuery = useAppUpdates(ota.channel, ota.runtimeVersion ?? undefined, user?.role === 'ADMIN');
  const markRollback = useRecordAppUpdateRollback();
  const [reason, setReason] = useState('');

  if (user?.role !== 'ADMIN') {
    return (
      <Screen back title="App Updates">
        <EmptyState icon="lock-closed-outline" title="Super Admin only" body="Only Super Admins can view update diagnostics and release records." />
      </Screen>
    );
  }

  const meta = STATUS_META[ota.status];
  const latest = releasesQuery.data?.items[0] ?? null;

  const confirmRollbackMarker = (id: string, updateId: string) => {
    if (reason.trim().length < 5) {
      toast('Enter a short rollback reason first (min 5 characters).', 'error');
      return;
    }
    Alert.alert('Record rollback?', `Marks ${updateId} as ROLLED BACK in the audit log. Also run eas update:rollback from the developer CLI to revert the live EAS bundle.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Mark rolled back',
        style: 'destructive',
        onPress: () =>
          markRollback.mutate(
            { id, reason: reason.trim() },
            {
              onSuccess: () => {
                setReason('');
                toast('Rollback recorded in audit log', 'success');
              },
              onError: (err) => toast(errorMessage(err), 'error'),
            },
          ),
      },
    ]);
  };

  return (
    <Screen back title="App Updates" subtitle="Over-The-Air (OTA) & APK diagnostics" refreshing={releasesQuery.isRefetching} onRefresh={() => void releasesQuery.refetch()}>
      <Card style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text variant="heading">Installed Build</Text>
          <Pill label={meta.label} tone={meta.tone} />
        </View>
        <KeyValue label="App version" value={ota.appVersion} />
        <KeyValue label="Runtime version" value={ota.runtimeVersion ?? '—'} />
        <KeyValue label="Update channel" value={ota.channel} />
        <KeyValue label="Bundle source" value={ota.isEmbeddedLaunch ? 'Embedded APK' : 'OTA update'} />
        <KeyValue label="Current update ID" value={ota.currentUpdateId ? ota.currentUpdateId.slice(0, 12) : 'Embedded'} />
        <KeyValue label="Latest available ID" value={ota.availableUpdateId ? ota.availableUpdateId.slice(0, 12) : latest ? latest.updateId.slice(0, 12) : '—'} />
        <KeyValue label="Last checked" value={ota.lastCheckedAt ? dateTime(ota.lastCheckedAt) : 'Not checked yet'} />
        <KeyValue label="Last downloaded" value={ota.lastUpdatedAt ? dateTime(ota.lastUpdatedAt) : '—'} />
        {ota.errorMessage ? (
          <Text variant="caption" tone="warning">
            {ota.errorMessage}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: space.xs, marginTop: space.xs }}>
          <View style={{ flex: 1 }}>
            <Button
              label={ota.status === 'checking' || ota.status === 'downloading' ? 'Checking…' : 'Check for update'}
              icon="refresh-outline"
              variant="secondary"
              loading={ota.status === 'checking' || ota.status === 'downloading'}
              onPress={() => void checkForOtaUpdate({ manual: true })}
            />
          </View>
          {ota.status === 'ready' ? (
            <View style={{ flex: 1 }}>
              <Button label="Restart to apply" icon="cloud-done-outline" onPress={() => void applyOtaUpdateNow(pathname)} />
            </View>
          ) : null}
        </View>
      </Card>

      <Card style={{ gap: space.sm }}>
        <Text variant="heading">Release History &amp; Rollback</Text>
        {releasesQuery.isLoading ? (
          <Skeleton height={100} rounded={radius.md} />
        ) : !releasesQuery.data?.items.length ? (
          <Text variant="small" tone="secondary">
            No release notes recorded yet for channel &ldquo;{ota.channel}&rdquo;. Publishing happens strictly from the developer CLI (`eas update`) — never from client credentials.
          </Text>
        ) : (
          <View style={{ gap: space.sm }}>
            <Field label="Rollback reason (if rolling back a release)" value={reason} onChangeText={setReason} placeholder="e.g. Button layout regression on Bookings screen" maxLength={300} />
            {releasesQuery.data.items.map((r) => (
              <View key={r.id} style={{ gap: 4, paddingTop: space.xs, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)' }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.xs }}>
                  <Text variant="small" weight="bold">{r.updateId.slice(0, 16)}</Text>
                  <Pill label={r.status === 'ACTIVE' ? `Active · ${r.rolloutPercent}%` : 'Rolled back'} tone={r.status === 'ACTIVE' ? 'success' : 'danger'} />
                </View>
                {r.releaseNotes ? <Text variant="caption" tone="secondary">{r.releaseNotes}</Text> : null}
                <Text variant="caption" tone="tertiary">
                  {r.channel} · runtime {r.runtimeVersion} · {dateTime(r.createdAt)}
                </Text>
                {r.status === 'ACTIVE' ? (
                  <Button label="Record rollback" size="sm" variant="danger" loading={markRollback.isPending} onPress={() => confirmRollbackMarker(r.id, r.updateId)} />
                ) : r.rolledBackReason ? (
                  <Text variant="caption" tone="danger">Rollback: {r.rolledBackReason}</Text>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </Card>

      <Card style={{ gap: space.xs }}>
        <Text variant="heading">OTA Update vs New APK</Text>
        <Text variant="small" tone="secondary">
          <Text variant="small" weight="bold" tone="success">OTA eligible: </Text>
          UI/design tweaks, button/text changes, Booking/Admin JS screens, bug fixes, JS hooks, images &amp; assets.
        </Text>
        <Text variant="small" tone="secondary">
          <Text variant="small" weight="bold" tone="warning">Requires new APK/AAB: </Text>
          Native Java/Kotlin changes, new native SDKs/modules, Android permissions, AndroidManifest changes, signing keys, or bumping app/runtime version.
        </Text>
        <Text variant="caption" tone="tertiary">
          Never publish untested updates to production. Always validate on the staging channel first. See PROJECT-DOCUMENTATION/guides/OTA_UPDATES.md.
        </Text>
      </Card>
    </Screen>
  );
}
