import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useConfig, useHome, useNotifications } from '@/api/hooks';
import { requireSignIn } from '@/auth/flow';
import { useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { DateTimeField } from '@/components/DateTimeField';
import { ErrorState, Skeleton } from '@/components/Feedback';
import { Screen } from '@/components/Screen';
import { Card, Chip, SectionHeader } from '@/components/Surface';
import { Text, Wordmark } from '@/components/Text';
import { VehicleTile } from '@/components/VehicleCard';
import { istParts } from '@/lib/format';
import { usePrefs } from '@/store/prefs';
import { defaultTrip, useSearch } from '@/store/search';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { VehicleSummary } from '@shared/api-types';

function greeting() {
  const h = istParts(new Date()).h;
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function Carousel({ data, width }: { data: VehicleSummary[]; width: number }) {
  return (
    <FlatList
      horizontal
      data={data}
      keyExtractor={(v) => v.id}
      renderItem={({ item }) => <VehicleTile v={item} width={width} />}
      ItemSeparatorComponent={() => <View style={{ width: space.md }} />}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: space.lg }}
      style={{ marginHorizontal: -space.lg }}
    />
  );
}

export default function Home() {
  const c = useTheme();
  const home = useHome();
  const config = useConfig();
  const user = useSession((s) => s.user);
  const signedIn = useSession((s) => s.status === 'signedIn');
  const notes = useNotifications();
  const { cityCode, setCity, recentlyViewed } = usePrefs();
  const { pickupAt, dropAt, setTrip, setFilters } = useSearch();

  useEffect(() => {
    if (!pickupAt) {
      const t = defaultTrip();
      setTrip(t.pickupAt, t.dropAt);
    }
  }, [pickupAt, setTrip]);

  const cities = config.data?.cities ?? [];
  const city = cityCode ?? cities[0]?.code ?? null;
  const [mountedAt] = useState(() => Date.now());
  const minPickup = new Date(mountedAt + (config.data?.minLeadMinutes ?? 120) * 60_000);

  const search = () => {
    setFilters({ onlyAvailable: true });
    router.push('/explore');
  };

  const data = home.data;
  return (
    <Screen inTabs refreshing={home.isRefetching} onRefresh={() => void home.refetch()}>
      <View style={styles.header}>
        <View style={{ gap: 4, flex: 1 }}>
          <Wordmark size={12} />
          <Text variant="title">{user?.name ? `${greeting()}, ${user.name.split(' ')[0]}` : `${greeting()}`}</Text>
        </View>
        {signedIn ? (
          <IconButton icon="notifications-outline" label="Notifications" onPress={() => router.push('/notifications')} badge={notes.data?.unreadCount} />
        ) : (
          <Button label="Sign in" size="sm" variant="secondary" fullWidth={false} onPress={() => requireSignIn()} />
        )}
      </View>

      <View style={[styles.search, { backgroundColor: c.surface, borderColor: c.border }]}>
        <LinearGradient colors={[c.accentSoft, 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        <Text variant="heading">Where are you driving from?</Text>
        <View style={styles.chips}>
          {cities.map((ct) => (
            <Chip key={ct.code} label={ct.name} icon="location-outline" selected={city === ct.code} onPress={() => setCity(ct.code)} />
          ))}
          {!cities.length && config.isLoading ? <Skeleton width={220} height={36} rounded={radius.pill} /> : null}
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <DateTimeField
            label="Pickup"
            value={pickupAt}
            minimumDate={minPickup}
            onChange={(d) => {
              const keep = dropAt && dropAt.getTime() > d.getTime() + 4 * 3_600_000 ? dropAt : new Date(d.getTime() + 86_400_000);
              setTrip(d, keep);
            }}
          />
          <DateTimeField label="Drop-off" value={dropAt} minimumDate={pickupAt ? new Date(pickupAt.getTime() + 4 * 3_600_000) : minPickup} onChange={(d) => setTrip(pickupAt, d)} />
        </View>
        <Button label="Find available cars" icon="search" onPress={search} />
      </View>

      {home.error && !data ? <ErrorState error={home.error} onRetry={() => void home.refetch()} /> : null}

      {data?.announcements.map((a) => (
        <Card key={a.id} style={{ borderColor: c.accent }}>
          <Text variant="bodyStrong">{a.title}</Text>
          <Text variant="small" tone="secondary">
            {a.body}
          </Text>
        </Card>
      ))}

      {data?.offers.length ? (
        <FlatList
          horizontal
          data={data.offers}
          keyExtractor={(o) => o.id}
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -space.lg }}
          contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md }}
          renderItem={({ item }) => (
            <View style={[styles.offer, { backgroundColor: c.accent }]}>
              <Ionicons name="pricetag" size={18} color={c.onAccent} />
              <Text variant="subheading" weight="extrabold" tone="onAccent">
                {item.title}
              </Text>
              <Text variant="small" tone="onAccent" style={{ opacity: 0.85 }}>
                {item.body}
              </Text>
            </View>
          )}
        />
      ) : null}

      {home.isLoading ? (
        <View style={{ gap: space.md }}>
          <Skeleton width={160} height={20} />
          <View style={{ flexDirection: 'row', gap: space.md }}>
            <Skeleton width={280} height={210} rounded={radius.lg} />
            <Skeleton width={120} height={210} rounded={radius.lg} />
          </View>
        </View>
      ) : null}

      {data?.featured.length ? (
        <View style={{ gap: space.md }}>
          <SectionHeader title="Featured" action="See all" onAction={() => router.push('/explore')} />
          <Carousel data={data.featured} width={290} />
        </View>
      ) : null}

      {data?.popular.length ? (
        <View style={{ gap: space.md }}>
          <SectionHeader title="Popular right now" />
          <Carousel data={data.popular} width={240} />
        </View>
      ) : null}

      {data?.recommended.length ? (
        <View style={{ gap: space.md }}>
          <SectionHeader title={data.recommendedTitle} action="Explore" onAction={() => router.push('/explore')} />
          <Carousel data={data.recommended} width={240} />
        </View>
      ) : null}

      {recentlyViewed.length ? (
        <View style={{ gap: space.md }}>
          <SectionHeader title="Recently viewed" />
          <Carousel data={recentlyViewed} width={220} />
        </View>
      ) : null}

      <Pressable accessibilityRole="button" onPress={() => router.push('/assistant')}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={[styles.assist, { backgroundColor: c.accentSoft }]}>
            <Ionicons name="sparkles" size={20} color={c.accentText} />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">Need help choosing?</Text>
            <Text variant="small" tone="secondary">
              Ask the assistant in English, Hindi or Hinglish.
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={c.textTertiary} />
        </Card>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingTop: space.sm },
  search: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.lg, overflow: 'hidden' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  offer: { width: 260, borderRadius: radius.lg, padding: space.lg, gap: 6 },
  assist: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
