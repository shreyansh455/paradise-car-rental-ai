import Ionicons from '@expo/vector-icons/Ionicons';
import { View } from 'react-native';
import { useDocuments } from '@/api/hooks';
import { DocumentTile } from '@/components/DocumentTile';
import { ErrorState, Skeleton } from '@/components/Feedback';
import { Screen } from '@/components/Screen';
import { Card } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

export default function Documents() {
  const c = useTheme();
  const q = useDocuments();
  return (
    <Screen back title="Documents" refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Text tone="secondary">Upload once and reuse for every booking. Our team verifies them when approving your first request.</Text>
      {q.error && !q.data ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? [1, 2, 3, 4].map((i) => <Skeleton key={i} height={76} rounded={radius.lg} />) : null}
      {q.data?.requirements.required.map((t) => (
        <DocumentTile key={t} type={t} doc={q.data.documents.find((d) => d.type === t)} />
      ))}
      <Card style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
          <Ionicons name="lock-closed" size={16} color={c.accentText} />
          <Text variant="bodyStrong">How we protect your documents</Text>
        </View>
        <Text variant="small" tone="secondary">
          Photos are encrypted before they are stored and are visible only to verification staff. Every view is logged. Location data is removed from photos on your phone before upload. For Aadhaar, you may hide the first 8 digits.
        </Text>
      </Card>
    </Screen>
  );
}
