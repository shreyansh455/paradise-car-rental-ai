import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { ApiError, errorMessage } from '@/api/client';
import { useConfig, useCreateManualBooking, useTripQuote, useUploadBookingDocument, useVehicles, type PickedFile } from '@/api/hooks';
import { Button, type IconName } from '@/components/Button';
import { DateTimeField } from '@/components/DateTimeField';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { PressableScale } from '@/components/PressableScale';
import { Chip, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { rupees } from '@/lib/format';
import { interact } from '@/lib/feedback';
import { useLayout } from '@/lib/layout';
import { choosePhoto } from '@/lib/pickPhoto';
import { DOC_LABEL } from '@/lib/status';
import { showPaymentResult } from '@/components/PaymentResult';
import { StepProgress } from '@/components/StepProgress';
import { defaultTrip } from '@/store/search';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { DocumentType, OfflinePaymentMethod, VehicleSummary } from '@shared/api-types';

type Channel = 'WALK_IN' | 'PHONE' | 'WHATSAPP';
const CHANNELS: { id: Channel; label: string; icon: IconName }[] = [
  { id: 'WALK_IN', label: 'Walk-in', icon: 'walk-outline' },
  { id: 'PHONE', label: 'Phone', icon: 'call-outline' },
  { id: 'WHATSAPP', label: 'WhatsApp', icon: 'logo-whatsapp' },
];
const PAYMENTS = [
  { id: 'CASH', label: 'Cash', icon: 'cash-outline' },
  { id: 'UPI', label: 'UPI', icon: 'qr-code-outline' },
  { id: 'CARD', label: 'Card', icon: 'card-outline' },
  { id: 'BANK_TRANSFER', label: 'Bank transfer', icon: 'business-outline' },
] as const;
const WALK_IN_STEPS = ['Car', 'Trip', 'Customer', 'Documents', 'Payment'];
const DOC_TYPES: DocumentType[] = ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'];

/** A numbered step of the form; the number turns into a tick once the step is complete. */
function Section({ n, title, done, hint, right, children }: { n: number; title: string; done: boolean; hint?: string; right?: ReactNode; children: ReactNode }) {
  const c = useTheme();
  return (
    <Animated.View layout={LinearTransition.duration(220)} style={[styles.section, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.sectionHead}>
        <View style={[styles.step, { backgroundColor: done ? c.accent : c.surfaceSunken, borderColor: done ? c.accent : c.borderStrong }]}>
          {done ? <Ionicons name="checkmark" size={16} color={c.onAccent} /> : <Text variant="caption" weight="bold" tone="secondary">{n}</Text>}
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="heading">{title}</Text>
          {hint ? (
            <Text variant="caption" tone="secondary" numberOfLines={2}>
              {hint}
            </Text>
          ) : null}
        </View>
        {right}
      </View>
      {children}
    </Animated.View>
  );
}

/** One car to choose: big photo, name, specs and price, easy to hit with a thumb. */
function CarOption({ v, selected, unavailable, onPress }: { v: VehicleSummary; selected: boolean; unavailable: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <PressableScale
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled: unavailable }}
      accessibilityLabel={`${v.brand} ${v.name}, ${rupees(v.basePricePaise)} per day${unavailable ? ', booked for these dates' : ''}`}
      onPress={onPress}
      scaleTo={0.97}
      style={[
        styles.option,
        {
          backgroundColor: selected ? c.accentSoft : c.bg,
          borderColor: selected ? c.accent : c.border,
          borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
          opacity: unavailable ? 0.5 : 1,
        },
      ]}
    >
      <View style={[styles.photo, { backgroundColor: c.surfaceSunken }]}>
        {v.imageUrl ? <Image source={v.imageUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} cachePolicy="memory-disk" /> : <Ionicons name="car-sport-outline" size={28} color={c.textTertiary} />}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text variant="caption" tone="tertiary" numberOfLines={1}>
          {v.brand}
        </Text>
        <Text variant="bodyStrong" numberOfLines={2} style={{ fontSize: 16 }}>
          {v.name}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {v.seats} seats · {v.fuel} · {v.transmission}
        </Text>
        {unavailable ? <Pill label="Booked for these dates" tone="danger" /> : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 6 }}>
        <Text variant="bodyStrong" tone="accent" tabular>
          {rupees(v.basePricePaise)}
        </Text>
        <Text variant="caption" tone="tertiary">
          per day
        </Text>
        <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={selected ? c.accent : c.borderStrong} />
      </View>
    </PressableScale>
  );
}

/** A licence / Aadhaar side: an empty card-shaped slot to photograph, or the photo taken (tap to retake or remove). */
function DocSlot({ type, file, required, width, onPick, onRemove }: { type: DocumentType; file?: PickedFile; required: boolean; width: `${number}%`; onPick: () => void; onRemove: () => void }) {
  const c = useTheme();
  const [doc, side] = DOC_LABEL[type].split(' · ');
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${DOC_LABEL[type]}${file ? ', photo added. Tap to retake or remove' : ', tap to add a photo'}`}
      onPress={file ? () => Alert.alert(DOC_LABEL[type], undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: onRemove }, { text: 'Retake', onPress: onPick }]) : onPick}
      scaleTo={0.96}
      style={[
        styles.doc,
        {
          width,
          backgroundColor: file ? c.surfaceSunken : c.bg,
          borderColor: file ? c.accent : required ? c.borderStrong : c.border,
          borderStyle: file ? 'solid' : 'dashed',
          borderWidth: file ? 2 : 1.5,
        },
      ]}
    >
      {file ? (
        <>
          <Image source={{ uri: file.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
          <View style={[styles.docBadge, { backgroundColor: c.accent }]}>
            <Ionicons name="checkmark" size={14} color={c.onAccent} />
          </View>
          <View style={[styles.docCaption, { backgroundColor: c.overlay }]}>
            <Text variant="caption" weight="bold" style={{ color: '#fff' }} numberOfLines={1}>
              {doc} · {side}
            </Text>
          </View>
        </>
      ) : (
        <View style={{ alignItems: 'center', gap: 4, padding: space.sm }}>
          <Ionicons name="camera-outline" size={24} color={c.accentText} />
          <Text variant="small" weight="bold" align="center" numberOfLines={1}>
            {doc}
          </Text>
          <Text variant="caption" tone="secondary" align="center">
            {side}
            {required ? ' · required' : ''}
          </Text>
        </View>
      )}
    </PressableScale>
  );
}

/** Two fields side by side on wide screens, stacked on phones. */
function Pair({ children }: { children: ReactNode }) {
  const { wide } = useLayout();
  return <View style={wide ? { flexDirection: 'row', gap: space.md } : { gap: space.md }}>{children}</View>;
}

const fmtShort = (d: Date) => d.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/** Offline bookings go through the same availability and pricing rules as the app. */
export default function NewManualBooking() {
  const c = useTheme();
  const config = useConfig();
  const { columns, wide } = useLayout();
  const create = useCreateManualBooking();
  const uploadDoc = useUploadBookingDocument();
  const t = defaultTrip();
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [channel, setChannel] = useState<Channel>('WALK_IN');
  const [pickupAt, setPickupAt] = useState(t.pickupAt);
  const [dropAt, setDropAt] = useState(t.dropAt);
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '', address: '', emergencyContact: '' });
  const [docs, setDocs] = useState<Partial<Record<DocumentType, PickedFile>>>({});
  const [paid, setPaid] = useState<null | OfflinePaymentMethod>(null);
  const [paymentRef, setPaymentRef] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const cityCode = city ?? config.data?.cities[0]?.code ?? null;
  // Cars with their availability for the chosen dates and city (re-checked when those change).
  const vehicles = useVehicles({ sort: 'recommended', pickupAt: pickupAt.toISOString(), dropAt: dropAt.toISOString(), city: cityCode ?? undefined });
  // Load every car, not just the first page (the list used to stop at 12 of 14).
  useEffect(() => {
    if (vehicles.hasNextPage && !vehicles.isFetchingNextPage) void vehicles.fetchNextPage();
  }, [vehicles.hasNextPage, vehicles.isFetchingNextPage, vehicles]);
  const cars = useMemo(() => vehicles.data?.pages.flatMap((p) => p.items) ?? [], [vehicles.data]);
  const freeCount = cars.filter((v) => v.availableForDates !== false).length;
  const [carQuery, setCarQuery] = useState('');
  const [picking, setPicking] = useState(true);
  const shown = useMemo(() => {
    const q = carQuery.trim().toLowerCase().replace(/\s/g, '');
    return q ? cars.filter((v) => `${v.brand}${v.name}`.toLowerCase().replace(/\s/g, '').includes(q)) : cars;
  }, [cars, carQuery]);
  const chosen = cars.find((v) => v.id === vehicleId) ?? null;
  const choose = (v: VehicleSummary) => {
    if (v.availableForDates === false) {
      interact('actionFailed');
      toast(`${v.name} is booked for these dates. Change the dates or pick another car.`, 'error');
      return;
    }
    interact('carSelect');
    setVehicleId(v.id);
    setPicking(false);
    setCarQuery('');
  };

  // Live total for the chosen car and trip (same pricing as the app).
  const quote = useTripQuote(vehicleId && cityCode ? { vehicleId, pickupCity: cityCode, pickupAt: pickupAt.toISOString(), dropAt: dropAt.toISOString() } : null);
  const price = quote.data && !quote.isError ? quote.data.breakdown : null;

  const required = config.data?.documents.required ?? ['DL_FRONT', 'DL_BACK'];
  const docCount = DOC_TYPES.filter((d) => docs[d]).length;
  const missingRequired = required.filter((d) => !docs[d]);
  const pickDoc = async (type: DocumentType) => {
    const file = await choosePhoto(DOC_LABEL[type], type.toLowerCase());
    if (!file) return;
    interact('documentUploaded');
    setDocs((d) => ({ ...d, [type]: file }));
  };

  const customerDone = customer.name.trim().length >= 2 && customer.phone.length === 10 && customer.address.trim().length >= 3;
  const carDone = Boolean(chosen && chosen.availableForDates !== false);
  const paymentDone = !paid || paymentRef.trim().length >= 2;
  const sectionsDone = [carDone, Boolean(cityCode) && dropAt > pickupAt, customerDone, !missingRequired.length, paymentDone];

  const save = async () => {
    if (!vehicleId || !cityCode) return toast('Choose a car and city.', 'error');
    setErrors({});
    try {
      setSaving('Creating booking…');
      const b = await create.mutateAsync({
        vehicleId,
        pickupCity: cityCode,
        pickupAt: pickupAt.toISOString(),
        dropAt: dropAt.toISOString(),
        channel,
        customer: { ...customer, email: customer.email || null },
        offlinePayment: paid ? { method: paid, reference: paymentRef.trim() } : undefined,
        note: note.trim() || undefined,
      });
      // Documents go up one by one once the booking (and its customer) exists. A failed photo doesn't undo the
      // booking: it can be added again from the booking page.
      const toSend = DOC_TYPES.filter((d) => docs[d]);
      const failed: DocumentType[] = [];
      for (const [i, type] of toSend.entries()) {
        setSaving(`Uploading documents ${i + 1} of ${toSend.length}…`);
        try {
          await uploadDoc.mutateAsync({ bookingId: b.id, type, file: docs[type]! });
        } catch {
          failed.push(type);
        }
      }
      const photosNote = failed.length ? ` ${failed.length === 1 ? 'One photo' : `${failed.length} photos`} didn't upload: add ${failed.length === 1 ? 'it' : 'them'} from the booking.` : '';
      // Paid at the counter: the big "Payment received" moment (with the payment vibration), over the new booking.
      if (paid && b.status === 'CONFIRMED') {
        router.replace(`/staff/booking/${b.id}`);
        showPaymentResult({
          kind: 'success',
          title: 'Payment received',
          amount: rupees(b.breakdown.payablePaise),
          reference: b.reference,
          detail: `${b.reference} is confirmed. ${PAYMENTS.find((m) => m.id === paid)?.label ?? 'Payment'} collected at the counter.${photosNote}`,
          next: { label: 'Open booking' },
        });
        return;
      }
      interact(failed.length ? 'actionFailed' : 'bookingSubmitted');
      if (failed.length) toast(`${b.reference} created, but ${failed.length === 1 ? 'one photo' : `${failed.length} photos`} didn't upload. Add ${failed.length === 1 ? 'it' : 'them'} from the booking.`, 'error');
      else toast(`${b.reference} created${toSend.length ? ` with ${toSend.length} document photo${toSend.length === 1 ? '' : 's'}` : ''}`, 'success');
      router.replace(`/staff/booking/${b.id}`);
    } catch (err) {
      interact('actionFailed');
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k.replace('customer.', ''), v])));
      toast(errorMessage(err), 'error');
    } finally {
      setSaving(null);
    }
  };

  const submit = () => {
    if (channel === 'WALK_IN' && missingRequired.length) {
      Alert.alert('Documents not added', `No photo of: ${missingRequired.map((d) => DOC_LABEL[d]).join(', ')}. You can add them later from the booking.`, [
        { text: 'Add now', style: 'cancel' },
        { text: 'Create anyway', onPress: () => void save() },
      ]);
      return;
    }
    void save();
  };

  const set = (k: keyof typeof customer) => (v: string) => setCustomer((cu) => ({ ...cu, [k]: k === 'phone' || k === 'emergencyContact' ? v.replace(/\D/g, '').slice(-10) : v }));
  const blocker = !vehicleId ? 'Choose a car' : !carDone ? 'The car is booked for these dates' : !paymentDone ? 'Add the payment reference' : null;
  const docWidth: `${number}%` = wide ? '23.5%' : '48.5%';

  const footer = (
    <View style={{ gap: space.sm }}>
      {chosen ? (
        <Animated.View entering={FadeIn.duration(160)} style={styles.summary}>
          <View style={{ flex: 1 }}>
            <Text variant="small" weight="bold" numberOfLines={1}>
              {chosen.name}
              {price ? ` · ${price.rentalDays} day${price.rentalDays === 1 ? '' : 's'}` : ''}
            </Text>
            <Text variant="caption" tone="secondary" numberOfLines={1}>
              {price ? `Due now, incl. ${rupees(price.securityDepositPaise)} refundable deposit` : quote.isFetching ? 'Working out the price…' : 'Price is confirmed when the booking is created'}
            </Text>
          </View>
          {price ? (
            <Text variant="price" tone="accent" tabular style={{ opacity: quote.isFetching ? 0.5 : 1 }}>
              {rupees(price.payablePaise)}
            </Text>
          ) : null}
        </Animated.View>
      ) : null}
      <Button
        label={saving ?? blocker ?? (paid ? 'Create confirmed booking' : 'Create and ask customer to pay')}
        icon={blocker ? undefined : 'checkmark-circle'}
        onPress={submit}
        loading={Boolean(saving)}
        disabled={Boolean(blocker) || Boolean(saving)}
      />
    </View>
  );

  return (
    <Screen back title="New offline booking" subtitle="Counter, phone or WhatsApp" footer={footer}>
      {/* Where the form stands: the first section still missing something is the current step. */}
      <StepProgress steps={WALK_IN_STEPS} current={sectionsDone.includes(false) ? sectionsDone.indexOf(false) : WALK_IN_STEPS.length - 1} complete={!sectionsDone.includes(false)} />
      <View style={styles.channels}>
        {CHANNELS.map((ch) => {
          const on = channel === ch.id;
          return (
            <PressableScale
              key={ch.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => (channel !== ch.id && interact('optionSelect'), setChannel(ch.id))}
              style={[styles.channel, { backgroundColor: on ? c.accentSoft : c.surface, borderColor: on ? c.accent : c.border, borderWidth: on ? 2 : StyleSheet.hairlineWidth }]}
            >
              <Ionicons name={ch.icon} size={22} color={on ? c.accentText : c.textSecondary} />
              <Text variant="small" weight="bold" tone={on ? 'accent' : 'secondary'}>
                {ch.label}
              </Text>
            </PressableScale>
          );
        })}
      </View>

      <Section
        n={1}
        title="Car"
        done={carDone}
        hint={cars.length ? `${freeCount} of ${cars.length} free for these dates` : 'Loading cars…'}
        right={chosen && !picking ? <Button label="Change" icon="swap-horizontal" variant="ghost" size="sm" fullWidth={false} onPress={() => setPicking(true)} /> : null}
      >
        {chosen && !picking ? (
          <Animated.View entering={FadeIn.duration(180)}>
            <CarOption v={chosen} selected unavailable={chosen.availableForDates === false} onPress={() => setPicking(true)} />
          </Animated.View>
        ) : (
          <>
            <Field label="Search car" icon="search" value={carQuery} onChangeText={setCarQuery} placeholder="e.g. Thar, Swift, Innova" autoCapitalize="none" />
            {vehicles.isLoading ? (
              <Text tone="secondary">Loading cars…</Text>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {shown.map((v) => (
                  <View key={v.id} style={{ width: columns > 1 ? '49%' : '100%' }}>
                    <CarOption v={v} selected={vehicleId === v.id} unavailable={v.availableForDates === false} onPress={() => choose(v)} />
                  </View>
                ))}
                {!shown.length ? <Text tone="secondary">No car matches “{carQuery}”.</Text> : null}
              </View>
            )}
          </>
        )}
      </Section>

      <Section n={2} title="Trip" done={Boolean(cityCode) && dropAt > pickupAt} hint={`${fmtShort(pickupAt)} → ${fmtShort(dropAt)}`}>
        <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
          {config.data?.cities.map((ct) => (
            <Chip key={ct.code} label={ct.name} icon="location-outline" selected={cityCode === ct.code} onPress={() => setCity(ct.code)} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <DateTimeField label="Pickup" value={pickupAt} onChange={(d) => (setPickupAt(d), dropAt <= d && setDropAt(new Date(d.getTime() + 86_400_000)))} />
          <DateTimeField label="Drop-off" value={dropAt} minimumDate={new Date(pickupAt.getTime() + 4 * 3_600_000)} onChange={setDropAt} />
        </View>
      </Section>

      <Section n={3} title="Customer" done={customerDone} hint="Returning customers are matched by mobile number">
        <Pair>
          <View style={{ flex: wide ? 1 : undefined }}>
            <Field label="Full name" icon="person-outline" value={customer.name} onChangeText={set('name')} autoCapitalize="words" error={errors.name} />
          </View>
          <View style={{ flex: wide ? 1 : undefined }}>
            <Field label="Mobile" prefix="+91" value={customer.phone} onChangeText={set('phone')} keyboardType="phone-pad" maxLength={10} error={errors.phone} />
          </View>
        </Pair>
        <Field label="Address" icon="home-outline" value={customer.address} onChangeText={set('address')} multiline error={errors.address} />
        <Pair>
          <View style={{ flex: wide ? 1 : undefined }}>
            <Field label="Emergency contact" prefix="+91" value={customer.emergencyContact} onChangeText={set('emergencyContact')} keyboardType="phone-pad" maxLength={10} error={errors.emergencyContact} />
          </View>
          <View style={{ flex: wide ? 1 : undefined }}>
            <Field label="Email (optional)" icon="mail-outline" value={customer.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" error={errors.email} />
          </View>
        </Pair>
      </Section>

      <Section
        n={4}
        title="Documents"
        done={!missingRequired.length}
        hint={`${docCount} of ${DOC_TYPES.length} photos · ${missingRequired.length ? `${missingRequired.length} required still to add` : 'all required added'}. Check the originals in person.`}
      >
        <View style={styles.docGrid}>
          {DOC_TYPES.map((type) => (
            <DocSlot
              key={type}
              type={type}
              file={docs[type]}
              required={required.includes(type)}
              width={docWidth}
              onPick={() => void pickDoc(type)}
              onRemove={() => setDocs(({ [type]: _gone, ...rest }) => rest)}
            />
          ))}
        </View>
        <Text variant="caption" tone="tertiary">
          Photos are encrypted and only staff can see them. They are uploaded when the booking is created.
        </Text>
      </Section>

      <Section n={5} title="Payment" done={paymentDone} hint={paid ? 'Collected at the counter: the booking is confirmed straight away' : 'The customer pays in the app before the payment window closes'}>
        <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
          <Chip label="Not yet" icon="time-outline" selected={!paid} onPress={() => setPaid(null)} />
          {PAYMENTS.map((m) => (
            <Chip key={m.id} label={m.label} icon={m.icon} selected={paid === m.id} onPress={() => setPaid(m.id)} />
          ))}
        </View>
        {paid ? <Field label={paid === 'CASH' ? 'Receipt number' : paid === 'BANK_TRANSFER' ? 'UTR / bank reference number' : 'Transaction reference'} icon="receipt-outline" value={paymentRef} onChangeText={setPaymentRef} autoCapitalize="characters" /> : null}
        <Field label="Internal note (optional)" icon="create-outline" value={note} onChangeText={setNote} />
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md, padding: space.lg, borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  step: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  channels: { flexDirection: 'row', gap: space.sm },
  channel: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: space.md, borderRadius: radius.lg, minHeight: 72 },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, minHeight: 96 },
  photo: { width: 104, height: 72, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  docGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.sm },
  doc: { aspectRatio: 1.58, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  docBadge: { position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  docCaption: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.sm, paddingVertical: 4 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xs },
});
