import { Suspense, lazy, useEffect, useState } from 'react';
import { BarChart3, CarFront, Gauge, LogOut, Moon, Radar, ReceiptText, Sparkles, Sun, Wrench } from 'lucide-react';
import type { User } from '../../../shared/api-types';
import { onSession, restoreSession, signOut } from './api';
import { navigate, useRoute } from './lib';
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
};
const Dashboard = lazy(() => load.dashboard().then((m) => ({ default: m.Dashboard })));
const Fleet = lazy(() => load.fleet().then((m) => ({ default: m.Fleet })));
const CarProfile = lazy(() => load.car().then((m) => ({ default: m.CarProfile })));
const Bookings = lazy(() => load.bookings().then((m) => ({ default: m.Bookings })));
const Services = lazy(() => load.services().then((m) => ({ default: m.Services })));
const Analytics = lazy(() => load.analytics().then((m) => ({ default: m.Analytics })));
const Tracking = lazy(() => load.tracking().then((m) => ({ default: m.Tracking })));
const AssistantPage = lazy(() => load.assistant().then((m) => ({ default: m.AssistantPage })));
const AssistantLauncher = lazy(() => load.assistant().then((m) => ({ default: m.AssistantLauncher })));
function prefetchConsole() {
  // The map page (MapLibre, ~300 kB) is not prefetched: it loads only when Live is opened.
  const all = () => Object.entries(load).forEach(([k, l]) => k !== 'tracking' && void l().catch(() => undefined));
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(all, { timeout: 2000 });
  else window.setTimeout(all, 800);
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
      case 'assistant':
        return <AssistantPage />;
      default:
        return <Dashboard user={user} />;
    }
  })();
  const activeNav = section === 'car' ? '/fleet' : `/${section ?? ''}`;
  const nav = NAV.filter((n) => !('perm' in n) || user.role === 'ADMIN' || user.permissions.includes(n.perm as never));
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
            <a key={n.path} href={`#${n.path}`} className={activeNav === n.path ? 'on' : ''} title={n.label}>
              <n.icon size={19} />
              <span>{n.label}</span>
            </a>
          ))}
        </nav>
        <div className="side-foot">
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
          {/* Phones: the assistant lives here instead of floating over the page (BUG-056). */}
          {section !== 'assistant' ? (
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

      <main className="main" key={section ?? 'home'}>
        <Suspense fallback={<PageLoading />}>{page}</Suspense>
      </main>

      <nav className="tabbar glass" style={{ ['--i' as string]: Math.max(0, nav.findIndex((n) => n.path === activeNav)), ['--n' as string]: nav.length }}>
        {/* The gold pill slides to the chosen tab, as in the app. */}
        <span className="tab-pill" aria-hidden />
        {nav.map((n) => (
          <a key={n.path} href={`#${n.path}`} className={activeNav === n.path ? 'on' : ''} aria-current={activeNav === n.path ? 'page' : undefined} onClick={() => haptic()}>
            <n.icon size={20} />
            <span>{n.label}</span>
          </a>
        ))}
      </nav>

      {section !== 'assistant' ? (
        <Suspense fallback={null}>
          <AssistantLauncher unitId={unitId} />
        </Suspense>
      ) : null}
      <NotificationBanner />
      <Toasts />
    </div>
  );
}
