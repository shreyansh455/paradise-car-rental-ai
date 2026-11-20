import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBookings } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { BookingCard, BookingCardSkeleton } from '@/components/BookingCard';
import { EmptyState, ErrorState } from '@/components/Feedback';
import { SignInPrompt } from '@/components/SignInPrompt';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { BookingScope } from '@shared/api-types';

const TABS: { key: BookingScope; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
];

export default function Trips() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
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
        <View style={[styles.segment, { backgroundColor: c.surfaceSunken }]} accessibilityRole="tablist">
          {TABS.map((t) => (
            <Pressable
              key={t.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: scope === t.key }}
              onPress={() => {
                haptic.tap();
                setScope(t.key);
              }}
              style={[styles.segItem, scope === t.key && { backgroundColor: c.surface }]}
            >
              <Text variant="small" weight={scope === t.key ? 'bold' : 'medium'} tone={scope === t.key ? 'primary' : 'secondary'}>
                {t.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      {!signedIn ? (
        <SignInPrompt icon="calendar-outline" title="Your trips live here" body="Sign in to book a car and follow every step, from approval to drop-off." />
      ) : (
        <FlashList
          data={items}
          keyExtractor={(b) => b.id}
          renderItem={({ item }) => <BookingCard b={item} />}
          ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
          contentContainerStyle={{ padding: space.lg }}
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={c.accent} colors={[c.accent]} />}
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
    </View>
  );
}

const styles = StyleSheet.create({
  segment: { flexDirection: 'row', padding: 4, borderRadius: radius.md },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: radius.sm },
});
