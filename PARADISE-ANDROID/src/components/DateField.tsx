import Ionicons from '@expo/vector-icons/Ionicons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { dayLabel } from '@/lib/fleet';
import { interact } from '@/lib/feedback';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Button } from './Button';
import { Text } from './Text';

/** YYYY-MM-DD ⇄ a device-local Date at noon (noon avoids any day shift from the phone's time zone). */
const toDate = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
};
const toYmd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A calendar date field (India dates as YYYY-MM-DD), with the native picker. */
export function DateField({ label, value, onChange, min, max, placeholder = 'Choose a date', optional }: { label: string; value: string | null; onChange: (ymd: string | null) => void; min?: string; max?: string; placeholder?: string; optional?: boolean }) {
  const c = useTheme();
  const [iosOpen, setIosOpen] = useState(false);
  const [draft, setDraft] = useState(value ?? max ?? toYmd(new Date()));

  const open = () => {
    const start = value ?? (max && max < toYmd(new Date()) ? max : toYmd(new Date()));
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: toDate(start),
        mode: 'date',
        minimumDate: min ? toDate(min) : undefined,
        maximumDate: max ? toDate(max) : undefined,
        onChange: (e, d) => {
          if (e.type === 'set' && d) {
            interact('dateSet');
            onChange(toYmd(d));
          }
        },
      });
    } else {
      setDraft(start);
      setIosOpen(true);
    }
  };

  return (
    <View style={{ gap: space.xs, flex: 1 }}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ? dayLabel(value, true) : placeholder}`}
        onPress={open}
        style={({ pressed }) => [styles.box, { backgroundColor: c.surface, borderColor: c.border, opacity: pressed ? 0.8 : 1 }]}
      >
        <Ionicons name="calendar-outline" size={18} color={c.accentText} />
        <Text variant={value ? 'bodyStrong' : 'body'} tone={value ? 'primary' : 'tertiary'} style={{ flex: 1 }}>
          {value ? dayLabel(value, true) : placeholder}
        </Text>
        {optional && value ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${label}`} hitSlop={10} onPress={() => onChange(null)}>
            <Ionicons name="close-circle" size={18} color={c.textTertiary} />
          </Pressable>
        ) : null}
      </Pressable>
      {Platform.OS === 'ios' && (
        <Modal visible={iosOpen} transparent animationType="fade" onRequestClose={() => setIosOpen(false)}>
          <View style={[styles.backdrop, { backgroundColor: c.overlay }]}>
            <View style={[styles.sheet, { backgroundColor: c.surface }]}>
              <Text variant="heading">{label}</Text>
              <DateTimePicker
                value={toDate(draft)}
                mode="date"
                display="inline"
                minimumDate={min ? toDate(min) : undefined}
                maximumDate={max ? toDate(max) : undefined}
                onChange={(_e, d) => d && setDraft(toYmd(d))}
                themeVariant={c.scheme}
                accentColor={c.accent}
              />
              <Button
                label="Done"
                onPress={() => {
                  onChange(draft);
                  setIosOpen(false);
                }}
              />
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 54, paddingHorizontal: space.lg, borderWidth: 1.5, borderRadius: radius.md },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { padding: space.xl, gap: space.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
});
