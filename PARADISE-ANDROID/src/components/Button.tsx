import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { interact } from '@/lib/feedback';
import { PressableScale } from './PressableScale';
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
    primary: {
      bg: c.accent,
      pressed: c.accentPressed,
      fg: c.onAccent,
      border: 'transparent',
    },
    secondary: {
      bg: c.surfaceRaised,
      pressed: c.surfaceSunken,
      fg: c.text,
      border: c.borderStrong,
    },
    ghost: {
      bg: 'transparent',
      pressed: c.accentSoft,
      fg: c.accentText,
      border: 'transparent',
    },
    danger: {
      bg: c.dangerSoft,
      pressed: c.dangerSoft,
      fg: c.danger,
      border: 'transparent',
    },
  }[variant];
  const height = size === 'lg' ? 54 : size === 'md' ? 46 : 36;

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      scaleTo={0.97}
      onPress={() => {
        // Only the main call to action clicks; other buttons answer with the press scale alone.
        if (variant === 'primary') interact('primaryPress');
        onPress?.();
      }}
      style={[
        styles.base,
        {
          height,
          backgroundColor: palette.bg,
          borderColor: palette.border,
          paddingHorizontal: size === 'sm' ? space.md : space.xl,
          opacity: disabled ? 0.45 : 1,
        },
        variant === 'primary' && {
          shadowColor: c.accent,
          shadowOpacity: 0.35,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
          elevation: disabled ? 0 : 4,
        },
        fullWidth && { alignSelf: 'stretch' },
        style,
      ]}
    >
      {variant === 'primary' ? <LinearGradient colors={[c.accent2, c.accent]} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: radius.md }]} /> : null}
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
    </PressableScale>
  );
}

export function IconButton({
  icon,
  onPress,
  label,
  tone = 'default',
  size = 42,
  badge,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  tone?: 'default' | 'accent' | 'glass' | 'clear';
  size?: number;
  badge?: number;
}) {
  const c = useTheme();
  const bg = tone === 'accent' ? c.accentSoft : tone === 'glass' ? 'rgba(12,12,16,0.5)' : tone === 'clear' ? 'transparent' : c.surfaceRaised;
  const fg = tone === 'accent' ? c.accentText : tone === 'glass' || tone === 'clear' ? '#FFFFFF' : c.text;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      scaleTo={0.88}
      dimTo={0.8}
      onPress={onPress}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: bg,
        borderWidth: tone === 'default' ? StyleSheet.hairlineWidth : tone === 'glass' ? StyleSheet.hairlineWidth : 0,
        borderColor: tone === 'glass' ? 'rgba(255,255,255,0.18)' : c.border,
      }}
    >
      <Ionicons name={icon} size={size * 0.48} color={fg} />
      {badge ? (
        <View style={[styles.badge, { backgroundColor: c.accent, borderColor: c.bg }]}>
          <Text variant="caption" weight="bold" style={{ color: c.onAccent, fontSize: 10, lineHeight: 12 }}>
            {badge > 9 ? '9+' : badge}
          </Text>
        </View>
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
});
