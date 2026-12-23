import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Pressable } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { ApiError, errorMessage } from '@/api/client';
import { useConfig, useCreateBooking, useDiscoverCoupons, useDocuments, useQuote, useVehicle } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { LoadingSuccessButton } from '@/components/LoadingSuccessButton';
import { StepProgress } from '@/components/StepProgress';
import { Checkbox } from '@/components/Checkbox';
import { DateTimeField } from '@/components/DateTimeField';
import { DocumentTile } from '@/components/DocumentTile';
import { Skeleton, toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { PriceBreakdown } from '@/components/PriceBreakdown';
import { Screen } from '@/components/Screen';
import { Card, Chip, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { cityName, dateTime, plural, rupees } from '@/lib/format';
import { interact } from '@/lib/feedback';
import { registerForPush } from '@/lib/push';
import { usePrefs } from '@/store/prefs';
import { defaultTrip, useSearch } from '@/store/search';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { Quote } from '@shared/api-types';

const STEPS = ['Trip', 'Driver', 'Documents', 'Review'];
const newRequestId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const phoneOk = (p: string) => /^[6-9]\d{9}$/.test(p.replace(/\D/g, '').slice(-10));

export default function Book() {
  const { vehicleId } = useLocalSearchParams<{ vehicleId: string }>();
  const c = useTheme();
  const user = useSession((s) => s.user);
  const config = useConfig();
  const vehicle = useVehicle(vehicleId);
  const docs = useDocuments();
  const quoteM = useQuote();
  const create = useCreateBooking();
  const prefsCity = usePrefs((s) => s.cityCode);
  const search = useSearch();

  const [step, setStep] = useState(0);
  const [city, setCity] = useState<string | null>(prefsCity);
  const [pickupAt, setPickupAt] = useState<Date>(search.pickupAt ?? defaultTrip().pickupAt);
  const [dropAt, setDropAt] = useState<Date>(search.dropAt ?? defaultTrip().dropAt);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [showOtherOffers, setShowOtherOffers] = useState(false);
  const [form, setForm] = useState({
    name: user?.name ?? '',
    phone: (user?.phone ?? '').replace('+91', ''),
    email: user?.email ?? '',
    address: user?.address ?? '',
    emergencyContact: (user?.emergencyContact ?? '').replace('+91', ''),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [agree, setAgree] = useState({ info: false, original: false, deposit: false, terms: false });
  const requestId = useRef(newRequestId());

  const cities = config.data?.cities ?? [];
  const cityCode = city ?? cities[0]?.code ?? null;
  const offersQ = useDiscoverCoupons(
    cityCode ? { vehicleId, pickupCity: cityCode, pickupAt: pickupAt.toISOString(), dropAt: dropAt.toISOString() } : null,
  );
  const offers = offersQ.data;
  const required = config.data?.documents.required ?? ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'];
  const docsReady = required.every((t) => docs.data?.documents.some((d) => d.type === t && d.status !== 'REJECTED'));
  const [mountedAt] = useState(() => Date.now());
  const minPickup = useMemo(() => new Date(mountedAt + (config.data?.minLeadMinutes ?? 120) * 60_000), [mountedAt, config.data?.minLeadMinutes]);

  const requote = (couponOverride?: string | null) => {
    if (!cityCode) return;
    const codeToUse = couponOverride !== undefined ? couponOverride : appliedCoupon;
    quoteM.mutate(
      { vehicleId, pickupCity: cityCode, pickupAt: pickupAt.toISOString(), dropAt: dropAt.toISOString(), couponCode: codeToUse ?? undefined },
      {
        onSuccess: (q) => {
          setQuote(q);
          setCouponError(null);
        },
        onError: (err) => {
          if (codeToUse && err instanceof ApiError && err.code.startsWith('COUPON_')) {
            setCouponError(err.message);
            setAppliedCoupon(null);
          } else {
            setQuote(null);
          }
        },
      },
    );
  };
  const quoteError = quoteM.error && !quoteM.isPending && !couponError ? errorMessage(quoteM.error) : null;
  useEffect(() => {
    requote();
  }, [vehicleId, cityCode, pickupAt.getTime(), dropAt.getTime(), appliedCoupon]); // eslint-disable-line react-hooks/exhaustive-deps

  const validateDriver = () => {
    const e: Record<string, string> = {};
    if (form.name.trim().length < 2) e.name = 'Enter the driver’s full name as on the licence.';
    if (!phoneOk(form.phone)) e.phone = 'Enter a valid 10-digit mobile number.';
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) e.email = 'Enter a valid email address.';
    if (form.address.trim().length < 10) e.address = 'Enter the full residential address.';
    if (!phoneOk(form.emergencyContact)) e.emergencyContact = 'Enter a valid 10-digit mobile number.';
    else if (form.emergencyContact.slice(-10) === form.phone.slice(-10)) e.emergencyContact = 'Use a different number from the driver’s.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const next = () => {
    if (step === 1 && !validateDriver()) return interact('formInvalid');
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  // Sends the request; the button shows the spinner meanwhile and turns into a green "Request sent" pill on success.
  const createdId = useRef<string | null>(null);
  const [sent, setSent] = useState(false);
  const submit = async (): Promise<boolean> => {
    if (!quote) return false;
    try {
      const b = await create.mutateAsync({
        quoteId: quote.id,
        clientRequestId: requestId.current,
        acceptTerms: true,
        customer: { name: form.name.trim(), phone: form.phone, email: form.email.trim() || null, address: form.address.trim(), emergencyContact: form.emergencyContact },
      });
      createdId.current = b.id;
      setSent(true); // every step turns gold while the button shows "Request sent"
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTE_EXPIRED') {
        requote();
        toast('Your price was refreshed. Please review it and submit again.', 'info');
        return false;
      }
      if (err instanceof ApiError && err.code === 'DOCUMENTS_MISSING') setStep(2);
      if (err instanceof ApiError && (err.code === 'NOT_AVAILABLE' || err.code.startsWith('PICKUP') || err.code.startsWith('TRIP'))) setStep(0);
      toast(errorMessage(err), 'error');
      return false;
    }
  };
  // After the success pill has shown: open the new booking.
  const openCreated = () => {
    if (!createdId.current) return;
    search.setTrip(null, null);
    void registerForPush(true); // ask now: the customer wants to hear when the booking is approved
    router.replace({ pathname: '/booking/[id]', params: { id: createdId.current, created: '1' } });
  };

  const footer = (() => {
    if (step === 0) return <Button label="Continue" iconRight="arrow-forward" onPress={next} disabled={!quote?.available || quoteM.isPending} loading={quoteM.isPending} />;
    if (step === 1) return <Button label="Continue" iconRight="arrow-forward" onPress={next} />;
    if (step === 2) return <Button label={docsReady ? 'Continue' : 'Upload all documents to continue'} iconRight={docsReady ? 'arrow-forward' : undefined} onPress={next} disabled={!docsReady} />;
    return <LoadingSuccessButton label="Submit booking request" doneLabel="Request sent" icon="send" successFeedback="bookingSubmitted" onPress={submit} onDone={openCreated} disabled={!Object.values(agree).every(Boolean) || !quote?.available} />;
  })();

  const v = vehicle.data;
  return (
    <Screen back title="Book your car" subtitle={v ? `${v.brand} ${v.name}` : undefined} footer={footer}>
      <StepProgress steps={STEPS} current={step} complete={sent} onStepPress={setStep} />

      {step === 0 && (
        <Animated.View entering={FadeIn} style={{ gap: space.lg }}>
          <View style={{ gap: space.sm }}>
            <Text variant="label" tone="secondary">
              Pickup city
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              {cities.map((ct) => (
                <Chip key={ct.code} label={ct.name} icon="location-outline" selected={cityCode === ct.code} onPress={() => setCity(ct.code)} />
              ))}
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <DateTimeField
              label="Pickup"
              value={pickupAt}
              minimumDate={minPickup}
              onChange={(d) => {
                setPickupAt(d);
                if (dropAt.getTime() < d.getTime() + 4 * 3_600_000) setDropAt(new Date(d.getTime() + 86_400_000));
              }}
            />
            <DateTimeField label="Drop-off" value={dropAt} minimumDate={new Date(pickupAt.getTime() + 4 * 3_600_000)} onChange={setDropAt} />
          </View>
          {quoteM.isPending && !quote ? <Skeleton height={240} rounded={radius.lg} /> : null}
          {quoteError ? (
            <Card style={{ borderColor: c.danger }}>
              <Text tone="danger" weight="semibold">
                {quoteError}
              </Text>
            </Card>
          ) : null}
          {quote ? (
            <>
              {quote.available ? (
                <Pill label={`Available · ${plural(quote.breakdown.rentalDays, 'day')}`} tone="success" icon="checkmark-circle" />
              ) : (
                <Card style={{ borderColor: c.danger, gap: 4 }}>
                  <Text weight="bold" tone="danger">
                    Already booked for these times
                  </Text>
                  <Text variant="small" tone="secondary">
                    Try different dates, or go back and choose another car.
                  </Text>
                </Card>
              )}
              {offers && offers.eligible.length > 0 ? (
                <View style={{ gap: space.sm }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text variant="caption" weight="bold" tone="accent">
                      AVAILABLE OFFERS ({offers.eligible.length})
                    </Text>
                    {!offers.stackingAllowed && offers.eligible.length > 1 ? (
                      <Text variant="caption" tone="tertiary">
                        Best 1 per booking
                      </Text>
                    ) : null}
                  </View>
                  {offers.eligible.slice(0, 4).map((o) => {
                    const isApplied = appliedCoupon?.toUpperCase() === o.code.toUpperCase() && quote.breakdown.coupon?.code.toUpperCase() === o.code.toUpperCase();
                    const discLabel = o.discountType === 'PERCENTAGE' ? `${o.discountValue}% off` : o.discountType === 'FIXED' ? `${rupees(o.discountValue)} off` : (o.addonBenefit ?? 'Free add-on');
                    return (
                      <Card
                        key={o.id}
                        style={{
                          gap: space.xs,
                          borderColor: isApplied ? c.success : o.recommended ? c.accent : c.border,
                          backgroundColor: isApplied ? c.successSoft : o.recommended ? c.accentSoft : c.surface,
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                          <View style={{ flex: 1, gap: 2 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' }}>
                              <Ionicons name="pricetag" size={14} color={isApplied ? c.success : c.accentText} />
                              <Text variant="bodyStrong">{o.code}</Text>
                              <Pill label={discLabel} tone={isApplied ? 'success' : 'accent'} />
                              {o.recommended && !isApplied ? <Pill label="Best Deal" tone="accent" /> : null}
                              {isApplied ? <Pill label="Applied" tone="success" icon="checkmark-circle" /> : null}
                            </View>
                            <Text variant="small" tone="secondary" numberOfLines={1}>
                              {o.name}
                            </Text>
                            <Text variant="caption" tone={o.estimatedSavingsPaise > 0 ? 'success' : 'tertiary'}>
                              {o.estimatedSavingsPaise > 0 ? `Save ${rupees(o.estimatedSavingsPaise)}` : o.addonBenefit}
                              {o.recommended && o.savingsVsNextBestPaise > 0 ? ` · ${rupees(o.savingsVsNextBestPaise)} more than next offer` : ''}
                            </Text>
                            <Text variant="caption" tone="tertiary">
                              {o.scopeLabel}
                              {o.maxDiscountPaise ? ` · Cap ${rupees(o.maxDiscountPaise)}` : ''}
                              {o.minBookingPaise > 0 ? ` · Min ${rupees(o.minBookingPaise)}` : ''}
                              {o.expiresAt ? ` · Till ${new Date(o.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
                            </Text>
                          </View>
                          <Button
                            label={isApplied ? 'Remove' : 'Apply'}
                            variant={isApplied ? 'secondary' : 'primary'}
                            size="sm"
                            fullWidth={false}
                            disabled={quoteM.isPending}
                            onPress={() => {
                              interact(isApplied ? 'optionSelect' : 'saved');
                              if (isApplied) {
                                setAppliedCoupon(null);
                                setCouponInput('');
                                setCouponError(null);
                              } else {
                                setCouponError(null);
                                setCouponInput(o.code);
                                setAppliedCoupon(o.code);
                              }
                            }}
                          />
                        </View>
                      </Card>
                    );
                  })}
                </View>
              ) : null}

              {offers && offers.ineligible.length > 0 ? (
                <View style={{ gap: space.xs }}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setShowOtherOffers((v) => !v)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 }}
                  >
                    <Ionicons name={showOtherOffers ? 'chevron-up' : 'chevron-down'} size={16} color={c.textTertiary} />
                    <Text variant="caption" weight="semibold" tone="secondary">
                      {offers.ineligible.length} other {offers.ineligible.length === 1 ? 'offer' : 'offers'} not eligible for this trip
                    </Text>
                  </Pressable>
                  {showOtherOffers
                    ? offers.ineligible.map((o) => (
                        <Card key={o.id} style={{ gap: 2, opacity: 0.78 }}>
                          <Text variant="small" weight="bold">
                            {o.code} · {o.discountType === 'PERCENTAGE' ? `${o.discountValue}% off` : o.discountType === 'FIXED' ? `${rupees(o.discountValue)} off` : o.addonBenefit}
                          </Text>
                          <Text variant="caption" tone="warning">
                            {o.ineligibleReason}
                          </Text>
                        </Card>
                      ))
                    : null}
                </View>
              ) : null}

              <Card style={{ gap: space.sm }}>
                <Field
                  label="Have a coupon code?"
                  icon="pricetag-outline"
                  value={couponInput}
                  onChangeText={(t) => setCouponInput(t.toUpperCase())}
                  autoCapitalize="characters"
                  placeholder="PARADISE10"
                  error={couponError ? `${couponError} Select another offer above.` : undefined}
                />
                {quote.breakdown.coupon ? (
                  <Animated.View entering={FadeIn.duration(220)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="checkmark-circle" size={16} color={c.success} />
                    <Text variant="caption" weight="bold" tone="success" style={{ flex: 1 }}>
                      Applied {quote.breakdown.coupon.code} — saved {rupees(quote.breakdown.coupon.discountPaise)} (deposit excluded)
                    </Text>
                  </Animated.View>
                ) : null}
                {appliedCoupon ? (
                  <Button
                    label={`Remove ${appliedCoupon}`}
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      setAppliedCoupon(null);
                      setCouponInput('');
                      setCouponError(null);
                    }}
                  />
                ) : (
                  <Button
                    label="Apply coupon"
                    variant="secondary"
                    size="sm"
                    disabled={!couponInput.trim() || quoteM.isPending}
                    onPress={() => {
                      setCouponError(null);
                      setAppliedCoupon(couponInput.trim().toUpperCase());
                    }}
                  />
                )}
              </Card>
              <PriceBreakdown b={quote.breakdown} />
            </>
          ) : null}
        </Animated.View>
      )}

      {step === 1 && (
        <Animated.View entering={FadeIn} style={{ gap: space.lg }}>
          <Text tone="secondary">Details of the person who will drive. They must hold a valid driving licence.</Text>
          <Field label="Full name (as on licence)" icon="person-outline" value={form.name} onChangeText={(name) => setForm({ ...form, name })} error={errors.name} autoComplete="name" />
          <Field label="Mobile number" prefix="+91" icon="call-outline" value={form.phone} onChangeText={(p) => setForm({ ...form, phone: p.replace(/\D/g, '').slice(-10) })} keyboardType="phone-pad" error={errors.phone} />
          <Field label="Email (for the receipt)" icon="mail-outline" value={form.email} onChangeText={(email) => setForm({ ...form, email })} keyboardType="email-address" autoCapitalize="none" error={errors.email} />
          <Field label="Residential address" icon="home-outline" value={form.address} onChangeText={(address) => setForm({ ...form, address })} multiline error={errors.address} autoComplete="street-address" />
          <Field
            label="Emergency contact"
            prefix="+91"
            icon="medkit-outline"
            value={form.emergencyContact}
            onChangeText={(p) => setForm({ ...form, emergencyContact: p.replace(/\D/g, '').slice(-10) })}
            keyboardType="phone-pad"
            hint="A family member or friend we can call if needed."
            error={errors.emergencyContact}
          />
        </Animated.View>
      )}

      {step === 2 && (
        <Animated.View entering={FadeIn} style={{ gap: space.md }}>
          <Text tone="secondary">Clear photos of the original documents. They are encrypted and only our verification team can see them.</Text>
          {required.map((t) => (
            <DocumentTile key={t} type={t} doc={docs.data?.documents.find((d) => d.type === t)} />
          ))}
          {required.some((t) => t.startsWith('AADHAAR')) ? (
            <Card style={{ flexDirection: 'row', gap: space.sm }}>
              <Ionicons name="information-circle-outline" size={18} color={c.info} />
              <Text variant="small" tone="secondary" style={{ flex: 1 }}>
                You may cover the first 8 digits of your Aadhaar number (masked Aadhaar). We never need the full number.
              </Text>
            </Card>
          ) : null}
        </Animated.View>
      )}

      {step === 3 && quote && (
        <Animated.View entering={FadeIn} style={{ gap: space.lg }}>
          <Card padded={false}>
            {v?.imageUrl ? <Image source={v.imageUrl} style={{ height: 140 }} contentFit="cover" /> : null}
            <View style={{ padding: space.lg, gap: space.xs }}>
              <Text variant="heading">{v ? `${v.brand} ${v.name}` : ''}</Text>
              <Text variant="small" tone="secondary">
                {cityName(quote.pickupCity, cities)} · {dateTime(quote.pickupAt)} → {dateTime(quote.dropAt)}
              </Text>
              <Text variant="small" tone="secondary">
                Driver: {form.name} · +91 {form.phone}
              </Text>
            </View>
          </Card>
          <PriceBreakdown b={quote.breakdown} title="You will pay after approval" />
          <Card style={{ gap: space.sm }}>
            <Text variant="label" tone="secondary">
              What happens next
            </Text>
            <Text variant="small" tone="secondary">
              1. We hold the car while our team checks your documents (usually within {config.data?.reviewWindowMinutes ?? 120} minutes).{'\n'}
              2. Once approved, pay within {config.data?.paymentWindowMinutes ?? 120} minutes by UPI, card or net banking.{'\n'}
              3. Your booking is confirmed. Nothing is charged until step 2.
            </Text>
          </Card>
          <View style={{ gap: space.xs }}>
            <Checkbox checked={agree.info} onChange={(info) => setAgree({ ...agree, info })} label="The details and documents I provided are correct and belong to the driver." />
            <Checkbox checked={agree.original} onChange={(original) => setAgree({ ...agree, original })} label="The driver will show the original driving licence at pickup." />
            <Checkbox checked={agree.deposit} onChange={(deposit) => setAgree({ ...agree, deposit })} label={`I understand the refundable deposit policy. ${config.data?.depositPolicy ?? ''}`} />
            <Checkbox checked={agree.terms} onChange={(terms) => setAgree({ ...agree, terms })} label={`I accept the rental terms and cancellation policy. ${config.data?.cancellationPolicy ?? ''}`} />
          </View>
        </Animated.View>
      )}
    </Screen>
  );
}
