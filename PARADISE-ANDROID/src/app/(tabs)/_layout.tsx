import { Redirect, Tabs, useIsFocused, usePathname } from 'expo-router';
import { useRef, type ComponentRef } from 'react';
import { View } from 'react-native';
import { useBookings } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { FloatingTabBar, TabBarBridge } from '@/components/FloatingTabBar';
import { DriveBackdrop } from '@/components/DriveBackdrop';
import { GlassTarget } from '@/components/Glass';
import { tabTransition } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';

export default function TabsLayout() {
  const c = useTheme();
  const upcoming = useBookings('upcoming');
  const needsAction = upcoming.data?.pages[0]?.items.filter((b) => b.status === 'APPROVED').length ?? 0;
  // Screens are the blur target; the glass tab bar floats above them, outside the target.
  const target = useRef<ComponentRef<typeof View>>(null);
  const role = useSession((st) => st.user?.role);
  const path = usePathname();
  const focused = useIsFocused();
  const filmTab = focused && (path === '/' || path === '/profile');

  // Staff and admins have their own app.
  if (role === 'ADMIN' || role === 'STAFF') return <Redirect href="/admin" />;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <GlassTarget targetRef={target} blur="always">
        {/* One film for Home and Profile, drawn once here behind the screens (no reload or black flash when switching).
            It sits inside the glass bar's blur target: measured on the Pixel 4a, a film outside the target made the bar
            re-blur on every video frame (100 % janky frames); inside it, idle frames stay cheap. It plays only on those
            two tabs; the others keep their own solid background over it. */}
        <DriveBackdrop active={filmTab} loaded={focused} />
        <Tabs
          tabBar={(props) => <TabBarBridge barId="customer" {...props} />}
          screenOptions={{
            headerShown: false,
            sceneStyle: { backgroundColor: c.bg },
            ...tabTransition,
          }}
        >
          <Tabs.Screen name="index" options={{ title: 'Home', sceneStyle: { backgroundColor: 'transparent' } }} />
          <Tabs.Screen name="explore" options={{ title: 'Explore' }} />
          <Tabs.Screen name="trips" options={{ title: 'Trips', tabBarBadge: needsAction || undefined }} />
          <Tabs.Screen name="assistant" options={{ title: 'Assistant' }} />
          <Tabs.Screen name="profile" options={{ title: 'Profile', sceneStyle: { backgroundColor: 'transparent' } }} />
        </Tabs>
      </GlassTarget>
      <FloatingTabBar barId="customer" target={target} />
    </View>
  );
}
