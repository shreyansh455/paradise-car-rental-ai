import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useEffectEvent, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/auth/session';
import { authenticate } from '@/lib/biometric';
import { haptic } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Button } from './Button';
import { BrandLogo } from './BrandLogo';
import { Text } from './Text';

/** Covers the app until the user passes fingerprint/face/PIN. */
export function LockScreen() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const user = useSession((s) => s.user);
  const [busy, setBusy] = useState(false);

  const unlock = async () => {
    setBusy(true);
    const ok = await authenticate('Unlock Paradise');
    if (ok) {
      haptic.success();
      if (useSession.getState().accessToken) useSession.setState({ status: 'signedIn' });
      else await useSession.getState().unlock();
    }
    setBusy(false);
  };

  // Prompt once when the lock screen appears.
  const onAppear = useEffectEvent(() => void unlock());
  useEffect(() => {
    const t = setTimeout(onAppear, 250);
    return () => clearTimeout(t);
  }, []);

  return (
    <View style={[StyleSheet.absoluteFill, styles.wrap, { backgroundColor: c.bg, paddingTop: insets.top + space.huge, paddingBottom: insets.bottom + space.xl }]}>
      <BrandLogo size={96} />
      <View style={{ alignItems: 'center', gap: space.md }}>
        <View style={[styles.icon, { backgroundColor: c.accentSoft }]}>
          <Ionicons name="finger-print" size={40} color={c.accentText} />
        </View>
        <Text variant="title" align="center">
          {user?.name ? `Welcome back, ${user.name.split(' ')[0]}` : 'Welcome back'}
        </Text>
        <Text tone="secondary" align="center">
          Unlock to see your trips and account.
        </Text>
      </View>
      <View style={{ alignSelf: 'stretch', gap: space.sm }}>
        <Button label="Unlock" icon="lock-open-outline" onPress={unlock} loading={busy} />
        <Button label="Sign out" variant="ghost" onPress={() => void useSession.getState().signOut()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { zIndex: 200, alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xxl },
  icon: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center', marginBottom: space.md },
});
