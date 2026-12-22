import { router } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLearningActions, useLearningCenter } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { useSession } from '@/auth/session';
import { Button, IconButton } from '@/components/Button';
import { Card } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { LearningCategoryKey } from '@shared/api-types';

const pct = (v: number | null | undefined) => (v === null || v === undefined ? 'No data yet' : `${(v * 100).toFixed(1)}%`);

const CATS: { key: LearningCategoryKey; label: string }[] = [
  { key: 'language', label: 'Language & terminology' },
  { key: 'patterns', label: 'Command patterns' },
  { key: 'corrections', label: 'Corrections & feedback' },
  { key: 'workflows', label: 'Vehicle & workflow focus' },
];

export default function LearningCenterScreen() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const isAdmin = useSession((s) => s.user?.role === 'ADMIN');
  const q = useLearningCenter();
  const act = useLearningActions();
  const d = q.data;

  const confirmReset = () =>
    Alert.alert('Reset personalized learning?', 'This clears your learned preferences and personal patterns. Audit logs stay intact.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reset', style: 'destructive', onPress: () => void act.resetLearning.mutateAsync() },
    ]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[styles.head, { paddingTop: insets.top + space.sm, borderColor: c.border }]}>
        <IconButton icon="chevron-back" label="Go back" onPress={() => router.back()} />
        <Text variant="heading" style={{ flex: 1, textAlign: 'center' }}>
          Learning Center
        </Text>
        <IconButton icon="refresh" label="Refresh" onPress={() => void q.refetch()} />
      </View>

      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: insets.bottom + space.xl }}>
        {q.isLoading ? (
          <Text tone="secondary">Loading live metrics…</Text>
        ) : q.error || !d ? (
          <Card style={{ gap: space.sm }}>
            <Text weight="bold" tone="danger">
              Could not load Learning Center
            </Text>
            <Text variant="small" tone="secondary">
              {q.error ? errorMessage(q.error) : 'Unavailable.'}
            </Text>
            <Button label="Retry" variant="secondary" size="sm" onPress={() => void q.refetch()} />
          </Card>
        ) : (
          <>
            <Card style={{ gap: space.xs }}>
              <Text variant="small" weight="bold">
                Version {d.currentVersion} · Hybrid learning
              </Text>
              <Text variant="caption" tone="secondary">
                Memory, aliases, patterns &amp; eval config only. The foundation model is not retrained after chats. All numbers come from real logs.
              </Text>
              <View style={styles.rowGap}>
                <View style={{ flex: 1 }}>
                  <Button label="Detect patterns" variant="secondary" size="sm" loading={act.discover.isPending} onPress={() => void act.discover.mutateAsync()} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button label="Run evaluation" size="sm" loading={act.evaluate.isPending} onPress={() => void act.evaluate.mutateAsync()} />
                </View>
              </View>
            </Card>

            <View style={styles.grid}>
              <Stat label="Interactions" value={String(d.measured.totalInteractions)} sub={`Hinglish ${d.measured.hinglishInteractions} · EN ${d.measured.englishInteractions} · HI ${d.measured.hindiInteractions}`} />
              <Stat label="Hinglish eval" value={d.latestEval ? pct(d.latestEval.hinglishAccuracy) : 'Not run'} sub={`Target ${pct(d.targets.minEvalAccuracy)}`} />
              <Stat label="Tool success" value={pct(d.measured.toolExecutionSuccessRate)} sub={`Verified ${pct(d.measured.verifiedExecutionRate)}`} />
              <Stat label="Corrections" value={String(d.measured.correctionsTotal)} sub={`In eval: ${d.measured.correctionsPromotedToEval}`} />
            </View>

            {d.latestEval ? (
              <Card style={{ gap: space.xs }}>
                <Text variant="small" weight="bold">
                  Latest Eval ({d.latestEval.passedCases}/{d.latestEval.totalCases} passed)
                </Text>
                <Text variant="caption" tone="secondary">
                  Overall {pct(d.latestEval.overallAccuracy)} · Intent {pct(d.latestEval.intentAccuracy)} · Context {pct(d.latestEval.contextAccuracy)} · Regression {pct(d.latestEval.regressionRate)}
                </Text>
                <Text variant="caption" tone="tertiary">
                  Auth/safety gate {pct(d.latestEval.authEnforcementRate)} (target 100%)
                </Text>
              </Card>
            ) : null}

            <Card style={{ gap: space.sm }}>
              <Text variant="small" weight="bold">
                Pending Improvements ({d.pendingSuggestions.length})
              </Text>
              {d.pendingSuggestions.length === 0 ? (
                <Text variant="caption" tone="secondary">
                  No open suggestions yet.
                </Text>
              ) : (
                d.pendingSuggestions.map((s) => (
                  <View key={s.id} style={[styles.item, { borderColor: c.border }]}>
                    <Text variant="small" weight="semibold">
                      {s.title} ({s.riskLevel})
                    </Text>
                    <Text variant="caption" tone="secondary">
                      {s.evidenceSummary}
                    </Text>
                    <View style={styles.rowGap}>
                      <View style={{ flex: 1 }}>
                        <Button label="Reject" variant="secondary" size="sm" onPress={() => void act.decideSuggestion.mutateAsync({ id: s.id, decision: 'reject' })} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Button
                          label="Approve"
                          size="sm"
                          disabled={s.riskLevel === 'HIGH' && !isAdmin}
                          onPress={() => void act.decideSuggestion.mutateAsync({ id: s.id, decision: 'approve' })}
                        />
                      </View>
                    </View>
                  </View>
                ))
              )}
            </Card>

            <Card style={{ gap: space.sm }}>
              <Text variant="small" weight="bold">
                Common Patterns ({d.commonPatterns.length})
              </Text>
              {d.commonPatterns.length === 0 ? (
                <Text variant="caption" tone="secondary">
                  Only patterns with ≥ 2 real observations appear here.
                </Text>
              ) : (
                d.commonPatterns.slice(0, 8).map((p) => (
                  <View key={p.id} style={[styles.item, { borderColor: c.border }]}>
                    <Text variant="small">{p.summary}</Text>
                    <Text variant="caption" tone="tertiary">
                      {p.patternGroup.replace(/_/g, ' ')} · {p.evidenceCount}× · {Math.round(p.confidence * 100)}%
                    </Text>
                  </View>
                ))
              )}
            </Card>

            <Card style={{ gap: space.sm }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text variant="small" weight="bold">
                  Your Learning Controls
                </Text>
                <Pressable onPress={confirmReset}>
                  <Text variant="caption" weight="bold" tone="danger">
                    Reset
                  </Text>
                </Pressable>
              </View>
              {CATS.map((cat) => (
                <View key={cat.key} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text variant="small">{cat.label}</Text>
                  <Switch
                    value={d.enabledCategories[cat.key]}
                    onValueChange={(val) => void act.toggleCategory.mutateAsync({ [cat.key]: val })}
                  />
                </View>
              ))}
              {d.learnedPreferences.slice(0, 8).map((p) => (
                <View key={p.id} style={[styles.item, { borderColor: c.border, flexDirection: 'row', alignItems: 'center', gap: space.sm }]}>
                  <View style={{ flex: 1 }}>
                    <Text variant="caption" weight="semibold">
                      {p.summary}
                    </Text>
                    <Text variant="caption" tone="tertiary">
                      {Math.round(p.confidence * 100)}% · {p.evidenceCount}× · {p.isTemporary ? 'tentative' : 'pattern'}
                    </Text>
                  </View>
                  <IconButton icon="trash-outline" label="Delete preference" onPress={() => void act.deletePreference.mutateAsync(p.id)} />
                </View>
              ))}
            </Card>

            <Card style={{ gap: space.sm }}>
              <Text variant="small" weight="bold">
                Config Versions
              </Text>
              {d.versions.map((v) => (
                <View key={v.id} style={[styles.item, { borderColor: c.border, flexDirection: 'row', alignItems: 'center', gap: space.sm }]}>
                  <View style={{ flex: 1 }}>
                    <Text variant="small" weight="semibold">
                      {v.version} · {v.status}
                    </Text>
                    <Text variant="caption" tone="secondary">
                      {v.description}
                    </Text>
                  </View>
                  {isAdmin && v.status !== 'ACTIVE' && v.status !== 'REJECTED' ? (
                    <Button label="Restore" variant="secondary" size="sm" onPress={() => void act.rollbackVersion.mutateAsync(v.version)} />
                  ) : null}
                </View>
              ))}
            </Card>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  const c = useTheme();
  return (
    <View style={[styles.stat, { backgroundColor: c.surface, borderColor: c.border }]}>
      <Text variant="caption" tone="tertiary">
        {label}
      </Text>
      <Text variant="heading" tabular>
        {value}
      </Text>
      <Text variant="caption" tone="secondary">
        {sub}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, paddingBottom: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, gap: space.sm },
  rowGap: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  stat: { width: '48%', borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: 2 },
  item: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, padding: space.sm, gap: 4 },
});
