import { useEffect, useRef, useState } from 'react';
import { AlarmClock, BellRing, CheckCircle2, FileText, Hourglass, MessagesSquare, XCircle } from 'lucide-react';
import type { AppNotification, Paginated } from '../../../shared/api-types';
import { get, post } from './api';
import { navigate } from './lib';
import { subscribeRealtime, useRealtimeStatus } from './realtime';

/*
 * In-panel notification banner, as in the app: when something new lands in the staff inbox while the panel is open
 * (a request to review, a missed review, a support ticket, a payment...), a card slides in at the top right, stays
 * 6 s (the thin line shows how long; hovering keeps it) and goes. Click it to open the booking and mark it read.
 * The inbox is checked every 20 s while the tab is visible. Only notifications that arrive during this visit show.
 */

const SHOW_MS = 6000;
const ICONS: Record<string, { icon: typeof BellRing; color: string }> = {
  STAFF_REVIEW_NEEDED: { icon: FileText, color: 'var(--gold-1)' },
  STAFF_REVIEW_MISSED: { icon: Hourglass, color: '#ff9f0a' },
  STAFF_SUPPORT_TICKET: { icon: MessagesSquare, color: 'var(--gold-1)' },
  BOOKING_CONFIRMED: { icon: CheckCircle2, color: '#30d158' },
  PAYMENT_FAILED: { icon: XCircle, color: '#ff6961' },
  PICKUP_REMINDER: { icon: AlarmClock, color: 'var(--gold-1)' },
};

const CSS = `
@keyframes nb-in { from { opacity: 0; transform: translateY(-18px) scale(.98) } to { opacity: 1; transform: none } }
@keyframes nb-out { to { opacity: 0; transform: translateY(-14px) scale(.98) } }
@keyframes nb-bar { from { transform: scaleX(1) } to { transform: scaleX(0) } }
`;

export function NotificationBanner() {
  const seen = useRef<Set<string> | null>(null);
  const [shown, setShown] = useState<{ n: AppNotification; more: number } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [hover, setHover] = useState(false);
  const rtStatus = useRealtimeStatus();
  const rtRef = useRef(rtStatus);
  rtRef.current = rtStatus;

  useEffect(() => {
    let alive = true;
    let inFlight = false;
    let lastCheckedAt = 0;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void check(), rtRef.current === 'connected' ? 60_000 : 20_000);
    };
    const check = async (force = false) => {
      if (document.hidden || inFlight) return;
      const now = Date.now();
      if (!force && lastCheckedAt > 0 && now - lastCheckedAt < 3_000) return;
      inFlight = true;
      lastCheckedAt = now;
      try {
        const res = await get<Paginated<AppNotification>>('/v1/me/notifications?limit=20');
        if (!alive) return;
        if (!seen.current) {
          seen.current = new Set(res.items.map((i) => i.id));
          return;
        }
        const fresh = res.items.filter((i) => !seen.current!.has(i.id) && !i.readAt);
        res.items.forEach((i) => seen.current!.add(i.id));
        if (fresh.length) {
          setLeaving(false);
          setShown({ n: fresh[0]!, more: fresh.length - 1 });
        }
      } catch {
        /* offline or signed out: try again on the next tick */
      } finally {
        inFlight = false;
        if (alive) schedule();
      }
    };
    void check(true);
    const onVis = () => {
      if (!document.hidden && Date.now() - lastCheckedAt >= 15_000) void check();
    };
    document.addEventListener('visibilitychange', onVis);
    const offRt = subscribeRealtime((ev) => {
      if (ev === 'notification:created') void check(true);
      else if (ev === '__sync') void check();
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
      offRt();
    };
  }, []);

  useEffect(() => {
    if (!shown || hover) return;
    const t = window.setTimeout(() => setLeaving(true), SHOW_MS);
    return () => clearTimeout(t);
  }, [shown, hover]);

  if (!shown) return null;
  const { n, more } = shown;
  const kind = ICONS[n.type] ?? { icon: BellRing, color: 'var(--gold-1)' };
  const Icon = kind.icon;
  const open = () => {
    void post('/v1/me/notifications/read', { ids: [n.id] }).catch(() => undefined);
    if (n.link === '/admin/refunds') {
      navigate('/refunds');
      setLeaving(true);
      return;
    }
    const id = n.link?.match(/\/booking\/([0-9a-f-]{36})$/)?.[1];
    navigate(id ? `/bookings/${id}` : '/bookings');
    setLeaving(true);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="glass"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onAnimationEnd={(e) => e.animationName === 'nb-out' && setShown(null)}
      style={{
        position: 'fixed',
        top: 18,
        right: 18,
        zIndex: 300,
        width: 'min(380px, calc(100vw - 36px))',
        borderRadius: 22,
        overflow: 'hidden',
        animation: leaving ? 'nb-out 220ms ease-in forwards' : 'nb-in 420ms cubic-bezier(.2,.9,.3,1.15) both',
        boxShadow: '0 18px 50px -18px rgba(0,0,0,.6)',
      }}
    >
      <style>{CSS}</style>
      <button type="button" onClick={open} style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: 12, alignItems: 'center', padding: '14px 16px 16px', width: '100%', boxSizing: 'border-box' }}>
        <span style={{ width: 42, height: 42, borderRadius: 13, display: 'grid', placeItems: 'center', background: 'var(--surface-3)', color: kind.color, flexShrink: 0 }}>
          <Icon size={21} />
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
            <strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 15 }}>{n.title}</strong>
            <span className="muted small">now</span>
          </span>
          <span className="muted" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontSize: 13, lineHeight: '18px' }}>
            {n.body}
          </span>
          {more > 0 && <span style={{ display: 'block', marginTop: 2, fontSize: 12, fontWeight: 600, color: 'var(--gold-1)' }}>+{more} more in your inbox</span>}
        </span>
      </button>
      <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, background: 'var(--surface-3)' }}>
        <span key={n.id} style={{ display: 'block', height: '100%', background: kind.color, transformOrigin: 'left', animation: `nb-bar ${SHOW_MS}ms linear both`, animationPlayState: hover ? 'paused' : 'running' }} />
      </span>
    </div>
  );
}
