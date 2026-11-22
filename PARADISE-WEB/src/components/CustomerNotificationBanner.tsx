import React, { useEffect, useRef, useState } from 'react';
import { AlarmClock, BellRing, CheckCircle2, FileText, XCircle } from 'lucide-react';
import type { AppNotification } from '../../../shared/api-types';
import { listNotifications, markNotificationsRead, NOTIFICATION_EVENT } from '../services/rental';

/*
 * Customer notification banner, as in the app and the admin panel: when something new lands in the customer's inbox
 * (GET /v1/me/notifications) while the site is open (request received, approved, payment, pickup reminder...), a card
 * slides in at the top right for 6 s (hover keeps it). Click it to open My bookings; that marks it read.
 * The inbox is checked every 20 s while the tab is visible. Only notifications that arrive during this visit show.
 */

const SHOW_MS = 6000;
const ICONS: Record<string, { icon: typeof BellRing; color: string }> = {
  BOOKING_SUBMITTED: { icon: FileText, color: 'var(--accent-amber)' },
  BOOKING_APPROVED: { icon: CheckCircle2, color: '#30d158' },
  BOOKING_CONFIRMED: { icon: CheckCircle2, color: '#30d158' },
  BOOKING_REJECTED: { icon: XCircle, color: '#ff6961' },
  BOOKING_CANCELLED: { icon: XCircle, color: '#ff6961' },
  BOOKING_EXPIRED: { icon: XCircle, color: '#ff9f0a' },
  PAYMENT_FAILED: { icon: XCircle, color: '#ff6961' },
  PICKUP_REMINDER: { icon: AlarmClock, color: 'var(--accent-amber)' },
};

const CSS = `
@keyframes cnb-in { from { opacity: 0; transform: translateY(-18px) scale(.98) } to { opacity: 1; transform: none } }
@keyframes cnb-out { to { opacity: 0; transform: translateY(-14px) scale(.98) } }
@keyframes cnb-bar { from { transform: scaleX(1) } to { transform: scaleX(0) } }
`;

export default function CustomerNotificationBanner({ onOpen }: { onOpen: () => void }) {
  const seen = useRef<Set<string> | null>(null);
  const [shown, setShown] = useState<{ n: AppNotification; more: number } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [hover, setHover] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      if (document.hidden) return;
      try {
        const res = await listNotifications(20);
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
          window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT, { detail: fresh }));
        }
      } catch {
        /* offline or signed out: try again on the next tick */
      }
    };
    void check();
    const t = window.setInterval(check, 20_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  useEffect(() => {
    if (!shown || hover) return;
    const t = window.setTimeout(() => setLeaving(true), SHOW_MS);
    return () => clearTimeout(t);
  }, [shown, hover]);

  if (!shown) return null;
  const { n, more } = shown;
  const kind = ICONS[n.type] ?? { icon: BellRing, color: 'var(--accent-amber)' };
  const Icon = kind.icon;
  const open = () => {
    void markNotificationsRead([n.id]).catch(() => undefined);
    onOpen();
    setLeaving(true);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="customer-notification"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onAnimationEnd={(e) => e.animationName === 'cnb-out' && setShown(null)}
      className="fixed top-4 right-4 z-[300] w-[min(380px,calc(100vw-32px))] rounded-[22px] overflow-hidden border border-[var(--glass-border)] bg-[var(--glass-card-bg)] backdrop-blur-xl text-[var(--text-primary)] shadow-[0_18px_50px_-18px_rgba(0,0,0,.6)]"
      style={{ animation: leaving ? 'cnb-out 220ms ease-in forwards' : 'cnb-in 420ms cubic-bezier(.2,.9,.3,1.15) both' }}
    >
      <style>{CSS}</style>
      <button type="button" onClick={open} className="flex w-full items-center gap-3 px-4 pt-3.5 pb-4 text-left">
        <span className="grid size-[42px] shrink-0 place-items-center rounded-[13px] bg-[var(--surface-elevated)]" style={{ color: kind.color }}>
          <Icon size={21} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <strong className="min-w-0 flex-1 truncate text-[15px]">{n.title}</strong>
            <span className="text-xs text-[var(--text-secondary)]">now</span>
          </span>
          <span className="block text-[13px] leading-[18px] text-[var(--text-secondary)] line-clamp-2">{n.body}</span>
          {more > 0 && <span className="mt-0.5 block text-xs font-semibold text-[var(--accent-amber)]">+{more} more</span>}
        </span>
      </button>
      <span className="absolute inset-x-0 bottom-0 h-[3px] bg-[var(--surface-elevated)]">
        <span
          key={n.id}
          className="block h-full origin-left"
          style={{ background: kind.color, animation: `cnb-bar ${SHOW_MS}ms linear both`, animationPlayState: hover ? 'paused' : 'running' }}
        />
      </span>
    </div>
  );
}
