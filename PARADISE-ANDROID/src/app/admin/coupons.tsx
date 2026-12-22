import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCouponActions, useCouponAnalytics, useCoupons } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { Card, Pill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { rupees } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { CouponDiscountType } from '@shared/api-types';

export default function AdminCouponsScreen() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const user = useSession((s) => s.user);
  const canManage = user?.role === 'ADMIN' || Boolean(user?.permissions.includes('pricing:manage'));
  const canReports = user?.role === 'ADMIN' || Boolean(user?.permissions.includes('reports:view'));

  const [tab, setTab] = useState('ALL');
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<CouponDiscountType>('PERCENTAGE');
  const [value, setValue] = useState('10');
  const [err, setErr] = useState<string | null>(null);

  const list = useCoupons(tab);
  const analytics = useCouponAnalytics(canReports);
  const act = useCouponActions();
  const items = list.data?.items ?? [];

  const submitCreate = async () => {
    setErr(null);
    try {
      await act.create.mutateAsync({
        code: code.trim() ? code.trim().toUpperCase() : undefined,
        autoGenerateCode: !code.trim(),
        name: name.trim() || `${value}${type === 'PERCENTAGE' ? '%' : '₹'} Off`,
        discountType: type,
        discountValue: type === 'PERCENTAGE' ? Number(value) : Number(value) * 100,
        scope: 'ALL',
        unlimitedUses: false,
        maxTotalRedemptions: 100,
        maxUsesPerCustomer: 1,
        status: 'ACTIVE',
      });
      setCode('');
      setName('');
      setCreating(false);
    } catch (e) {
      setErr(errorMessage(e));
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[styles.head, { paddingTop: insets.top + space.sm, borderColor: c.border }]}>
        <IconButton icon="chevron-back" label="Go back" onPress={() => router.back()} />
        <Text variant="heading" style={{ flex: 1, textAlign: 'center' }}>
          Coupons
        </Text>
        {canManage ? <IconButton icon={creating ? 'close' : 'add'} label="New coupon" onPress={() => setCreating((v) => !v)} /> : <View style={{ width: 40 }} />}
      </View>

      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: insets.bottom + space.xl }}>
        {analytics.data ? (
          <Card style={{ gap: 4 }}>
            <Text variant="small" weight="bold">
              {analytics.data.activeCoupons} active / {analytics.data.totalCoupons} total · {analytics.data.totalRedemptions} redeemed
            </Text>
            <Text variant="caption" tone="secondary">
              Discount given {rupees(analytics.data.totalDiscountGivenPaise)} · Revenue {rupees(analytics.data.totalCouponRevenuePaise)}
            </Text>
            <Text variant="caption" tone="tertiary">
              Applied {analytics.data.appliedCheckoutCount} · Released {analytics.data.abandonedOrReleasedCount} · Failed {analytics.data.failedAttemptCount}
            </Text>
          </Card>
        ) : null}

        {creating ? (
          <Card style={{ gap: space.sm }}>
            <Text variant="small" weight="bold">
              Quick create coupon
            </Text>
            <TextInput value={code} onChangeText={setCode} autoCapitalize="characters" placeholder="Code (blank = auto-generate)" placeholderTextColor={c.textTertiary} style={[styles.input, { color: c.text, borderColor: c.border }]} />
            <TextInput value={name} onChangeText={setName} placeholder="Coupon name (e.g. Weekend 10% Off)" placeholderTextColor={c.textTertiary} style={[styles.input, { color: c.text, borderColor: c.border }]} />
            <View style={{ flexDirection: 'row', gap: space.xs }}>
              {(['PERCENTAGE', 'FIXED'] as const).map((t) => (
                <Pressable key={t} onPress={() => setType(t)} style={[styles.chip, { borderColor: type === t ? c.accent : c.border, backgroundColor: type === t ? c.accentSoft : 'transparent' }]}>
                  <Text variant="caption" weight="bold" tone={type === t ? 'accent' : 'secondary'}>
                    {t === 'PERCENTAGE' ? 'Percent %' : 'Fixed ₹'}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput value={value} onChangeText={setValue} keyboardType="number-pad" placeholder={type === 'PERCENTAGE' ? '10' : '500'} placeholderTextColor={c.textTertiary} style={[styles.input, { color: c.text, borderColor: c.border }]} />
            {err ? <Text variant="caption" tone="danger">{err}</Text> : null}
            <Button label="Create & activate" loading={act.create.isPending} onPress={() => void submitCreate()} />
          </Card>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
          {['ALL', 'ACTIVE', 'SCHEDULED', 'PAUSED', 'EXPIRED', 'EXHAUSTED'].map((s) => (
            <Pressable key={s} onPress={() => setTab(s)} style={[styles.chip, { borderColor: tab === s ? c.accent : c.border, backgroundColor: tab === s ? c.accentSoft : 'transparent' }]}>
              <Text variant="caption" weight="bold" tone={tab === s ? 'accent' : 'secondary'}>
                {s}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        {items.length === 0 ? (
          <Text tone="secondary">No coupons in this filter.</Text>
        ) : (
          items.map((cp) => (
            <Card key={cp.id} style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text variant="heading">{cp.code}</Text>
                <Pill label={cp.effectiveStatus} tone={cp.effectiveStatus === 'ACTIVE' ? 'success' : 'neutral'} />
              </View>
              <Text variant="small" weight="semibold">
                {cp.name} · {cp.discountType === 'PERCENTAGE' ? `${cp.discountValue}% OFF` : cp.discountType === 'FIXED' ? `${rupees(cp.discountValue)} OFF` : cp.addonBenefit}
              </Text>
              <Text variant="caption" tone="secondary">
                {cp.scope} · {cp.redeemedCount}/{cp.unlimitedUses ? '∞' : cp.maxTotalRedemptions ?? '—'} redeemed · {rupees(cp.totalDiscountGivenPaise)} given
              </Text>
              {canManage ? (
                <View style={{ flexDirection: 'row', gap: space.sm, marginTop: 4 }}>
                  <View style={{ flex: 1 }}>
                    <Button
                      label={cp.status === 'ACTIVE' ? 'Pause' : 'Activate'}
                      variant="secondary"
                      size="sm"
                      onPress={() => void act.setStatus.mutateAsync({ id: cp.id, status: cp.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' })}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button
                      label="Archive"
                      variant="secondary"
                      size="sm"
                      onPress={() =>
                        Alert.alert(`Archive ${cp.code}?`, 'Historical bookings remain untouched.', [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Archive', style: 'destructive', onPress: () => void act.archive.mutateAsync(cp.id) },
                        ])
                      }
                    />
                  </View>
                </View>
              ) : null}
            </Card>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, paddingBottom: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, gap: space.sm },
  input: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 10 },
  chip: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 6 },
});
