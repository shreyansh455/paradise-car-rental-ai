import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, Car, CheckCircle2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { AdminBadges, AdminAssistantResponse, AssistantProposalRecord, FleetUnit } from '../../../../shared/api-types';
import { get, post } from '../api';
import { errorText } from '../lib';

export interface ProviderStatus {
  mode: 'ZERO_PAID_API' | 'STANDARD';
  primary: 'gemini' | 'rule-based';
  geminiConfigured: boolean;
  geminiModel: string;
  ollamaEnabled: boolean;
  ollamaModel: string | null;
  paidFallbackDisabled: boolean;
  paidProvidersActive: boolean;
}

/** Secret-free indicator showing active AI provider and ZERO_PAID_API status. */
export function ProviderStatusPill() {
  const [status, setStatus] = useState<ProviderStatus | null>(null);

  useEffect(() => {
    let alive = true;
    get<ProviderStatus>('/v1/staff/assistant/provider-status')
      .then((res) => {
        if (alive) setStatus(res);
      })
      .catch(() => {
        // Hide quietly if unauthenticated or unavailable.
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!status) return null;
  const label = status.geminiConfigured ? `Gemini (${status.geminiModel})` : 'Rule-based';
  return (
    <span
      className="tiny strong"
      title={status.paidFallbackDisabled ? 'Paid providers (Claude/OpenAI) are completely disabled.' : 'Standard provider routing'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 9px',
        borderRadius: 999,
        background: status.geminiConfigured ? 'rgba(34,197,94,0.14)' : 'rgba(245,158,11,0.14)',
        color: status.geminiConfigured ? '#4ade80' : '#fbbf24',
        border: '1px solid rgba(255,255,255,0.08)',
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }} />
      {label}
      {status.paidFallbackDisabled ? ' · Zero Paid API' : ''}
    </span>
  );
}

/** Live read-only Business Intelligence cards sourced exclusively from existing authorized APIs. */
export function BusinessPulseGrid() {
  const [badges, setBadges] = useState<AdminBadges | null>(null);
  const [fleet, setFleet] = useState<{ total: number; available: number; alerts: number } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, f] = await Promise.all([
        get<AdminBadges>('/v1/staff/badges').catch(() => null),
        get<FleetUnit[]>('/v1/staff/fleet').catch(() => null),
      ]);
      if (b) setBadges(b);
      if (Array.isArray(f)) {
        const available = f.filter((u) => u.state === 'AVAILABLE').length;
        const alerts = f.filter((u) => u.serviceAlert === 'OVERDUE' || u.serviceAlert === 'DUE_SOON').length;
        setFleet({ total: f.length, available, alerts });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cardStyle = {
    background: 'var(--surface, rgba(255,255,255,0.04))',
    border: '1px solid var(--border, rgba(255,255,255,0.08))',
    borderRadius: 14,
    padding: '12px 14px',
    display: 'grid',
    gap: 4,
  } as const;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 14 }}>
      <div style={cardStyle}>
        <span className="tiny muted row" style={{ gap: 6 }}><CheckCircle2 size={13} /> Pending Bookings</span>
        <b className="num" style={{ fontSize: 22 }}>{loading ? '—' : (badges?.pendingBookings ?? '—')}</b>
      </div>
      <div style={cardStyle}>
        <span className="tiny muted row" style={{ gap: 6 }}><ShieldCheck size={13} /> Pending Refunds</span>
        <b className="num" style={{ fontSize: 22 }}>{loading ? '—' : (badges?.pendingRefunds ?? '—')}</b>
      </div>
      <div style={cardStyle}>
        <span className="tiny muted row" style={{ gap: 6 }}><Car size={13} /> Available / Fleet</span>
        <b className="num" style={{ fontSize: 22 }}>{loading ? '—' : fleet ? `${fleet.available}/${fleet.total}` : '—'}</b>
      </div>
      <div style={cardStyle}>
        <span className="tiny muted row" style={{ gap: 6 }}><AlertTriangle size={13} /> Service Alerts</span>
        <b className="num" style={{ fontSize: 22, color: fleet && fleet.alerts > 0 ? '#fbbf24' : undefined }}>{loading ? '—' : (fleet?.alerts ?? '—')}</b>
      </div>
    </div>
  );
}

/** Live Approval Center backed exclusively by GET/POST /v1/staff/assistant/proposals. */
export function ApprovalCenterPanel({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<AssistantProposalRecord[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await get<{ items: AssistantProposalRecord[] }>('/v1/staff/assistant/proposals?limit=15');
      setItems(res.items ?? []);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (id: string, choice: 'confirm' | 'cancel') => {
    setActing(id);
    setErr(null);
    try {
      if (choice === 'confirm') {
        await post<AdminAssistantResponse>(`/v1/staff/assistant/proposals/${id}/confirm`, {
          language: 'hinglish',
          approvalChannel: 'ui_tap',
        });
      } else {
        await post(`/v1/staff/assistant/proposals/${id}/cancel`, {});
      }
      await load();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setActing(null);
    }
  };

  return (
    <div className="proposal" style={{ margin: '0 16px 12px', maxHeight: 300, overflowY: 'auto' }}>
      <div className="row spread">
        <b className="small row" style={{ gap: 6 }}><ShieldCheck size={15} className="gold-text" /> Approval Center ({items.length})</b>
        <div className="row gap-xs">
          <button className="icon-btn" onClick={() => void load()} aria-label="Refresh proposals"><RefreshCw size={14} /></button>
          <button className="icon-btn" onClick={onClose} aria-label="Close approvals"><X size={15} /></button>
        </div>
      </div>
      {err ? <div className="tiny" style={{ color: '#f87171', marginTop: 6 }}>{err}</div> : null}
      {busy ? (
        <div className="muted tiny" style={{ marginTop: 6 }}>Loading proposals…</div>
      ) : items.length === 0 ? (
        <div className="muted tiny" style={{ marginTop: 6 }}>No proposals yet.</div>
      ) : (
        <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
          {items.map((p) => (
            <div key={p.id} className="proposal-item">
              <div className="row spread">
                <span
                  className="tiny strong"
                  style={{
                    padding: '1px 7px',
                    borderRadius: 999,
                    background: p.riskTier === 'CRITICAL' ? 'rgba(220,38,38,0.18)' : p.riskTier === 'HIGH' ? 'rgba(245,158,11,0.18)' : 'rgba(16,185,129,0.16)',
                    color: p.riskTier === 'CRITICAL' ? '#f87171' : p.riskTier === 'HIGH' ? '#fbbf24' : '#34d399',
                  }}
                >
                  {p.riskTier ?? 'LOW'} · {p.status}
                </span>
                <span className="tiny muted">{p.approvalChannel ?? (p.requiresUiTap ? 'ui_tap req.' : 'voice ok')}</span>
              </div>
              {p.actions.map((a, idx) => (
                <div key={idx} className="small" style={{ marginTop: 4 }}>
                  <span className="strong">{a.car}</span> · <span className="muted">{a.label}</span>
                  <div className="num tiny">
                    {a.before ? <><s className="muted">{a.before}</s> → </> : null}
                    <span className="gold-text strong">{a.after}</span>
                  </div>
                </div>
              ))}
              {p.status === 'PENDING' ? (
                <div className="row gap-xs" style={{ marginTop: 6 }}>
                  <button className="btn btn-secondary" disabled={acting === p.id} onClick={() => void act(p.id, 'cancel')}>Reject</button>
                  <button className="btn btn-primary grow" disabled={acting === p.id} onClick={() => void act(p.id, 'confirm')}>Approve (UI Tap)</button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Lightweight safe Markdown renderer for **bold** and bullet lines (no raw HTML injection). */
export function RichReply({ text }: { text: string }) {
  const renderInline = (line: string): ReactNode[] =>
    line.split(/(\*\*[^*]+\*\*)/g).map((seg, idx) =>
      seg.startsWith('**') && seg.endsWith('**') ? <strong key={idx}>{seg.slice(2, -2)}</strong> : <span key={idx}>{seg}</span>,
    );
  const lines = text.split('\n');
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} style={{ height: 4 }} />;
        if (/^[-*•]\s+/.test(trimmed)) {
          return (
            <div key={i} style={{ paddingLeft: 12, textIndent: -8 }}>
              • {renderInline(trimmed.replace(/^[-*•]\s+/, ''))}
            </div>
          );
        }
        return <div key={i}>{renderInline(line)}</div>;
      })}
    </div>
  );
}
