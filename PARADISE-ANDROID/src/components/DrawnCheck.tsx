import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

/**
 * A tick that draws itself, stroke by stroke, as `progress` goes 0 → 1 (short stroke first, then the long one), like
 * a pen. Bars that grow from their start point, rotated: transform/size only, no SVG. Used inside the "Code sent"
 * and "Verified" pills (and anywhere a premium confirmation is needed).
 */
const PATH = { a: { x: 0.22, y: 0.53 }, b: { x: 0.42, y: 0.72 }, c: { x: 0.78, y: 0.3 } };

function Stroke({ size, from, to, start, end, p, color, w }: { size: number; from: { x: number; y: number }; to: { x: number; y: number }; start: number; end: number; p: SharedValue<number>; color: string; w: number }) {
  const dx = (to.x - from.x) * size;
  const dy = (to.y - from.y) * size;
  const len = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  const left = from.x * size - (Math.cos(ang) * w) / 2;
  const top = from.y * size - (Math.sin(ang) * w) / 2 - w / 2;
  const style = useAnimatedStyle(() => {
    const t = Math.min(Math.max((p.value - start) / (end - start), 0), 1);
    return { width: w + len * t, opacity: t > 0.001 ? 1 : 0 };
  });
  return <Animated.View style={[styles.stroke, { left, top, height: w, borderRadius: w / 2, backgroundColor: color, transform: [{ rotate: `${ang}rad` }] }, style]} />;
}

export function DrawnCheck({ size, progress, color = '#fff', strokeWidth }: { size: number; progress: SharedValue<number>; color?: string; strokeWidth?: number }) {
  const w = strokeWidth ?? Math.max(2, size * 0.11);
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Stroke size={size} from={PATH.a} to={PATH.b} start={0} end={0.38} p={progress} color={color} w={w} />
      <Stroke size={size} from={PATH.b} to={PATH.c} start={0.38} end={1} p={progress} color={color} w={w} />
    </View>
  );
}

const styles = StyleSheet.create({
  stroke: { position: 'absolute', transformOrigin: 'left center' },
});
