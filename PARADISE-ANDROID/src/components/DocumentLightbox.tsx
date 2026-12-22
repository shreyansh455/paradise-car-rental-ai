import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { API_URL, errorMessage } from '@/api/client';
import { useReviewDocument } from '@/api/hooks';
import { useSession } from '@/auth/session';
import { Button } from './Button';
import { toast } from './Feedback';
import { Field } from './Input';
import { Pill } from './Surface';
import { Text } from './Text';
import { DOC_LABEL } from '@/lib/status';
import { space } from '@/theme/tokens';
import type { StaffBookingDocument } from '@shared/api-types';

function docStatusMeta(doc: StaffBookingDocument): { label: string; tone: 'success' | 'warning' | 'danger'; note: string | null } {
  const reupload = doc.status === 'REJECTED' && Boolean(doc.rejectionReason?.startsWith('REUPLOAD_REQUIRED:'));
  const note = doc.rejectionReason ? doc.rejectionReason.replace(/^REUPLOAD_REQUIRED:\s*/, '') : null;
  if (doc.status === 'VERIFIED') return { label: 'Verified', tone: 'success', note: null };
  if (reupload) return { label: 'Re-upload needed', tone: 'warning', note };
  if (doc.status === 'REJECTED') return { label: 'Rejected', tone: 'danger', note };
  return { label: 'Pending', tone: 'warning', note: null };
}

/**
 * Protected full-screen document lightbox with pinch-to-zoom, pan, rotate, prev/next navigation,
 * and inline Approve / Re-upload / Reject verification controls.
 */
export function DocumentLightbox({
  bookingId,
  docs,
  index,
  canReview,
  onChangeIndex,
  onClose,
}: {
  bookingId: string;
  docs: StaffBookingDocument[];
  index: number | null;
  canReview: boolean;
  onChangeIndex: (i: number) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const token = useSession((s) => s.accessToken);
  const review = useReviewDocument(bookingId);
  const [rot, setRot] = useState(0);
  const [reasonMode, setReasonMode] = useState<'REJECT' | 'REUPLOAD' | null>(null);
  const [reason, setReason] = useState('');

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  const doc = index !== null ? docs[index] : undefined;

  const resetTransform = () => {
    scale.set(withTiming(1, { duration: 150 }));
    savedScale.set(1);
    tx.set(withTiming(0, { duration: 150 }));
    ty.set(withTiming(0, { duration: 150 }));
    savedTx.set(0);
    savedTy.set(0);
    setRot(0);
  };

  useEffect(() => {
    scale.set(1);
    savedScale.set(1);
    tx.set(0);
    ty.set(0);
    savedTx.set(0);
    savedTy.set(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id]);

  const navigateDoc = (next: number) => {
    setRot(0);
    setReasonMode(null);
    setReason('');
    onChangeIndex(next);
  };

  const pinch = usePinchGesture({
    onUpdate: (e) => {
      scale.set(Math.min(5, Math.max(0.75, savedScale.get() * e.scale)));
    },
    onDeactivate: () => {
      if (scale.get() < 1) {
        scale.set(withTiming(1, { duration: 150 }));
        savedScale.set(1);
        tx.set(withTiming(0, { duration: 150 }));
        ty.set(withTiming(0, { duration: 150 }));
        savedTx.set(0);
        savedTy.set(0);
      } else {
        savedScale.set(scale.get());
      }
    },
  });

  const pan = usePanGesture({
    minPointers: 1,
    maxPointers: 2,
    onUpdate: (e) => {
      if (scale.get() > 1) {
        tx.set(savedTx.get() + e.translationX);
        ty.set(savedTy.get() + e.translationY);
      }
    },
    onDeactivate: () => {
      savedTx.set(tx.get());
      savedTy.set(ty.get());
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan);

  const imgStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: scale.get() }],
  }));

  const submitReview = async (action: 'APPROVE' | 'REJECT' | 'REUPLOAD') => {
    if (!doc) return;
    if (action === 'REJECT' && reason.trim().length < 3) {
      toast('Enter a rejection reason (at least 3 characters).', 'error');
      return;
    }
    try {
      await review.mutateAsync({ docId: doc.id, action, reason: reason.trim() || undefined });
      toast(action === 'APPROVE' ? 'Document approved' : action === 'REUPLOAD' ? 'Re-upload requested' : 'Document rejected', 'success');
      setReasonMode(null);
      setReason('');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  if (!doc || index === null) return null;
  const meta = docStatusMeta(doc);

  return (
    <Modal visible animationType="fade" transparent={false} statusBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={[styles.root, { paddingTop: Math.max(insets.top, space.sm), paddingBottom: Math.max(insets.bottom, space.sm) }]}>
        <View style={styles.topBar}>
          <View style={{ flex: 1 }}>
            <Text variant="heading" style={{ color: '#fff' }} numberOfLines={1}>
              {DOC_LABEL[doc.type]}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: 2 }}>
              <Pill label={meta.label} tone={meta.tone} />
              <Text variant="caption" style={{ color: 'rgba(255,255,255,0.7)' }}>
                {index + 1} / {docs.length}
              </Text>
            </View>
          </View>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close document viewer" style={styles.iconBtn}>
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
        </View>

        <View style={styles.stage}>
          <GestureDetector gesture={gesture}>
            <Animated.View style={[styles.imgWrap, imgStyle]}>
              <Image
                source={{ uri: `${API_URL}${doc.filePath}`, headers: { Authorization: `Bearer ${token ?? ''}` } }}
                cachePolicy="none"
                contentFit="contain"
                style={{ width: '100%', height: '100%', transform: [{ rotate: `${rot}deg` }] }}
              />
            </Animated.View>
          </GestureDetector>
          {docs.length > 1 ? (
            <>
              <Pressable accessibilityRole="button" accessibilityLabel="Previous document" onPress={() => navigateDoc((index - 1 + docs.length) % docs.length)} style={[styles.navBtn, { left: 10 }]}>
                <Ionicons name="chevron-back" size={22} color="#fff" />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Next document" onPress={() => navigateDoc((index + 1) % docs.length)} style={[styles.navBtn, { right: 10 }]}>
                <Ionicons name="chevron-forward" size={22} color="#fff" />
              </Pressable>
            </>
          ) : null}
        </View>

        <View style={styles.controls}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
            <Pressable style={styles.toolBtn} onPress={() => { const n = Math.max(0.75, scale.get() - 0.5); scale.set(withTiming(n)); savedScale.set(n); }}>
              <Ionicons name="remove" size={18} color="#fff" />
              <Text variant="caption" style={{ color: '#fff' }}>Out</Text>
            </Pressable>
            <Pressable style={styles.toolBtn} onPress={() => { const n = Math.min(5, scale.get() + 0.5); scale.set(withTiming(n)); savedScale.set(n); }}>
              <Ionicons name="add" size={18} color="#fff" />
              <Text variant="caption" style={{ color: '#fff' }}>Zoom</Text>
            </Pressable>
            <Pressable style={styles.toolBtn} onPress={() => setRot((r) => (r - 90) % 360)}>
              <Ionicons name="refresh-outline" size={16} color="#fff" style={{ transform: [{ scaleX: -1 }] }} />
              <Text variant="caption" style={{ color: '#fff' }}>Left</Text>
            </Pressable>
            <Pressable style={styles.toolBtn} onPress={() => setRot((r) => (r + 90) % 360)}>
              <Ionicons name="refresh-outline" size={16} color="#fff" />
              <Text variant="caption" style={{ color: '#fff' }}>Right</Text>
            </Pressable>
            <Pressable style={styles.toolBtn} onPress={resetTransform}>
              <Text variant="caption" style={{ color: '#fff' }}>Reset</Text>
            </Pressable>
          </ScrollView>

          {meta.note ? (
            <Text variant="caption" style={{ color: '#fca5a5' }}>
              Note: {meta.note}
            </Text>
          ) : null}

          {canReview ? (
            reasonMode ? (
              <View style={{ gap: space.xs }}>
                <Field
                  label={reasonMode === 'REJECT' ? 'Mandatory rejection reason' : 'Re-upload note (optional)'}
                  value={reason}
                  onChangeText={setReason}
                  placeholder={reasonMode === 'REJECT' ? 'Explain why this document was rejected…' : 'e.g. Blurry photo, please re-upload'}
                  maxLength={300}
                />
                <View style={{ flexDirection: 'row', gap: space.xs }}>
                  <View style={{ flex: 1 }}>
                    <Button label={reasonMode === 'REJECT' ? 'Confirm reject' : 'Request re-upload'} variant={reasonMode === 'REJECT' ? 'danger' : 'primary'} size="sm" loading={review.isPending} onPress={() => void submitReview(reasonMode)} />
                  </View>
                  <Button label="Cancel" variant="ghost" size="sm" fullWidth={false} onPress={() => { setReasonMode(null); setReason(''); }} />
                </View>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', gap: space.xs }}>
                <View style={{ flex: 1 }}>
                  <Button label={doc.status === 'VERIFIED' ? 'Approved' : 'Approve'} size="sm" icon="checkmark" loading={review.isPending} onPress={() => void submitReview('APPROVE')} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button label="Re-upload" size="sm" variant="secondary" icon="cloud-upload-outline" onPress={() => setReasonMode('REUPLOAD')} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button label="Reject" size="sm" variant="danger" icon="close" onPress={() => setReasonMode('REJECT')} />
                </View>
              </View>
            )
          ) : null}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#070709' },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.sm },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' },
  stage: { flex: 1, overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
  imgWrap: { width: '100%', height: '100%' },
  navBtn: { position: 'absolute', width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.65)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
  controls: { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.12)' },
  toolBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.12)' },
});
