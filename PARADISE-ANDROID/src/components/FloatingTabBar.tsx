import Ionicons from '@expo/vector-icons/Ionicons';
import type { Tabs } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { interact } from '@/lib/feedback';
import { easeOut, spring } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';
import { Glass, useKeyboardOpen, type GlassTargetRef } from './Glass';
import { Text } from './Text';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];
type IconName = ComponentProps<typeof Ionicons>['name'];

export type TabIcons = Record<string, [IconName, IconName]>;

/** Filled icon for the active tab, outline otherwise (per tab route name). Customer app. */
export const TAB_ICONS: TabIcons = {
  index: ['home', 'home-outline'],
  explore: ['car-sport', 'car-sport-outline'],
  trips: ['calendar', 'calendar-outline'],
  profile: ['person-circle', 'person-circle-outline'],
};

function isHiddenTab(options: TabBarProps['descriptors'][string]['options'] | undefined): boolean {
  return Boolean((options as { hidden?: boolean } | undefined)?.hidden);
}

export const TAB_BAR_HEIGHT = 66;

/** Space a tab screen must leave at the bottom so its last item can scroll clear of the floating bar. */
export function useTabBarSpace(enabled = true) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen(enabled);
  return keyboard ? space.sm : TAB_BAR_HEIGHT + Math.max(insets.bottom, space.sm) + space.xl;
}

/**
 * The navigator renders <TabBarBridge> (which draws nothing) and hands its state to this store;
 * <FloatingTabBar> is drawn *outside* the navigator, on top of the screens, so its glass can blur
 * the content scrolling underneath.
 */
const useTabBarState = create<{ bars: Record<string, TabBarProps>; hidden: Record<string, boolean> }>(() => ({ bars: {}, hidden: {} }));

/** Lets a screen take the whole display (for example the full-screen fleet map); the bar slides away until shown again. */
export function setTabBarHidden(barId: string, hidden: boolean) {
  useTabBarState.setState((s) => (Boolean(s.hidden[barId]) === hidden ? s : { hidden: { ...s.hidden, [barId]: hidden } }));
}

/** `barId` keeps the customer and admin tab bars apart when both navigators are mounted. */
export function TabBarBridge({ barId, ...props }: TabBarProps & { barId: string }) {
  // Publish only when something the bar shows changed (active tab, tabs, titles, badges). Publishing on every
  // navigator render re-rendered the floating bar during screen updates and caused visible stutter.
  const signature = `${props.state.index}|${props.state.routes.map((r) => {
    const opts = props.descriptors[r.key]?.options;
    const bg = (opts?.tabBarBadgeStyle as { backgroundColor?: string } | undefined)?.backgroundColor ?? '';
    return `${r.key}:${String(opts?.title)}:${String(opts?.tabBarBadge ?? '')}:${bg}:${isHiddenTab(opts)}`;
  }).join(',')}`;
  useLayoutEffect(() => {
    useTabBarState.setState((s) => ({ bars: { ...s.bars, [barId]: props } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `props` is intentionally captured only when the signature changes
  }, [barId, signature]);
  return null;
}

function TabItem({
  label,
  icon,
  focused,
  badge,
  badgeColor,
  badgeTextColor,
  onPress,
  onLongPress,
}: {
  label: string;
  icon: [IconName, IconName];
  focused: boolean;
  badge?: number | string;
  badgeColor?: string;
  badgeTextColor?: string;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const c = useTheme();
  // 0 → 1 as the tab becomes active: the outline icon and grey label cross-fade into the filled gold ones while
  // the icon lifts a little. Pressing squeezes the icon; becoming active gives it a small spring "pop".
  const on = useSharedValue(focused ? 1 : 0);
  const press = useSharedValue(1);
  const badgeScale = useSharedValue(1);
  const prevBadge = useRef<number | string | undefined>(undefined);
  useEffect(() => {
    on.set(withTiming(focused ? 1 : 0, { duration: 240, easing: easeOut }));
    if (focused) press.set(withSequence(withSpring(1.14, spring.pop), withSpring(1, spring.snappy)));
  }, [focused, on, press]);
  useEffect(() => {
    if (badge && prevBadge.current !== undefined && String(badge) !== String(prevBadge.current)) {
      badgeScale.set(withSequence(withSpring(1.24, spring.pop), withSpring(1, spring.snappy)));
    }
    prevBadge.current = badge;
  }, [badge, badgeScale]);
  const iconWrap = useAnimatedStyle(() => ({ transform: [{ translateY: -2.5 * on.value }, { scale: press.value }] }));
  const badgeAnim = useAnimatedStyle(() => ({ transform: [{ scale: badgeScale.value }] }));
  const outline = useAnimatedStyle(() => ({ opacity: 1 - on.value }));
  const filled = useAnimatedStyle(() => ({ opacity: on.value }));
  const labelIdle = useAnimatedStyle(() => ({ opacity: 1 - on.value }));
  const labelActive = useAnimatedStyle(() => ({ opacity: on.value, transform: [{ scale: 0.94 + 0.06 * on.value }] }));
  const idle = c.textTertiary;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={badge ? `${label}, ${badge} need attention` : label}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => press.set(withSpring(0.84, spring.press))}
      onPressOut={() => {
        if (!focused) press.set(withSpring(1, spring.snappy));
      }}
      style={styles.item}
    >
      <Animated.View style={[styles.iconBox, iconWrap]}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, outline]}>
          <Ionicons name={icon[1]} size={23} color={idle} />
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, filled]}>
          <Ionicons name={icon[0]} size={23} color={c.accentText} />
        </Animated.View>
        {badge ? (
          <Animated.View style={[styles.badge, badgeAnim, { backgroundColor: badgeColor ?? c.accent, borderColor: c.bg }]}>
            <Text style={{ color: badgeTextColor ?? c.onAccent, fontFamily: font.bold, fontSize: 10, lineHeight: 12 }}>{badge}</Text>
          </Animated.View>
        ) : null}
      </Animated.View>
      <View style={styles.labelBox}>
        <Animated.Text style={[styles.label, { color: idle, fontFamily: font.semibold }, labelIdle]} numberOfLines={1}>
          {label}
        </Animated.Text>
        <Animated.Text style={[styles.label, StyleSheet.absoluteFill, { color: c.accentText, fontFamily: font.bold }, labelActive]} numberOfLines={1}>
          {label}
        </Animated.Text>
      </View>
    </Pressable>
  );
}

/** Spring for the leading edge of the moving highlight (quick) and the trailing edge (lags, so the pill stretches). */
const LEAD = { damping: 20, stiffness: 420, mass: 0.7 };
const TRAIL = { damping: 24, stiffness: 170, mass: 0.9 };

/**
 * Floating glass tab bar: a blurred, frosted pill above the bottom edge. The gold highlight moves like liquid
 * to the tapped tab: its front edge leaves first and the back edge catches up, so it stretches then settles.
 * It slides away while the keyboard is open or a screen asks for the whole display.
 */
export function FloatingTabBar({ target, barId, icons = TAB_ICONS }: { target: GlassTargetRef; barId: string; icons?: TabIcons }) {
  const props = useTabBarState((s) => s.bars[barId]);
  const hiddenByScreen = useTabBarState((s) => Boolean(s.hidden[barId]));
  const c = useTheme();
  const dark = c.scheme === 'dark';
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen();
  const away = keyboard || hiddenByScreen;
  const { width: screenW } = useWindowDimensions();
  // Big screens: keep the bar a thumb-friendly pill in the middle instead of stretching edge to edge.
  const side = screenW >= 600 ? Math.max(space.lg, (screenW - 560) / 2) : space.lg;
  const [barWidth, setBarWidth] = useState(0);
  const visibleRoutes = props ? props.state.routes.filter((r) => !isHiddenTab(props.descriptors[r.key]?.options)) : [];
  const count = visibleRoutes.length || 4;
  const tabW = barWidth / Math.max(count, 1);
  const left = useSharedValue(-1);
  const right = useSharedValue(-1);
  const hide = useSharedValue(0);
  const activeKey = props?.state.routes[props.state.index]?.key;
  const activeVisibleIndex = activeKey ? visibleRoutes.findIndex((r) => r.key === activeKey) : -1;
  const index = activeVisibleIndex >= 0 ? activeVisibleIndex : 0;

  useEffect(() => {
    if (!tabW) return;
    const l = index * tabW;
    const r = l + tabW;
    if (left.value < 0) {
      left.set(l);
      right.set(r);
      return;
    }
    const goingRight = l > left.value;
    left.set(withSpring(l, goingRight ? TRAIL : LEAD));
    right.set(withSpring(r, goingRight ? LEAD : TRAIL));
  }, [index, tabW, left, right]);
  useEffect(() => {
    hide.set(withTiming(away ? 1 : 0, { duration: hiddenByScreen ? 260 : 180 }));
  }, [away, hiddenByScreen, hide]);
  // Transforms only (no width/left), so moving the highlight never re-runs layout: the pill is one tab wide and is
  // stretched with scaleX between its trailing and leading edges.
  const indicator = useAnimatedStyle(() => {
    if (!tabW) return {};
    const w = Math.max(right.value - left.value, 1);
    const stretch = Math.min(Math.max(w / tabW - 1, 0), 1);
    return { transform: [{ translateX: left.value + (w - tabW) / 2 }, { scaleX: w / tabW }, { scaleY: 1 - 0.12 * stretch }] };
  });
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateY: hide.value * (TAB_BAR_HEIGHT + 40) }],
    opacity: 1 - hide.value,
  }));

  if (!props) return null;
  const { descriptors, emitter, navigateToTab } = props;

  return (
    <Animated.View pointerEvents={away ? 'none' : 'box-none'} style={[styles.wrap, { left: side, right: side, bottom: Math.max(insets.bottom, space.sm) + space.xs }, slide]}>
      <View style={[styles.shadow, { shadowColor: dark ? '#000' : '#4A3A20' }]}>
        {/* The blur adds its own tint (dark: ~45% at this strength), so our wash stays thin and the content shows through. */}
        <Glass target={target} radius={radius.xxl} intensity={66} blur="always" tintColor={dark ? 'rgba(10,10,14,0.10)' : 'rgba(255,255,255,0.14)'}>
          {/* Depth: a faint gold wash from the top and a darker floor, so the glass reads as a thick slab. */}
          <LinearGradient
            pointerEvents="none"
            colors={dark ? ['rgba(243,221,174,0.07)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.18)'] : ['rgba(255,244,220,0.35)', 'rgba(255,255,255,0)', 'rgba(120,90,40,0.06)']}
            locations={[0, 0.5, 1]}
            style={StyleSheet.absoluteFill}
          />
          <View onLayout={(e) => setBarWidth(e.nativeEvent.layout.width - space.sm * 2)} style={styles.bar} accessibilityRole="tablist">
            {tabW ? (
              <Animated.View pointerEvents="none" style={[styles.indicator, { left: space.sm, width: tabW }, indicator]}>
                <View style={[styles.indicatorFill, { borderColor: dark ? 'rgba(243,221,174,0.34)' : 'rgba(154,110,40,0.22)', shadowColor: c.accent }]}>
                  <LinearGradient
                    colors={dark ? ['rgba(243,221,174,0.26)', 'rgba(201,163,106,0.10)'] : ['rgba(233,201,141,0.45)', 'rgba(233,201,141,0.16)']}
                    start={{ x: 0.5, y: 0 }}
                    end={{ x: 0.5, y: 1 }}
                    style={[StyleSheet.absoluteFill, { borderRadius: radius.lg }]}
                  />
                  {/* Glint along the top edge of the highlight. */}
                  <LinearGradient
                    colors={['rgba(255,255,255,0)', dark ? 'rgba(255,241,207,0.75)' : 'rgba(255,255,255,0.95)', 'rgba(255,255,255,0)']}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={styles.glint}
                  />
                </View>
              </Animated.View>
            ) : null}
            {visibleRoutes.map((route) => {
              const { options } = descriptors[route.key]!;
              const focused = route.key === activeKey;
              const label = typeof options.title === 'string' ? options.title : route.name;
              const badgeStyle = options.tabBarBadgeStyle as { backgroundColor?: string; color?: string } | undefined;
              return (
                <TabItem
                  key={route.key}
                  label={label}
                  icon={icons[route.name] ?? ['ellipse', 'ellipse-outline']}
                  focused={focused}
                  badge={options.tabBarBadge}
                  badgeColor={badgeStyle?.backgroundColor}
                  badgeTextColor={badgeStyle?.color}
                  onPress={() => {
                    const event = emitter.emit({
                      type: 'tabPress',
                      target: route.key,
                      canPreventDefault: true,
                    });
                    if (!focused && !event.defaultPrevented) {
                      interact('tabSwitch');
                      navigateToTab(route.key);
                    }
                  }}
                  onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
                />
              );
            })}
          </View>
        </Glass>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space.lg, right: space.lg },
  shadow: {
    borderRadius: radius.xxl,
    shadowOpacity: 0.4,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 14 },
    elevation: 14,
  },
  bar: {
    height: TAB_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.sm,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    height: '100%',
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  iconBox: { width: 30, height: 26 },
  labelBox: { alignSelf: 'stretch', alignItems: 'center' },
  label: { fontSize: 11, lineHeight: 14, textAlign: 'center' },
  indicator: { position: 'absolute', top: 7, bottom: 7, paddingHorizontal: 5 },
  indicatorFill: {
    flex: 1,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth * 2,
    overflow: 'hidden',
  },
  glint: { position: 'absolute', top: 0, left: '18%', right: '18%', height: 1 },
  badge: {
    position: 'absolute',
    top: -6,
    right: -9,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
});
