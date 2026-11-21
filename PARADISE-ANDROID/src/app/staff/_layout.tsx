import { Redirect, Stack } from 'expo-router';
import { useSession } from '@/auth/session';
import { AdminThemeProvider, useTheme } from '@/theme/ThemeProvider';

/** Booking desk screens (handover, return, walk-in) are part of the admin app: same theme, same guards. */
export default function StaffLayout() {
  return (
    <AdminThemeProvider>
      <StaffStack />
    </AdminThemeProvider>
  );
}

function StaffStack() {
  const c = useTheme();
  const role = useSession((s) => s.user?.role);
  const status = useSession((s) => s.status);
  const mustChange = useSession((s) => s.user?.mustChangePassword === true);
  if (status !== 'signedIn' || (role !== 'ADMIN' && role !== 'STAFF')) return <Redirect href="/(tabs)" />;
  if (mustChange) return <Redirect href="/admin/set-password" />;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'ios_from_right' }} />;
}
