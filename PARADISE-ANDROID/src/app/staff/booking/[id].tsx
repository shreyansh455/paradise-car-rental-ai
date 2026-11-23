import { Image } from 'expo-image';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { API_URL, ApiError, errorMessage } from '@/api/client';
import { useOdometerCorrection, useStaffAction, useStaffBooking, useUploadBookingDocument, useUploadBookingPhoto } from '@/api/hooks';
import { refreshAccessToken, useSession } from '@/auth/session';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Checkbox';
import { ErrorState, Skeleton, toast } from '@/components/Feedback';
import { Field } from '@/components/Input';
import { PriceBreakdown } from '@/components/PriceBreakdown';
import { Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { Card, KeyValue, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { countdown, dateTime, prettyPhone, rupees } from '@/lib/format';
import { km } from '@/lib/fleet';
import { choosePhoto } from '@/lib/pickPhoto';
import { interact, type Interaction } from '@/lib/feedback';
import { DOC_LABEL, STATUS } from '@/lib/status';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { BookingPhoto, DocumentType, StaffBooking, StaffBookingDocument } from '@shared/api-types';

type Viewing = { filePath: string; label: string };

const ACTION_FEEDBACK: Partial<Record<string, Interaction>> = {
  approve: 'adminApprove',
  reject: 'adminReject',
  start: 'pickupConfirmed',
  complete: 'returnConfirmed',
  cancel: 'adminDanger',
};

/** Condition photos for one stage, with an "add photo" tile while that stage is open. */
function PhotoStrip({ b, stage, onOpen, canAdd }: { b: StaffBooking; stage: BookingPhoto['stage']; onOpen: (v: Viewing) => void; canAdd: boolean }) {
  const c = useTheme();
  const token = useSession((st) => st.accessToken);
  const upload = useUploadBookingPhoto(b.id);
  const photos = b.handover.photos.filter((p) => p.stage === stage);
  const label = stage === 'PICKUP' ? 'Pickup photos' : 'Return photos';
  const add = async () => {
    const f = await choosePhoto(`${label}: front, back, both sides, dashboard`, stage.toLowerCase());
    if (!f) return;
    try {
      await upload.mutateAsync({ stage, file: f });
      interact('saved');
    } catch (err) {
      interact('actionFailed');
      toast(errorMessage(err), 'error');
    }
  };
  if (!photos.length && !canAdd) return null;
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="caption" tone="tertiary">
        {label} · {photos.length}
      </Text>
      <View style={styles.photoRow}>
        {photos.map((p, i) => (
          <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={`${label} ${i + 1}`} onPress={() => onOpen({ filePath: p.filePath, label: `${label} ${i + 1}` })} style={[styles.photo, { backgroundColor: c.surfaceSunken, borderColor: c.border }]}>
            <Image source={{ uri: `${API_URL}${p.filePath}`, headers: { Authorization: `Bearer ${token ?? ''}` } }} cachePolicy="memory" style={StyleSheet.absoluteFill} contentFit="cover" />
          </Pressable>
        ))}
        {canAdd ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Add ${label.toLowerCase()}`} onPress={() => void add()} disabled={upload.isPending} style={[styles.photo, styles.addPhoto, { borderColor: c.borderStrong }]}>
            <Ionicons name={upload.isPending ? 'cloud-upload-outline' : 'camera-outline'} size={22} color={c.accentText} />
            <Text variant="caption" tone="accent" weight="bold">
              {upload.isPending ? 'Uploading' : 'Add'}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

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

const DOC_TYPES: DocumentType[] = ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'];

/** Buttons to photograph a document the customer hasn't provided yet (open bookings only). */
function AddDocuments({ b }: { b: StaffBooking }) {
  const upload = useUploadBookingDocument();
  const [busy, setBusy] = useState<DocumentType | null>(null);
  const missing = DOC_TYPES.filter((t) => !b.documents.some((d) => d.type === t && d.status !== 'REJECTED'));
  if (!missing.length || ['COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(b.status)) return null;
  const add = async (type: DocumentType) => {
    const file = await choosePhoto(DOC_LABEL[type], type.toLowerCase());
    if (!file) return;
    setBusy(type);
    try {
      await upload.mutateAsync({ bookingId: b.id, type, file });
      interact('documentUploaded');
      toast(`${DOC_LABEL[type]} added`, 'success');
    } catch (err) {
      interact('actionFailed');
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {missing.map((t) => (
        <Button key={t} label={busy === t ? 'Uploading…' : DOC_LABEL[t]} icon="camera-outline" variant="secondary" size="sm" fullWidth={false} loading={busy === t} disabled={Boolean(busy)} onPress={() => void add(t)} />
      ))}
    </View>
  );
}

export default function StaffBookingDetail() {
  // Customers' licence and Aadhaar images are shown here: no screenshots, screen recording or recent-apps preview.
  usePreventScreenCapture('staff-booking-documents');
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useStaffBooking(id);
  const act = useStaffAction(id);
  const correct = useOdometerCorrection(id);
  const token = useSession((s) => s.accessToken);
  const isAdmin = useSession((s) => s.user?.role === 'ADMIN');
  const [viewer, setViewer] = useState<Viewing | null>(null);
  const [mode, setMode] = useState<'reject' | 'start' | 'complete' | 'cancel' | 'correct' | null>(null);
  const [unusual, setUnusual] = useState<string | null>(null);
  const [which, setWhich] = useState<'PICKUP' | 'RETURN'>('RETURN');
  const [odo, setOdo] = useState('');
  const [driver, setDriver] = useState('');
  const [reason, setReason] = useState('');
  const [rejectDocs, setRejectDocs] = useState<DocumentType[]>([]);
  const [deduction, setDeduction] = useState('');
  const [suggest, setSuggest] = useState('');
  const b = q.data;

  const run = async (action: Parameters<typeof act.mutateAsync>[0]['action'], body?: unknown, done?: string) => {
    try {
      await act.mutateAsync({ action, body });
      // Each decision has its own feel: approve (rich confirm), reject/cancel (warning), pickup/return (success).
      interact(ACTION_FEEDBACK[action] ?? 'saved');
      toast(done ?? 'Updated', 'success');
      setMode(null);
      setReason('');
      setUnusual(null);
    } catch (err) {
      // An unusual reading is not an error: show why, and let staff confirm it is right.
      if (err instanceof ApiError && err.code === 'ODOMETER_UNUSUAL') {
        interact('odometerUnusual');
        setUnusual(err.message);
      } else {
        interact('actionFailed');
        toast(errorMessage(err), 'error');
      }
    }
  };

  const saveCorrection = async () => {
    try {
      await correct.mutateAsync({ reading: which, km: Number(odo), reason: reason.trim() });
      interact('saved');
      toast('Reading corrected. The old value stays in the history.', 'success');
      setMode(null);
      setReason('');
    } catch (err) {
      interact('actionFailed');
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

      <Card onPress={() => router.push({ pathname: '/admin/car/[id]', params: { id: b.unitId } })} accessibilityLabel="Open this car's history" style={{ gap: 2 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: space.xs }}>
          <Text variant="label" tone="secondary">
            Car & km
          </Text>
          <Text variant="caption" tone="accent" weight="bold">
            Car history ›
          </Text>
        </View>
        <KeyValue label="Car" value={b.unitRegistration ?? 'Registration not set'} />
        <KeyValue label="Driven by" value={b.handover.drivenBy ?? '—'} />
        <KeyValue label="Odometer out" value={b.handover.odometerOutKm !== null ? km(b.handover.odometerOutKm) : '—'} />
        <KeyValue label="Odometer in" value={b.handover.odometerInKm !== null ? km(b.handover.odometerInKm) : '—'} />
        <KeyValue label="Driven this trip" value={b.handover.kmDriven !== null ? km(b.handover.kmDriven) : '—'} strong />
        {b.handover.handedOverAt ? (
          <Text variant="caption" tone="tertiary" style={{ marginTop: space.xs }}>
            Handed over {dateTime(b.handover.handedOverAt)}
            {b.handover.handedOverBy ? ` by ${b.handover.handedOverBy}` : ''}
            {b.handover.returnedAt ? ` · returned ${dateTime(b.handover.returnedAt)}${b.handover.returnedBy ? ` to ${b.handover.returnedBy}` : ''}` : ''}
          </Text>
        ) : null}
      </Card>

      {['CONFIRMED', 'ON_RENT', 'COMPLETED'].includes(b.status) || b.handover.photos.length ? (
        <Card style={{ gap: space.md }}>
          <Text variant="label" tone="secondary">
            Vehicle condition
          </Text>
          <PhotoStrip b={b} stage="PICKUP" onOpen={setViewer} canAdd={b.status === 'CONFIRMED' || b.status === 'ON_RENT'} />
          <PhotoStrip b={b} stage="RETURN" onOpen={setViewer} canAdd={b.status === 'ON_RENT' || b.status === 'COMPLETED'} />
          {!b.handover.photos.length ? (
            <Text variant="caption" tone="tertiary">
              Take photos of the front, back, both sides and the dashboard (fuel and km) at pickup and at return.
            </Text>
          ) : null}
        </Card>
      ) : null}

      {b.handover.readings.length ? (
        <Card style={{ gap: space.sm }}>
          <Text variant="label" tone="secondary">
            Odometer readings
          </Text>
          {b.handover.readings.map((r) => (
            <View key={r.id} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'baseline' }}>
              <Text variant="small" weight="semibold" style={{ width: 86 }}>
                {r.kind === 'PICKUP' ? 'Pickup' : r.kind === 'RETURN' ? 'Return' : r.kind === 'CORRECTION' ? 'Correction' : r.kind}
              </Text>
              <View style={{ flex: 1 }}>
                <Text variant="caption" tone="tertiary">
                  {dateTime(r.recordedAt)}
                  {r.recordedBy ? ` · ${r.recordedBy}` : ''}
                </Text>
                {r.reason ? (
                  <Text variant="caption" tone="secondary">
                    {r.reason}
                  </Text>
                ) : null}
              </View>
              <Text variant="small" weight="bold" tabular>
                {km(r.readingKm)}
              </Text>
            </View>
          ))}
          {isAdmin && (b.handover.odometerOutKm !== null || b.handover.odometerInKm !== null) ? (
            <Button
              label="Correct a reading"
              icon="create-outline"
              variant="ghost"
              size="sm"
              onPress={() => {
                const w = b.handover.odometerInKm !== null ? 'RETURN' : 'PICKUP';
                setWhich(w);
                setOdo(String((w === 'RETURN' ? b.handover.odometerInKm : b.handover.odometerOutKm) ?? ''));
                setReason('');
                setMode('correct');
              }}
            />
          ) : null}
        </Card>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="secondary">
          Documents
        </Text>
        {b.documents.length ? (
          <View style={styles.docGrid}>
            {b.documents.map((d) => (
              <DocImage key={d.id} doc={d} onOpen={(x) => setViewer({ filePath: x.filePath, label: DOC_LABEL[x.type] })} />
            ))}
          </View>
        ) : (
          <Text variant="small" tone="secondary">
            No documents on file{b.channel !== 'APP' ? ' (checked in person)' : ''}.
          </Text>
        )}
        <AddDocuments b={b} />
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
            <Button
              label="Hand over car (start trip)"
              icon="key-outline"
              onPress={() => {
                setOdo(String(b.handover.unitOdometerKm || ''));
                setDriver(b.customer.name);
                setUnusual(null);
                setMode('start');
              }}
            />
            <Button label="Cancel booking" variant="danger" onPress={() => setMode('cancel')} />
          </>
        )}
        {b.status === 'ON_RENT' && (
          <Button
            label="Car returned (complete)"
            icon="flag-outline"
            onPress={() => {
              setOdo('');
              setUnusual(null);
              setMode('complete');
            }}
          />
        )}
      </View>

      <Sheet visible={Boolean(mode)} onClose={() => setMode(null)}>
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
            {mode === 'start' && (
              <>
                <Text variant="title">Hand over the car</Text>
                <Text tone="secondary">Read the odometer on the dashboard. It was last at {km(b.handover.unitOdometerKm)}.</Text>
                <Field
                  label="Odometer now (km)"
                  icon="speedometer-outline"
                  value={odo}
                  onChangeText={(t) => {
                    setOdo(t.replace(/\D/g, ''));
                    setUnusual(null);
                  }}
                  keyboardType="number-pad"
                  autoFocus
                />
                <Field label="Who is driving" icon="person-outline" value={driver} onChangeText={setDriver} placeholder={b.customer.name} />
                <PhotoStrip b={b} stage="PICKUP" onOpen={setViewer} canAdd />
                {unusual ? <Unusual text={unusual} /> : null}
                <Button
                  label={unusual ? 'The reading is correct: hand over' : 'Hand over and start trip'}
                  icon="key-outline"
                  loading={act.isPending}
                  disabled={!odo || Number(odo) < b.handover.unitOdometerKm || driver.trim().length < 2}
                  onPress={() => run('start', { odometerOutKm: Number(odo), drivenBy: driver.trim(), confirmUnusual: Boolean(unusual) }, 'Trip started')}
                />
              </>
            )}
            {mode === 'complete' && (
              <>
                <Text variant="title">Car returned</Text>
                <Text tone="secondary">
                  Went out at {b.handover.odometerOutKm !== null ? km(b.handover.odometerOutKm) : km(b.handover.unitOdometerKm)}. Deposit held: {rupees(b.breakdown.securityDepositPaise)}; the rest is refunded automatically.
                </Text>
                <Field
                  label="Odometer at return (km)"
                  icon="speedometer-outline"
                  value={odo}
                  onChangeText={(t) => {
                    setOdo(t.replace(/\D/g, ''));
                    setUnusual(null);
                  }}
                  keyboardType="number-pad"
                  autoFocus
                />
                {odo && b.handover.odometerOutKm !== null && Number(odo) >= b.handover.odometerOutKm ? (
                  <Text variant="small" tone="accent" weight="bold">
                    {km(Number(odo) - b.handover.odometerOutKm)} driven on this trip
                  </Text>
                ) : null}
                <Field label="Deduction (₹, optional)" value={deduction} onChangeText={(t) => setDeduction(t.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="0" />
                {Number(deduction) > 0 ? <Field label="Reason for deduction" value={reason} onChangeText={setReason} placeholder="e.g. Fuel not refilled" /> : null}
                <PhotoStrip b={b} stage="RETURN" onOpen={setViewer} canAdd />
                {unusual ? <Unusual text={unusual} /> : null}
                <Button
                  label={unusual ? 'The reading is correct: complete' : 'Complete trip'}
                  loading={act.isPending}
                  disabled={!odo || Number(odo) < (b.handover.odometerOutKm ?? b.handover.unitOdometerKm) || (Number(deduction) > 0 && reason.trim().length < 3)}
                  onPress={() => run('complete', { odometerInKm: Number(odo), deductionPaise: Number(deduction || 0) * 100, deductionReason: reason.trim() || undefined, confirmUnusual: Boolean(unusual) }, 'Trip completed; deposit refund sent for admin approval')}
                />
                <Text variant="caption" tone="tertiary">
                  The deposit refund (deposit minus the deduction) waits for an admin to approve it and set the amount.
                </Text>
              </>
            )}
            {mode === 'cancel' && (
              <>
                <Text variant="title">Cancel on behalf of Paradise</Text>
                <Text tone="secondary">An admin approves the refund and sets the final amount. Suggest an amount, or leave it empty for a full refund.</Text>
                <Field label="Reason shown to the customer" value={reason} onChangeText={setReason} multiline />
                <Field label="Suggested refund (₹, optional)" value={suggest} onChangeText={(t) => setSuggest(t.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="Full refund" />
                <Button
                  label="Cancel booking"
                  variant="danger"
                  loading={act.isPending}
                  disabled={reason.trim().length < 5}
                  onPress={() => run('cancel', { reason: reason.trim(), refund: 'FULL', ...(suggest ? { refundPaise: Number(suggest) * 100 } : {}) }, 'Cancelled; refund sent for admin approval')}
                />
              </>
            )}
            {mode === 'correct' && (
              <>
                <Text variant="title">Correct a reading</Text>
                <Text tone="secondary">Admins only. The old value is kept in the history with your reason; nothing is deleted.</Text>
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  {(['PICKUP', 'RETURN'] as const)
                    .filter((w) => (w === 'PICKUP' ? b.handover.odometerOutKm : b.handover.odometerInKm) !== null)
                    .map((w) => (
                      <View key={w} style={{ flex: 1 }}>
                        <Button
                          label={w === 'PICKUP' ? 'Pickup reading' : 'Return reading'}
                          variant={which === w ? 'primary' : 'secondary'}
                          size="sm"
                          onPress={() => {
                            setWhich(w);
                            setOdo(String((w === 'RETURN' ? b.handover.odometerInKm : b.handover.odometerOutKm) ?? ''));
                          }}
                        />
                      </View>
                    ))}
                </View>
                <Field label="Correct reading (km)" icon="speedometer-outline" value={odo} onChangeText={(t) => setOdo(t.replace(/\D/g, ''))} keyboardType="number-pad" />
                <Field label="Reason (kept on record)" value={reason} onChangeText={setReason} placeholder="e.g. Typed 41,300 instead of 41,250" />
                <Button label="Confirm correction" variant="danger" loading={correct.isPending} disabled={!odo || reason.trim().length < 10} onPress={() => void saveCorrection()} />
              </>
            )}
            <Button label="Close" variant="ghost" onPress={() => setMode(null)} />
      </Sheet>

      <Modal visible={Boolean(viewer)} transparent animationType="fade" onRequestClose={() => setViewer(null)}>
        <Pressable style={[styles.viewer, { backgroundColor: 'rgba(0,0,0,0.92)' }]} onPress={() => setViewer(null)} accessibilityLabel="Close document">
          {viewer ? <Image source={{ uri: `${API_URL}${viewer.filePath}`, headers: { Authorization: `Bearer ${token ?? ''}` } }} cachePolicy="none" style={{ width: '100%', height: '80%' }} contentFit="contain" /> : null}
          <Text style={{ color: '#fff' }}>{viewer?.label ?? ''} · tap to close</Text>
        </Pressable>
      </Modal>
    </Screen>
  );
}

function Unusual({ text }: { text: string }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: c.warningSoft }}>
      <Ionicons name="alert-circle" size={18} color={c.warning} />
      <Text variant="small" style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  photo: { width: 76, height: 76, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  addPhoto: { alignItems: 'center', justifyContent: 'center', gap: 2, borderStyle: 'dashed', borderWidth: 1.5 },
  docGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  doc: { width: '48.5%', aspectRatio: 1.5, borderRadius: radius.md, borderWidth: 1.5, overflow: 'hidden' },
  docLabel: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.sm, paddingVertical: 4 },
  viewer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg },
});
