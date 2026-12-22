import { router } from 'expo-router';
import { Alert, StyleSheet, View } from 'react-native';
import { useDocuments, useMe, useNotifications } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Screen } from '@/components/Screen';
import { SignInPrompt } from '@/components/SignInPrompt';
import { Card, Divider, ListRow, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { initials, prettyPhone } from '@/lib/format';
import { unregisterPush } from '@/lib/push';
import { useOtaState } from '@/lib/updates';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

export default function Profile() {
  const c = useTheme();
  const status = useSession((s) => s.status);
  const sessionUser = useSession((s) => s.user);
  const me = useMe();
  const docs = useDocuments();
  const notes = useNotifications();
  const ota = useOtaState();
  const user = me.data ?? sessionUser;

  if (status !== 'signedIn' || !user) {
    return (
      <Screen backdrop="shared" inTabs scroll={false}>
        <SignInPrompt icon="person-circle-outline" title="Your Paradise account" body="Sign in to manage bookings, documents, payments and preferences." />
      </Screen>
    );
  }

  const required = docs.data?.requirements.required ?? [];
  const docList = docs.data?.documents ?? [];
  const verified = required.length > 0 && required.every((t) => docList.some((d) => d.type === t && d.status === 'VERIFIED'));
  const missing = required.filter((t) => !docList.some((d) => d.type === t && d.status !== 'REJECTED')).length;
  const isStaff = user.role === 'ADMIN' || user.role === 'STAFF';

  const signOut = () =>
    Alert.alert('Sign out?', 'You can sign back in any time with your mobile number.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          await unregisterPush();
          await useSession.getState().signOut();
        },
      },
    ]);

  return (
    <Screen backdrop="shared" inTabs refreshing={me.isRefetching} onRefresh={() => void me.refetch()}>
      <View style={styles.head}>
        <View style={[styles.avatar, { backgroundColor: c.accent }]}>
          <Text variant="title" tone="onAccent">
            {initials(user.name)}
          </Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="title" numberOfLines={1}>
            {user.name ?? 'Add your name'}
          </Text>
          <Text variant="small" tone="secondary">
            {[prettyPhone(user.phone), user.email].filter(Boolean).join(' · ')}
          </Text>
          <View style={{ flexDirection: 'row', gap: space.xs, marginTop: 4 }}>
            {verified ? <Pill label="Verified driver" tone="success" icon="shield-checkmark" /> : missing ? <Pill label={`${missing} document${missing > 1 ? 's' : ''} needed`} tone="warning" /> : <Pill label="Documents in review" tone="info" />}
            {isStaff ? <Pill label={user.role === 'ADMIN' ? 'Admin' : 'Staff'} tone="accent" /> : null}
          </View>
        </View>
      </View>

      {isStaff ? (
        <Card padded={false}>
          <ListRow icon="briefcase-outline" title="Staff console" subtitle="Review requests, manage bookings, record walk-ins" onPress={() => router.push('/admin')} />
        </Card>
      ) : null}

      <Card padded={false}>
        <ListRow icon="person-outline" title="Personal details" onPress={() => router.push('/edit-profile')} />
        <Divider inset={64} />
        <ListRow icon="card-outline" title="Documents" subtitle={verified ? 'Licence and ID verified' : 'Licence and Aadhaar for bookings'} onPress={() => router.push('/documents')} />
        <Divider inset={64} />
        <ListRow icon="wallet-outline" title="Payments and receipts" onPress={() => router.push('/payments')} />
        <Divider inset={64} />
        <ListRow icon="heart-outline" title="Favourites" onPress={() => router.push('/favourites')} />
        <Divider inset={64} />
        <ListRow icon="notifications-outline" title="Notifications" trailing={notes.data?.unreadCount ? <Pill label={String(notes.data.unreadCount)} tone="accent" /> : undefined} onPress={() => router.push('/notifications')} />
      </Card>

      <Card padded={false}>
        <ListRow icon="help-buoy-outline" title="Help and support" onPress={() => router.push('/support')} />
        <Divider inset={64} />
        <ListRow icon="settings-outline" title="Settings and security" subtitle="Theme, fingerprint unlock, password, account" onPress={() => router.push('/settings')} />
        <Divider inset={64} />
        <ListRow
          icon="cloud-download-outline"
          title="App updates"
          subtitle={ota.status === 'ready' ? 'Update ready to install' : 'Check for the latest app update'}
          trailing={ota.status === 'ready' ? <Pill label="Ready" tone="success" /> : undefined}
          onPress={() => router.push('/updates' as never)}
        />
      </Card>

      <Card padded={false}>
        <ListRow icon="log-out-outline" title="Sign out" destructive onPress={signOut} />
      </Card>
      <Text variant="caption" tone="tertiary" align="center">
        Paradise Car Rental · v1.0.0
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingVertical: space.md },
  avatar: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
});
