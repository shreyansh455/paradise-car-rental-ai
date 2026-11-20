import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import { API_URL, errorMessage } from '@/api/client';
import { useStaffAction, useStaffBooking } from '@/api/hooks';
import { refreshAccessToken, useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Checkbox';
import { ErrorState, Skeleton, toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { PriceBreakdown } from '@/components/PriceBreakdown';
import { Screen } from '@/components/Screen';
import { Card, KeyValue, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { countdown, dateTime, prettyPhone, rupees } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { DOC_LABEL, STATUS } from '@/lib/status';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { DocumentType, StaffBookingDocument } from '@shared/api-types';

/** Document photos are fetched with the staff member's token and never cached to disk. */
function DocImage({ doc, onOpen }: { doc: StaffBookingDocument; onOpen: (d: StaffBookingDocument) => void }) {
  const c = useTheme();
  const token = useSession((s) => s.accessToken);
  const [retry, setRetry] = useState(0);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`View ${DOC_LABEL[doc.type]}`} onPress={() => onOpen(doc)} style={[styles.doc, { borderColor: doc.status === 'REJECTED' ? c.danger : c.border, backgroundColor: c.surfaceSunken }]}>
      <Image
        key={retry}
        source={{ uri: `${API_URL}${doc.filePath}`, headers: { Authorization: `Bearer ${token ?? ''}` } }}
        cachePolicy="none"
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        onError={() => {
          if (retry < 1) void refreshAccessToken().then(() => setRetry((r) => r + 1));
        }}
      />
      <View style={[styles.docLabel, { backgroundColor: c.overlay }]}>
        <Text variant="caption" weight="bold" style={{ color: '#fff' }}>
          {DOC_LABEL[doc.type]}
        </Text>
      </View>
    </Pressable>
  );
}

export default function StaffBookingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const q = useStaffBooking(id);
  const act = useStaffAction(id);
  const token = useSession((s) => s.accessToken);
  const [viewer, setViewer] = useState<StaffBookingDocument | null>(null);
  const [mode, setMode] = useState<'reject' | 'complete' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const [rejectDocs, setRejectDocs] = useState<DocumentType[]>([]);
  const [deduction, setDeduction] = useState('');
  const b = q.data;

  const run = async (action: Parameters<typeof act.mutateAsync>[0]['action'], body?: unknown, done?: string) => {
    try {
      await act.mutateAsync({ action, body });
      haptic.success();
      toast(done ?? 'Updated', 'success');
      setMode(null);
      setReason('');
    } catch (err) {
      haptic.error();
      toast(errorMessage(err), 'error');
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
        <Skeleton height={200} rounded={radius.lg} />
      </Screen>
    );
  }

  const s = STATUS[b.status];
  return (
    <Screen back title={b.reference} subtitle={`${s.label} · ${b.channel.replace('_', '-').toLowerCase()}`} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Card style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
          <Text variant="heading" style={{ flex: 1 }}>
            {b.vehicle.brand} {b.vehicle.name}
          </Text>
          <Pill label={s.label} tone={s.tone} />
        </View>
        <Text variant="small" tone="secondary">
          {dateTime(b.pickupAt)} → {dateTime(b.dropAt)} · {b.pickupCity}
          {b.unitRegistration ? ` · ${b.unitRegistration}` : ''}
        </Text>
        {b.status === 'IN_REVIEW' && b.reviewExpiresAt ? (
          <Text variant="small" tone="warning" weight="bold">
            Review within {countdown(b.reviewExpiresAt) || 'now'} or the car is released.
          </Text>
        ) : null}
      </Card>

      <Card style={{ gap: 2 }}>
        <Text variant="label" tone="secondary" style={{ marginBottom: space.xs }}>
          Driver
        </Text>
        <KeyValue label="Name" value={b.customer.name} />
        <Pressable onPress={() => void Linking.openURL(`tel:${b.customer.phone}`)}>
          <KeyValue label="Mobile" value={prettyPhone(b.customer.phone)} tone="accent" />
        </Pressable>
        <KeyValue label="Emergency" value={prettyPhone(b.customer.emergencyContact)} />
        {b.customer.email ? <KeyValue label="Email" value={b.customer.email} /> : null}
        <Text variant="small" tone="secondary" style={{ marginTop: space.xs }}>
          {b.customer.address}
        </Text>
      </Card>

      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Documents
        </Text>
        {b.documents.length ? (
          <View style={styles.docGrid}>
            {b.documents.map((d) => (
              <DocImage key={d.id} doc={d} onOpen={setViewer} />
            ))}
          </View>
        ) : (
          <Text variant="small" tone="secondary">
            No documents on file{b.channel !== 'APP' ? ' (checked in person)' : ''}.
          </Text>
        )}
      </View>

      <PriceBreakdown b={b.breakdown} />
      {b.payments.length ? (
        <Card>
          {b.payments.map((p) => (
            <KeyValue key={p.id} label={`${p.status} · ${p.method ?? 'online'}`} value={rupees(p.amountPaise)} />
          ))}
          {b.refunds.map((r) => (
            <KeyValue key={r.id} label={`Refund ${r.status.toLowerCase()} · ${r.reason}`} value={`−${rupees(r.amountPaise)}`} tone="success" />
          ))}
        </Card>
      ) : null}

      <View style={{ gap: space.sm }}>
        {b.status === 'IN_REVIEW' && (
          <>
            <Button label="Approve documents" icon="checkmark-circle" onPress={() => run('approve', {}, 'Approved. The customer has been asked to pay.')} loading={act.isPending && !mode} />
            <Button label="Reject" variant="danger" onPress={() => setMode('reject')} />
          </>
        )}
        {b.status === 'APPROVED' && <Button label="Reject" variant="danger" onPress={() => setMode('reject')} />}
        {b.status === 'CONFIRMED' && (
          <>
            <Button label="Hand over car (start trip)" icon="key-outline" onPress={() => run('start', {}, 'Trip started')} loading={act.isPending && !mode} />
            <Button label="Cancel booking" variant="danger" onPress={() => setMode('cancel')} />
          </>
        )}
        {b.status === 'ON_RENT' && <Button label="Car returned (complete)" icon="flag-outline" onPress={() => setMode('complete')} />}
      </View>

      <Modal visible={Boolean(mode)} transparent animationType="slide" onRequestClose={() => setMode(null)}>
        <View style={[styles.backdrop, { backgroundColor: c.overlay }]}>
          <View style={[styles.sheet, { backgroundColor: c.surface }]}>
            {mode === 'reject' && (
              <>
                <Text variant="title">Reject request</Text>
                <Field label="Reason shown to the customer" value={reason} onChangeText={setReason} multiline placeholder="e.g. The licence photo is blurry. Please upload a clearer one." />
                <Text variant="label" tone="secondary">
                  Ask to re-upload
                </Text>
                {b.documents.map((d) => (
                  <Checkbox key={d.id} label={DOC_LABEL[d.type]} checked={rejectDocs.includes(d.type)} onChange={(on) => setRejectDocs((x) => (on ? [...x, d.type] : x.filter((t) => t !== d.type)))} />
                ))}
                <Button label="Reject and notify" variant="danger" disabled={reason.trim().length < 5} loading={act.isPending} onPress={() => run('reject', { reason: reason.trim(), rejectDocuments: rejectDocs }, 'Rejected. The customer was notified.')} />
              </>
            )}
            {mode === 'complete' && (
              <>
                <Text variant="title">Car returned</Text>
                <Text tone="secondary">Deposit held: {rupees(b.breakdown.securityDepositPaise)}. The rest is refunded automatically.</Text>
                <Field label="Deduction (₹, optional)" value={deduction} onChangeText={(t) => setDeduction(t.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="0" />
                {Number(deduction) > 0 ? <Field label="Reason for deduction" value={reason} onChangeText={setReason} placeholder="e.g. Fuel not refilled" /> : null}
                <Button
                  label="Complete and refund deposit"
                  loading={act.isPending}
                  disabled={Number(deduction) > 0 && reason.trim().length < 3}
                  onPress={() => run('complete', { deductionPaise: Number(deduction || 0) * 100, deductionReason: reason.trim() || undefined }, 'Trip completed')}
                />
              </>
            )}
            {mode === 'cancel' && (
              <>
                <Text variant="title">Cancel on behalf of Paradise</Text>
                <Text tone="secondary">The customer gets a full refund.</Text>
                <Field label="Reason shown to the customer" value={reason} onChangeText={setReason} multiline />
                <Button label="Cancel and refund" variant="danger" loading={act.isPending} disabled={reason.trim().length < 5} onPress={() => run('cancel', { reason: reason.trim(), refund: 'FULL' }, 'Cancelled and refunded')} />
              </>
            )}
            <Button label="Close" variant="ghost" onPress={() => setMode(null)} />
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(viewer)} transparent animationType="fade" onRequestClose={() => setViewer(null)}>
        <Pressable style={[styles.viewer, { backgroundColor: 'rgba(0,0,0,0.92)' }]} onPress={() => setViewer(null)} accessibilityLabel="Close document">
          {viewer ? <Image source={{ uri: `${API_URL}${viewer.filePath}`, headers: { Authorization: `Bearer ${token ?? ''}` } }} cachePolicy="none" style={{ width: '100%', height: '80%' }} contentFit="contain" /> : null}
          <Text style={{ color: '#fff' }}>{viewer ? DOC_LABEL[viewer.type] : ''} · tap to close</Text>
        </Pressable>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  docGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  doc: { width: '48.5%', aspectRatio: 1.5, borderRadius: radius.md, borderWidth: 1.5, overflow: 'hidden' },
  docLabel: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.sm, paddingVertical: 4 },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { padding: space.xl, paddingBottom: space.xxxl, gap: space.md, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  viewer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg },
});
