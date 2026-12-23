import Ionicons from '@expo/vector-icons/Ionicons';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVehicles } from '@/api/hooks';
import { IconButton } from '@/components/Button';
import { EmptyState, ErrorState } from '@/components/Feedback';
import { Chip } from '@/components/Surface';
import { Text } from '@/components/Text';
import { VehicleCard, VehicleCardSkeleton } from '@/components/VehicleCard';
import { useTabBarSpace } from '@/components/FloatingTabBar';
import { dateTime } from '@/lib/format';
import { usePrefs } from '@/store/prefs';
import { activeFilterCount, useSearch } from '@/store/search';
import { useLayout } from '@/lib/layout';
import { PullToRefresh } from '@/components/PullToRefresh';
import { useTheme } from '@/theme/ThemeProvider';
import { font, radius, space } from '@/theme/tokens';
import type { VehicleSummary } from '@shared/api-types';

const CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Luxury'];
const ListGapLg = () => <View style={{ height: space.lg }} />;

export default function Explore() {
  const { columns } = useLayout();
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const { filters, setFilters, pickupAt, dropAt } = useSearch();
  const city = usePrefs((s) => s.cityCode);
  const [q, setQ] = useState(filters.q);

  // Debounce typing so the API is not called on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => setFilters({ q }), 350);
    return () => clearTimeout(t);
  }, [q, setFilters]);

  const query = useMemo(
    () => ({
      q: filters.q || undefined,
      category: filters.category,
      fuel: filters.fuel,
      transmission: filters.transmission,
      seatsMin: filters.seatsMin,
      priceMax: filters.priceMax,
      sort: filters.sort,
      city: city ?? undefined,
      pickupAt: pickupAt?.toISOString(),
      dropAt: dropAt?.toISOString(),
      onlyAvailable: Boolean(pickupAt && dropAt && filters.onlyAvailable),
    }),
    [filters, city, pickupAt, dropAt],
  );
  const list = useVehicles(query);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const count = activeFilterCount(filters);
  const keyExtractor = useCallback((v: VehicleSummary) => v.id, []);
  const renderItem = useCallback(
    ({ item }: { item: VehicleSummary }) => (
      <View style={columns > 1 ? { flex: 1, paddingHorizontal: space.sm / 2 } : undefined}>
        <VehicleCard v={item} />
      </View>
    ),
    [columns],
  );

  const header = (
    <View style={{ gap: space.md, paddingBottom: space.md }}>
      <View style={[styles.search, { backgroundColor: c.surface, borderColor: c.border }]}>
        <Ionicons name="search" size={18} color={c.textTertiary} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search Creta, Thar, Innova…"
          placeholderTextColor={c.textTertiary}
          style={{ flex: 1, color: c.text, fontFamily: font.medium, fontSize: 15 }}
          returnKeyType="search"
          accessibilityLabel="Search cars"
          autoCorrect={false}
        />
        {q ? <IconButton icon="close" label="Clear search" size={30} onPress={() => setQ('')} /> : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }} style={{ marginHorizontal: -space.lg }}>
        <View style={{ width: space.sm }} />
        <Chip label="All" selected={!filters.category} onPress={() => setFilters({ category: undefined })} />
        {CATEGORIES.map((cat) => (
          <Chip key={cat} label={cat} selected={filters.category === cat} onPress={() => setFilters({ category: filters.category === cat ? undefined : cat })} />
        ))}
        <View style={{ width: space.sm }} />
      </ScrollView>
      {pickupAt && dropAt ? (
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: filters.onlyAvailable }}
          onPress={() => setFilters({ onlyAvailable: !filters.onlyAvailable })}
          style={[styles.trip, { backgroundColor: filters.onlyAvailable ? c.accentSoft : c.surface, borderColor: filters.onlyAvailable ? c.accent : c.border }]}
        >
          <Ionicons name={filters.onlyAvailable ? 'checkbox' : 'square-outline'} size={20} color={filters.onlyAvailable ? c.accentText : c.textTertiary} />
          <View style={{ flex: 1 }}>
            <Text variant="small" weight="bold">
              Only cars free for my dates
            </Text>
            <Text variant="caption" tone="secondary">
              {dateTime(pickupAt)} → {dateTime(dropAt)}
            </Text>
          </View>
        </Pressable>
      ) : null}
      {!list.isLoading && !list.error ? (
        <Text variant="small" tone="secondary">
          {items.length}
          {list.hasNextPage ? '+' : ''} {items.length === 1 ? 'car' : 'cars'}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <View style={styles.titleRow}>
        <Text variant="title" accessibilityRole="header">
          Explore
        </Text>
        <View>
          <IconButton icon="options-outline" label={`Filters${count ? `, ${count} active` : ''}`} onPress={() => router.push('/filters')} />
          {count ? (
            <View style={[styles.count, { backgroundColor: c.accent }]}>
              <Text variant="caption" weight="bold" style={{ color: c.onAccent, fontSize: 10, lineHeight: 12 }}>
                {count}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      <PullToRefresh refreshing={list.isRefetching && !list.isFetchingNextPage} onRefresh={() => void list.refetch()}>
        {(pull) => (
          <FlashList
            key={`cols-${columns}`}
            numColumns={columns}
            data={items}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            ItemSeparatorComponent={ListGapLg}
            ListHeaderComponent={header}
            contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: tabSpace }}
            onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()}
            onEndReachedThreshold={0.6}
            keyboardDismissMode="on-drag"
            {...pull}
            ListEmptyComponent={
              list.isLoading ? (
                <View style={{ gap: space.lg }}>
                  <VehicleCardSkeleton />
                  <VehicleCardSkeleton />
                </View>
              ) : list.error ? (
                <ErrorState error={list.error} onRetry={() => void list.refetch()} />
              ) : (
                <EmptyState
                  icon="car-outline"
                  title="No cars match"
                  body={filters.onlyAvailable ? 'Nothing is free for those dates with these filters. Try other dates or fewer filters.' : 'Try a different search or fewer filters.'}
                  action="Clear filters"
                  onAction={() => {
                    setQ('');
                    useSearch.getState().resetFilters();
                    setFilters({ q: '', onlyAvailable: false });
                  }}
                />
              )
            }
            ListFooterComponent={list.isFetchingNextPage ? <ActivityIndicator color={c.accent} style={{ marginTop: space.lg }} /> : null}
          />
        )}
      </PullToRefresh>
    </View>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingVertical: space.sm },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, height: 50, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
  trip: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1 },
  count: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
