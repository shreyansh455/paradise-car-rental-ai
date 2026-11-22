import Ionicons from '@expo/vector-icons/Ionicons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { istParts, istToDate, shortDate, time } from '@/lib/format';
import { interact } from '@/lib/feedback';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Button } from './Button';
import { Text } from './Text';

/**
 * Pickers show Indian wall-clock time whatever the phone's time zone:
 * the IST wall clock is mapped onto a device-local Date for the native picker and back.
 */
const toPickerValue = (d: Date) => {
  const p = istParts(d);
  return new Date(p.y, p.m, p.d, p.h, p.min);
};
const fromPickerValue = (d: Date) => istToDate(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());

interface Props {
  label: string;
  value: Date | null;
  onChange: (d: Date) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  placeholder?: string;
  error?: string;
}

export function DateTimeField({ label, value, onChange, minimumDate, maximumDate, placeholder = 'Choose date & time', error }: Props) {
  const c = useTheme();
  const [iosOpen, setIosOpen] = useState(false);
  const [draft, setDraft] = useState<Date>(value ?? minimumDate ?? new Date());

  const open = () => {
    const start = value ?? minimumDate ?? new Date();
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: toPickerValue(start),
        mode: 'date',
        minimumDate: minimumDate ? toPickerValue(minimumDate) : undefined,
        maximumDate: maximumDate ? toPickerValue(maximumDate) : undefined,
        onChange: (e, pickedDate) => {
          if (e.type !== 'set' || !pickedDate) return;
          DateTimePickerAndroid.open({
            value: toPickerValue(start),
            mode: 'time',
            is24Hour: false,
            onChange: (e2, pickedTime) => {
              if (e2.type !== 'set' || !pickedTime) return;
              const merged = new Date(pickedDate.getFullYear(), pickedDate.getMonth(), pickedDate.getDate(), pickedTime.getHours(), Math.round(pickedTime.getMinutes() / 15) * 15);
              interact('dateSet');
              onChange(fromPickerValue(merged));
            },
          });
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
        accessibilityLabel={`${label}: ${value ? `${shortDate(value)} ${time(value)}` : placeholder}`}
        onPress={open}
        style={({ pressed }) => [styles.box, { backgroundColor: c.surface, borderColor: error ? c.danger : c.border, opacity: pressed ? 0.8 : 1 }]}
      >
        <Ionicons name="calendar-outline" size={18} color={c.accentText} />
        {value ? (
          <View>
            <Text variant="bodyStrong">{shortDate(value)}</Text>
            <Text variant="small" tone="secondary">
              {time(value)}
            </Text>
          </View>
        ) : (
          <Text tone="tertiary">{placeholder}</Text>
        )}
      </Pressable>
      {error ? (
        <Text variant="caption" tone="danger">
          {error}
        </Text>
      ) : null}

      {Platform.OS === 'ios' && (
        <Modal visible={iosOpen} transparent animationType="fade" onRequestClose={() => setIosOpen(false)}>
          <View style={[styles.backdrop, { backgroundColor: c.overlay }]}>
            <View style={[styles.sheet, { backgroundColor: c.surface }]}>
              <Text variant="heading">{label}</Text>
              <DateTimePicker
                value={toPickerValue(draft)}
                mode="datetime"
                display="inline"
                minuteInterval={15}
                minimumDate={minimumDate ? toPickerValue(minimumDate) : undefined}
                maximumDate={maximumDate ? toPickerValue(maximumDate) : undefined}
                onChange={(_e, d) => d && setDraft(fromPickerValue(d))}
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
  box: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingHorizontal: space.lg, borderWidth: 1.5, borderRadius: radius.md },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { padding: space.xl, gap: space.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
});
