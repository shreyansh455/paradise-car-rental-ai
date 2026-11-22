import { useWindowDimensions } from 'react-native';

/**
 * Window size classes (Android's large-screen guidance), read live so folding or unfolding a phone such as a
 * Galaxy Z Fold re-lays out instantly without restarting:
 *  compact   < 600 dp  phones, and a foldable's cover screen
 *  medium    600–839   small tablets, a foldable's inner screen in portrait
 *  expanded  ≥ 840     a foldable's inner screen in landscape, tablets
 */
export type SizeClass = 'compact' | 'medium' | 'expanded';

export const MAX_CONTENT = 1000;
export const MAX_FORM = 560;

export function useLayout() {
  const { width, height } = useWindowDimensions();
  const size: SizeClass = width >= 840 ? 'expanded' : width >= 600 ? 'medium' : 'compact';
  const wide = size !== 'compact';
  return {
    width,
    height,
    size,
    wide,
    /** Columns for lists of cards. */
    columns: wide ? 2 : 1,
    /** Width of the content area once it is centred and capped. */
    contentWidth: Math.min(width, MAX_CONTENT),
  };
}
