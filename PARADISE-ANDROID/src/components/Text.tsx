import { Text as RNText, type TextProps, type TextStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { font, type as typeScale, type TypeVariant } from '@/theme/tokens';

type Tone = 'primary' | 'secondary' | 'tertiary' | 'accent' | 'success' | 'danger' | 'warning' | 'onAccent';

export interface AppTextProps extends TextProps {
  variant?: TypeVariant;
  tone?: Tone;
  align?: TextStyle['textAlign'];
  weight?: keyof typeof font;
  tabular?: boolean;
}

export function Text({ variant = 'body', tone = 'primary', align, weight, tabular, style, ...rest }: AppTextProps) {
  const c = useTheme();
  const color = {
    primary: c.text,
    secondary: c.textSecondary,
    tertiary: c.textTertiary,
    accent: c.accentText,
    success: c.success,
    danger: c.danger,
    warning: c.warning,
    onAccent: c.onAccent,
  }[tone];
  return (
    <RNText
      maxFontSizeMultiplier={1.6}
      style={[typeScale[variant], { color, textAlign: align }, weight && { fontFamily: font[weight] }, tabular && { fontVariant: ['tabular-nums'] }, style]}
      {...rest}
    />
  );
}

/** The PARADISE wordmark, set in Syncopate like the website. */
export function Wordmark({ size = 14, tone = 'accent' }: { size?: number; tone?: Tone }) {
  return (
    <Text tone={tone} style={{ fontFamily: font.wordmark, fontSize: size, lineHeight: size * 1.3, letterSpacing: size * 0.32 }} accessibilityRole="header">
      PARADISE
    </Text>
  );
}
