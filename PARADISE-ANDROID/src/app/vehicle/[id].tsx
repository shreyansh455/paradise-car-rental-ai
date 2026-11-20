import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAvailability, useConfig, useQuote, useToggleWishlist, useVehicle, useWishlist } from '@/api/hooks';
import { requireSignIn } from '@/auth/flow';
import { useSession } from '@/auth/session';
import { AvailabilityCalendar } from '@/components/AvailabilityCalendar';
import { Button, IconButton } from '@/components/Button';
import { ErrorState, Skeleton } from '@/components/Feedback';
import { Card, Chip, Pill, SectionHeader } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime, istDateKey, istToDate, rupees } from '@/lib/format';
import { usePrefs } from '@/store/prefs';
import { useSearch } from '@/store/search';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { Quote } from '@shared/api-types';

export default function VehicleDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const vehicle = useVehicle(id);
  const availability = useAvailability(id, istDateKey(new Date()));
  const signedIn = useSession((s) => s.status === 'signedIn');
  const wishlist = useWishlist();
  const toggle = useToggleWishlist();
  const config = useConfig();
  const addRecent = usePrefs((s) => s.addRecentlyViewed);
  const cityCode = usePrefs((s) => s.cityCode);
  const { pickupAt, dropAt, setTrip } = useSearch();
  const quote = useQuote();
  const [q, setQ] = useState<Quote | null>(null);
  const [page, setPage] = useState(0);

  const v = vehicle.data;
  const saved = Boolean(wishlist.data?.some((w) => w.id === id));
  const city = cityCode ?? config.data?.cities[0]?.code;

  useEffect(() => {
    if (v) addRecent(v);
  }, [v, addRecent]);

  // Live price and availability for the trip the customer is looking at.
  useEffect(() => {
    if (!v || !pickupAt || !dropAt || !city) return;
    quote.mutate({ vehicleId: v.id, pickupCity: city, pickupAt: pickupAt.toISOString(), dropAt: dropAt.toISOString() }, { onSuccess: setQ, onError: () => setQ(null) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v?.id, pickupAt?.getTime(), dropAt?.getTime(), city]);

  const book = () => (signedIn ? router.push({ pathname: '/book/[vehicleId]', params: { vehicleId: id } }) : requireSignIn(`/book/${id}`));

  if (vehicle.error && !v) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top, justifyContent: 'center' }}>
        <ErrorState error={vehicle.error} onRetry={() => void vehicle.refetch()} />
        <Button label="Go back" variant="ghost" onPress={() => router.back()} />
      </View>
    );
  }

  const images = v?.images.length ? v.images : v?.imageUrl ? [{ url: v.imageUrl, alt: v.name }] : [];
  const specs = v
    ? [
        { icon: 'people-outline' as const, label: 'Seats', value: String(v.seats) },
        { icon: 'cog-outline' as const, label: 'Gearbox', value: v.transmission },
        { icon: 'water-outline' as const, label: 'Fuel', value: v.fuel },
        { icon: 'car-sport-outline' as const, label: 'Type', value: v.category },
      ]
    : [];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 + insets.bottom }} showsVerticalScrollIndicator={false}>
        <View style={{ height: 320, backgroundColor: c.surfaceSunken }}>
          {v ? (
            <FlatList
              horizontal
              pagingEnabled
              data={images}
              keyExtractor={(img, i) => `${img.url}-${i}`}
              onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
              showsHorizontalScrollIndicator={false}
              renderItem={({ item }) => <Image source={item.url} style={{ width, height: 320 }} contentFit="cover" transition={250} cachePolicy="memory-disk" accessibilityLabel={item.alt ?? v.name} />}
            />
          ) : (
            <Skeleton height={320} rounded={0} />
          )}
          <LinearGradient colors={['rgba(0,0,0,0.45)', 'transparent', 'transparent', c.bg]} locations={[0, 0.3, 0.7, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <View style={[styles.topBar, { top: insets.top + space.sm }]}>
            <IconButton icon="chevron-back" label="Go back" tone="glass" onPress={() => router.back()} />
            {v && signedIn ? <IconButton icon={saved ? 'heart' : 'heart-outline'} label={saved ? 'Remove from favourites' : 'Save to favourites'} tone="glass" onPress={() => toggle.mutate({ vehicle: v, saved })} /> : null}
          </View>
          {images.length > 1 ? (
            <View style={styles.dots}>
              {images.map((_, i) => (
                <View key={i} style={[styles.dot, { backgroundColor: i === page ? c.accent : 'rgba(255,255,255,0.5)', width: i === page ? 18 : 6 }]} />
              ))}
            </View>
          ) : null}
        </View>

        <View style={{ paddingHorizontal: space.lg, gap: space.xl, marginTop: -space.md }}>
          {v ? (
            <View style={{ gap: space.xs }}>
              <Text variant="label" tone="accent">
                {v.brand}
              </Text>
              <Text variant="hero">{v.name}</Text>
              <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.xs }}>
                {v.isFeatured ? <Pill label="Featured" tone="accent" icon="star" /> : null}
                <Pill label={`${v.unitCount} ${v.unitCount === 1 ? 'car' : 'cars'} in fleet`} />
              </View>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <Skeleton width={90} height={12} />
              <Skeleton width="80%" height={28} />
            </View>
          )}

          <View style={styles.specGrid}>
            {specs.map((s) => (
              <View key={s.label} style={[styles.spec, { backgroundColor: c.surface, borderColor: c.border }]}>
                <Ionicons name={s.icon} size={20} color={c.accentText} />
                <Text variant="bodyStrong">{s.value}</Text>
                <Text variant="caption" tone="tertiary">
                  {s.label}
                </Text>
              </View>
            ))}
          </View>

          {v?.features.length ? (
            <View style={{ gap: space.sm }}>
              <SectionHeader title="Highlights" />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {v.features.map((f) => (
                  <Chip key={f} label={f} icon="checkmark-circle-outline" />
                ))}
              </View>
            </View>
          ) : null}
          {v?.description ? <Text tone="secondary">{v.description}</Text> : null}

          {pickupAt && dropAt && v ? (
            <Card style={{ gap: space.sm, borderColor: q ? (q.available ? c.success : c.danger) : c.border }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text variant="label" tone="secondary">
                  Your trip
                </Text>
                {quote.isPending ? <Skeleton width={70} height={20} rounded={radius.pill} /> : q ? <Pill label={q.available ? 'Available' : 'Booked'} tone={q.available ? 'success' : 'danger'} /> : null}
              </View>
              <Text variant="small" weight="semibold">
                {dateTime(pickupAt)} → {dateTime(dropAt)}
              </Text>
              {q ? (
                <Text variant="small" tone="secondary">
                  {q.breakdown.rentalDays} {q.breakdown.rentalDays === 1 ? 'day' : 'days'} · <Text variant="small" weight="extrabold">{rupees(q.breakdown.totalPaise)}</Text> incl. GST + {rupees(q.breakdown.securityDepositPaise)} refundable deposit
                </Text>
              ) : quote.error ? (
                <Text variant="small" tone="danger">
                  {(quote.error as Error).message}
                </Text>
              ) : null}
              {q && !q.available ? (
                <Text variant="small" tone="secondary">
                  Pick other dates below, or see similar cars in Explore.
                </Text>
              ) : null}
            </Card>
          ) : null}

          <View style={{ gap: space.md }}>
            <SectionHeader title="Availability" />
            <Text variant="small" tone="secondary">
              Tap a free day to start your trip then.
            </Text>
            {availability.data ? (
              <AvailabilityCalendar
                days={availability.data}
                selected={pickupAt ? istDateKey(pickupAt) : null}
                onSelect={(date) => {
                  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
                  const start = istToDate(y, m - 1, d, 10, 0);
                  const min = Date.now() + (config.data?.minLeadMinutes ?? 120) * 60_000;
                  const pickup = start.getTime() < min ? new Date(Math.ceil(min / 900_000) * 900_000) : start;
                  setTrip(pickup, new Date(pickup.getTime() + 86_400_000));
                }}
              />
            ) : availability.error ? (
              <ErrorState error={availability.error} onRetry={() => void availability.refetch()} compact />
            ) : (
              <Skeleton height={260} rounded={radius.lg} />
            )}
          </View>

          <Card style={{ gap: space.sm }}>
            <Text variant="label" tone="secondary">
              Good to know
            </Text>
            {[
              ['card-outline', 'Upload your driving licence and Aadhaar in the app. Bring the original licence at pickup.'],
              ['shield-checkmark-outline', `Refundable security deposit of ${v ? rupees(v.securityDepositPaise) : '…'}, returned after the trip.`],
              ['time-outline', 'Our team reviews requests quickly. You pay only after approval.'],
            ].map(([icon, text]) => (
              <View key={text} style={{ flexDirection: 'row', gap: space.sm }}>
                <Ionicons name={icon as never} size={18} color={c.accentText} />
                <Text variant="small" tone="secondary" style={{ flex: 1 }}>
                  {text}
                </Text>
              </View>
            ))}
          </Card>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + space.md, backgroundColor: c.bg, borderColor: c.border }]}>
        <View style={{ flex: 1 }}>
          {v ? (
            <>
              <Text variant="price" tabular>
                {rupees(v.basePricePaise)}
                <Text variant="small" tone="tertiary">
                  {' '}
                  / day
                </Text>
              </Text>
              <Text variant="caption" tone="tertiary">
                Before GST and deposit
              </Text>
            </>
          ) : (
            <Skeleton width={110} height={24} />
          )}
        </View>
        <Button label="Book now" fullWidth={false} style={{ paddingHorizontal: space.xxxl }} disabled={!v || q?.available === false} onPress={book} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: { position: 'absolute', left: space.lg, right: space.lg, flexDirection: 'row', justifyContent: 'space-between' },
  dots: { position: 'absolute', bottom: space.xxl, alignSelf: 'center', flexDirection: 'row', gap: 5 },
  dot: { height: 6, borderRadius: 3 },
  specGrid: { flexDirection: 'row', gap: space.sm },
  spec: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
