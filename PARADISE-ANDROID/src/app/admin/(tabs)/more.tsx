import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Alert, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useAdminBadges } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Screen } from '@/components/Screen';
import { Card, Divider, ListRow, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { initials, prettyPhone } from '@/lib/format';
import { enter } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { font, space } from '@/theme/tokens';

export default function AdminMore() {
  const c = useTheme();
  const user = useSession((s) => s.user);
  const signOut = useSession((s) => s.signOut);
  // Refund approvals (D-037): admins and staff with payments:refund permission.
  const seesRefunds = user?.role === 'ADMIN' || Boolean(user?.permissions.includes('payments:refund'));
  const waiting = useAdminBadges(seesRefunds).data?.pendingRefunds ?? 0;

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You will need your staff ID and password to sign back in.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () =>
          void signOut({ remote: true }).then(() => {
            if (router.canDismiss()) router.dismissAll();
            router.replace('/(tabs)');
          }),
      },
    ]);

  return (
    <Screen backdrop="shared" inTabs title="More">
      <Animated.View entering={enter(0)}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
            <Text variant="heading" tone="onAccent">
              {initials(user?.name)}
            </Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading">{user?.name ?? 'Paradise team'}</Text>
            <Text variant="small" tone="secondary">
              {user?.email ?? prettyPhone(user?.phone)}
            </Text>
            <Pill label={user?.role === 'ADMIN' ? 'Super Admin' : 'Staff'} tone="accent" icon="shield-checkmark" />
          </View>
        </Card>
      </Animated.View>
      <Animated.View entering={enter(1)}>
        <Card padded={false}>
          {seesRefunds ? (
            <>
              <ListRow
                icon="return-down-back-outline"
                title="Refunds"
                subtitle={waiting ? `${waiting} pending approval` : user?.role === 'ADMIN' ? 'Approve each refund and choose the amount' : 'Refunds waiting for an admin'}
                trailing={
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                    {waiting > 0 ? (
                      <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: c.danger, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ color: '#ffffff', fontFamily: font.bold, fontSize: 11, lineHeight: 13 }}>{waiting > 99 ? '99+' : waiting}</Text>
                      </View>
                    ) : null}
                    <Ionicons name="chevron-forward" size={18} color={c.textTertiary} />
                  </View>
                }
                onPress={() => router.push('/admin/refunds')}
              />
              <Divider inset={64} />
            </>
          ) : null}
          <ListRow icon="stats-chart-outline" title="Insights" subtitle="Revenue, costs and earnings per car, month by month" onPress={() => router.push('/admin/insights')} />
          <Divider inset={64} />
          <ListRow icon="sparkles-outline" title="Paradise Assistant" subtitle="Ask about revenue, cars and services in English or Hindi" onPress={() => router.push('/admin/assistant')} />
          <Divider inset={64} />
          <ListRow icon="pricetag-outline" title="Coupons & discounts" subtitle="Create, pause, track redemptions and revenue" onPress={() => router.push('/admin/coupons' as never)} />
          <Divider inset={64} />
          <ListRow icon="construct-outline" title="Service & maintenance" subtitle="Overdue and upcoming services, cars in the workshop" onPress={() => router.push('/admin/services')} />
          <Divider inset={64} />
          <ListRow icon="add-circle-outline" title="Walk-in booking" subtitle="Book a car for a customer at the counter" onPress={() => router.push('/staff/new')} />
        </Card>
      </Animated.View>
      <Animated.View entering={enter(2)}>
        <Card padded={false}>
          <ListRow icon="key-outline" title="Change password" subtitle="At least 12 characters" onPress={() => router.push('/admin/set-password')} />
          {user?.role === 'ADMIN' ? (
            <>
              <Divider inset={64} />
              <ListRow icon="cloud-download-outline" title="App Updates (OTA)" subtitle="Version, channel, release history and rollback" onPress={() => router.push('/admin/updates' as never)} />
            </>
          ) : null}
          <Divider inset={64} />
          <ListRow icon="settings-outline" title="Settings" subtitle="Theme, fingerprint unlock, haptics and motion" onPress={() => router.push('/settings')} />
        </Card>
      </Animated.View>
      <Animated.View entering={enter(3)}>
        <Card padded={false}>
          <ListRow icon="log-out-outline" title="Sign out" destructive onPress={confirmSignOut} />
        </Card>
      </Animated.View>
      <Text variant="caption" tone="tertiary" align="center">
        Paradise admin · every staff action is recorded
      </Text>
    </Screen>
  );
}
