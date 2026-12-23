import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PullToRefresh } from '@/components/PullToRefresh';
import { errorMessage } from '@/api/client';
import { type RefundListStatus, useMarkRefundProcessed, useRefundDecision, useRefundRequests } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { ConnectionPill } from '@/components/ConnectionPill';
import { EmptyState, ErrorState, Skeleton, toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { Screen } from '@/components/Screen';
import { SegmentedControl } from '@/components/SegmentedControl';
import { Card, Chip, KeyValue, Pill } from '@/components/Surface';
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

function RequestCard({ r, i, canDecide, canMarkProcessed }: { r: StaffRefundRequest; i: number; canDecide: boolean; canMarkProcessed: boolean }) {
  const c = useTheme();
  const mark = useMarkRefundProcessed();
  const isCompleted = r.status === 'APPROVED' && r.gatewayStatus === 'PROCESSED';
  const pillLabel =
    r.status === 'PENDING'
      ? 'Waiting'
      : isCompleted
        ? 'Completed'
        : r.status === 'APPROVED'
          ? r.gatewayStatus === 'FAILED'
            ? 'Payout failed'
            : 'Approved · Processing'
          : 'Rejected';
  const pillTone = isCompleted ? 'success' : r.status === 'APPROVED' ? (r.gatewayStatus === 'FAILED' ? 'danger' : 'accent') : r.status === 'REJECTED' ? 'danger' : 'warning';

  const confirmMarkPaid = () => {
    if (!r.pendingOfflineRefundId) return;
    Alert.alert('Mark counter refund paid?', `Confirm ${rupees(r.approvedPaise ?? r.suggestedPaise)} was returned to the customer.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm paid',
        onPress: () =>
          mark.mutate(r.pendingOfflineRefundId!, {
            onSuccess: () => {
              haptic.success();
              toast('Counter refund marked completed', 'success');
            },
            onError: (err) => toast(errorMessage(err), 'error'),
          }),
      },
    ]);
  };

  return (
    <Animated.View entering={enter(i)}>
      <Card style={{ gap: space.sm, borderColor: r.status === 'PENDING' ? c.warning : c.border }}>
        <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
          <Pill label={pillLabel} tone={pillTone} />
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
        <KeyValue label={isCompleted ? 'Refunded' : r.status === 'APPROVED' ? 'Approved' : 'Suggested'} value={rupees(r.status === 'APPROVED' ? (r.approvedPaise ?? 0) : r.suggestedPaise)} strong tone="accent" />
        {r.status !== 'PENDING' ? (
          <View style={{ gap: space.sm }}>
            <Text variant="caption" tone="tertiary">
              {r.status === 'APPROVED' ? (isCompleted ? 'Completed' : 'Approved') : 'Rejected'} by {r.decidedBy ?? 'Admin'}
              {r.decidedAt ? ` · ${dateTime(r.decidedAt)}` : ''}
              {r.note ? ` · “${r.note}”` : ''}
            </Text>
            {canMarkProcessed && r.pendingOfflineRefundId ? (
              <Button label="Mark counter refund paid" variant="secondary" icon="checkmark-done" loading={mark.isPending} onPress={confirmMarkPaid} />
            ) : null}
          </View>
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

const TABS: { key: RefundListStatus; label: string }[] = [
  { key: 'PENDING', label: 'Waiting' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'DECIDED', label: 'History' },
];

const CITIES = [
  { key: undefined, label: 'All branches' },
  { key: 'BHILAI', label: 'Bhilai' },
  { key: 'DURG', label: 'Durg' },
  { key: 'RAJNANDGAON', label: 'Rajnandgaon' },
] as const;

const ListGapMd = () => <View style={{ height: space.md }} />;

export default function AdminRefunds() {
  const user = useSession((s) => s.user);
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<RefundListStatus>('PENDING');
  const [city, setCity] = useState<string | undefined>(undefined);
  const q = useRefundRequests(tab, true, city);
  const items = q.data?.items ?? [];
  const canDecide = user?.role === 'ADMIN';
  const canMarkProcessed = Boolean(user && (user.role === 'ADMIN' || user.permissions.includes('payments:refund')));
  const keyExtractor = useCallback((r: StaffRefundRequest) => r.id, []);
  const renderItem = useCallback(
    ({ item, index }: { item: StaffRefundRequest; index: number }) => (
      <RequestCard r={item} i={index} canDecide={Boolean(canDecide)} canMarkProcessed={canMarkProcessed} />
    ),
    [canDecide, canMarkProcessed],
  );
  return (
    <Screen
      back
      scroll={false}
      title="Refunds"
      subtitle={canDecide ? 'Completed shows only after verified payout processing' : 'An admin approves every refund'}
      right={<ConnectionPill />}
    >
      <View style={{ paddingHorizontal: space.lg, gap: space.sm, paddingBottom: space.md }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {TABS.map((t) => (
            <Chip key={t.key} label={t.label} selected={tab === t.key} onPress={() => setTab(t.key)} />
          ))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {CITIES.map((ct) => (
            <Chip key={ct.label} label={ct.label} selected={city === ct.key} onPress={() => setCity(ct.key)} />
          ))}
        </ScrollView>
      </View>
      <PullToRefresh refreshing={q.isRefetching} onRefresh={() => void q.refetch()} transparent>
        {(pull) => (
          <FlashList
            data={items}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            ItemSeparatorComponent={ListGapMd}
            contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: insets.bottom + space.xl }}
            {...pull}
            ListEmptyComponent={
              q.isLoading ? (
                <Skeleton height={260} rounded={radius.xl} />
              ) : q.error && !q.data ? (
                <ErrorState error={q.error} onRetry={() => void q.refetch()} />
              ) : (
                <EmptyState icon="return-down-back-outline" title={tab === 'PENDING' ? 'No refunds waiting' : 'No refunds here'} body={tab === 'PENDING' ? 'Cancellations, deposit returns and payment errors appear here for approval.' : undefined} />
              )
            }
          />
        )}
      </PullToRefresh>
    </Screen>
  );
}
