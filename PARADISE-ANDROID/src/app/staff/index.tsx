import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { useStaffBookings } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { BookingCard, BookingCardSkeleton } from '@/components/BookingCard';
import { Button } from '@/components/Button';
import { EmptyState, ErrorState } from '@/components/Feedback';
import { Screen } from '@/components/Screen';
import { Chip } from '@/components/Surface';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';

const FILTERS = [
  { key: 'IN_REVIEW', label: 'To review' },
  { key: 'APPROVED', label: 'Awaiting payment' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'ON_RENT', label: 'On trip' },
  { key: undefined, label: 'All' },
] as const;

export default function StaffQueue() {
  const c = useTheme();
  const role = useSession((s) => s.user?.role);
  const [status, setStatus] = useState<string | undefined>('IN_REVIEW');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);
  const list = useStaffBookings(status, q || undefined);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  if (role !== 'ADMIN' && role !== 'STAFF') {
    return (
      <Screen back title="Staff console">
        <EmptyState icon="lock-closed-outline" title="Staff only" body="This area is for Paradise team members." />
      </Screen>
    );
  }

  return (
    <Screen back title="Staff console" scroll={false} right={<Button label="Walk-in" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/staff/new')} />}>
      <View style={{ paddingHorizontal: space.lg, gap: space.md, paddingBottom: space.md }}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Search reference, name or phone"
          placeholderTextColor={c.textTertiary}
          style={{ height: 46, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, color: c.text, paddingHorizontal: space.md, fontFamily: font.medium }}
          accessibilityLabel="Search bookings"
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {FILTERS.map((f) => (
            <Chip key={f.label} label={f.label} selected={status === f.key} onPress={() => setStatus(f.key)} />
          ))}
        </ScrollView>
      </View>
      <FlashList
        data={items}
        keyExtractor={(b) => b.id}
        renderItem={({ item }) => <BookingCard b={item} href={`/staff/booking/${item.id}`} />}
        ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
        contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xxl }}
        onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()}
        refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} tintColor={c.accent} colors={[c.accent]} />}
        ListEmptyComponent={
          list.isLoading ? (
            <BookingCardSkeleton />
          ) : list.error ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <EmptyState icon="checkmark-done-outline" title={status === 'IN_REVIEW' ? 'Nothing to review' : 'No bookings here'} body={status === 'IN_REVIEW' ? 'New requests appear here and you get a notification.' : undefined} />
          )
        }
      />
    </Screen>
  );
}
