import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { errorMessage } from '@/api/client';
import { useDemoPayment } from '@/api/hooks';
import { rupees } from '@/lib/format';
import { interact } from '@/lib/feedback';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { Booking } from '@shared/api-types';
import { Button, type IconName } from './Button';
import { Field } from './Input';
import { showPaymentResult } from './PaymentResult';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';
import { SlideToConfirm } from './SlideToConfirm';
import { Chip } from './Surface';
import { Text } from './Text';

/*
 * TEMPORARY test checkout (D-027). Shown only while the API runs with DEMO_PAYMENTS=true in development and no
 * Razorpay keys are set. No money moves: the server records a 'DEMO' payment, clearly labelled everywhere.
 * The QR below only LOOKS like a QR code. It encodes nothing, so a UPI app can't pay anyone with it.
 */

type Method = 'upi' | 'card' | 'netbanking';
const METHODS: { id: Method; label: string; icon: IconName }[] = [
  { id: 'upi', label: 'UPI', icon: 'qr-code-outline' },
  { id: 'card', label: 'Card', icon: 'card-outline' },
  { id: 'netbanking', label: 'Net banking', icon: 'business-outline' },
];
const BANKS = ['SBI', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak', 'PNB'];
const N = 29;

/** Deterministic pseudo-random bits from a string (so the same booking always shows the same picture). */
function seeded(text: string) {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A QR-looking pattern (finder squares, timing lines, random modules). Not a real code: it can't be scanned to pay. */
function FakeQr({ seed, size }: { seed: string; size: number }) {
  const runs = useMemo(() => {
    const rand = seeded(seed);
    const dark: boolean[][] = Array.from({ length: N }, () => Array<boolean>(N).fill(false));
    const finder = (r0: number, c0: number) => {
      for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) dark[r0 + r]![c0 + c] = r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
    };
    const reserved = (r: number, c: number) => (r < 8 && c < 8) || (r < 8 && c >= N - 8) || (r >= N - 8 && c < 8) || r === 6 || c === 6;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (!reserved(r, c)) dark[r]![c] = rand() < 0.48;
    for (let i = 8; i < N - 8; i++) {
      dark[6]![i] = i % 2 === 0;
      dark[i]![6] = i % 2 === 0;
    }
    finder(0, 0);
    finder(0, N - 7);
    finder(N - 7, 0);
    // Merge each row's dark cells into runs: far fewer views to draw.
    const out: { r: number; c: number; len: number }[] = [];
    for (let r = 0; r < N; r++) {
      let c = 0;
      while (c < N) {
        if (!dark[r]![c]) {
          c++;
          continue;
        }
        const start = c;
        while (c < N && dark[r]![c]) c++;
        out.push({ r, c: start, len: c - start });
      }
    }
    return out;
  }, [seed]);
  const cell = size / N;
  return (
    <View style={{ width: size, height: size }} accessibilityLabel="Test QR code (not a real payment code)">
      {runs.map((x, i) => (
        <View key={i} style={{ position: 'absolute', backgroundColor: '#111', left: x.c * cell, top: x.r * cell, width: x.len * cell + 0.6, height: cell + 0.6 }} />
      ))}
      <View style={styles.qrBadge}>
        <Text variant="caption" weight="extrabold" style={{ color: '#111', letterSpacing: 1 }}>
          TEST
        </Text>
      </View>
    </View>
  );
}

export function TestCheckout({ b, visible, onClose, onRetry }: { b: Booking; visible: boolean; onClose: () => void; onRetry: () => void }) {
  const c = useTheme();
  const pay = useDemoPayment(b.id);
  const [method, setMethod] = useState<Method>('upi');
  const [card, setCard] = useState({ number: '4111 1111 1111 1111', expiry: '12/30', cvv: '123', name: b.customer.name });
  const [bank, setBank] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const [sliding, setSliding] = useState(false);
  // Slide to pay: resolves once the booking is confirmed; throws (the thumb springs back) if it is not.
  const amount = rupees(b.breakdown.payablePaise);
  // The sheet goes and the big result takes over (it sits above the app, below this sheet).
  const succeeded = () => {
    onClose();
    showPaymentResult({ kind: 'success', amount, reference: b.reference });
  };
  const failed = (message: string) => {
    onClose();
    showPaymentResult({ kind: 'failure', amount, reference: b.reference, message, onRetry });
  };
  const payBySlide = async () => {
    setSliding(true);
    try {
      const after = await pay.mutateAsync({ method, outcome: 'SUCCESS' });
      if (after.status !== 'CONFIRMED') throw new Error('The booking could not be confirmed.');
      setSliding(false);
      succeeded();
    } catch (err) {
      setSliding(false);
      failed(`${errorMessage(err)} No money was taken (test mode).`);
      throw err;
    }
  };

  const run = async (outcome: 'SUCCESS' | 'FAILURE') => {
    setProcessing(true);
    // A short pause so the flow feels like a real gateway.
    await new Promise((r) => setTimeout(r, 1200));
    try {
      const after = await pay.mutateAsync({ method, outcome });
      if (outcome === 'SUCCESS' && after.status === 'CONFIRMED') succeeded();
      else failed('The bank declined this test payment. No money was taken.');
    } catch (err) {
      failed(`${errorMessage(err)} No money was taken (test mode).`);
    } finally {
      setProcessing(false);
    }
  };

  const cardOk = card.number.replace(/\D/g, '').length >= 12 && /^\d{2}\/\d{2}$/.test(card.expiry) && card.cvv.length >= 3;
  const canPay = method === 'upi' || (method === 'card' ? cardOk : Boolean(bank));

  return (
    <Sheet visible={visible} onClose={processing || sliding ? () => undefined : onClose} title={`Pay ${rupees(b.breakdown.payablePaise)}`} subtitle={`Booking ${b.reference}`}>
      <View style={[styles.banner, { backgroundColor: c.warningSoft, borderColor: c.warning }]}>
        <Ionicons name="flask-outline" size={18} color={c.warning} />
        <Text variant="small" weight="semibold" style={{ flex: 1 }}>
          Test mode: no real money is charged. Real UPI, card and bank payments start once Razorpay is connected.
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {METHODS.map((m) => {
          const on = method === m.id;
          return (
            <PressableScale
              key={m.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              disabled={processing}
              onPress={() => (method !== m.id && interact('optionSelect'), setMethod(m.id))}
              style={[styles.method, { backgroundColor: on ? c.accentSoft : c.surfaceSunken, borderColor: on ? c.accent : c.border, borderWidth: on ? 2 : StyleSheet.hairlineWidth }]}
            >
              <Ionicons name={m.icon} size={22} color={on ? c.accentText : c.textSecondary} />
              <Text variant="small" weight="bold" tone={on ? 'accent' : 'secondary'}>
                {m.label}
              </Text>
            </PressableScale>
          );
        })}
      </View>

      {method === 'upi' ? (
        <Animated.View key="upi" entering={FadeIn.duration(160)} style={{ alignItems: 'center', gap: space.sm }}>
          <View style={styles.qrCard}>
            <FakeQr seed={b.reference} size={196} />
          </View>
          <Text variant="small" tone="secondary" align="center">
            Test QR for {b.reference}. Scanning it with a UPI app does nothing.{'\n'}Tap below to act out the payment.
          </Text>
        </Animated.View>
      ) : method === 'card' ? (
        <Animated.View key="card" entering={FadeIn.duration(160)} style={{ gap: space.md }}>
          <Field label="Card number (test)" icon="card-outline" value={card.number} onChangeText={(v) => setCard((x) => ({ ...x, number: v }))} keyboardType="number-pad" />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Field label="Expiry" value={card.expiry} onChangeText={(v) => setCard((x) => ({ ...x, expiry: v }))} placeholder="MM/YY" maxLength={5} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="CVV" value={card.cvv} onChangeText={(v) => setCard((x) => ({ ...x, cvv: v.replace(/\D/g, '') }))} keyboardType="number-pad" maxLength={4} secure />
            </View>
          </View>
          <Field label="Name on card" value={card.name} onChangeText={(v) => setCard((x) => ({ ...x, name: v }))} />
          <Text variant="caption" tone="tertiary">
            Test card details stay on this phone. They are never sent anywhere. Do not type a real card here.
          </Text>
        </Animated.View>
      ) : (
        <Animated.View key="nb" entering={FadeIn.duration(160)} style={{ gap: space.sm }}>
          <Text variant="label" tone="secondary">
            Choose your bank (test)
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {BANKS.map((x) => (
              <Chip key={x} label={x} icon="business-outline" selected={bank === x} onPress={() => setBank(x)} />
            ))}
          </View>
        </Animated.View>
      )}

      {processing ? (
        <View style={styles.processing}>
          <ActivityIndicator color={c.accent} />
          <Text tone="secondary">Processing test payment…</Text>
        </View>
      ) : (
        <View style={{ gap: space.sm }}>
          <SlideToConfirm
            kind="payment"
            label={method === 'upi' ? `Slide when paid · ${rupees(b.breakdown.payablePaise)}` : `Slide to pay ${rupees(b.breakdown.payablePaise)}`}
            confirmingLabel="Paying"
            doneLabel={`Paid ${rupees(b.breakdown.payablePaise)} · confirmed`}
            disabled={!canPay || !b.canPay}
            onConfirm={payBySlide}
            feedback={false}
          />
          <Button label="Simulate a failed payment" variant="ghost" size="md" disabled={!canPay || sliding} onPress={() => void run('FAILURE')} />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md, borderWidth: 1 },
  method: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: space.md, borderRadius: radius.lg, minHeight: 72 },
  qrCard: { backgroundColor: '#fff', padding: 14, borderRadius: radius.lg },
  qrBadge: { position: 'absolute', left: '50%', top: '50%', transform: [{ translateX: -26 }, { translateY: -13 }], width: 52, height: 26, borderRadius: 6, backgroundColor: '#F3DDAE', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
  processing: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.lg },
});
