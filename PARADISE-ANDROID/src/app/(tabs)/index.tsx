import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useConfig, useHome, useNotifications } from '@/api/hooks';
import { requireSignIn } from '@/auth/flow';
import { useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { DateTimeField } from '@/components/DateTimeField';
import { ErrorState, Skeleton } from '@/components/Feedback';
import { ContactCard } from '@/components/ContactCard';
import { ParallaxCarousel } from '@/components/ParallaxCarousel';
import { Screen } from '@/components/Screen';
import { Card, Chip, SectionHeader } from '@/components/Surface';
import { Text, Wordmark } from '@/components/Text';
import { istParts } from '@/lib/format';
import { enter } from '@/lib/motion';
import { usePrefs } from '@/store/prefs';
import { defaultTrip, useSearch } from '@/store/search';
import { BeamBorder } from '@/components/BeamBorder';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

function greeting() {
  const h = istParts(new Date()).h;
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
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
    <Screen backdrop="shared" inTabs refreshing={home.isRefetching} onRefresh={() => void home.refetch()}>
      <Animated.View entering={enter(0)} style={styles.header}>
        <View style={{ gap: 4, flex: 1 }}>
          <Wordmark size={12} />
          <Text variant="title">{user?.name ? `${greeting()}, ${user.name.split(' ')[0]}` : `${greeting()}`}</Text>
        </View>
        {signedIn ? (
          <IconButton icon="notifications-outline" label="Notifications" onPress={() => router.push('/notifications')} badge={notes.data?.unreadCount} />
        ) : (
          <Button label="Sign in" size="sm" variant="secondary" fullWidth={false} onPress={() => requireSignIn()} />
        )}
      </Animated.View>

      <Animated.View entering={enter(1)}>
        <BeamBorder radius={radius.xl} innerStyle={{ backgroundColor: 'transparent' }}>
          <View style={[styles.search, { backgroundColor: c.surface, borderWidth: 0, shadowColor: c.shadow }]}>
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
        </BeamBorder>
      </Animated.View>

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
        <Animated.View entering={enter(2)}>
          <FlatList
            horizontal
            data={data.offers}
            keyExtractor={(o) => o.id}
            showsHorizontalScrollIndicator={false}
            style={{ marginHorizontal: -space.lg }}
            contentContainerStyle={{
              paddingHorizontal: space.lg,
              gap: space.md,
            }}
            renderItem={({ item }) => {
              const card = (
              <View style={[styles.offer, { shadowColor: c.accent }]}>
                <LinearGradient colors={[c.accent2, c.accent]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
                <Ionicons name="pricetag" size={96} color="rgba(26,18,6,0.07)" style={styles.offerMark} />
                <Ionicons name="pricetag" size={18} color={c.onAccent} />
                <Text variant="subheading" weight="extrabold" tone="onAccent">
                  {item.title}
                </Text>
                <Text variant="small" tone="onAccent" style={{ opacity: 0.85 }}>
                  {item.body}
                </Text>
              </View>
              );
              // The live offer gets the gold beam around it.
              return item.id === 'weekend-extension' ? (
                <BeamBorder radius={radius.lg} width={2} innerStyle={{ backgroundColor: 'transparent' }}>
                  {card}
                </BeamBorder>
              ) : (
                card
              );
            }}
          />
        </Animated.View>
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
        <Animated.View entering={enter(3)} style={{ gap: space.md }}>
          <SectionHeader title="Featured" action="See all" onAction={() => router.push('/explore')} />
          <ParallaxCarousel data={data.featured} width={290} />
        </Animated.View>
      ) : null}

      {data?.popular.length ? (
        <Animated.View entering={enter(4)} style={{ gap: space.md }}>
          <SectionHeader title="Popular right now" />
          <ParallaxCarousel data={data.popular} width={250} />
        </Animated.View>
      ) : null}

      {data?.recommended.length ? (
        <Animated.View entering={enter(5)} style={{ gap: space.md }}>
          <SectionHeader title={data.recommendedTitle} action="Explore" onAction={() => router.push('/explore')} />
          <ParallaxCarousel data={data.recommended} width={250} />
        </Animated.View>
      ) : null}

      {recentlyViewed.length ? (
        <Animated.View entering={enter(6)} style={{ gap: space.md }}>
          <SectionHeader title="Recently viewed" />
          <ParallaxCarousel data={recentlyViewed} width={230} />
        </Animated.View>
      ) : null}

      <Animated.View entering={enter(7)}>
        <Card onPress={() => router.push('/assistant')} accessibilityLabel="Need help choosing? Ask the assistant" style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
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
      </Animated.View>

      <Animated.View entering={enter(8)}>
        <ContactCard />
      </Animated.View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingTop: space.sm,
  },
  search: {
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.lg,
    overflow: 'hidden',
    shadowOpacity: 0.16,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 4,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  offer: {
    width: 270,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: 6,
    overflow: 'hidden',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  offerMark: {
    position: 'absolute',
    right: -14,
    bottom: -18,
    transform: [{ rotate: '-18deg' }],
  },
  assist: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
