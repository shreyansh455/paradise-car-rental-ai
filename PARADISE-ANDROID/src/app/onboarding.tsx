import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Text, Wordmark } from '@/components/Text';
import { usePrefs } from '@/store/prefs';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

const SLIDES = [
  { icon: 'car-sport' as const, title: 'Self-drive,\nthe premium way', body: 'Handpicked SUVs, sedans and hatchbacks for Bhilai, Durg and Rajnandgaon. Clean, serviced and ready when you are.' },
  { icon: 'receipt' as const, title: 'Every rupee,\nupfront', body: 'See rental, GST and the refundable deposit before you book. No surprises at pickup.' },
  { icon: 'shield-checkmark' as const, title: 'Verified once,\ndrive anytime', body: 'Upload your licence once. Our team approves your request, then you pay securely by UPI, card or net banking.' },
];

export default function Onboarding() {
  const c = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [index, setIndex] = useState(0);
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
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
        style={{ flex: 1 }}
      >
        {SLIDES.map((s, i) => (
          <View key={s.title} style={[styles.slide, { width }]}>
            <Animated.View entering={FadeIn.delay(i * 60)} style={[styles.badge, { backgroundColor: c.surface, borderColor: c.border }]}>
              <View style={[styles.badgeInner, { backgroundColor: c.accentSoft }]}>
                <Ionicons name={s.icon} size={56} color={c.accentText} />
              </View>
            </Animated.View>
            <Text variant="hero" style={{ fontSize: 34, lineHeight: 40 }}>
              {s.title}
            </Text>
            <Text tone="secondary" style={{ fontSize: 16, lineHeight: 24, maxWidth: 340 }}>
              {s.body}
            </Text>
          </View>
        ))}
      </ScrollView>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.dots} accessibilityLabel={`Page ${index + 1} of ${SLIDES.length}`}>
          {SLIDES.map((_, i) => (
            <View key={i} style={[styles.dot, { width: i === index ? 22 : 7, backgroundColor: i === index ? c.accent : c.borderStrong }]} />
          ))}
        </View>
        <Button label={index === SLIDES.length - 1 ? 'Get started' : 'Next'} iconRight="arrow-forward" onPress={next} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.xxl },
  slide: { paddingHorizontal: space.xxl, justifyContent: 'center', gap: space.lg },
  badge: { width: 132, height: 132, borderRadius: 40, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', marginBottom: space.xl },
  badgeInner: { width: 104, height: 104, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  bottom: { paddingHorizontal: space.xxl, gap: space.xl },
  dots: { flexDirection: 'row', gap: 6, justifyContent: 'center' },
  dot: { height: 7, borderRadius: radius.pill },
});
