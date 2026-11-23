import React, { memo, useState } from 'react';
import { Bot, CarFront, Home, LogIn, LogOut, Moon, ReceiptText, Shield, Sun, User as UserIcon, Download } from 'lucide-react';
import type { User } from '../types';
import { BottomSheet, haptic } from '../shared/mobile';

/*
 * Phones and tablets (below 1024 px): the app's floating glass tab bar, with a gold pill that slides to the chosen tab.
 * It replaces the hamburger menu on the top-level pages (Home, Cars, Trips). The last tab is "Sign in" for visitors,
 * or "Account", which opens a sheet (theme, install, admin panel, sign out).
 */
type Tab = { key: string; label: string; icon: React.ComponentType<{ size?: number }>; page?: string; action?: () => void };

function AppTabBar({ page, user, onNavigate, onLogout, theme, toggleTheme, installPrompt, onInstall }: {
  page: string;
  user: User | null;
  onNavigate: (page: string) => void;
  onLogout: () => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  installPrompt: boolean;
  onInstall: () => void;
}) {
  const [account, setAccount] = useState(false);
  const tabs: Tab[] = [
    { key: 'home', label: 'Home', icon: Home, page: 'home' },
    { key: 'listings', label: 'Cars', icon: CarFront, page: 'listings' },
    { key: 'dashboard', label: 'Trips', icon: ReceiptText, page: user ? 'dashboard' : 'login' },
    { key: 'ask', label: 'Ask', icon: Bot, action: () => window.dispatchEvent(new Event('paradise:assistant')) },
    user
      ? { key: 'account', label: 'Account', icon: UserIcon, action: () => setAccount(true) }
      : { key: 'login', label: 'Sign in', icon: LogIn, page: 'login' },
  ];
  const active = Math.max(0, tabs.findIndex((t) => t.key === page || (account && t.key === 'account')));
  const row = 'w-full min-h-[52px] flex items-center gap-4 px-1 text-left text-[15px] font-bold';
  return (
    <>
      <nav className="mk-tabbar lg:hidden" aria-label="Main" style={{ ['--i' as string]: active, ['--n' as string]: tabs.length }}>
        <span className="mk-tab-pill" aria-hidden />
        {tabs.map((t, i) => {
          const on = i === active;
          return (
            <button
              key={t.key}
              type="button"
              className={`mk-tab ${on ? 'is-on' : ''}`}
              aria-current={on ? 'page' : undefined}
              onClick={() => {
                haptic();
                if (t.action) t.action();
                else if (t.page) onNavigate(t.page);
              }}
            >
              <t.icon size={21} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <BottomSheet open={account} onClose={() => setAccount(false)} title={user ? user.name || 'Your account' : 'Account'}>
        {user ? <p className="text-[13px] font-medium opacity-60 -mt-1 mb-3 truncate">{user.email ?? user.phone ?? ''}</p> : null}
        <div className="flex flex-col divide-y divide-[color:var(--mk-line)]">
          <button type="button" className={row} onClick={() => { setAccount(false); onNavigate('dashboard'); }}>
            <ReceiptText size={20} className="text-amber-500" /> My bookings
          </button>
          {user?.role === 'ADMIN' ? (
            <button type="button" className={row} onClick={() => { setAccount(false); onNavigate('admin'); }}>
              <Shield size={20} className="text-amber-500" /> Admin panel
            </button>
          ) : null}
          <button type="button" className={row} onClick={() => { haptic(); toggleTheme(); }}>
            {theme === 'dark' ? <Sun size={20} className="text-amber-500" /> : <Moon size={20} className="text-amber-500" />}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
          {installPrompt ? (
            <button type="button" className={row} onClick={onInstall}>
              <Download size={20} className="text-emerald-500" /> Install the app
            </button>
          ) : null}
          <button type="button" className={`${row} text-rose-500`} onClick={() => { setAccount(false); onLogout(); }}>
            <LogOut size={20} /> Sign out
          </button>
        </div>
      </BottomSheet>
    </>
  );
}

export default memo(AppTabBar);
