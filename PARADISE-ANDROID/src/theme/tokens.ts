/**
 * Paradise design tokens (design system v2, PROJECT-DOCUMENTATION/DESIGN_SYSTEM.md): "quiet luxury".
 * Near-black ground with layered surfaces, one warm amber accent, Plus Jakarta Sans for text and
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
  /** Lighter amber for the top of the primary-button gradient. */
  accent2: string;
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
  /** Floating "glass" surfaces (used where real blur is unavailable). */
  glass: string;
  glassBorder: string;
  /** Shadow colour for floating elements. */
  shadow: string;
}

export const dark: Palette = {
  scheme: 'dark',
  bg: '#0B0B0D',
  surface: '#151518',
  surfaceRaised: '#1E1E22',
  surfaceSunken: '#101013',
  border: 'rgba(255,255,255,0.08)',
  borderStrong: 'rgba(255,255,255,0.14)',
  text: '#F5F5F7',
  textSecondary: '#A1A1A9',
  textTertiary: '#8A8A93',
  accent: '#F2B544',
  accentPressed: '#E0A030',
  accent2: '#FFD27A',
  onAccent: '#1A1206',
  accentSoft: 'rgba(242,181,68,0.14)',
  accentText: '#F2B544',
  success: '#30D158',
  successSoft: 'rgba(48,209,88,0.14)',
  danger: '#FF6961',
  dangerSoft: 'rgba(255,105,97,0.14)',
  warning: '#F2B544',
  warningSoft: 'rgba(242,181,68,0.14)',
  info: '#7DD3FC',
  infoSoft: 'rgba(125,211,252,0.14)',
  overlay: 'rgba(0,0,0,0.6)',
  skeleton: '#18181C',
  skeletonHighlight: '#26262C',
  tabBar: '#0B0B0D',
  glass: 'rgba(30,30,35,0.985)',
  glassBorder: 'rgba(255,255,255,0.10)',
  shadow: '#000000',
};

export const light: Palette = {
  scheme: 'light',
  bg: '#F5F5F7',
  surface: '#FFFFFF',
  surfaceRaised: '#F2F2F5',
  surfaceSunken: '#ECECEF',
  border: 'rgba(0,0,0,0.07)',
  borderStrong: 'rgba(0,0,0,0.12)',
  text: '#111114',
  textSecondary: '#5B5B63',
  textTertiary: '#6E6E76',
  accent: '#E9A332',
  accentPressed: '#D48F1F',
  accent2: '#F6C566',
  onAccent: '#1A1206',
  accentSoft: 'rgba(233,163,50,0.16)',
  accentText: '#9A6100',
  success: '#1E8E3E',
  successSoft: 'rgba(30,142,62,0.12)',
  danger: '#D93025',
  dangerSoft: 'rgba(217,48,37,0.10)',
  warning: '#9A6100',
  warningSoft: 'rgba(233,163,50,0.16)',
  info: '#0369A1',
  infoSoft: 'rgba(3,105,161,0.10)',
  overlay: 'rgba(17,17,20,0.45)',
  skeleton: '#E6E6EA',
  skeletonHighlight: '#F4F4F7',
  tabBar: '#F5F5F7',
  glass: 'rgba(255,255,255,0.985)',
  glassBorder: 'rgba(0,0,0,0.06)',
  shadow: '#14141E',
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

export const radius = { sm: 10, md: 14, lg: 20, xl: 24, xxl: 28, pill: 999 } as const;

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

/**
 * Admin app: the same dark charcoal ground with champagne-gold accents (softer and cooler than the customer
 * app's amber), plus an elegant warm light alternative. Only the admin area uses these.
 */
export const adminDark: Palette = {
  ...dark,
  bg: '#0C0C0E',
  surface: '#161618',
  surfaceRaised: '#1F1F22',
  surfaceSunken: '#0F0F11',
  accent: '#D9BC86',
  accentPressed: '#C6A46A',
  accent2: '#F3DDAE',
  onAccent: '#1B1509',
  accentSoft: 'rgba(217,188,134,0.14)',
  accentText: '#E2C792',
  warning: '#E7B45A',
  warningSoft: 'rgba(231,180,90,0.14)',
  tabBar: '#0C0C0E',
  glass: 'rgba(28,28,31,0.985)',
};

export const adminLight: Palette = {
  ...light,
  bg: '#F6F4EF',
  surface: '#FFFFFF',
  surfaceRaised: '#F1EEE7',
  surfaceSunken: '#ECE8DF',
  accent: '#B48A4E',
  accentPressed: '#9C7640',
  accent2: '#D9BC86',
  onAccent: '#FFFFFF',
  accentSoft: 'rgba(180,138,78,0.14)',
  accentText: '#85612D',
  tabBar: '#F6F4EF',
};
