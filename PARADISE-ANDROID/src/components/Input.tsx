import Ionicons from '@expo/vector-icons/Ionicons';
import { forwardRef, useState } from 'react';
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

  return (
    <View style={{ gap: space.xs }}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <View style={[styles.box, { backgroundColor: c.surface, borderColor, minHeight: multiline ? 96 : 52, alignItems: multiline ? 'flex-start' : 'center' }]}>
        {icon && <Ionicons name={icon} size={18} color={focused ? c.accentText : c.textTertiary} style={multiline ? { marginTop: 14 } : undefined} />}
        {prefix && (
          <Text variant="bodyStrong" tone="secondary">
            {prefix}
          </Text>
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
          style={[styles.input, { color: c.text, fontFamily: font.medium, paddingTop: multiline ? 14 : 0 }, style]}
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
      </View>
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
});
