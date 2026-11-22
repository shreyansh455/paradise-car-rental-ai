import { Redirect, Tabs } from 'expo-router';
import { useRef, type ComponentRef } from 'react';
import { View } from 'react-native';
import { useBookings } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { FloatingTabBar, TabBarBridge } from '@/components/FloatingTabBar';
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

  // Staff and admins have their own app.
  if (role === 'ADMIN' || role === 'STAFF') return <Redirect href="/admin" />;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <GlassTarget targetRef={target} blur="always">
        <Tabs
          tabBar={(props) => <TabBarBridge barId="customer" {...props} />}
          screenOptions={{
            headerShown: false,
            sceneStyle: { backgroundColor: c.bg },
            ...tabTransition,
          }}
        >
          <Tabs.Screen name="index" options={{ title: 'Home' }} />
          <Tabs.Screen name="explore" options={{ title: 'Explore' }} />
          <Tabs.Screen name="trips" options={{ title: 'Trips', tabBarBadge: needsAction || undefined }} />
          <Tabs.Screen name="assistant" options={{ title: 'Assistant' }} />
          <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
        </Tabs>
      </GlassTarget>
      <FloatingTabBar barId="customer" target={target} />
    </View>
  );
}
