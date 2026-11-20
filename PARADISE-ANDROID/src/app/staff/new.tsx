import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { ApiError, errorMessage } from '@/api/client';
import { useConfig, useCreateManualBooking, useVehicles } from '@/api/hooks';
import { Button } from '@/components/Button';
import { DateTimeField } from '@/components/DateTimeField';
import { toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { Chip } from '@/components/Surface';
import { Text } from '@/components/Text';
import { haptic } from '@/lib/haptics';
import { defaultTrip } from '@/store/search';
import { space } from '@/theme/tokens';

type Channel = 'WALK_IN' | 'PHONE' | 'WHATSAPP';

/** Offline bookings go through the same availability and pricing rules as the app. */
export default function NewManualBooking() {
  const config = useConfig();
  const vehicles = useVehicles({ sort: 'recommended' });
  const create = useCreateManualBooking();
  const t = defaultTrip();
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [channel, setChannel] = useState<Channel>('WALK_IN');
  const [pickupAt, setPickupAt] = useState(t.pickupAt);
  const [dropAt, setDropAt] = useState(t.dropAt);
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '', address: '', emergencyContact: '' });
  const [paid, setPaid] = useState<null | 'CASH' | 'UPI' | 'CARD'>(null);
  const [paymentRef, setPaymentRef] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const cars = vehicles.data?.pages.flatMap((p) => p.items) ?? [];
  const cityCode = city ?? config.data?.cities[0]?.code ?? null;

  const submit = async () => {
    if (!vehicleId || !cityCode) return toast('Choose a car and city.', 'error');
    try {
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
      haptic.success();
      toast(`${b.reference} created`, 'success');
      router.replace(`/staff/booking/${b.id}`);
    } catch (err) {
      haptic.error();
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k.replace('customer.', ''), v])));
      toast(errorMessage(err), 'error');
    }
  };

  const set = (k: keyof typeof customer) => (v: string) => setCustomer((c) => ({ ...c, [k]: k === 'phone' || k === 'emergencyContact' ? v.replace(/\D/g, '').slice(-10) : v }));

  return (
    <Screen back title="New offline booking" footer={<Button label={paid ? 'Create confirmed booking' : 'Create and ask customer to pay'} onPress={submit} loading={create.isPending} disabled={!vehicleId || (Boolean(paid) && paymentRef.trim().length < 2)} />}>
      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Channel
        </Text>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {(['WALK_IN', 'PHONE', 'WHATSAPP'] as Channel[]).map((ch) => (
            <Chip key={ch} label={ch === 'WALK_IN' ? 'Walk-in' : ch === 'PHONE' ? 'Phone' : 'WhatsApp'} selected={channel === ch} onPress={() => setChannel(ch)} />
          ))}
        </View>
      </View>
      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Car
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {cars.map((v) => (
            <Chip key={v.id} label={v.name} selected={vehicleId === v.id} onPress={() => setVehicleId(v.id)} />
          ))}
        </ScrollView>
      </View>
      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Pickup city
        </Text>
        <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
          {config.data?.cities.map((ct) => (
            <Chip key={ct.code} label={ct.name} selected={cityCode === ct.code} onPress={() => setCity(ct.code)} />
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <DateTimeField label="Pickup" value={pickupAt} onChange={(d) => (setPickupAt(d), dropAt <= d && setDropAt(new Date(d.getTime() + 86_400_000)))} />
        <DateTimeField label="Drop-off" value={dropAt} minimumDate={new Date(pickupAt.getTime() + 4 * 3_600_000)} onChange={setDropAt} />
      </View>
      <Field label="Customer name" value={customer.name} onChangeText={set('name')} error={errors.name} />
      <Field label="Mobile" prefix="+91" value={customer.phone} onChangeText={set('phone')} keyboardType="phone-pad" error={errors.phone} />
      <Field label="Email (optional)" value={customer.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" error={errors.email} />
      <Field label="Address" value={customer.address} onChangeText={set('address')} multiline error={errors.address} />
      <Field label="Emergency contact" prefix="+91" value={customer.emergencyContact} onChangeText={set('emergencyContact')} keyboardType="phone-pad" error={errors.emergencyContact} />
      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Payment collected at the counter?
        </Text>
        <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
          <Chip label="Not yet" selected={!paid} onPress={() => setPaid(null)} />
          {(['CASH', 'UPI', 'CARD'] as const).map((m) => (
            <Chip key={m} label={m === 'CASH' ? 'Cash' : m} selected={paid === m} onPress={() => setPaid(m)} />
          ))}
        </View>
        {paid ? <Field label="Receipt / transaction reference" value={paymentRef} onChangeText={setPaymentRef} /> : <Text variant="caption" tone="tertiary">The customer will be asked to pay in the app before the payment window closes.</Text>}
      </View>
      <Field label="Internal note (optional)" value={note} onChangeText={setNote} />
      <Text variant="caption" tone="tertiary">
        Check the original licence and ID in person before handing over the car.
      </Text>
    </Screen>
  );
}
