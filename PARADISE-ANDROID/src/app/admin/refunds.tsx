import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { errorMessage } from '@/api/client';
import { useRefundDecision, useRefundRequests } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { EmptyState, ErrorState, Skeleton, toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { SegmentedControl } from '@/components/SegmentedControl';
import { Card, KeyValue, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { dateTime, rupees } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { enter } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { StaffRefundRequest } from '@shared/api-types';

/*
 * Refund approval (D-037). Every refund (cancellation, deposit return, payment error) waits here. Only an admin
 * approves it, typing the amount (pre-filled with the suggestion, at most what is still refundable), or rejects it
 * with a note that the customer sees. Staff can see the list.
 */

const toPaise = (text: string) => Math.round(Number(text.replace(/[,\s₹]/g, '')) * 100);
const toRupeesText = (paise: number) => (paise / 100).toFixed(paise % 100 ? 2 : 0);

function Decide({ r }: { r: StaffRefundRequest }) {
  const decide = useRefundDecision();
  const [mode, setMode] = useState<'approve' | 'reject'>('approve');
  const [amount, setAmount] = useState(() => toRupeesText(Math.min(r.suggestedPaise, r.refundablePaise)));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const paise = toPaise(amount);
  const valid = Number.isFinite(paise) && paise >= 100 && paise <= r.refundablePaise;

  const run = (approve: boolean) =>
    decide.mutate(
      { id: r.id, approve, amountPaise: approve ? paise : undefined, note: note.trim() || undefined },
      {
        onSuccess: () => {
          haptic.success();
          toast(approve ? `Refund of ${rupees(paise)} approved` : 'Refund rejected', 'success');
        },
        onError: (err) => {
          haptic.error();
          setError(errorMessage(err));
        },
      },
    );

  const submit = () => {
    setError(undefined);
    if (mode === 'approve') {
      if (!valid) return setError(`Enter an amount from ₹1 to ${rupees(r.refundablePaise)}.`);
      Alert.alert('Approve refund?', `${rupees(paise)} goes back to the customer for ${r.bookingReference}.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Approve', onPress: () => run(true) },
      ]);
    } else {
      if (note.trim().length < 3) return setError('Tell the customer why there is no refund.');
      run(false);
    }
  };

  return (
    <View style={{ gap: space.md }}>
      <SegmentedControl
        options={[
          { key: 'approve', label: 'Approve' },
          { key: 'reject', label: 'No refund' },
        ]}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setError(undefined);
        }}
      />
      {mode === 'approve' ? (
        <Field
          label="Refund amount (₹)"
          icon="cash-outline"
          value={amount}
          onChangeText={(t) => setAmount(t.replace(/[^\d.]/g, ''))}
          keyboardType="decimal-pad"
          hint={`Suggested ${rupees(r.suggestedPaise)} · at most ${rupees(r.refundablePaise)}`}
          error={amount && !valid ? `From ₹1 to ${rupees(r.refundablePaise)}` : undefined}
        />
      ) : null}
      <Field
        label={mode === 'approve' ? 'Note to the customer (optional)' : 'Why no refund? (sent to the customer)'}
        icon="chatbubble-outline"
        value={note}
        onChangeText={setNote}
        maxLength={300}
        multiline
        error={error}
      />
      <Button
        label={mode === 'approve' ? `Approve ${valid ? rupees(paise) : ''}`.trim() : 'Reject refund'}
        icon={mode === 'approve' ? 'checkmark' : 'close'}
        variant={mode === 'approve' ? 'primary' : 'danger'}
        onPress={submit}
        loading={decide.isPending}
        disabled={mode === 'approve' && !valid}
      />
    </View>
  );
}

function RequestCard({ r, i, canDecide }: { r: StaffRefundRequest; i: number; canDecide: boolean }) {
  const c = useTheme();
  return (
    <Animated.View entering={enter(i)}>
      <Card style={{ gap: space.sm, borderColor: r.status === 'PENDING' ? c.warning : c.border }}>
        <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
          <Pill label={r.status === 'PENDING' ? 'Waiting' : r.status === 'APPROVED' ? 'Approved' : 'Rejected'} tone={r.status === 'PENDING' ? 'warning' : r.status === 'APPROVED' ? 'success' : 'danger'} />
          <Pill label={r.purposeLabel} />
        </View>
        <Text variant="heading" onPress={() => router.push({ pathname: '/staff/booking/[id]', params: { id: r.bookingId } })}>
          {r.bookingReference} · {r.customerName ?? 'Customer'}
        </Text>
        <Text variant="small" tone="secondary">
          {r.vehicleName ?? 'Car'} · asked by {r.requestedBy} · {dateTime(r.createdAt)}
        </Text>
        <View style={{ padding: space.sm, borderRadius: radius.md, backgroundColor: c.surfaceSunken }}>
          <Text variant="small">{r.reason}</Text>
        </View>
        <KeyValue label="Paid" value={rupees(r.paidPaise)} />
        <KeyValue label={r.status === 'APPROVED' ? 'Refunded' : 'Suggested'} value={rupees(r.status === 'APPROVED' ? (r.approvedPaise ?? 0) : r.suggestedPaise)} strong tone="accent" />
        {r.status !== 'PENDING' ? (
          <Text variant="caption" tone="tertiary">
            {r.status === 'APPROVED' ? 'Approved' : 'Rejected'} by {r.decidedBy ?? 'Admin'}
            {r.decidedAt ? ` · ${dateTime(r.decidedAt)}` : ''}
            {r.note ? ` · “${r.note}”` : ''}
          </Text>
        ) : canDecide ? (
          <Decide r={r} />
        ) : (
          <Text variant="caption" tone="tertiary">
            Waiting for an admin to approve.
          </Text>
        )}
      </Card>
    </Animated.View>
  );
}

export default function AdminRefunds() {
  const role = useSession((s) => s.user?.role);
  const [tab, setTab] = useState<'PENDING' | 'DECIDED'>('PENDING');
  const q = useRefundRequests(tab);
  const items = q.data?.items;
  const canDecide = role === 'ADMIN';
  return (
    <Screen back title="Refunds" subtitle={canDecide ? 'No refund goes out until you approve it' : 'An admin approves every refund'} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <SegmentedControl
        options={[
          { key: 'PENDING', label: 'Waiting' },
          { key: 'DECIDED', label: 'Decided' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {q.isLoading ? (
        <Skeleton height={260} rounded={radius.xl} />
      ) : q.error && !items ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !items?.length ? (
        <EmptyState icon="return-down-back-outline" title={tab === 'PENDING' ? 'No refunds waiting' : 'No decisions yet'} body={tab === 'PENDING' ? 'Cancellations, deposit returns and payment errors appear here for approval.' : undefined} />
      ) : (
        items.map((r, i) => <RequestCard key={r.id} r={r} i={i} canDecide={canDecide} />)
      )}
    </Screen>
  );
}
