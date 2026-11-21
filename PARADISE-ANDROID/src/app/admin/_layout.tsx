import { Redirect, Stack, useSegments } from 'expo-router';
import { useSession } from '@/auth/session';
import { AdminThemeProvider, useTheme } from '@/theme/ThemeProvider';

/**
 * Admin app: a separate area for staff and admins, in the admin theme (charcoal and champagne gold).
 * Customers are sent back to the customer app. A staff account still on its temporary password can only
 * reach the "set your password" screen (the API refuses every admin call until then, too).
 */
export default function AdminLayout() {
  return (
    <AdminThemeProvider>
      <AdminStack />
    </AdminThemeProvider>
  );
}

function AdminStack() {
  const c = useTheme();
  const role = useSession((s) => s.user?.role);
  const status = useSession((s) => s.status);
  const mustChange = useSession((s) => s.user?.mustChangePassword === true);
  const segments = useSegments() as string[];
  if (status !== 'signedIn' || (role !== 'ADMIN' && role !== 'STAFF')) return <Redirect href="/(tabs)" />;
  if (mustChange && segments[segments.length - 1] !== 'set-password') return <Redirect href="/admin/set-password" />;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'ios_from_right' }} />;
}
