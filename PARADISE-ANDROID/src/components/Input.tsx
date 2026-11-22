import Ionicons from '@expo/vector-icons/Ionicons';
import { forwardRef, useEffect, useRef, useState } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { interact } from '@/lib/feedback';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';
import type { IconName } from './Button';
import { Text } from './Text';

export interface FieldProps extends TextInputProps {
  label: string;
  error?: string;
  hint?: string;
  icon?: IconName;
  prefix?: string;
  secure?: boolean;
}

export const Field = forwardRef<React.ComponentRef<typeof TextInput>, FieldProps>(function Field({ label, error, hint, icon, prefix, secure, style, multiline, onFocus, onBlur, ...rest }, ref) {
  const c = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(Boolean(secure));
  const borderColor = error ? c.danger : focused ? c.accent : c.border;
  // When an error appears: a short, gentle shake (≈0.3 s) and one warning tap. Several fields failing at once give a
  // single tap (the haptic manager drops repeats).
  const reduce = useReduceMotion();
  const shake = useSharedValue(0);
  const hadError = useRef(Boolean(error));
  useEffect(() => {
    if (error && !hadError.current) {
      interact('formInvalid');
      if (!reduce) shake.set(withSequence(withTiming(-6, { duration: 50 }), withTiming(5, { duration: 60 }), withTiming(-3, { duration: 60 }), withTiming(2, { duration: 60 }), withTiming(0, { duration: 60 })));
    }
    hadError.current = Boolean(error);
  }, [error, shake, reduce]);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));

  return (
    <View style={{ gap: space.xs }}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <Animated.View style={[styles.box, shakeStyle, { backgroundColor: c.surface, borderColor, minHeight: multiline ? 96 : 52, alignItems: multiline ? 'flex-start' : 'center' }]}>
        {icon && <Ionicons name={icon} size={18} color={focused ? c.accentText : c.textTertiary} style={multiline ? { marginTop: 14 } : undefined} />}
        {prefix && (
          // Same size, line height and font padding as the typed text, so "+91" and the number share one baseline.
          <View style={styles.prefix}>
            <Text style={[styles.prefixText, { color: c.textSecondary }]}>{prefix}</Text>
            <View style={[styles.prefixSep, { backgroundColor: c.borderStrong }]} />
          </View>
        )}
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={c.textTertiary}
          selectionColor={c.accent}
          cursorColor={c.accent}
          secureTextEntry={hidden}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          style={[styles.input, { color: c.text, fontFamily: font.medium, paddingTop: multiline ? 14 : 0 }, !multiline && styles.single, style]}
          {...rest}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
        />
        {secure && (
          <Pressable accessibilityRole="button" accessibilityLabel={hidden ? 'Show password' : 'Hide password'} hitSlop={10} onPress={() => setHidden((h) => !h)}>
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={c.textTertiary} />
          </Pressable>
        )}
      </Animated.View>
      {error ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" tone="tertiary">
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  box: { flexDirection: 'row', gap: space.sm, borderWidth: 1.5, borderRadius: radius.md, paddingHorizontal: space.lg },
  input: { flex: 1, fontSize: 16, minHeight: 48 },
  // Android adds font padding and default vertical padding to TextInput, which pushed the number off the prefix's line.
  single: { paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center' },
  prefix: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  prefixText: { fontFamily: font.semibold, fontSize: 16, lineHeight: 20, includeFontPadding: false },
  prefixSep: { width: 1, height: 18 },
});
