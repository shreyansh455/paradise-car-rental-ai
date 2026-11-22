import { Image } from 'expo-image';
import { View, type StyleProp, type ViewStyle } from 'react-native';

const LOGO = require('../../assets/brand/logo-mark.png');

/**
 * The Paradise Car Rental logo (gold P, car and name) in a round dark badge. The badge colour matches the
 * logo's own background, so it looks the same on the light and dark themes. Use at 72 dp or larger, where the
 * name stays readable; smaller places keep the text wordmark.
 */
export function BrandLogo({ size = 96, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Paradise Car Rental"
      style={[{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: '#121215', shadowColor: '#C9A36A', shadowOpacity: 0.35, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 6 }, style]}
    >
      <Image source={LOGO} style={{ width: size, height: size }} contentFit="cover" cachePolicy="memory" />
    </View>
  );
}
