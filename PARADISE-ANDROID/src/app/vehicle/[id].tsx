import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Extrapolation, interpolate, interpolateColor, SlideInDown, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { interact } from '@/lib/feedback';
import { useAvailability, useConfig, useQuote, useToggleWishlist, useVehicle, useWishlist } from '@/api/hooks';
import { requireSignIn } from '@/auth/flow';
import { useSession } from '@/auth/session';
import { AvailabilityCalendar } from '@/components/AvailabilityCalendar';
import { Button, IconButton } from '@/components/Button';
import { ErrorState, Skeleton } from '@/components/Feedback';
import { Glass, GlassTarget } from '@/components/Glass';
import { Card, Chip, Pill, SectionHeader } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime, istDateKey, istToDate, rupees } from '@/lib/format';
import { enter, spring } from '@/lib/motion';
import { usePrefs } from '@/store/prefs';
import { useSearch } from '@/store/search';
import { MAX_CONTENT } from '@/lib/layout';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { Quote } from '@shared/api-types';

const HERO = 340;

/** Gallery dot that stretches and turns amber as its photo slides into view. */
function Dot({ i, x, width, accent }: { i: number; x: SharedValue<number>; width: number; accent: string }) {
  const style = useAnimatedStyle(() => {
    const d = Math.abs(x.value / width - i);
    return {
      width: interpolate(d, [0, 1], [20, 6], Extrapolation.CLAMP),
      backgroundColor: interpolateColor(Math.min(d, 1), [0, 1], [accent, 'rgba(255,255,255,0.55)']),
    };
  });
  return <Animated.View style={[styles.dot, style]} />;
}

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
  const target = useRef<ComponentRef<typeof View>>(null);
  const scrollY = useSharedValue(0);
  const galleryX = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  const onGallery = useAnimatedScrollHandler((e) => {
    galleryX.value = e.contentOffset.x;
  });
  // Photo moves at half speed while the page scrolls (parallax); pulling down stretches it.
  const heroStyle = useAnimatedStyle(() => {
    const y = scrollY.value;
    return {
      transform: [{ translateY: y < 0 ? y / 2 : y * 0.45 }, { scale: y < 0 ? 1 + -y / HERO : 1 }],
    };
  });
  // A solid title bar fades in once the photo has scrolled away.
  const barStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [HERO - 160, HERO - 70], [0, 1], Extrapolation.CLAMP),
  }));
  const barTitle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: interpolate(scrollY.value, [HERO - 160, HERO - 70], [10, 0], Extrapolation.CLAMP),
      },
    ],
  }));

  const v = vehicle.data;
  const saved = Boolean(wishlist.data?.some((w) => w.id === id));
  const city = cityCode ?? config.data?.cities[0]?.code;

  useEffect(() => {
    if (v) addRecent(v);
  }, [v, addRecent]);

  // Live price and availability for the trip the customer is looking at.
  useEffect(() => {
    if (!v || !pickupAt || !dropAt || !city) return;
    quote.mutate(
      {
        vehicleId: v.id,
        pickupCity: city,
        pickupAt: pickupAt.toISOString(),
        dropAt: dropAt.toISOString(),
      },
      { onSuccess: setQ, onError: () => setQ(null) },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v?.id, pickupAt?.getTime(), dropAt?.getTime(), city]);

  const book = () =>
    signedIn
      ? router.push({
          pathname: '/book/[vehicleId]',
          params: { vehicleId: id },
        })
      : requireSignIn(`/book/${id}`);

  if (vehicle.error && !v) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: c.bg,
          paddingTop: insets.top,
          justifyContent: 'center',
        }}
      >
        <ErrorState error={vehicle.error} onRetry={() => void vehicle.refetch()} />
        <Button label="Go back" variant="ghost" onPress={() => router.back()} />
      </View>
    );
  }

  const images = v?.images.length ? v.images : v?.imageUrl ? [{ url: v.imageUrl, alt: v.name }] : [];
  const specs = v
    ? [
        {
          icon: 'people-outline' as const,
          label: 'Seats',
          value: String(v.seats),
        },
        {
          icon: 'cog-outline' as const,
          label: 'Gearbox',
          value: v.transmission,
        },
        { icon: 'water-outline' as const, label: 'Fuel', value: v.fuel },
        {
          icon: 'car-sport-outline' as const,
          label: 'Type',
          value: v.category,
        },
      ]
    : [];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <GlassTarget targetRef={target}>
        <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: 130 + insets.bottom }} showsVerticalScrollIndicator={false}>
          <Animated.View style={[{ height: HERO, backgroundColor: c.surfaceSunken }, heroStyle]}>
            {v ? (
              <Animated.FlatList
                horizontal
                pagingEnabled
                data={images}
                keyExtractor={(img, i) => `${img.url}-${i}`}
                onScroll={onGallery}
                scrollEventThrottle={16}
                showsHorizontalScrollIndicator={false}
                renderItem={({ item }) => (
                  <Image source={item.url} style={{ width, height: HERO }} contentFit="cover" transition={300} cachePolicy="memory-disk" accessibilityLabel={item.alt ?? v.name} />
                )}
              />
            ) : (
              <Skeleton height={HERO} rounded={0} />
            )}
            <LinearGradient colors={['rgba(0,0,0,0.5)', 'transparent', 'transparent', c.bg]} locations={[0, 0.3, 0.68, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
            {images.length > 1 ? (
              <View style={styles.dots} pointerEvents="none">
                {images.map((_, i) => (
                  <Dot key={i} i={i} x={galleryX} width={width} accent={c.accent} />
                ))}
              </View>
            ) : null}
          </Animated.View>

          <View
            style={{
              paddingHorizontal: space.lg,
              gap: space.xl,
              marginTop: -space.xl,
              backgroundColor: 'transparent',
              width: '100%',
              maxWidth: MAX_CONTENT,
              alignSelf: 'center',
            }}
          >
            {v ? (
              <Animated.View entering={enter(0)} style={{ gap: space.xs }}>
                <Text variant="label" tone="accent">
                  {v.brand}
                </Text>
                <Text variant="hero">{v.name}</Text>
                <View
                  style={{
                    flexDirection: 'row',
                    gap: space.sm,
                    marginTop: space.xs,
                  }}
                >
                  {v.isFeatured ? <Pill label="Featured" tone="accent" icon="star" /> : null}
                  <Pill label={`${v.unitCount} ${v.unitCount === 1 ? 'car' : 'cars'} in fleet`} />
                </View>
              </Animated.View>
            ) : (
              <View style={{ gap: 8 }}>
                <Skeleton width={90} height={12} />
                <Skeleton width="80%" height={28} />
              </View>
            )}

            <View style={styles.specGrid}>
              {specs.map((s, i) => (
                <Animated.View entering={enter(i + 1)} key={s.label} style={[styles.spec, { backgroundColor: c.surface, borderColor: c.border }]}>
                  <Ionicons name={s.icon} size={20} color={c.accentText} />
                  <Text variant="bodyStrong">{s.value}</Text>
                  <Text variant="caption" tone="tertiary">
                    {s.label}
                  </Text>
                </Animated.View>
              ))}
            </View>

            {v?.features.length ? (
              <View style={{ gap: space.sm }}>
                <SectionHeader title="Highlights" />
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: space.sm,
                  }}
                >
                  {v.features.map((f) => (
                    <Chip key={f} label={f} icon="checkmark-circle-outline" />
                  ))}
                </View>
              </View>
            ) : null}
            {v?.description ? <Text tone="secondary">{v.description}</Text> : null}

            {pickupAt && dropAt && v ? (
              <Card
                style={{
                  gap: space.sm,
                  borderColor: q ? (q.available ? c.success : c.danger) : c.border,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <Text variant="label" tone="secondary">
                    Your trip
                  </Text>
                  {quote.isPending ? (
                    <Skeleton width={70} height={20} rounded={radius.pill} />
                  ) : q ? (
                    <Pill label={q.available ? 'Available' : 'Booked'} tone={q.available ? 'success' : 'danger'} />
                  ) : null}
                </View>
                <Text variant="small" weight="semibold">
                  {dateTime(pickupAt)} → {dateTime(dropAt)}
                </Text>
                {q ? (
                  <Text variant="small" tone="secondary">
                    {q.breakdown.rentalDays} {q.breakdown.rentalDays === 1 ? 'day' : 'days'} ·{' '}
                    <Text variant="small" weight="extrabold">
                      {rupees(q.breakdown.totalPaise)}
                    </Text>{' '}
                    incl. GST + {rupees(q.breakdown.securityDepositPaise)} refundable deposit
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
        </Animated.ScrollView>
      </GlassTarget>

      <Animated.View pointerEvents="none" style={[styles.bar, { height: insets.top + 60 }, barStyle]}>
        <Glass target={target} radius={0} intensity={80} style={StyleSheet.absoluteFill} />
        <Animated.View
          style={[
            {
              paddingTop: insets.top,
              height: insets.top + 60,
              justifyContent: 'center',
              alignItems: 'center',
              paddingHorizontal: 72,
            },
            barTitle,
          ]}
        >
          <Text variant="subheading" weight="bold" numberOfLines={1}>
            {v?.name ?? ''}
          </Text>
        </Animated.View>
      </Animated.View>
      <View style={[styles.topBar, { top: insets.top + space.sm }]} pointerEvents="box-none">
        <Glass target={target} radius={21} intensity={50} clear>
          <IconButton icon="chevron-back" label="Go back" tone="clear" onPress={() => router.back()} />
        </Glass>
        {v && signedIn ? (
          <Glass target={target} radius={21} intensity={50} clear>
            <IconButton icon={saved ? 'heart' : 'heart-outline'} label={saved ? 'Remove from favourites' : 'Save to favourites'} tone="clear" onPress={() => (interact(saved ? 'wishlistRemove' : 'wishlistAdd'), toggle.mutate({ vehicle: v, saved }))} />
          </Glass>
        ) : null}
      </View>

      <LinearGradient pointerEvents="none" colors={[c.bg + '00', c.bg + 'E6', c.bg]} locations={[0, 0.55, 1]} style={[styles.bottomFade, { height: insets.bottom + 110 }]} />
      <Animated.View
        entering={SlideInDown.springify().damping(spring.gentle.damping).stiffness(spring.gentle.stiffness).delay(150)}
        style={[styles.footerWrap, { bottom: insets.bottom + space.md, shadowColor: c.shadow }]}
      >
        <Glass target={target} radius={radius.xxl} intensity={70}>
          <View style={styles.footer}>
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
            <Button label="Book now" fullWidth={false} style={{ paddingHorizontal: space.xxl }} disabled={!v || q?.available === false} onPress={book} />
          </View>
        </Glass>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  bar: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottomFade: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  dots: {
    position: 'absolute',
    bottom: space.xxxl + space.sm,
    alignSelf: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  dot: { height: 6, borderRadius: 3 },
  specGrid: { flexDirection: 'row', gap: space.sm },
  spec: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  footerWrap: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    borderRadius: radius.xxl,
    shadowOpacity: 0.3,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    paddingLeft: space.xl,
    paddingRight: space.sm,
    paddingVertical: space.sm,
  },
});
