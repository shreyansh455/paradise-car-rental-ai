import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useEffect, useRef } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { interact } from '@/lib/feedback';
import { spring } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { lift, radius, space } from '@/theme/tokens';
import type { IconName } from './Button';
import { PressableScale } from './PressableScale';
import { Text } from './Text';

export function Card({
  children,
  style,
  onPress,
  padded = true,
  accessibilityLabel,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  padded?: boolean;
  accessibilityLabel?: string;
}) {
  const c = useTheme();
  const base = [styles.card, { backgroundColor: c.surface, borderColor: c.border }, lift(c.scheme), padded && { padding: space.lg }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={() => {
        interact('cardOpen');
        onPress();
      }}
      scaleTo={0.98}
      dimTo={0.95}
      glow
      style={base}
    >
      {children}
    </PressableScale>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const c = useTheme();
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: c.borderStrong,
        marginLeft: inset,
      }}
    />
  );
}

export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName }) {
  const c = useTheme();
  // Becoming selected: a soft pop (spring overshoot), in step with the selection tick.
  const pop = useSharedValue(1);
  const was = useRef(selected);
  useEffect(() => {
    if (selected && !was.current) pop.set(withSequence(withTiming(1.06, { duration: 90 }), withSpring(1, spring.pop)));
    was.current = selected;
  }, [selected, pop]);
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  return (
    <Animated.View style={popStyle}>
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ selected }}
      scaleTo={0.94}
      onPress={() => {
        // A tick only when the choice changes; re-tapping the chosen option stays silent.
        if (!selected) interact('optionSelect');
        onPress?.();
      }}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? c.accent : c.surface,
          borderColor: selected ? c.accent : c.border,
        },
      ]}
    >
      {icon && <Ionicons name={icon} size={15} color={selected ? c.onAccent : c.textSecondary} />}
      <Text variant="small" weight="semibold" style={{ color: selected ? c.onAccent : c.text }}>
        {label}
      </Text>
    </PressableScale>
    </Animated.View>
  );
}

export type PillTone = 'accent' | 'success' | 'danger' | 'info' | 'neutral' | 'warning';

/** `onPhoto`: the pill sits over a car photo, so it gets a solid backing (a tinted see-through pill vanishes on grey photos). */
export function Pill({ label, tone = 'neutral', icon, onPhoto }: { label: string; tone?: PillTone; icon?: IconName; onPhoto?: boolean }) {
  const c = useTheme();
  const map = {
    accent: [c.accentSoft, c.accentText],
    success: [c.successSoft, c.success],
    danger: [c.dangerSoft, c.danger],
    info: [c.infoSoft, c.info],
    warning: [c.warningSoft, c.warning],
    neutral: [c.surfaceSunken, c.textSecondary],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[styles.pill, { backgroundColor: onPhoto ? c.surface : bg }]}>
      {icon && <Ionicons name={icon} size={12} color={fg} />}
      <Text variant="caption" weight="bold" style={{ color: fg }}>
        {label}
      </Text>
    </View>
  );
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.sectionHeader}>
      <Text variant="heading" accessibilityRole="header">
        {title}
      </Text>
      {action && onAction && (
        <Pressable accessibilityRole="button" onPress={onAction} hitSlop={10}>
          <Text variant="small" tone="accent" weight="bold">
            {action}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

export function ListRow({
  icon,
  title,
  subtitle,
  onPress,
  trailing,
  destructive,
}: {
  icon?: IconName;
  title: string;
  subtitle?: string;
  onPress?: () => void;
  trailing?: ReactNode;
  destructive?: boolean;
}) {
  const c = useTheme();
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surfaceSunken }]}>
      {icon && (
        <View style={[styles.rowIcon, { backgroundColor: destructive ? c.dangerSoft : c.accentSoft }]}>
          <Ionicons name={icon} size={18} color={destructive ? c.danger : c.accentText} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" tone={destructive ? 'danger' : 'primary'}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="small" tone="secondary" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={c.textTertiary} /> : null)}
    </Pressable>
  );
}

export function KeyValue({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'success' | 'accent' | 'danger' }) {
  return (
    <View style={styles.kv}>
      <Text variant={strong ? 'bodyStrong' : 'body'} tone={strong ? 'primary' : 'secondary'} style={{ flex: 1 }}>
        {label}
      </Text>
      <Text variant={strong ? 'subheading' : 'bodyStrong'} tone={tone ?? 'primary'} weight={strong ? 'extrabold' : 'semibold'} tabular>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    minHeight: 60,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kv: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: 6,
  },
});
