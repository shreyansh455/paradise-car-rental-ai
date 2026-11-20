import { router } from 'expo-router';
import { View } from 'react-native';
import { usePayments } from '@/api/hooks';
import { EmptyState, ErrorState, Skeleton } from '@/components/Feedback';
import { Screen } from '@/components/Screen';
import { Card, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime, rupees } from '@/lib/format';
import { radius, space } from '@/theme/tokens';

export default function Payments() {
  const q = usePayments();
  const items = q.data?.items ?? [];
  return (
    <Screen back title="Payments and receipts" refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isLoading ? [1, 2, 3].map((i) => <Skeleton key={i} height={84} rounded={radius.lg} />) : null}
      {q.error && !q.data ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
      {!q.isLoading && !q.error && !items.length ? <EmptyState icon="wallet-outline" title="No payments yet" body="Payments appear here once a booking is approved and paid." /> : null}
      {items.map((p) => (
        <Card key={p.id} onPress={() => router.push({ pathname: '/booking/[id]', params: { id: p.bookingId } })} accessibilityLabel={`Payment of ${rupees(p.amountPaise)} for ${p.bookingReference}`}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong">{p.bookingReference}</Text>
              <Text variant="small" tone="secondary">
                {dateTime(p.capturedAt ?? p.createdAt)}
                {p.method ? ` · ${p.method.toUpperCase()}` : ''}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <Text variant="subheading" weight="extrabold" tabular>
                {rupees(p.amountPaise)}
              </Text>
              <Pill label={p.status === 'CAPTURED' ? 'Paid' : p.status === 'FAILED' ? 'Failed' : 'Pending'} tone={p.status === 'CAPTURED' ? 'success' : p.status === 'FAILED' ? 'danger' : 'info'} />
            </View>
          </View>
        </Card>
      ))}
      {items.length ? (
        <Text variant="caption" tone="tertiary" align="center">
          Open a booking to download its receipt.
        </Text>
      ) : null}
    </Screen>
  );
}
