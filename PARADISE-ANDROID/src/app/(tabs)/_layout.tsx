import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import { Platform, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBookings } from '@/api/hooks';
import { haptic } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { font } from '@/theme/tokens';

type Icon = React.ComponentProps<typeof Ionicons>['name'];
function TabIcon({ on, off, focused, color }: { on: Icon; off: Icon; focused: boolean; color: ColorValue }) {
  return <Ionicons name={focused ? on : off} size={23} color={color as string} />;
}
const icon = (on: Icon, off: Icon) =>
  function Icon({ focused, color }: { focused: boolean; color: ColorValue }) {
    return <TabIcon on={on} off={off} focused={focused} color={color} />;
  };

export default function TabsLayout() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const upcoming = useBookings('upcoming');
  const needsAction = upcoming.data?.pages[0]?.items.filter((b) => b.status === 'APPROVED').length ?? 0;

  return (
    <Tabs
      screenListeners={{ tabPress: () => haptic.tap() }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.accentText,
        tabBarInactiveTintColor: c.textTertiary,
        tabBarLabelStyle: { fontFamily: font.semibold, fontSize: 11, marginBottom: Platform.OS === 'android' ? 4 : 0 },
        tabBarStyle: { backgroundColor: c.tabBar, borderTopColor: c.border, height: 60 + insets.bottom, paddingTop: 6 },
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home', 'home-outline') }} />
      <Tabs.Screen name="explore" options={{ title: 'Explore', tabBarIcon: icon('car-sport', 'car-sport-outline') }} />
      <Tabs.Screen
        name="trips"
        options={{ title: 'Trips', tabBarIcon: icon('calendar', 'calendar-outline'), tabBarBadge: needsAction || undefined, tabBarBadgeStyle: { backgroundColor: c.accent, color: c.onAccent, fontFamily: font.bold } }}
      />
      <Tabs.Screen name="assistant" options={{ title: 'Assistant', tabBarIcon: icon('chatbubbles', 'chatbubbles-outline') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon('person-circle', 'person-circle-outline') }} />
    </Tabs>
  );
}
