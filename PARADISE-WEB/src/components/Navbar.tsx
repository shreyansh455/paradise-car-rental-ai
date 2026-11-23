
import React, { useState, useEffect } from 'react';
import { User, Sparkles, LogOut, Sun, Moon, Download } from 'lucide-react';
import { User as UserType } from '../types';
import { useScrolledPast } from '../shared/motion';

interface NavbarProps {
  user: UserType | null;
  onLogout: () => void;
  onNavigate: (page: string) => void;
  hasAnnouncement?: boolean;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
}

const Navbar: React.FC<NavbarProps> = ({ user, onLogout, onNavigate, hasAnnouncement, theme, toggleTheme }) => {
  const scrolled = useScrolledPast(20);
  const [installPrompt, setInstallPrompt] = useState<any>(null);

  useEffect(() => {
    // Listen for PWA install prompt
    const handleInstallPrompt = (e: any) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
    };
  }, []);

  const handleInstallClick = () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    installPrompt.userChoice.then((choiceResult: any) => {
      if (choiceResult.outcome === 'accepted') {
        setInstallPrompt(null);
      }
    });
  };

  const navbarTop = hasAnnouncement ? (scrolled ? 'top-14' : 'top-16') : (scrolled ? 'top-4' : 'top-6');
  // Dynamic Styles using Variables
  // Frosted glass in both states (BUG-059: the old "bg-[var(--bg-deep)]/95" produced no CSS, so on phones the scrolled
  // bar was fully see-through). Styles in fx.css (.nav-glass); the same glass as the bottom tab bar.
  const bgClass = scrolled ? 'nav-glass is-scrolled' : 'nav-glass';

  const borderClass = scrolled 
    ? 'border-amber-500/40' 
    : 'border-[var(--glass-border)]';

  const shadowClass = scrolled 
    ? 'shadow-[0_20px_50px_-15px_rgba(0,0,0,0.15)]' 
    : 'shadow-[0_10px_30px_-5px_rgba(0,0,0,0.05)]';
    
  const heightClass = scrolled ? 'h-14' : 'h-16 md:h-20';

  const navClasses = `${heightClass} ${bgClass} ${borderClass} ${shadowClass}`;

  return (
    <nav 
      className={`fixed ${navbarTop} left-1/2 -translate-x-1/2 z-50 transition-all duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] w-[92%] max-w-[1200px] flex items-center rounded-[1.8rem] border will-change-transform ${navClasses}`}
    >
      <div className="w-full px-4 md:px-10 flex items-center justify-between">
        <div 
          className="flex items-center cursor-pointer group" 
          onClick={() => onNavigate('home')}
        >
          <div className="relative">
            <div className="absolute inset-0 bg-amber-500/20 blur-xl rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-500"></div>
            <div className="w-9 h-9 md:w-11 md:h-11 flex items-center justify-center rounded-xl mr-3 md:mr-4 border border-[var(--glass-border)] transition-all shadow-2xl relative z-10 bg-[#121215] overflow-hidden group-hover:border-amber-400/50">
              <img src="/brand/monogram-192.png" alt="" width={44} height={44} className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500" />
            </div>
          </div>
          <div className="flex flex-col">
            <span className="text-lg md:text-2xl font-[900] tracking-tighter text-[var(--text-primary)] whitespace-nowrap leading-none uppercase text-glow-white">PARADISE</span>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-[6px] md:text-[7px] font-black text-amber-500 tracking-[0.4em] uppercase opacity-90">CAR RENTAL</span>
              <div className="h-1 w-1 rounded-full bg-emerald-500 animate-pulse"></div>
            </div>
          </div>
        </div>

        <div className="hidden lg:flex items-center space-x-8">
          {['HOME', 'FLEET'].map((link) => (
            <button 
              key={link}
              onClick={() => onNavigate(link === 'STUDIO' ? 'creative' : link.toLowerCase() === 'home' ? 'home' : 'listings')} 
              className="group relative py-2 fx-press"
            >
              <span className="text-[11px] font-black uppercase tracking-[0.4em] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-all flex items-center">
                {link === 'STUDIO' && <Sparkles size={12} className="mr-2 text-amber-400" />}
                {link}
              </span>
              <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-0 h-[2px] bg-amber-500 transition-all duration-300 group-hover:w-full rounded-full shadow-[0_0_10px_#f59e0b]"></span>
            </button>
          ))}
          
          <div className="h-6 w-[1px] bg-[color:color-mix(in_srgb,var(--text-secondary)_20%,transparent)]"></div>

          {/* Theme Toggle */}
          <button 
            onClick={toggleTheme}
            className="fx-press w-8 h-8 rounded-full flex items-center justify-center transition-colors bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-amber-500 hover:bg-[var(--surface-hover)]"
            title="Toggle Theme"
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>

          {/* Install App Button - Only visible if installPrompt is available */}
          {installPrompt && (
            <button 
              onClick={handleInstallClick}
              className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 px-4 py-2 rounded-xl font-black text-[10px] uppercase tracking-widest hover:bg-emerald-500 hover:text-white transition-all shadow-lg animate-pulse"
            >
              <Download size={14} /> Install App
            </button>
          )}

          {user ? (
            <div className="flex items-center gap-3">
              <button 
                onClick={() => onNavigate(user.role === 'ADMIN' ? 'admin' : 'dashboard')}
                className="flex items-center space-x-3 px-4 py-2 rounded-xl border border-[var(--glass-border)] bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] transition-all shadow-xl group"
              >
                <div className="text-right hidden xl:block">
                  <span className="text-[10px] font-black text-[var(--text-primary)] uppercase tracking-widest">{user.name.split(' ')[0]}</span>
                </div>
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400 to-amber-700 flex items-center justify-center border border-white/20 shadow-lg group-hover:scale-110 transition-transform">
                  <User size={16} className="text-black" />
                </div>
              </button>
              <button 
                onClick={onLogout}
                className="w-10 h-10 rounded-xl bg-rose-500/10 hover:bg-rose-500 hover:text-white text-rose-500 border border-rose-500/20 transition-all flex items-center justify-center shadow-lg"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <button 
              onClick={() => onNavigate('login')}
              className="bg-[var(--text-primary)] text-[var(--bg-deep)] px-8 py-3 rounded-xl font-[900] text-[10px] uppercase tracking-[0.4em] hover:bg-amber-500 hover:text-white hover:scale-105 active:scale-95 transition-all shadow-2xl"
            >
              SIGN IN
            </button>
          )}
        </div>

        {/* Phones and tablets: the tab bar at the bottom (AppTabBar) holds the menu, the assistant and the account; the
            header keeps the name and a theme switch. */}
        <div className="lg:hidden flex items-center">
          <button
            onClick={toggleTheme}
            className="w-11 h-11 rounded-xl flex items-center justify-center border border-[var(--glass-border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] transition-all active:scale-90"
            aria-label={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </div>
    </nav>
  );
};

export default Navbar;
