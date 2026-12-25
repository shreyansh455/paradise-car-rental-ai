import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { BarChart3, Brain, CarFront, Gauge, LogOut, Moon, Radar, ReceiptText, Sparkles, Sun, Tag, Undo2, Wrench } from 'lucide-react';
import type { AdminBadges, FleetUnit, User } from '../../../shared/api-types';
import { get, onSession, restoreSession, signOut } from './api';
import { navigate, useLoad, useRoute, warmLoad } from './lib';
import { useRealtimeStatus } from './realtime';
import { Skeleton, Toasts } from './ui';
import { haptic } from '../shared/mobile';
import { NotificationBanner } from './NotificationBanner';
import DriveBackdrop from '../shared/DriveBackdrop';
import { ChangePassword, SignIn } from './pages/SignIn';

// The sign-in screen loads alone; the console's pages (charts, the assistant...) are their own chunks, fetched right
// after sign-in while the browser is idle, or at once when a page is opened first.
const load = {
  dashboard: () => import('./pages/Dashboard'),
  fleet: () => import('./pages/Fleet'),
  car: () => import('./pages/Car'),
  bookings: () => import('./pages/Bookings'),
  services: () => import('./pages/Services'),
  analytics: () => import('./pages/Analytics'),
  tracking: () => import('./pages/Tracking'),
  assistant: () => import('./assistant/Assistant'),
  refunds: () => import('./pages/Refunds'),
  coupons: () => import('./pages/Coupons'),
  learning: () => import('./pages/LearningCenter'),
};
const Dashboard = lazy(() => load.dashboard().then((m) => ({ default: m.Dashboard })));
const Fleet = lazy(() => load.fleet().then((m) => ({ default: m.Fleet })));
const CarProfile = lazy(() => load.car().then((m) => ({ default: m.CarProfile })));
const Bookings = lazy(() => load.bookings().then((m) => ({ default: m.Bookings })));
const Services = lazy(() => load.services().then((m) => ({ default: m.Services })));
const Analytics = lazy(() => load.analytics().then((m) => ({ default: m.Analytics })));
const Tracking = lazy(() => load.tracking().then((m) => ({ default: m.Tracking })));
const Refunds = lazy(() => load.refunds().then((m) => ({ default: m.Refunds })));
const Coupons = lazy(() => load.coupons().then((m) => ({ default: m.Coupons })));
const LearningCenter = lazy(() => load.learning().then((m) => ({ default: m.LearningCenter })));
const AssistantPage = lazy(() => load.assistant().then((m) => ({ default: m.AssistantPage })));
const AssistantLauncher = lazy(() => load.assistant().then((m) => ({ default: m.AssistantLauncher })));
function prefetchConsole() {
  // Warm only high-frequency console modules and shared endpoints after initial Dashboard paint settles (skip heavy Tracking/MapLibre & rare admin tools).
  const all = () => {
    void load.fleet().catch(() => undefined);
    void load.bookings().catch(() => undefined);
    void load.services().catch(() => undefined);
    void load.analytics().catch(() => undefined);
    void load.refunds().catch(() => undefined);
    void load.coupons().catch(() => undefined);
    void warmLoad<FleetUnit[]>('fleet', () => get('/v1/staff/fleet')).then((units) => {
      // Only pre-decode the first 6 visible thumbnails so login does not saturate mobile bandwidth/CPU.
      for (const u of (units ?? []).slice(0, 6)) {
        if (!u.imageUrl) continue;
        const img = new Image();
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.src = u.imageUrl;
        void img.decode().catch(() => undefined);
      }
    });
    void warmLoad('svc-page', () => get('/v1/staff/services'));
    void warmLoad('b:IN_REVIEW::', () => get('/v1/staff/bookings?status=IN_REVIEW&limit=50'));
  };
  // Defer background prefetch past initial Dashboard analytics/services paint so chunks and fleet preloads never contend with login.
  window.setTimeout(all, 1500);
}

/** While a page's code arrives (normally prefetched already): the page's shape, not a blank. */
const PageLoading = () => (
  <div className="page" aria-busy="true">
    <Skeleton h={44} className="skel-title" />
    <div className="grid-4">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} h={96} />
      ))}
    </div>
    <Skeleton h={320} />
  </div>
);

type Theme = 'dark' | 'light';
const THEME_KEY = 'paradise_admin_theme';

const NAV = [
  { path: '/', label: 'Overview', icon: Gauge },
  { path: '/fleet', label: 'Fleet', icon: CarFront },
  { path: '/tracking', label: 'Live', icon: Radar, perm: 'tracking:view' },
  { path: '/bookings', label: 'Bookings', icon: ReceiptText },
  { path: '/services', label: 'Service', icon: Wrench },
  { path: '/analytics', label: 'Analytics', icon: BarChart3, perm: 'reports:view' },
  // Refund approvals (D-037): in the sidebar; on phones it is reached from the Overview card (the tab bar stays short).
  { path: '/refunds', label: 'Refunds', icon: Undo2, perm: 'payments:refund', sideOnly: true },
  { path: '/coupons', label: 'Coupons', icon: Tag, perm: 'bookings:review', sideOnly: true },
  { path: '/learning', label: 'Learning', icon: Brain, perm: 'reports:view', sideOnly: true },
];

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem(THEME_KEY) as Theme) || 'dark';
    } catch {
      return 'dark';
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0c0c0e' : '#f6f4ef');
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* private mode */
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))];
}

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>();
  const [theme, toggleTheme] = useTheme();
  const route = useRoute();

  useEffect(() => {
    const off = onSession((u, reason) => {
      setUser(u);
      if (!u && reason === 'expired') setNotice('Your session ended. Please sign in again.');
      if (u) setNotice(undefined);
    });
    void restoreSession().then((u) => setUser((cur) => (cur === undefined ? u : cur)));
    return () => {
      off();
    };
  }, []);

  if (user === undefined) {
    return (
      <div className="boot">
        <div className="brand-mark pulse">P</div>
      </div>
    );
  }
  return <Console user={user} notice={notice} theme={theme} toggleTheme={toggleTheme} route={route} />;
}

function ConnectionBadge() {
  const status = useRealtimeStatus();
  const label = status === 'connected' ? 'Live' : status === 'reconnecting' ? 'Reconnecting' : 'Offline';
  const color = status === 'connected' ? '#22c55e' : status === 'reconnecting' ? '#f59e0b' : '#ef4444';
  return (
    <span
      className="small"
      title={`Real-time sync: ${label}`}
      aria-live="polite"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, opacity: 0.85, whiteSpace: 'nowrap', padding: '2px 8px', borderRadius: 999, border: '1px solid var(--border, rgba(255,255,255,0.12))' }}
    >
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: color, display: 'inline-block' }} />
      {label}
    </span>
  );
}

const BADGE_EVENTS = [
  'booking:created',
  'booking:updated',
  'booking:cancelled',
  'refund:requested',
  'refund:approved',
  'refund:rejected',
  'refund:updated',
] as const;

/** Isolated RBAC-gated live badge for pending bookings or refunds (99+ cap, hidden at zero). */
function NavBadge({ user, kind, variant = 'sidebar' }: { user: User; kind: 'bookings' | 'refunds'; variant?: 'sidebar' | 'tab' }) {
  const canBookings = user.role === 'ADMIN' || user.permissions.includes('bookings:review');
  const canRefunds = user.role === 'ADMIN' || user.permissions.includes('payments:refund');
  const allowed = kind === 'bookings' ? canBookings : canRefunds;
  const badges = useLoad<AdminBadges>(
    canBookings || canRefunds ? 'admin-badges' : null,
    () => get('/v1/staff/badges'),
    { events: BADGE_EVENTS, pollMs: 20_000, staleTimeMs: 10_000 },
  );
  const rawCount = kind === 'bookings' ? badges.data?.pendingBookings : badges.data?.pendingRefunds;
  const count = allowed && typeof rawCount === 'number' && rawCount > 0 ? rawCount : 0;
  const prevRef = useRef<number | undefined>(undefined);
  const [fresh, setFresh] = useState(false);

  useEffect(() => {
    if (prevRef.current !== undefined && count > prevRef.current) {
      setFresh(true);
      const t = window.setTimeout(() => setFresh(false), 1800);
      prevRef.current = count;
      return () => window.clearTimeout(t);
    }
    prevRef.current = count;
  }, [count]);

  if (!count) return null;
  const label = count > 99 ? '99+' : String(count);
  return (
    <span
      className={`${variant === 'tab' ? 'tab-badge' : 'nav-badge'} num${fresh ? ' is-fresh' : ''}`}
      aria-label={`${count} ${kind === 'bookings' ? 'pending bookings' : 'pending refunds'}`}
    >
      {label}
    </span>
  );
}

function Console({ user, notice, theme, toggleTheme, route }: { user: User | null; notice?: string; theme: Theme; toggleTheme: () => void; route: string }) {
  const staff = Boolean(user && user.role !== 'CUSTOMER' && !user.mustChangePassword);
  useEffect(() => {
    if (staff) prefetchConsole();
  }, [staff]);
  if (!user || user.role === 'CUSTOMER') return <SignIn notice={notice} />;
  if (user.mustChangePassword) return <ChangePassword onDone={() => void restoreSession()} />;

  const [, section, param] = route.split('/');
  const page = (() => {
    switch (section) {
      case '':
      case undefined:
        return <Dashboard user={user} />;
      case 'fleet':
        return <Fleet user={user} />;
      case 'car':
        return <CarProfile id={param ?? ''} user={user} />;
      case 'bookings':
        return <Bookings user={user} openId={param} />;
      case 'services':
        return <Services user={user} />;
      case 'analytics':
        return <Analytics user={user} />;
      case 'tracking':
        return <Tracking user={user} unitParam={param} />;
      case 'refunds':
        return <Refunds user={user} />;
      case 'coupons':
        return <Coupons user={user} />;
      case 'learning':
        return <LearningCenter user={user} />;
      case 'assistant':
      case 'ai-assistant':
        return <AssistantPage userId={user.id} />;
      default:
        return <Dashboard user={user} />;
    }
  })();
  const activeNav = section === 'car' ? '/fleet' : `/${section ?? ''}`;
  const nav = NAV.filter((n) => !('perm' in n) || user.role === 'ADMIN' || user.permissions.includes(n.perm as never));
  const tabs = nav.filter((n) => !('sideOnly' in n));
  const unitId = section === 'car' ? param : undefined;

  return (
    <div className="shell has-film">
      {/* The fleet film behind the glass panels (same level as the panel's ambient light). */}
      <DriveBackdrop bgVar="--bg" zIndex={-1} strength={0.85} />
      <aside className="sidebar glass">
        <div className="side-brand" onClick={() => navigate('/')}>
          <div className="brand-mark"><img src="/brand/monogram-192.png" alt="" /></div>
          <div className="side-brand-text">
            <div className="brand-word">PARADISE</div>
            <div className="muted small">Admin</div>
          </div>
        </div>
        <nav className="side-nav">
          {nav.map((n) => (
            <a
              key={n.path}
              href={`#${n.path}`}
              className={activeNav === n.path ? 'on' : ''}
              title={n.label}
              aria-current={activeNav === n.path ? 'page' : undefined}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // new tab etc.
                e.preventDefault();
                navigate(n.path);
              }}
            >
              {/* The highlight is its own element so it can glide between items during the page transition (BUG-062). */}
              {activeNav === n.path ? <span className="nav-pill" aria-hidden /> : null}
              <n.icon size={19} />
              <span>{n.label}</span>
              {n.path === '/bookings' ? <NavBadge user={user} kind="bookings" /> : null}
              {n.path === '/refunds' ? <NavBadge user={user} kind="refunds" /> : null}
            </a>
          ))}
        </nav>
        <div className="side-foot">
          <div style={{ padding: '0 4px 8px' }}>
            <ConnectionBadge />
          </div>
          <button className="side-btn" onClick={toggleTheme} title="Switch theme">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
          </button>
          <div className="side-user">
            <div className="avatar">{(user.name ?? user.email ?? 'A').slice(0, 1).toUpperCase()}</div>
            <div className="side-user-text">
              <div className="truncate">{user.name ?? 'Staff'}</div>
              <div className="muted small truncate">{user.role === 'ADMIN' ? 'Super Admin' : 'Staff'}</div>
            </div>
            <button className="icon-btn" onClick={() => void signOut()} title="Sign out" aria-label="Sign out">
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>

      <header className="topbar glass">
        <div className="side-brand" onClick={() => navigate('/')}>
          <div className="brand-mark sm"><img src="/brand/monogram-192.png" alt="" /></div>
          <div className="brand-word">PARADISE</div>
        </div>
        <div className="row gap-xs">
          <ConnectionBadge />
          {/* Phones: the assistant lives here instead of floating over the page (BUG-056). */}
          {section !== 'assistant' && section !== 'ai-assistant' ? (
            <button className="icon-btn top-orb" onClick={() => window.dispatchEvent(new Event('paradise:admin-assistant'))} aria-label="Open Paradise Assistant">
              <Sparkles size={17} />
            </button>
          ) : null}
          <button className="icon-btn" onClick={toggleTheme} aria-label="Switch theme">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button className="icon-btn" onClick={() => window.confirm('Sign out of the admin panel?') && void signOut()} aria-label="Sign out">
            <LogOut size={18} />
          </button>
        </div>
      </header>

      <main className="main">
        <Suspense fallback={<PageLoading />}>{page}</Suspense>
      </main>

      <nav className="tabbar glass" style={{ ['--i' as string]: Math.max(0, tabs.findIndex((n) => n.path === activeNav)), ['--n' as string]: tabs.length }}>
        {/* The gold pill slides to the chosen tab, as in the app. */}
        <span className="tab-pill" aria-hidden />
        {tabs.map((n) => (
          <a
            key={n.path}
            href={`#${n.path}`}
            className={activeNav === n.path ? 'on' : ''}
            aria-current={activeNav === n.path ? 'page' : undefined}
            onClick={(e) => {
              haptic();
              e.preventDefault();
              navigate(n.path);
            }}
          >
            <n.icon size={20} />
            <span>{n.label}</span>
            {n.path === '/bookings' ? <NavBadge user={user} kind="bookings" variant="tab" /> : null}
          </a>
        ))}
      </nav>

      {section !== 'assistant' && section !== 'ai-assistant' ? (
        <Suspense fallback={null}>
          <AssistantLauncher unitId={unitId} userId={user.id} />
        </Suspense>
      ) : null}
      <NotificationBanner />
      <Toasts />
    </div>
  );
}
