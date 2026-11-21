import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { usePrefs } from '@/store/prefs';
import { adminDark, adminLight, dark, light, type Palette } from './tokens';

const ThemeContext = createContext<Palette>(dark);

function useScheme(): 'light' | 'dark' {
  const system = useColorScheme();
  const pref = usePrefs((s) => s.theme);
  // The brand is dark-first, so "system" falls back to dark when the OS reports nothing.
  return pref === 'system' ? (system === 'light' ? 'light' : 'dark') : pref;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useScheme();
  const palette = useMemo(() => (scheme === 'light' ? light : dark), [scheme]);
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>;
}

/** Wraps the admin area: charcoal with champagne-gold accents (or the warm light alternative). */
export function AdminThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useScheme();
  const palette = useMemo(() => (scheme === 'light' ? adminLight : adminDark), [scheme]);
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
