import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { Text, type AppTextProps } from './Text';

/**
 * A number that counts up to its value (ease-out, ~0.7 s) when it first appears or changes, the way premium
 * dashboards reveal totals. Screen readers and "remove animations" get the final value straight away.
 */
export function CountUp({ value, format, duration = 700, ...text }: { value: number; format: (n: number) => string; duration?: number } & Omit<AppTextProps, 'children'>) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    let raf = 0;
    let cancelled = false;
    const start = from.current;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled) return;
      if (reduce || start === value) {
        setShown(value);
        from.current = value;
        return;
      }
      const t0 = Date.now();
      const step = () => {
        const p = Math.min(1, (Date.now() - t0) / duration);
        const eased = 1 - Math.pow(1 - p, 3);
        setShown(Math.round(start + (value - start) * eased));
        if (p < 1) raf = requestAnimationFrame(step);
        else from.current = value;
      };
      raf = requestAnimationFrame(step);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [value, duration]);
  return (
    <Text {...text} accessibilityLabel={format(value)}>
      {format(shown)}
    </Text>
  );
}
