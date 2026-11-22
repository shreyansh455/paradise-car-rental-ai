import { router, useIsFocused } from 'expo-router';
import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { IconButton } from './Button';
import { MAX_CONTENT, MAX_FORM } from '@/lib/layout';
import { useTabBarSpace } from './FloatingTabBar';
import { Text } from './Text';

interface ScreenProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  back?: boolean;
  right?: ReactNode;
  scroll?: boolean;
  /** Pinned content at the bottom (e.g. a primary action). */
  footer?: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentStyle?: StyleProp<ViewStyle>;
  /** Screens inside the tab navigator do not need extra bottom inset. */
  inTabs?: boolean;
  /** A form (sign-in, settings...): a narrower centred column on big screens. */
  narrow?: boolean;
}

export function Screen({ children, title, subtitle, back, right, scroll = true, footer, refreshing, onRefresh, contentStyle, inTabs, narrow }: ScreenProps) {
  // Big screens (a foldable unfolded, tablets): keep lines and cards a comfortable width, centred.
  const cap = { width: '100%' as const, maxWidth: narrow ? MAX_FORM : MAX_CONTENT, alignSelf: 'center' as const };
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace(Boolean(inTabs));
  const header = title || back || right;
  // The app draws edge to edge, so Android no longer resizes the window for the keyboard. The visible screen
  // follows the keyboard frame by frame on the UI thread instead: the footer button rises with it and the
  // scroll area shrinks, so nothing is hidden (this replaces KeyboardAvoidingView, which did nothing here).
  const focused = useIsFocused();
  const keyboard = useAnimatedKeyboard();
  const keyboardLift = useAnimatedStyle(() => ({ paddingBottom: focused ? Math.max(0, keyboard.height.value - (footer ? insets.bottom : 0)) : 0 }));

  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[styles.content, cap, { paddingBottom: footer ? space.xl : inTabs ? tabSpace : insets.bottom + space.xxl }, contentStyle]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={c.accent} colors={[c.accent]} progressBackgroundColor={c.surface} /> : undefined}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, cap, contentStyle]}>{children}</View>
  );

  return (
    <Animated.View style={[{ flex: 1, backgroundColor: c.bg }, keyboardLift]}>
      <View style={{ paddingTop: insets.top, flex: 1 }}>
        {header ? (
          <View style={[styles.header, cap]}>
            {back ? <IconButton icon="chevron-back" label="Go back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} /> : null}
            <View style={{ flex: 1 }}>
              {title ? (
                <Text variant="heading" numberOfLines={1} accessibilityRole="header">
                  {title}
                </Text>
              ) : null}
              {subtitle ? (
                <Text variant="small" tone="secondary" numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {right}
          </View>
        ) : null}
        {body}
        {footer ? (
          <View style={[styles.footerWrap, { paddingBottom: insets.bottom + space.md, borderColor: c.border, backgroundColor: c.bg }]}>
            <View style={[styles.footer, cap]}>{footer}</View>
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, minHeight: 56 },
  content: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.lg },
  footerWrap: { paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  footer: { paddingHorizontal: space.lg, gap: space.sm },
});
