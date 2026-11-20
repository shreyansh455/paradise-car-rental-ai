/**
 * Paradise design tokens, derived from the website (index.html): deep near-black ground,
 * amber accent (#FBBF24 on dark, #D97706/#B45309 on light), Plus Jakarta Sans for text and
 * Syncopate for the wordmark only.
 */

export interface Palette {
  scheme: 'light' | 'dark';
  bg: string;
  surface: string;
  surfaceRaised: string;
  surfaceSunken: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  accent: string;
  accentPressed: string;
  /** Text/icon colour on top of `accent`. */
  onAccent: string;
  accentSoft: string;
  /** Accent used for text on the page background (meets contrast in both themes). */
  accentText: string;
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  overlay: string;
  skeleton: string;
  skeletonHighlight: string;
  tabBar: string;
}

export const dark: Palette = {
  scheme: 'dark',
  bg: '#07070A',
  surface: '#111116',
  surfaceRaised: '#1A1A21',
  surfaceSunken: '#0C0C10',
  border: 'rgba(255,255,255,0.08)',
  borderStrong: 'rgba(255,255,255,0.16)',
  text: '#F8FAFC',
  textSecondary: '#B4BCC8',
  textTertiary: '#7C8594',
  accent: '#FBBF24',
  accentPressed: '#F59E0B',
  onAccent: '#121212',
  accentSoft: 'rgba(251,191,36,0.14)',
  accentText: '#FBBF24',
  success: '#34D399',
  successSoft: 'rgba(52,211,153,0.14)',
  danger: '#F87171',
  dangerSoft: 'rgba(248,113,113,0.14)',
  warning: '#FBBF24',
  warningSoft: 'rgba(251,191,36,0.14)',
  info: '#7DD3FC',
  infoSoft: 'rgba(125,211,252,0.14)',
  overlay: 'rgba(0,0,0,0.6)',
  skeleton: '#16161C',
  skeletonHighlight: '#22222A',
  tabBar: '#0B0B0F',
};

export const light: Palette = {
  scheme: 'light',
  bg: '#F3F4F6',
  surface: '#FFFFFF',
  surfaceRaised: '#FFFFFF',
  surfaceSunken: '#E9EBEF',
  border: 'rgba(2,6,23,0.08)',
  borderStrong: 'rgba(2,6,23,0.16)',
  text: '#0B0D12',
  textSecondary: '#475162',
  textTertiary: '#7A8394',
  accent: '#D97706',
  accentPressed: '#B45309',
  onAccent: '#FFFFFF',
  accentSoft: 'rgba(217,119,6,0.12)',
  accentText: '#B45309',
  success: '#047857',
  successSoft: 'rgba(4,120,87,0.10)',
  danger: '#B91C1C',
  dangerSoft: 'rgba(185,28,28,0.08)',
  warning: '#B45309',
  warningSoft: 'rgba(217,119,6,0.12)',
  info: '#0369A1',
  infoSoft: 'rgba(3,105,161,0.10)',
  overlay: 'rgba(2,6,23,0.45)',
  skeleton: '#E4E7EC',
  skeletonHighlight: '#F1F3F6',
  tabBar: '#FFFFFF',
};

export const font = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
  wordmark: 'Syncopate_700Bold',
} as const;

/** 4-pt spacing scale. */
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32, huge: 48 } as const;

export const radius = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 } as const;

/** Type scale: size / line height / family. */
export const type = {
  hero: { fontSize: 30, lineHeight: 36, fontFamily: font.extrabold, letterSpacing: -0.6 },
  title: { fontSize: 24, lineHeight: 30, fontFamily: font.extrabold, letterSpacing: -0.4 },
  heading: { fontSize: 18, lineHeight: 24, fontFamily: font.bold, letterSpacing: -0.2 },
  subheading: { fontSize: 16, lineHeight: 22, fontFamily: font.semibold },
  body: { fontSize: 15, lineHeight: 22, fontFamily: font.regular },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontFamily: font.semibold },
  small: { fontSize: 13, lineHeight: 18, fontFamily: font.medium },
  caption: { fontSize: 12, lineHeight: 16, fontFamily: font.medium },
  label: { fontSize: 11, lineHeight: 14, fontFamily: font.bold, letterSpacing: 1.1, textTransform: 'uppercase' as const },
  price: { fontSize: 22, lineHeight: 26, fontFamily: font.extrabold, letterSpacing: -0.4 },
} as const;

export type TypeVariant = keyof typeof type;
