import { router } from 'expo-router';
import { useWishlist } from '@/api/hooks';
import { EmptyState, ErrorState } from '@/components/Feedback';
import { Screen } from '@/components/Screen';
import { VehicleCard, VehicleCardSkeleton } from '@/components/VehicleCard';

export default function Favourites() {
  const q = useWishlist();
  return (
    <Screen back title="Favourites" refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isLoading ? <VehicleCardSkeleton /> : null}
      {q.error && !q.data ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
      {q.data && !q.data.length ? <EmptyState icon="heart-outline" title="No favourites yet" body="Tap the heart on any car to keep it here." action="Explore cars" onAction={() => router.push('/explore')} /> : null}
      {q.data?.map((v) => <VehicleCard key={v.id} v={v} />)}
    </Screen>
  );
}
