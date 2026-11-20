import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { haptic } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Text } from './Text';

export type IconName = ComponentProps<typeof Ionicons>['name'];

interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'lg' | 'sm';
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
  trailing?: ReactNode;
}

export function Button({ label, onPress, variant = 'primary', size = 'lg', icon, iconRight, loading, disabled, fullWidth = true, style, accessibilityHint, trailing }: ButtonProps) {
  const c = useTheme();
  const inactive = disabled || loading;
  const palette = {
    primary: { bg: c.accent, pressed: c.accentPressed, fg: c.onAccent, border: 'transparent' },
    secondary: { bg: c.surfaceRaised, pressed: c.surfaceSunken, fg: c.text, border: c.borderStrong },
    ghost: { bg: 'transparent', pressed: c.accentSoft, fg: c.accentText, border: 'transparent' },
    danger: { bg: c.dangerSoft, pressed: c.dangerSoft, fg: c.danger, border: 'transparent' },
  }[variant];
  const height = size === 'lg' ? 54 : size === 'md' ? 46 : 36;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={() => {
        haptic.press();
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.base,
        { height, backgroundColor: pressed ? palette.pressed : palette.bg, borderColor: palette.border, paddingHorizontal: size === 'sm' ? space.md : space.xl, opacity: disabled ? 0.45 : 1 },
        fullWidth && { alignSelf: 'stretch' },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette.fg} />
      ) : (
        <View style={styles.row}>
          {icon && <Ionicons name={icon} size={size === 'sm' ? 16 : 20} color={palette.fg} />}
          <Text variant={size === 'sm' ? 'small' : 'bodyStrong'} weight="bold" style={{ color: palette.fg }} numberOfLines={1}>
            {label}
          </Text>
          {iconRight && <Ionicons name={iconRight} size={size === 'sm' ? 16 : 20} color={palette.fg} />}
          {trailing}
        </View>
      )}
    </Pressable>
  );
}

export function IconButton({ icon, onPress, label, tone = 'default', size = 42, badge }: { icon: IconName; onPress: () => void; label: string; tone?: 'default' | 'accent' | 'glass'; size?: number; badge?: number }) {
  const c = useTheme();
  const bg = tone === 'accent' ? c.accentSoft : tone === 'glass' ? 'rgba(10,10,14,0.55)' : c.surfaceRaised;
  const fg = tone === 'accent' ? c.accentText : tone === 'glass' ? '#FFFFFF' : c.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: bg, opacity: pressed ? 0.7 : 1, borderWidth: tone === 'default' ? StyleSheet.hairlineWidth : 0, borderColor: c.border }]}
    >
      <Ionicons name={icon} size={size * 0.48} color={fg} />
      {badge ? (
        <View style={[styles.badge, { backgroundColor: c.accent, borderColor: c.bg }]}>
          <Text variant="caption" weight="bold" style={{ color: c.onAccent, fontSize: 10, lineHeight: 12 }}>
            {badge > 9 ? '9+' : badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  badge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
});
