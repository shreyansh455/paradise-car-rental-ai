import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, TextInput, View } from 'react-native';
import { useStaffBookings } from '@/api/hooks';
import { BookingCard, BookingCardSkeleton } from '@/components/BookingCard';
import { Button } from '@/components/Button';
import { ConnectionPill } from '@/components/ConnectionPill';
import { EmptyState, ErrorState } from '@/components/Feedback';
import { useTabBarSpace } from '@/components/FloatingTabBar';
import { Screen } from '@/components/Screen';
import { SwipeRow } from '@/components/SwipeRow';
import { Chip } from '@/components/Surface';
import { useLayout } from '@/lib/layout';
import { PullToRefresh } from '@/components/PullToRefresh';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';
import type { StaffBooking } from '@shared/api-types';

const ListGapMd = () => <View style={{ height: space.md }} />;

const FILTERS = [
  { key: 'IN_REVIEW', label: 'To review' },
  { key: 'APPROVED', label: 'Awaiting payment' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'ON_RENT', label: 'On trip' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'EXPIRED', label: 'Expired' },
  { key: undefined, label: 'All' },
] as const;

const CITIES = [
  { key: undefined, label: 'All branches' },
  { key: 'BHILAI', label: 'Bhilai' },
  { key: 'DURG', label: 'Durg' },
  { key: 'RAJNANDGAON', label: 'Rajnandgaon' },
] as const;

export default function AdminBookings() {
  const c = useTheme();
  const tabSpace = useTabBarSpace();
  const { columns } = useLayout();
  const [status, setStatus] = useState<string | undefined>('IN_REVIEW');
  const [city, setCity] = useState<string | undefined>(undefined);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);
  const list = useStaffBookings(status, q || undefined, city);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const keyExtractor = useCallback((b: StaffBooking) => b.id, []);
  const renderItem = useCallback(
    ({ item }: { item: StaffBooking }) => (
      <View style={columns > 1 ? { flex: 1, paddingHorizontal: space.sm / 2 } : undefined}>
        <SwipeRow
          actions={[
            { label: 'Call', icon: 'call', onPress: () => void Linking.openURL(`tel:${item.customer.phone}`) },
            { label: 'Open', icon: 'open-outline', tone: 'neutral', onPress: () => router.push({ pathname: '/staff/booking/[id]', params: { id: item.id } }) },
          ]}
        >
          <BookingCard b={item} href={`/staff/booking/${item.id}`} />
        </SwipeRow>
      </View>
    ),
    [columns],
  );

  return (
    <Screen
      backdrop="shared"
      title="Bookings"
      scroll={false}
      right={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          <ConnectionPill />
          <Button label="Walk-in" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/staff/new')} />
        </View>
      }
    >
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
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {CITIES.map((ct) => (
            <Chip key={ct.label} label={ct.label} selected={city === ct.key} onPress={() => setCity(ct.key)} />
          ))}
        </ScrollView>
      </View>
      <PullToRefresh refreshing={list.isRefetching} onRefresh={() => void list.refetch()} transparent>
        {(pull) => (
          <FlashList
            key={`cols-${columns}`}
            numColumns={columns}
            data={items}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            ItemSeparatorComponent={ListGapMd}
            contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: tabSpace }}
            onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()}
            {...pull}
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
        )}
      </PullToRefresh>
    </Screen>
  );
}
