import { BlurTargetView, BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { createContext, useContext, useEffect, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { Keyboard, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Glass material: real background blur, a light tint, a soft sheen across the top and a bright
 * edge highlight, so floating controls read as frosted glass resting above the content.
 *
 * Android blurs only what is inside a <BlurTargetView>. Screens wrap their scrolling content in
 * <GlassTarget>, and glass placed *next to* it (not inside it) blurs whatever scrolls underneath.
 * Without a target (or on iOS, where none is needed) the same component still works.
 */
/** Ref to the view whose content the glass blurs. */
export type GlassTargetRef = RefObject<ComponentRef<typeof View> | null>;

const TargetContext = createContext<GlassTargetRef | null>(null);

/**
 * Real blur only where it is cheap: iOS, and Android 12+ (GPU RenderEffect). On Android 11 and older the blur
 * library falls back to RenderScript on the CPU and re-blurs the screen behind the glass on every frame while
 * anything scrolls, which made scrolling stutter on mid-range phones (Pixel 4a). There the glass uses a dense
 * frosted tint instead: same shape, sheen and rim, no per-frame cost.
 */
export const REAL_BLUR = Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= 31);

/**
 * `blur="always"` (the tab bar) used to force a real blur on Android 11 and older too. Measured on the Pixel 4a it is
 * not cheap there: the blur library redraws the whole screen behind the bar in software whenever anything on it moves
 * (the background film, the gold beam), so Home ran at 25+ ms a frame (100 % janky). Now only cheap blur is real
 * (iOS, Android 12+); on older Android the bar is a translucent frosted tint with the same sheen and rim.
 */
export function GlassTarget({ targetRef, children, style, blur = 'auto' }: { targetRef: GlassTargetRef; children: ReactNode; style?: StyleProp<ViewStyle>; blur?: 'auto' | 'always' }) {
  void blur;
  if (!REAL_BLUR) {
    return (
      <View ref={targetRef} style={[{ flex: 1 }, style]} collapsable={false}>
        {children}
      </View>
    );
  }
  return (
    <BlurTargetView ref={targetRef} style={[{ flex: 1 }, style]}>
      {children}
    </BlurTargetView>
  );
}

/** Lets glass rendered outside a screen (e.g. the tab bar) find that screen's blur target. */
export function GlassScope({ targetRef, children }: { targetRef: GlassTargetRef; children: ReactNode }) {
  return <TargetContext.Provider value={targetRef}>{children}</TargetContext.Provider>;
}

interface GlassProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Corner radius of the glass shape. */
  radius?: number;
  /** Blur strength, 0–100. */
  intensity?: number;
  /** Overrides the target from GlassScope. */
  target?: GlassTargetRef;
  /** Thinner tint, for small controls over photos. */
  clear?: boolean;
  /** 'always': real blur even on Android 11 and older (only for small surfaces over a `blur="always"` target). */
  blur?: 'auto' | 'always';
  /** Tint override (e.g. a lighter wash so more of the blurred content shows through). */
  tintColor?: string;
}

export function Glass({ children, style, radius = 28, intensity = 60, target, clear, blur = 'auto', tintColor }: GlassProps) {
  const c = useTheme();
  const scoped = useContext(TargetContext);
  const blurTarget = target ?? scoped ?? undefined;
  const dark = c.scheme === 'dark';
  // With no blur behind it (Android without a target), use a denser tint so text stays readable.
  const canBlur = REAL_BLUR && (Platform.OS === 'ios' || Boolean(blurTarget));
  // No blur (older Android): the tab bar keeps a see-through frosted tint; other glass gets the dense readable tint.
  const frosted = blur === 'always' ? (dark ? 'rgba(16,16,20,0.86)' : 'rgba(252,250,246,0.9)') : c.glass;
  const tint = tintColor && canBlur ? tintColor : clear ? (dark ? 'rgba(18,18,22,0.28)' : 'rgba(255,255,255,0.30)') : canBlur ? (dark ? 'rgba(20,20,24,0.4)' : 'rgba(255,255,255,0.55)') : frosted;

  return (
    <View style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
      {canBlur ? <BlurView blurTarget={blurTarget} blurMethod="dimezisBlurView" blurReductionFactor={3} intensity={intensity} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} /> : null}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: tint }]} />
      {/* Sheen: light falling on the top half of the glass. */}
      <LinearGradient
        pointerEvents="none"
        colors={dark ? ['rgba(255,255,255,0.10)', 'rgba(255,255,255,0.02)', 'rgba(255,255,255,0)'] : ['rgba(255,255,255,0.55)', 'rgba(255,255,255,0.1)', 'rgba(255,255,255,0)']}
        locations={[0, 0.45, 1]}
        style={StyleSheet.absoluteFill}
      />
      {/* Rim: hairline edge, brighter along the top like light catching a glass edge. */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: radius,
            borderWidth: StyleSheet.hairlineWidth * 2,
            borderColor: dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.06)',
          },
        ]}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(255,255,255,0)', dark ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.95)', 'rgba(255,255,255,0)']}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={[styles.topRim, { left: radius * 0.6, right: radius * 0.6 }]}
      />
      {children}
    </View>
  );
}

/** True while the software keyboard is open (floating bars step aside for it). Pass false to skip listening. */
export function useKeyboardOpen(enabled = true) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setOpen(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [enabled]);
  return open;
}

const styles = StyleSheet.create({
  topRim: { position: 'absolute', top: 0, height: 1 },
});
