import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { usePrefs } from '@/store/prefs';
import { dark, light, type Palette } from './tokens';

const ThemeContext = createContext<Palette>(dark);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const pref = usePrefs((s) => s.theme);
  // The brand is dark-first, so "system" falls back to dark when the OS reports nothing.
  const scheme = pref === 'system' ? (system === 'light' ? 'light' : 'dark') : pref;
  const palette = useMemo(() => (scheme === 'light' ? light : dark), [scheme]);
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
