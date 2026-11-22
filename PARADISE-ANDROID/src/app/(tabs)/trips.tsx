import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBookings } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { BookingCard, BookingCardSkeleton } from '@/components/BookingCard';
import { EmptyState, ErrorState } from '@/components/Feedback';
import { SignInPrompt } from '@/components/SignInPrompt';
import { Text } from '@/components/Text';
import { useTabBarSpace } from '@/components/FloatingTabBar';
import { SegmentedControl } from '@/components/SegmentedControl';
import { useLayout } from '@/lib/layout';
import { PullToRefresh } from '@/components/PullToRefresh';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import type { BookingScope } from '@shared/api-types';

const TABS: { key: BookingScope; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
];

export default function Trips() {
  const { columns } = useLayout();
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const signedIn = useSession((s) => s.status === 'signedIn');
  const [scope, setScope] = useState<BookingScope>('upcoming');
  const q = useBookings(scope);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <View style={{ paddingHorizontal: space.lg, paddingVertical: space.sm, gap: space.md }}>
        <Text variant="title" accessibilityRole="header">
          Trips
        </Text>
        <SegmentedControl options={TABS} value={scope} onChange={setScope} />
      </View>
      {!signedIn ? (
        <SignInPrompt icon="calendar-outline" title="Your trips live here" body="Sign in to book a car and follow every step, from approval to drop-off." />
      ) : (
        <PullToRefresh refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
          {(pull) => (
            <FlashList
              key={`cols-${columns}`}
              numColumns={columns}
              data={items}
              keyExtractor={(b) => b.id}
              renderItem={({ item }) => (
                <View style={columns > 1 ? { flex: 1, paddingHorizontal: space.sm / 2 } : undefined}>
                  <BookingCard b={item} />
                </View>
              )}
              ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
              contentContainerStyle={{ padding: space.lg, paddingBottom: tabSpace }}
              onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
              {...pull}
              ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={c.accent} /> : null}
              ListEmptyComponent={
                q.isLoading ? (
                  <View style={{ gap: space.md }}>
                    <BookingCardSkeleton />
                    <BookingCardSkeleton />
                  </View>
                ) : q.error ? (
                  <ErrorState error={q.error} onRetry={() => void q.refetch()} />
                ) : (
                  <EmptyState
                    icon={scope === 'upcoming' ? 'car-sport-outline' : scope === 'past' ? 'flag-outline' : 'close-circle-outline'}
                    title={scope === 'upcoming' ? 'No upcoming trips' : scope === 'past' ? 'No past trips yet' : 'Nothing cancelled'}
                    body={scope === 'upcoming' ? 'Find a car for your next drive.' : undefined}
                    action={scope === 'upcoming' ? 'Explore cars' : undefined}
                    onAction={scope === 'upcoming' ? () => router.push('/explore') : undefined}
                  />
                )
              }
            />
          )}
        </PullToRefresh>
      )}
    </View>
  );
}

