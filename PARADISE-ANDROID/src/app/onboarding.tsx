import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Extrapolation, interpolate, interpolateColor, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Text, Wordmark } from '@/components/Text';
import { usePrefs } from '@/store/prefs';
import { useTheme } from '@/theme/ThemeProvider';
import { enter } from '@/lib/motion';
import { radius, space } from '@/theme/tokens';

const SLIDES = [
  {
    icon: 'car-sport' as const,
    title: 'Self-drive,\nthe premium way',
    body: 'Handpicked SUVs, sedans and hatchbacks for Bhilai, Durg and Rajnandgaon. Clean, serviced and ready when you are.',
  },
  {
    icon: 'receipt' as const,
    title: 'Every rupee,\nupfront',
    body: 'See rental, GST and the refundable deposit before you book. No surprises at pickup.',
  },
  {
    icon: 'shield-checkmark' as const,
    title: 'Verified once,\ndrive anytime',
    body: 'Upload your licence once. Our team approves your request, then you pay securely by UPI, card or net banking.',
  },
];

function Slide({ s, i, x, width }: { s: (typeof SLIDES)[number]; i: number; x: SharedValue<number>; width: number }) {
  const c = useTheme();
  // Badge travels faster than the text and shrinks away, giving depth while swiping.
  const badge = useAnimatedStyle(() => {
    const p = (x.value - i * width) / width;
    return {
      transform: [
        {
          translateX: interpolate(p, [-1, 0, 1], [width * 0.45, 0, -width * 0.45], Extrapolation.CLAMP),
        },
        {
          scale: interpolate(Math.abs(p), [0, 1], [1, 0.6], Extrapolation.CLAMP),
        },
        {
          rotate: `${interpolate(p, [-1, 0, 1], [18, 0, -18], Extrapolation.CLAMP)}deg`,
        },
      ],
      opacity: interpolate(Math.abs(p), [0, 0.8], [1, 0], Extrapolation.CLAMP),
    };
  });
  const text = useAnimatedStyle(() => {
    const p = (x.value - i * width) / width;
    return {
      opacity: interpolate(Math.abs(p), [0, 0.6], [1, 0], Extrapolation.CLAMP),
      transform: [
        {
          translateX: interpolate(p, [-1, 0, 1], [width * 0.15, 0, -width * 0.15], Extrapolation.CLAMP),
        },
      ],
    };
  });
  return (
    <View style={[styles.slide, { width }]}>
      <Animated.View
        style={[
          styles.badge,
          {
            backgroundColor: c.surface,
            borderColor: c.border,
            shadowColor: c.accent,
          },
          badge,
        ]}
      >
        <View style={[styles.badgeInner, { backgroundColor: c.accentSoft }]}>
          <Ionicons name={s.icon} size={56} color={c.accentText} />
        </View>
      </Animated.View>
      <Animated.View style={[{ gap: space.lg }, text]}>
        <Text variant="hero" style={{ fontSize: 36, lineHeight: 42 }}>
          {s.title}
        </Text>
        <Text tone="secondary" style={{ fontSize: 16, lineHeight: 24, maxWidth: 340 }}>
          {s.body}
        </Text>
      </Animated.View>
    </View>
  );
}

function PageDot({ i, x, width }: { i: number; x: SharedValue<number>; width: number }) {
  const c = useTheme();
  const style = useAnimatedStyle(() => {
    const d = Math.min(Math.abs(x.value / width - i), 1);
    return {
      width: interpolate(d, [0, 1], [26, 7]),
      backgroundColor: interpolateColor(d, [0, 1], [c.accent, c.borderStrong]),
    };
  });
  return <Animated.View style={[styles.dot, style]} />;
}

export default function Onboarding() {
  const c = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scroller = useRef<React.ComponentRef<typeof Animated.ScrollView>>(null);
  const [index, setIndex] = useState(0);
  const x = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    x.value = e.contentOffset.x;
  });
  const done = usePrefs((s) => s.setOnboardingDone);

  const finish = () => {
    done();
    router.replace('/(tabs)');
  };
  const next = () => {
    if (index === SLIDES.length - 1) return finish();
    scroller.current?.scrollTo({ x: width * (index + 1), animated: true });
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <LinearGradient colors={[c.accentSoft, 'transparent']} style={[StyleSheet.absoluteFill, { height: 420 }]} />
      <View style={[styles.top, { paddingTop: insets.top + space.md }]}>
        <Wordmark size={13} />
        <Pressable accessibilityRole="button" onPress={finish} hitSlop={12}>
          <Text variant="small" tone="secondary" weight="semibold">
            Skip
          </Text>
        </Pressable>
      </View>
      <Animated.ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
        style={{ flex: 1 }}
      >
        {SLIDES.map((s, i) => (
          <Slide key={s.title} s={s} i={i} x={x} width={width} />
        ))}
      </Animated.ScrollView>
      <Animated.View entering={enter(2)} style={[styles.bottom, { paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.dots} accessibilityLabel={`Page ${index + 1} of ${SLIDES.length}`}>
          {SLIDES.map((_, i) => (
            <PageDot key={i} i={i} x={x} width={width} />
          ))}
        </View>
        <Button label={index === SLIDES.length - 1 ? 'Get started' : 'Next'} iconRight="arrow-forward" onPress={next} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: space.xxl,
  },
  slide: {
    paddingHorizontal: space.xxl,
    justifyContent: 'center',
    gap: space.lg,
  },
  badge: {
    width: 140,
    height: 140,
    borderRadius: 44,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xl,
    shadowOpacity: 0.35,
    shadowRadius: 30,
    shadowOffset: { width: 0, height: 14 },
    elevation: 10,
  },
  badgeInner: {
    width: 110,
    height: 110,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottom: { paddingHorizontal: space.xxl, gap: space.xl },
  dots: { flexDirection: 'row', gap: 6, justifyContent: 'center' },
  dot: { height: 7, borderRadius: radius.pill },
});
