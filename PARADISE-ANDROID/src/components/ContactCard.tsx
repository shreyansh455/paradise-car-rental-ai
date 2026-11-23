import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { interact } from '@/lib/feedback';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { IconName } from './Button';
import { BrandLogo } from './BrandLogo';
import { Text } from './Text';

/**
 * "Visit or call us": the contact details from the website footer, for the app's Home page. Every line is tappable:
 * the numbers call, the email opens mail, the address opens Google Maps, Instagram opens the profile.
 * (The website's Twitter and Facebook icons have no real address yet, so they are left out here.)
 */
const PHONES = ['+91 85168 00098', '+91 90099 88534'];
const EMAIL = 'mission@paradise.com';
const ADDRESS = ['Shop 08, Shree Shyam Park', 'Junwani Road, Bhilai'];
const MAPS_URL = 'https://maps.app.goo.gl/s85DP8FTGCAvYSxW6';
const INSTAGRAM_URL = 'https://www.instagram.com/the_paradise_carrental?igsh=dDhkbGJ4Z2wyeGJq';

const open = (url: string) => {
  interact('cardOpen');
  void Linking.openURL(url).catch(() => undefined);
};

function Row({ icon, title, lines, action, onPress, label }: { icon: IconName; title: string; lines: string[]; action?: string; onPress: () => void; label: string }) {
  const c = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={[styles.icon, { backgroundColor: c.accentSoft }]}>
        <Ionicons name={icon} size={18} color={c.accentText} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="label" tone="tertiary">
          {title}
        </Text>
        {lines.map((l) => (
          <Text key={l} variant="bodyStrong" numberOfLines={1}>
            {l}
          </Text>
        ))}
      </View>
      {action ? (
        <Text variant="small" tone="accent" weight="bold">
          {action}
        </Text>
      ) : (
        <Ionicons name="chevron-forward" size={18} color={c.textTertiary} />
      )}
    </Pressable>
  );
}

export function ContactCard() {
  const c = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.head}>
        <BrandLogo size={64} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading">Visit or call us</Text>
          <Text variant="small" tone="secondary">
            Self-drive cars you can rely on, across Bhilai, Durg and Rajnandgaon.
          </Text>
        </View>
      </View>

      <View style={[styles.divider, { backgroundColor: c.border }]} />
      {PHONES.map((p, i) => (
        <Row key={p} icon="call-outline" title={i === 0 ? 'Call us' : 'Or call'} lines={[p]} action="Call" label={`Call ${p}`} onPress={() => open(`tel:${p.replace(/\s/g, '')}`)} />
      ))}
      <Row icon="mail-outline" title="Email" lines={[EMAIL]} action="Write" label={`Email ${EMAIL}`} onPress={() => open(`mailto:${EMAIL}`)} />
      <Row icon="location-outline" title="Headquarters" lines={ADDRESS} action="Map" label={`Open ${ADDRESS.join(', ')} in Maps`} onPress={() => open(MAPS_URL)} />

      <View style={[styles.divider, { backgroundColor: c.border }]} />
      <View style={styles.links}>
        <Pressable accessibilityRole="button" accessibilityLabel="Paradise on Instagram" onPress={() => open(INSTAGRAM_URL)} style={[styles.chip, { borderColor: c.border }]}>
          <Ionicons name="logo-instagram" size={16} color={c.text} />
          <Text variant="small" weight="semibold">
            Instagram
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Browse cars" onPress={() => router.push('/explore')} style={[styles.chip, { borderColor: c.border }]}>
          <Ionicons name="car-sport-outline" size={16} color={c.text} />
          <Text variant="small" weight="semibold">
            Browse cars
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Help and support" onPress={() => router.push('/support')} style={[styles.chip, { borderColor: c.border }]}>
          <Ionicons name="help-buoy-outline" size={16} color={c.text} />
          <Text variant="small" weight="semibold">
            Help
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  divider: { height: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48 },
  icon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: 9, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
});
