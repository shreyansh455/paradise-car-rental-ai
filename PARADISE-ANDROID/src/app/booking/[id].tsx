import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import * as Print from 'expo-print';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useEffect, useState } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { errorMessage } from '@/api/client';
import { fetchInvoiceHtml, useBooking, useCancelBooking, useConfig, usePaymentOrder, useVerifyPayment } from '@/api/hooks';
import { Button } from '@/components/Button';
import { ErrorState, Skeleton, toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { PriceBreakdown } from '@/components/PriceBreakdown';
import { Screen } from '@/components/Screen';
import { Card, Divider, KeyValue, Pill } from '@/components/Surface';
import { RentalPass } from '@/components/RentalPass';
import { showPaymentResult } from '@/components/PaymentResult';
import { SlideToConfirm } from '@/components/SlideToConfirm';
import { TestCheckout } from '@/components/TestCheckout';
import { Text } from '@/components/Text';
import { cityName, countdown, dateTime, rupees } from '@/lib/format';
import { interact } from '@/lib/feedback';
import { openCheckout, PaymentCancelled, razorpayAvailable } from '@/lib/razorpay';
import { STATUS } from '@/lib/status';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { Booking } from '@shared/api-types';

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function NextStep({ b, onPay, onTestPay }: { b: Booking; onPay: () => Promise<void>; onTestPay: () => void }) {
  const c = useTheme();
  const config = useConfig();
  const now = useNow();

  if (b.status === 'IN_REVIEW') {
    const left = b.reviewExpiresAt ? countdown(b.reviewExpiresAt, now) : '';
    return (
      <Card style={{ gap: space.sm, borderColor: c.info }}>
        <View style={styles.row}>
          <Ionicons name="hourglass-outline" size={20} color={c.info} />
          <Text variant="subheading">We are checking your documents</Text>
        </View>
        <Text variant="small" tone="secondary">
          The car is held for you{left ? ` for the next ${left}` : ''}. We will notify you as soon as it is approved. Nothing is charged yet.
        </Text>
      </Card>
    );
  }
  if (b.status === 'APPROVED') {
    const left = b.paymentExpiresAt ? countdown(b.paymentExpiresAt, now) : '';
    const paymentsOn = config.data?.paymentsEnabled;
    const sdk = razorpayAvailable();
    return (
      <Card style={{ gap: space.md, borderColor: c.accent, backgroundColor: c.accentSoft }}>
        <View style={styles.row}>
          <Ionicons name="checkmark-circle" size={22} color={c.accentText} />
          <Text variant="subheading">Approved. Pay to confirm.</Text>
        </View>
        <Text variant="small" tone="secondary">
          {left ? `Complete payment within ${left}, or the car is released.` : 'The payment window is closing.'} UPI, cards and net banking accepted.
        </Text>
        {paymentsOn && sdk ? (
          <SlideToConfirm kind="payment" label={`Slide to pay ${rupees(b.breakdown.payablePaise)}`} confirmingLabel="Opening secure payment" doneLabel={`Paid ${rupees(b.breakdown.payablePaise)} · confirmed`} onConfirm={onPay} disabled={!b.canPay} feedback={false} />
        ) : config.data?.demoPayments ? (
          <Button label={`Pay ${rupees(b.breakdown.payablePaise)} · test mode`} icon="flask-outline" onPress={onTestPay} disabled={!b.canPay} />
        ) : (
          <Text variant="small" weight="semibold">
            {paymentsOn ? 'Update the app to pay online, or contact support to pay.' : 'Online payment is not switched on yet. Please contact support to complete payment.'}
          </Text>
        )}
      </Card>
    );
  }
  if (b.status === 'CONFIRMED') {
    return (
      <Card style={{ gap: space.sm, borderColor: c.success }}>
        <View style={styles.row}>
          <Ionicons name="shield-checkmark" size={20} color={c.success} />
          <Text variant="subheading">You are all set</Text>
        </View>
        <Text variant="small" tone="secondary">
          Pickup {dateTime(b.pickupAt)} in {cityName(b.pickupCity)}. Bring your original driving licence. We will remind you before pickup.
        </Text>
      </Card>
    );
  }
  if (b.status === 'REJECTED') {
    return (
      <Card style={{ gap: space.md, borderColor: c.danger }}>
        <Text variant="subheading">Not approved</Text>
        {b.rejectionReason ? <Text tone="secondary">{b.rejectionReason}</Text> : null}
        <Button label="Update my documents" variant="secondary" size="md" onPress={() => router.push('/documents')} />
      </Card>
    );
  }
  return null;
}

export default function BookingDetail() {
  const { id, created } = useLocalSearchParams<{ id: string; created?: string }>();
  const c = useTheme();
  const q = useBooking(id);
  const config = useConfig();
  const order = usePaymentOrder(id);
  const verify = useVerifyPayment(id);
  const cancel = useCancelBooking(id);
  const [testPayOpen, setTestPayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const b = q.data;
  // A decision arriving while you look at the booking (approved / not approved) gets one cue, not every refresh.
  const [seenStatus, setSeenStatus] = useState(b?.status);
  if (b && b.status !== seenStatus) {
    setSeenStatus(b.status);
    if (seenStatus === 'IN_REVIEW' && b.status === 'APPROVED') interact('bookingApproved');
    if (seenStatus === 'IN_REVIEW' && b.status === 'REJECTED') interact('bookingRejected');
  }

  // Runs from the slide-to-pay control: resolves only when the booking is confirmed, otherwise throws so the
  // thumb springs back (cancelled checkout, failed payment, or a payment that could not confirm the booking).
  const pay = async () => {
    if (!b) return;
    try {
      const o = await order.mutateAsync();
      const result = await openCheckout(o, c.accent);
      const confirmed = await verify.mutateAsync(result);
      if (confirmed.status === 'CONFIRMED') {
        showPaymentResult({ kind: 'success', amount: rupees(b.breakdown.payablePaise), reference: b.reference });
        return;
      }
      showPaymentResult({ kind: 'failure', amount: rupees(b.breakdown.payablePaise), reference: b.reference, message: 'We received your payment but could not confirm the booking. A full refund has been started.' });
      throw new Error('not confirmed');
    } catch (err) {
      if (err instanceof PaymentCancelled) toast('Payment cancelled. You can try again before the deadline.', 'info');
      else if (!(err instanceof Error && err.message === 'not confirmed')) {
        showPaymentResult({
          kind: 'failure',
          amount: rupees(b.breakdown.payablePaise),
          reference: b.reference,
          message: `${errorMessage(err)} If any money was deducted, it will be confirmed or refunded automatically.`,
          onRetry: () => undefined, // the slide is back at the start: paying again is one slide away
        });
        void q.refetch();
      }
      throw err;
    }
  };

  const doCancel = async () => {
    try {
      await cancel.mutateAsync(reason.trim());
      interact('saved');
      setCancelOpen(false);
      toast('Booking cancelled', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const invoice = async () => {
    setInvoiceBusy(true);
    try {
      const html = await fetchInvoiceHtml(id);
      const { uri } = await Print.printToFileAsync({ html });
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `Receipt ${b?.reference}`, UTI: 'com.adobe.pdf' });
      else toast('Saved the receipt as a PDF.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setInvoiceBusy(false);
    }
  };

  if (q.error && !b) {
    return (
      <Screen back title="Booking">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Screen>
    );
  }
  if (!b) {
    return (
      <Screen back title="Booking">
        <Skeleton height={180} rounded={radius.lg} />
        <Skeleton height={120} rounded={radius.lg} />
        <Skeleton height={260} rounded={radius.lg} />
      </Screen>
    );
  }

  const s = STATUS[b.status];
  const paid = b.payments.some((p) => p.status === 'CAPTURED');
  return (
    <Screen back title={b.reference} subtitle={s.label} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {created ? (
        <Card style={{ flexDirection: 'row', gap: space.md, alignItems: 'center', borderColor: c.success }}>
          <Ionicons name="paper-plane" size={22} color={c.success} />
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">Request sent</Text>
            <Text variant="small" tone="secondary">
              We will notify you when it is approved.
            </Text>
          </View>
        </Card>
      ) : null}

      {/* After confirmation: the rental pass (it keeps itself current; the old tilting ticket is BookingPass). */}
      {b.status === 'CONFIRMED' || b.status === 'ON_RENT' || b.status === 'COMPLETED' ? (
        <Animated.View entering={FadeInDown.duration(420)} style={{ gap: space.sm, paddingVertical: space.xs }}>
          <RentalPass b={b} cities={config.data?.cities} />
          {b.status !== 'COMPLETED' ? (
            <Text variant="caption" tone="tertiary" align="center">
              Show the pickup code at the counter with your original licence
            </Text>
          ) : null}
        </Animated.View>
      ) : null}

      <Card padded={false}>
        {b.vehicle.imageUrl ? <Image source={b.vehicle.imageUrl} style={{ height: 170 }} contentFit="cover" cachePolicy="memory-disk" /> : null}
        <View style={{ padding: space.lg, gap: space.sm }}>
          <View style={styles.row}>
            <Text variant="heading" style={{ flex: 1 }}>
              {b.vehicle.brand} {b.vehicle.name}
            </Text>
            <Pill label={s.label} tone={s.tone} />
          </View>
          <View style={[styles.trip, { backgroundColor: c.surfaceSunken }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="label" tone="tertiary">
                Pickup · {cityName(b.pickupCity, config.data?.cities)}
              </Text>
              <Text variant="small" weight="bold">
                {dateTime(b.pickupAt)}
              </Text>
            </View>
            <Ionicons name="arrow-forward" size={16} color={c.textTertiary} />
            <View style={{ flex: 1, gap: 2, alignItems: 'flex-end' }}>
              <Text variant="label" tone="tertiary">
                Drop-off
              </Text>
              <Text variant="small" weight="bold">
                {dateTime(b.dropAt)}
              </Text>
            </View>
          </View>
        </View>
      </Card>

      <NextStep b={b} onPay={pay} onTestPay={() => setTestPayOpen(true)} />
      {b.status === 'APPROVED' && config.data?.demoPayments ? <TestCheckout b={b} visible={testPayOpen} onClose={() => setTestPayOpen(false)} onRetry={() => setTestPayOpen(true)} /> : null}

      <PriceBreakdown b={b.breakdown} />

      {(b.payments.length > 0 || b.refunds.length > 0) && (
        <Card style={{ gap: space.xs }}>
          <Text variant="label" tone="secondary">
            Payments
          </Text>
          {b.payments.map((p) => (
            <KeyValue key={p.id} label={`${p.status === 'CAPTURED' ? 'Paid' : p.status === 'FAILED' ? 'Failed attempt' : 'Pending'}${p.method ? ` · ${p.method.toUpperCase()}` : ''}`} value={rupees(p.amountPaise)} tone={p.status === 'FAILED' ? 'danger' : undefined} />
          ))}
          {b.refunds.map((r) => (
            <KeyValue key={r.id} label={`Refund · ${r.reason}${r.status === 'PROCESSED' ? '' : ' (in progress)'}`} value={`−${rupees(r.amountPaise)}`} tone="success" />
          ))}
          {b.refunds.some((r) => r.status === 'PENDING') ? (
            <Text variant="caption" tone="tertiary">
              Refunds usually reach your account in 5–7 working days.
            </Text>
          ) : null}
        </Card>
      )}

      {b.refundRequests?.length ? (
        <Card style={{ gap: space.xs }}>
          <Text variant="label" tone="secondary">
            Refund
          </Text>
          {b.refundRequests.map((r) => (
            <Text key={r.id} variant="small" tone={r.status === 'REJECTED' ? 'secondary' : undefined}>
              {r.status === 'PENDING'
                ? `${r.purpose === 'DEPOSIT' ? 'Deposit refund' : 'Refund'} under review. We will tell you as soon as it is approved.`
                : r.status === 'APPROVED'
                  ? `Approved: ${rupees(r.approvedPaise ?? 0)} back to your original payment method.${r.note ? ` ${r.note}` : ''}`
                  : `No refund${r.note ? `: ${r.note}` : '.'}`}
            </Text>
          ))}
        </Card>
      ) : null}

      <Card style={{ gap: space.md }}>
        <Text variant="label" tone="secondary">
          Timeline
        </Text>
        {b.timeline.map((t, i) => (
          <View key={`${t.status}-${t.at}`} style={styles.timelineRow}>
            <View style={{ alignItems: 'center' }}>
              <View style={[styles.node, { backgroundColor: i === b.timeline.length - 1 ? c.accent : c.borderStrong }]} />
              {i < b.timeline.length - 1 ? <View style={[styles.line, { backgroundColor: c.border }]} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: space.md }}>
              <Text variant="small" weight="bold">
                {STATUS[t.status].label}
              </Text>
              <Text variant="caption" tone="tertiary">
                {dateTime(t.at)}
              </Text>
              {t.note ? (
                <Text variant="small" tone="secondary">
                  {t.note}
                </Text>
              ) : null}
            </View>
          </View>
        ))}
      </Card>

      <View style={{ gap: space.sm }}>
        {paid ? <Button label="Download receipt (PDF)" icon="document-text-outline" variant="secondary" onPress={invoice} loading={invoiceBusy} /> : null}
        <Button label="Get help with this booking" icon="help-buoy-outline" variant="secondary" onPress={() => router.push({ pathname: '/support', params: { ref: b.reference } })} />
        {b.canCancel ? <Button label="Cancel booking" variant="danger" onPress={() => setCancelOpen(true)} /> : null}
      </View>

      <Modal visible={cancelOpen} transparent animationType="slide" onRequestClose={() => setCancelOpen(false)}>
        <View style={[styles.backdrop, { backgroundColor: c.overlay }]}>
          <View style={[styles.sheet, { backgroundColor: c.surface }]}>
            <Text variant="title">Cancel {b.reference}?</Text>
            {b.cancellationPreview ? (
              <Card style={{ gap: space.xs, backgroundColor: c.surfaceSunken }}>
                <KeyValue label="Refund by policy (after Paradise approves)" value={rupees(b.cancellationPreview.refundPaise)} strong tone="success" />
                {b.cancellationPreview.chargedPaise > 0 ? <KeyValue label="Cancellation charge" value={rupees(b.cancellationPreview.chargedPaise)} /> : null}
                <Divider />
                <Text variant="caption" tone="secondary">
                  {b.cancellationPreview.policy}
                </Text>
              </Card>
            ) : null}
            <Field label="Reason" value={reason} onChangeText={setReason} placeholder="e.g. Plans changed" />
            <Button label="Yes, cancel booking" variant="danger" onPress={doCancel} loading={cancel.isPending} disabled={reason.trim().length < 3} />
            <Button label="Keep booking" variant="ghost" onPress={() => setCancelOpen(false)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  trip: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  timelineRow: { flexDirection: 'row', gap: space.md },
  node: { width: 10, height: 10, borderRadius: 5, marginTop: 4 },
  line: { width: 2, flex: 1, marginTop: 2 },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { padding: space.xl, paddingBottom: space.xxxl, gap: space.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
});
