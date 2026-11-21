import { StyleSheet, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useDerivedValue, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { space } from '@/theme/tokens';
import type { VehicleSummary } from '@shared/api-types';
import { VehicleTile } from './VehicleCard';

function Item({ v, index, span, width, scrollX }: { v: VehicleSummary; index: number; span: number; width: number; scrollX: SharedValue<number> }) {
  // -1 = one card to the left of the snap point, 0 = at the snap point, 1 = one card to the right.
  const progress = useDerivedValue(() => (scrollX.value - index * span) / span);
  const card = useAnimatedStyle(() => {
    const d = Math.min(Math.abs(progress.value), 1);
    return {
      transform: [{ scale: interpolate(d, [0, 1], [1, 0.93], Extrapolation.CLAMP) }],
      opacity: interpolate(d, [0, 1], [1, 0.75], Extrapolation.CLAMP),
    };
  });
  return (
    <Animated.View style={[{ width }, card]}>
      <VehicleTile v={v} width={width} progress={progress} />
    </Animated.View>
  );
}

/**
 * Horizontal car carousel that snaps card by card. The card at the snap point is full size;
 * its neighbours shrink and fade a little, and each photo drifts against the swipe (parallax).
 */
export function ParallaxCarousel({ data, width }: { data: VehicleSummary[]; width: number }) {
  const span = width + space.md;
  const scrollX = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollX.value = e.contentOffset.x;
  });
  return (
    <Animated.FlatList
      horizontal
      data={data}
      keyExtractor={(v) => v.id}
      renderItem={({ item, index }) => <Item v={item} index={index} span={span} width={width} scrollX={scrollX} />}
      ItemSeparatorComponent={Gap}
      onScroll={onScroll}
      scrollEventThrottle={16}
      snapToInterval={span}
      snapToAlignment="start"
      decelerationRate="fast"
      disableIntervalMomentum
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      style={styles.list}
    />
  );
}

function Gap() {
  return <View style={{ width: space.md }} />;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  list: { marginHorizontal: -space.lg },
});
