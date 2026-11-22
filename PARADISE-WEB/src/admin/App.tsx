import { useEffect, useState } from 'react';
import { BarChart3, CarFront, Gauge, LogOut, Moon, ReceiptText, Sun, Wrench } from 'lucide-react';
import type { User } from '../../../shared/api-types';
import { onSession, restoreSession, signOut } from './api';
import { navigate, useRoute } from './lib';
import { Toasts } from './ui';
import { ChangePassword, SignIn } from './pages/SignIn';
import { Dashboard } from './pages/Dashboard';
import { Fleet } from './pages/Fleet';
import { CarProfile } from './pages/Car';
import { Bookings } from './pages/Bookings';
import { Services } from './pages/Services';
import { Analytics } from './pages/Analytics';
import { AssistantLauncher, AssistantPage } from './assistant/Assistant';

type Theme = 'dark' | 'light';
const THEME_KEY = 'paradise_admin_theme';

const NAV = [
  { path: '/', label: 'Overview', icon: Gauge },
  { path: '/fleet', label: 'Fleet', icon: CarFront },
  { path: '/bookings', label: 'Bookings', icon: ReceiptText },
  { path: '/services', label: 'Service', icon: Wrench },
  { path: '/analytics', label: 'Analytics', icon: BarChart3 },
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
      case 'assistant':
        return <AssistantPage />;
      default:
        return <Dashboard user={user} />;
    }
  })();
  const activeNav = section === 'car' ? '/fleet' : `/${section ?? ''}`;
  const unitId = section === 'car' ? param : undefined;

  return (
    <div className="shell">
      <aside className="sidebar glass">
        <div className="side-brand" onClick={() => navigate('/')}>
          <div className="brand-mark"><img src="/brand/monogram-192.png" alt="" /></div>
          <div className="side-brand-text">
            <div className="brand-word">PARADISE</div>
            <div className="muted small">Admin</div>
          </div>
        </div>
        <nav className="side-nav">
          {NAV.map((n) => (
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
          <button className="icon-btn" onClick={toggleTheme} aria-label="Switch theme">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button className="icon-btn" onClick={() => void signOut()} aria-label="Sign out">
            <LogOut size={18} />
          </button>
        </div>
      </header>

      <main className="main" key={section ?? 'home'}>
        {page}
      </main>

      <nav className="tabbar glass">
        {NAV.map((n) => (
          <a key={n.path} href={`#${n.path}`} className={activeNav === n.path ? 'on' : ''}>
            <n.icon size={20} />
            <span>{n.label}</span>
          </a>
        ))}
      </nav>

      {section !== 'assistant' ? <AssistantLauncher unitId={unitId} /> : null}
      <Toasts />
    </div>
  );
}
