import { Tabs } from 'expo-router';
import { useRef, type ComponentRef } from 'react';
import { View } from 'react-native';
import { useAdminBadges, useFleet } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { FloatingTabBar, TabBarBridge, type TabIcons } from '@/components/FloatingTabBar';
import { DriveBackdrop } from '@/components/DriveBackdrop';
import { GlassTarget } from '@/components/Glass';
import { tabTransition } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';

const ADMIN_ICONS: TabIcons = {
  index: ['speedometer', 'speedometer-outline'],
  bookings: ['receipt', 'receipt-outline'],
  fleet: ['car-sport', 'car-sport-outline'],
  live: ['navigate-circle', 'navigate-circle-outline'],
  more: ['person-circle', 'person-circle-outline'],
};

const formatBadge = (n: number | null | undefined) => (!n || n <= 0 ? undefined : n > 99 ? '99+' : n);

export default function AdminTabs() {
  const c = useTheme();
  const user = useSession((s) => s.user);
  const target = useRef<ComponentRef<typeof View>>(null);
  const fleet = useFleet();
  const canBookings = user?.role === 'ADMIN' || Boolean(user?.permissions.includes('bookings:review'));
  const canRefunds = user?.role === 'ADMIN' || Boolean(user?.permissions.includes('payments:refund'));
  const badges = useAdminBadges(canBookings || canRefunds);
  const pendingBookings = canBookings ? formatBadge(badges.data?.pendingBookings) : undefined;
  const pendingRefunds = canRefunds ? formatBadge(badges.data?.pendingRefunds) : undefined;
  // Badge on Fleet: cars that need attention (overdue returns or service overdue).
  const attention = fleet.data?.filter((u) => u.state === 'OVERDUE' || (u.status === 'ACTIVE' && u.serviceAlert === 'OVERDUE')).length ?? 0;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <GlassTarget targetRef={target} blur="always">
        {/* One film for every admin tab, drawn once here behind the screens: switching tabs never reloads it (no black
            flash). Inside the blur target on purpose (outside it, the glass bar re-blurred every video frame). */}
        <DriveBackdrop />
        <Tabs tabBar={(props) => <TabBarBridge barId="admin" {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: 'transparent' }, ...tabTransition }}>
          <Tabs.Screen name="index" options={{ title: 'Today' }} />
          <Tabs.Screen name="bookings" options={{ title: 'Bookings', tabBarBadge: pendingBookings, tabBarBadgeStyle: { backgroundColor: c.danger, color: '#ffffff' } }} />
          <Tabs.Screen name="fleet" options={{ title: 'Fleet', tabBarBadge: attention || undefined }} />
          <Tabs.Screen name="live" options={{ title: 'Live' }} />
          <Tabs.Screen name="more" options={{ title: 'More', tabBarBadge: pendingRefunds, tabBarBadgeStyle: { backgroundColor: c.danger, color: '#ffffff' } }} />
        </Tabs>
      </GlassTarget>
      <FloatingTabBar barId="admin" target={target} icons={ADMIN_ICONS} />
    </View>
  );
}
