import Ionicons from '@expo/vector-icons/Ionicons';
import type { Tabs } from 'expo-router';
import { useEffect, useLayoutEffect, useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { haptic } from '@/lib/haptics';
import { spring } from '@/lib/motion';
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
  assistant: ['chatbubbles', 'chatbubbles-outline'],
  profile: ['person-circle', 'person-circle-outline'],
};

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
const useTabBarState = create<{ bars: Record<string, TabBarProps> }>(() => ({ bars: {} }));

/** `barId` keeps the customer and admin tab bars apart when both navigators are mounted. */
export function TabBarBridge({ barId, ...props }: TabBarProps & { barId: string }) {
  // Publish only when something the bar shows changed (active tab, tabs, titles, badges). Publishing on every
  // navigator render re-rendered the floating bar during screen updates and caused visible stutter.
  const signature = `${props.state.index}|${props.state.routes.map((r) => `${r.key}:${String(props.descriptors[r.key]?.options.title)}:${String(props.descriptors[r.key]?.options.tabBarBadge ?? '')}`).join(',')}`;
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
  onPress,
  onLongPress,
}: {
  label: string;
  icon: [IconName, IconName];
  focused: boolean;
  badge?: number | string;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const c = useTheme();
  const s = useSharedValue(1);
  useEffect(() => {
    // A small "pop" when the tab becomes active.
    if (focused) s.set(withSequence(withSpring(1.18, spring.pop), withSpring(1, spring.snappy)));
  }, [focused, s]);
  const iconAnim = useAnimatedStyle(() => ({
    transform: [{ scale: s.value }],
  }));
  const color = focused ? c.accentText : c.textTertiary;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={badge ? `${label}, ${badge} need attention` : label}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => {
        s.set(withSpring(0.86, spring.press));
      }}
      onPressOut={() => {
        if (!focused) s.set(withSpring(1, spring.snappy));
      }}
      style={styles.item}
    >
      <Animated.View style={iconAnim}>
        <Ionicons name={focused ? icon[0] : icon[1]} size={23} color={color} />
        {badge ? (
          <View style={[styles.badge, { backgroundColor: c.accent, borderColor: c.glass }]}>
            <Text
              style={{
                color: c.onAccent,
                fontFamily: font.bold,
                fontSize: 10,
                lineHeight: 12,
              }}
            >
              {badge}
            </Text>
          </View>
        ) : null}
      </Animated.View>
      <Text
        style={{
          color,
          fontFamily: focused ? font.bold : font.semibold,
          fontSize: 11,
          lineHeight: 14,
        }}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Floating glass tab bar: a frosted pill above the bottom edge, with a soft amber highlight
 * that springs to the active tab. It slides away while the keyboard is open.
 */
export function FloatingTabBar({ target, barId, icons = TAB_ICONS }: { target: GlassTargetRef; barId: string; icons?: TabIcons }) {
  const props = useTabBarState((s) => s.bars[barId]);
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen();
  const [barWidth, setBarWidth] = useState(0);
  const count = props?.state.routes.length ?? 5;
  const tabW = barWidth / Math.max(count, 1);
  const x = useSharedValue(0);
  const hide = useSharedValue(0);
  const index = props?.state.index ?? 0;

  useEffect(() => {
    if (tabW) x.set(withSpring(index * tabW, spring.snappy));
  }, [index, tabW, x]);
  useEffect(() => {
    hide.set(withTiming(keyboard ? 1 : 0, { duration: 180 }));
  }, [keyboard, hide]);
  const indicator = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
  }));
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateY: hide.value * (TAB_BAR_HEIGHT + 40) }],
    opacity: 1 - hide.value,
  }));

  if (!props) return null;
  const { state, descriptors, emitter, navigateToTab } = props;

  return (
    <Animated.View pointerEvents={keyboard ? 'none' : 'box-none'} style={[styles.wrap, { bottom: Math.max(insets.bottom, space.sm) + space.xs }, slide]}>
      <View style={[styles.shadow, { shadowColor: c.shadow }]}>
        <Glass target={target} radius={radius.xxl} intensity={70}>
          <View onLayout={(e) => setBarWidth(e.nativeEvent.layout.width - space.sm * 2)} style={styles.bar} accessibilityRole="tablist">
            {tabW ? (
              <Animated.View pointerEvents="none" style={[styles.indicator, { width: tabW, left: space.sm }, indicator]}>
                <View
                  style={[
                    styles.indicatorFill,
                    {
                      backgroundColor: c.accentSoft,
                      borderColor: c.scheme === 'dark' ? 'rgba(242,181,68,0.22)' : 'rgba(154,97,0,0.14)',
                    },
                  ]}
                />
              </Animated.View>
            ) : null}
            {state.routes.map((route, i) => {
              const { options } = descriptors[route.key]!;
              const focused = state.index === i;
              const label = typeof options.title === 'string' ? options.title : route.name;
              return (
                <TabItem
                  key={route.key}
                  label={label}
                  icon={icons[route.name] ?? ['ellipse', 'ellipse-outline']}
                  focused={focused}
                  badge={options.tabBarBadge}
                  onPress={() => {
                    const event = emitter.emit({
                      type: 'tabPress',
                      target: route.key,
                      canPreventDefault: true,
                    });
                    if (!focused && !event.defaultPrevented) {
                      haptic.tap();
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
    shadowOpacity: 0.35,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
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
    gap: 3,
    height: '100%',
  },
  indicator: { position: 'absolute', top: 7, bottom: 7, paddingHorizontal: 5 },
  indicatorFill: {
    flex: 1,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  badge: {
    position: 'absolute',
    top: -5,
    right: -10,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
});
