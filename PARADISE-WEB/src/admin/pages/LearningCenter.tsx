import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, History, Play, RefreshCw, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import type { LearningCategoryKey, LearningCenterDashboard, User } from '../../../../shared/api-types';
import { del, get, patch, post } from '../api';
import { errorText } from '../lib';
import { Skeleton, toast } from '../ui';

const pct = (v: number | null | undefined) => (v === null || v === undefined ? 'No data yet' : `${(v * 100).toFixed(1)}%`);

const CATEGORY_LABELS: { key: LearningCategoryKey; label: string; hint: string }[] = [
  { key: 'language', label: 'Language & terminology', hint: 'Hinglish phrasing, "meter" / "kiraya" hints' },
  { key: 'patterns', label: 'Command patterns', hint: 'Repeated workflows & frequent commands' },
  { key: 'corrections', label: 'Corrections & feedback', hint: 'Admin corrections kept for recall & eval' },
  { key: 'workflows', label: 'Vehicle & workflow focus', hint: 'Frequently managed vehicles & operations' },
];

export function LearningCenter({ user }: { user: User }) {
  const [data, setData] = useState<LearningCenterDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const d = await get<LearningCenterDashboard>('/v1/staff/assistant/learning/center');
      setData(d);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (key: string, fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(key);
    try {
      await fn();
      toast(okMsg);
      await load();
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="page">
        <Skeleton h={44} className="skel-title" />
        <div className="grid-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={96} />)}</div>
        <Skeleton h={260} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="page">
        <div className="card note-bad">
          <b>Could not load Learning Center</b>
          <p className="muted small">{error ?? 'Unknown error.'}</p>
          <button className="btn btn-secondary" onClick={() => void load()}>Retry</button>
        </div>
      </div>
    );
  }

  const m = data.measured;
  const ev = data.latestEval;
  const isAdmin = user.role === 'ADMIN';

  return (
    <div className="page">
      <div className="page-head row spread" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div className="row gap-xs">
            <Sparkles size={18} className="gold-text" />
            <h1>Paradise Intelligence — Learning Center</h1>
          </div>
          <p className="muted small">
            Config <b>{data.currentVersion}</b> · Hybrid learning (memory, aliases, patterns &amp; eval config).{' '}
            Foundation model is <b>not</b> retrained after chats. Every metric below comes from live database records.
          </p>
        </div>
        <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
          <button
            className="btn btn-secondary"
            disabled={busy !== null}
            onClick={() => void runAction('discover', () => post('/v1/staff/assistant/learning/discover', {}), 'Patterns & issues refreshed from logs.')}
          >
            <RefreshCw size={15} /> {busy === 'discover' ? 'Scanning…' : 'Detect Patterns'}
          </button>
          <button
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => void runAction('eval', () => post('/v1/staff/assistant/learning/evaluate', {}), 'Evaluation run saved.')}
          >
            <Play size={15} /> {busy === 'eval' ? 'Running…' : 'Run Evaluation'}
          </button>
        </div>
      </div>

      {/* Measured KPIs vs explicit Targets */}
      <div className="grid-4">
        <div className="card glass">
          <div className="muted small">Interactions analysed (measured)</div>
          <div className="kpi num">{m.totalInteractions}</div>
          <div className="muted tiny">Hinglish {m.hinglishInteractions} · EN {m.englishInteractions} · HI {m.hindiInteractions}</div>
        </div>
        <div className="card glass">
          <div className="muted small">Hinglish eval accuracy (measured)</div>
          <div className="kpi num">{ev ? pct(ev.hinglishAccuracy) : 'Not run yet'}</div>
          <div className="muted tiny">Target: {pct(data.targets.minEvalAccuracy)} · 70/20/10 dataset</div>
        </div>
        <div className="card glass">
          <div className="muted small">Tool execution success (measured)</div>
          <div className="kpi num">{pct(m.toolExecutionSuccessRate)}</div>
          <div className="muted tiny">Verified rate: {pct(m.verifiedExecutionRate)}</div>
        </div>
        <div className="card glass">
          <div className="muted small">Corrections &amp; eval growth</div>
          <div className="kpi num">{m.correctionsTotal}</div>
          <div className="muted tiny">Promoted: {m.correctionsPromotedToEval} · Dynamic eval cases: {m.dynamicEvalCases}</div>
        </div>
      </div>

      {/* Evaluation summary & failed cases */}
      <section className="card glass" style={{ marginTop: 16 }}>
        <div className="row spread">
          <div className="row gap-xs"><Activity size={17} className="gold-text" /><b>Latest Evaluation Report</b></div>
          {ev ? <span className="muted small">{ev.configVersion} · {ev.passedCases}/{ev.totalCases} passed · {new Date(ev.createdAt).toLocaleString()}</span> : <span className="muted small">Run evaluation to measure live scores</span>}
        </div>
        {ev ? (
          <>
            <div className="grid-4" style={{ marginTop: 12 }}>
              <div><div className="muted tiny">Overall accuracy</div><div className="strong num">{pct(ev.overallAccuracy)}</div></div>
              <div><div className="muted tiny">Intent accuracy</div><div className="strong num">{pct(ev.intentAccuracy)}</div></div>
              <div><div className="muted tiny">Context retention</div><div className="strong num">{pct(ev.contextAccuracy)}</div></div>
              <div><div className="muted tiny">Tool selection</div><div className="strong num">{pct(ev.toolSelectionAccuracy)}</div></div>
              <div><div className="muted tiny">Safety / auth gate</div><div className="strong num">{pct(ev.authEnforcementRate)} (target 100%)</div></div>
              <div><div className="muted tiny">Regression rate</div><div className="strong num">{pct(ev.regressionRate)} (target 0%)</div></div>
              <div><div className="muted tiny">Avg latency</div><div className="strong num">{m.avgLatencyMs !== null ? `${m.avgLatencyMs} ms` : 'No data yet'}</div></div>
              <div><div className="muted tiny">Clarification rate</div><div className="strong num">{pct(m.clarificationRate)}</div></div>
            </div>
            {ev.failedCases.length ? (
              <div style={{ marginTop: 12 }}>
                <div className="small strong bad-text">Failed Evaluation Cases ({ev.failedCases.length})</div>
                {ev.failedCases.map((fc) => (
                  <div key={fc.id} className="proposal-item" style={{ marginTop: 6 }}>
                    <div className="small strong">{fc.id}: {fc.command}</div>
                    <div className="muted tiny">{fc.reason}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="row gap-xs good-text small" style={{ marginTop: 12 }}><CheckCircle2 size={15} /> Zero failed cases in the latest evaluation run.</div>
            )}
          </>
        ) : (
          <p className="muted small" style={{ marginTop: 8 }}>No evaluation run saved yet. Click <b>Run Evaluation</b> to measure real pipeline scores.</p>
        )}
      </section>

      {/* Pending autonomous improvement suggestions */}
      <section className="card glass" style={{ marginTop: 16 }}>
        <div className="row spread">
          <div className="row gap-xs"><AlertTriangle size={17} className="gold-text" /><b>Pending Improvement Suggestions ({data.pendingSuggestions.length})</b></div>
          <span className="muted tiny">Business rules, permissions &amp; code changes require Admin approval</span>
        </div>
        {data.pendingSuggestions.length === 0 ? (
          <p className="muted small" style={{ marginTop: 8 }}>No open improvement suggestions yet. Suggestions appear automatically when recurring issues have real evidence.</p>
        ) : (
          <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
            {data.pendingSuggestions.map((s) => (
              <div key={s.id} className="proposal-item">
                <div className="row spread" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <div>
                    <div className="strong small">{s.title} <span className={`pill pill-${s.riskLevel === 'HIGH' ? 'bad' : 'warn'}`}>{s.riskLevel}</span></div>
                    <div className="muted tiny">{s.evidenceSummary} · Root cause: {s.rootCause}</div>
                    <div className="small" style={{ marginTop: 4 }}>{s.proposedAction}</div>
                  </div>
                  <div className="row gap-xs">
                    <button
                      className="btn btn-secondary"
                      disabled={busy !== null}
                      onClick={() => void runAction(`rej-${s.id}`, () => post(`/v1/staff/assistant/learning/suggestions/${s.id}/decide`, { decision: 'reject' }), 'Suggestion rejected.')}
                    >Reject</button>
                    <button
                      className="btn btn-primary"
                      disabled={busy !== null || (s.riskLevel === 'HIGH' && !isAdmin)}
                      onClick={() => void runAction(`app-${s.id}`, () => post(`/v1/staff/assistant/learning/suggestions/${s.id}/decide`, { decision: 'approve' }), 'Suggestion evaluated & processed.')}
                    >Approve</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid-2" style={{ marginTop: 16, gap: 16 }}>
        {/* Common evidence-backed patterns */}
        <section className="card glass">
          <b>Common Patterns ({data.commonPatterns.length})</b>
          <p className="muted tiny">Only patterns with ≥ 2 real observations are shown.</p>
          {data.commonPatterns.length === 0 ? (
            <p className="muted small">Not enough repeated interactions yet.</p>
          ) : (
            <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
              {data.commonPatterns.map((p) => (
                <div key={p.id} className="proposal-item">
                  <div className="row spread">
                    <span className="small strong">{p.summary}</span>
                    <span className="pill">{p.evidenceCount}× · {Math.round(p.confidence * 100)}%</span>
                  </div>
                  <div className="muted tiny">{p.patternGroup.replace(/_/g, ' ')} · {p.scope}</div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Frequent misunderstandings & recent corrections */}
        <section className="card glass">
          <b>Misunderstandings &amp; Corrections ({data.recentCorrections.length})</b>
          {data.frequentMisunderstandings.length > 0 ? (
            <div className="chips" style={{ marginTop: 8 }}>
              {data.frequentMisunderstandings.map((fm) => (
                <span key={fm.errorType} className="chip">{fm.errorType.replace(/_/g, ' ')}: {fm.count}</span>
              ))}
            </div>
          ) : null}
          {data.recentCorrections.length === 0 ? (
            <p className="muted small" style={{ marginTop: 8 }}>No corrections recorded yet.</p>
          ) : (
            <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
              {data.recentCorrections.map((c) => (
                <div key={c.id} className="proposal-item">
                  <div className="small strong">"{c.originalCommand}" → {c.correctedIntent}</div>
                  <div className="muted tiny">{c.errorType} · {c.isTemporary ? 'temporary' : 'pattern'} · {c.promotedToEval ? 'in eval dataset' : 'log only'}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Personalized Learning Controls & Learned Preferences */}
      <section className="card glass" style={{ marginTop: 16 }}>
        <div className="row spread" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <b>Your Learned Preferences ({data.learnedPreferences.length})</b>
            <div className="muted tiny">Isolated to your account. Never overrides permissions or backend validation.</div>
          </div>
          <button
            className="btn btn-secondary"
            disabled={busy !== null}
            onClick={() => {
              if (!window.confirm('Reset all your personalized learned preferences and personal patterns?')) return;
              void runAction('reset', () => post('/v1/staff/assistant/learning/reset', {}), 'Personalized learning reset.');
            }}
          >
            <RotateCcw size={14} /> Reset Learning
          </button>
        </div>

        <div className="grid-2" style={{ marginTop: 12, gap: 8 }}>
          {CATEGORY_LABELS.map((cat) => (
            <label key={cat.key} className="row spread proposal-item" style={{ cursor: 'pointer' }}>
              <div>
                <div className="small strong">{cat.label}</div>
                <div className="muted tiny">{cat.hint}</div>
              </div>
              <input
                type="checkbox"
                checked={data.enabledCategories[cat.key]}
                onChange={(e) =>
                  void runAction(
                    `cat-${cat.key}`,
                    () => patch('/v1/staff/assistant/learning/categories', { [cat.key]: e.target.checked }),
                    `${cat.label} learning ${e.target.checked ? 'enabled' : 'disabled'}.`,
                  )
                }
              />
            </label>
          ))}
        </div>

        {data.learnedPreferences.length === 0 ? (
          <p className="muted small" style={{ marginTop: 10 }}>No learned preferences recorded yet for your account.</p>
        ) : (
          <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
            {data.learnedPreferences.map((pref) => (
              <div key={pref.id} className="row spread proposal-item">
                <div className="grow">
                  <div className="small strong">{pref.summary}</div>
                  <div className="muted tiny">
                    {pref.category} · confidence {Math.round(pref.confidence * 100)}% · evidence {pref.evidenceCount}× · {pref.isTemporary ? 'tentative' : 'repeated pattern'}
                  </div>
                </div>
                <button
                  className="icon-btn"
                  aria-label="Delete learned preference"
                  onClick={() => void runAction(`del-${pref.id}`, () => del(`/v1/staff/assistant/learning/preferences/${pref.id}`), 'Preference removed.')}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Versioned learning config & rollback */}
      <section className="card glass" style={{ marginTop: 16 }}>
        <div className="row gap-xs"><History size={17} className="gold-text" /><b>Learning Configuration Versions</b></div>
        <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
          {data.versions.map((v) => (
            <div key={v.id} className="row spread proposal-item" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="grow">
                <div className="small strong">
                  {v.version} <span className={`pill pill-${v.status === 'ACTIVE' ? 'good' : v.status === 'REJECTED' ? 'bad' : ''}`}>{v.status}</span>
                  {v.autoApproved ? <span className="pill" style={{ marginLeft: 6 }}>auto-approved (safe)</span> : null}
                </div>
                <div className="muted tiny">{v.description}</div>
              </div>
              {isAdmin && v.status !== 'ACTIVE' && v.status !== 'REJECTED' ? (
                <button
                  className="btn btn-secondary"
                  disabled={busy !== null}
                  onClick={() => void runAction(`rb-${v.version}`, () => post(`/v1/staff/assistant/learning/versions/${v.version}/rollback`, {}), `Restored ${v.version}.`)}
                >
                  Restore {v.version}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
