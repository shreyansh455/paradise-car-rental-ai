import { StyleSheet, View } from 'react-native';
import { plural, rupees } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import type { PriceBreakdown as Breakdown } from '@shared/api-types';
import { Card, Divider, KeyValue } from './Surface';
import { Text } from './Text';

/** Transparent price: base fare, every adjustment with its reason, GST, deposit and total. */
export function PriceBreakdown({ b, title = 'Price breakdown' }: { b: Breakdown; title?: string }) {
  const c = useTheme();
  const gstPct = b.gstRateBasisPoints / 100;
  return (
    <Card>
      <Text variant="label" tone="secondary" style={{ marginBottom: space.sm }}>
        {title}
      </Text>
      <KeyValue label={`${rupees(b.basePricePaise)} × ${plural(b.rentalDays, 'day')}`} value={rupees(b.baseSubtotalPaise)} />
      {b.factors.length > 0 && (
        <View style={[styles.factors, { backgroundColor: c.surfaceSunken }]}>
          {b.factors.map((f, i) => (
            <View key={`${f.code}-${i}`} style={styles.factor}>
              <View style={{ flex: 1 }}>
                <Text variant="small" weight="semibold">
                  {f.label}
                </Text>
                <Text variant="caption" tone="tertiary">
                  {f.scope}
                </Text>
              </View>
              {f.code === 'WEEKEND_EXTENSION' && (
                <Text variant="small" weight="bold" tone="success">
                  1 day free
                </Text>
              )}
              {f.percent !== 0 && (
                <Text variant="small" weight="bold" tone={f.percent < 0 ? 'success' : 'warning'} tabular>
                  {f.percent > 0 ? '+' : ''}
                  {f.percent}%
                </Text>
              )}
            </View>
          ))}
          <KeyValue label="Adjustments" value={`${b.adjustmentsPaise >= 0 ? '+' : '−'}${rupees(Math.abs(b.adjustmentsPaise))}`} tone={b.adjustmentsPaise < 0 ? 'success' : undefined} />
        </View>
      )}
      {b.coupon ? (
        <>
          <KeyValue label="Original rental" value={rupees(b.coupon.originalRentalPaise)} />
          <KeyValue label={`Coupon ${b.coupon.code}`} value={`−${rupees(b.coupon.discountPaise)}`} tone="success" />
        </>
      ) : null}
      <KeyValue label={b.coupon ? 'Discounted rental' : 'Rental'} value={rupees(b.rentalPaise)} />
      <KeyValue label={`GST ${gstPct % 1 ? gstPct.toFixed(2) : gstPct}%`} value={rupees(b.gstPaise)} />
      <KeyValue label="Refundable security deposit" value={rupees(b.securityDepositPaise)} />
      <View style={{ marginVertical: space.sm }}>
        <Divider />
      </View>
      <KeyValue label="Total payable" value={rupees(b.payablePaise)} strong />
      <Text variant="caption" tone="tertiary" style={{ marginTop: space.xs }}>
        The deposit is refunded after you return the car. {b.demandModel.active ? '' : 'Prices follow our published rules.'}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  factors: { borderRadius: 10, paddingHorizontal: space.md, paddingVertical: space.sm, marginVertical: space.xs, gap: 6 },
  factor: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
