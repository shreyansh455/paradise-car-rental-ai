
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles, Loader2, Cpu } from 'lucide-react';
import { User } from './types';
import type { Booking as ApiBooking, Vehicle } from '../../shared/api-types';
import { restoreSession, signOut, toSiteUser } from './services/auth';
import { getVehicle } from './services/rental';
import { defaultTrip } from './shared/format';
import CustomerNotificationBanner from './components/CustomerNotificationBanner';
import DriveBackdrop from './shared/DriveBackdrop';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import Home from './pages/Home';
import NeuralAssistant from './components/NeuralAssistant';
import AppTabBar from './components/AppTabBar';
import { useInstallPrompt } from './shared/mobile';
import { useScrolledPast } from './shared/motion';

// Home ships with the first load; every other page is its own chunk, fetched while the browser is idle right after the
// first paint (so opening it later is instant) or at once when it is opened first.
const pages = {
  listings: () => import('./pages/Listings'),
  details: () => import('./pages/CarDetails'),
  booking: () => import('./pages/Booking'),
  auth: () => import('./pages/Auth'),
  dashboard: () => import('./pages/Dashboard'),
  creative: () => import('./pages/CreativeStudio'),
};
const Listings = lazy(pages.listings);
const CarDetails = lazy(pages.details);
const Booking = lazy(pages.booking);
const Auth = lazy(pages.auth);
const Dashboard = lazy(pages.dashboard);
const CreativeStudio = lazy(pages.creative);
function prefetchPages() {
  const all = () => Object.values(pages).forEach((load) => void load().catch(() => undefined));
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  // After the page (fonts, hero, film) has fully loaded, so the prefetch never competes with the first view.
  const later = () => window.setTimeout(() => (idle ? idle(all, { timeout: 3000 }) : all()), 1500);
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
}

/** While a page's code arrives (normally already prefetched): a calm, full-height placeholder (no footer jump). */
const PageFallback = () => (
  <div className="min-h-screen flex items-center justify-center" aria-busy="true">
    <Loader2 size={36} className="animate-spin text-[var(--text-tertiary)]" />
  </div>
);

type Page = 'home' | 'listings' | 'details' | 'booking' | 'login' | 'dashboard' | 'admin' | 'about' | 'creative';
type Theme = 'dark' | 'light';
/** The trip being searched or booked: pickup city code (from /v1/config) and times. */
export interface Trip {
  city: string | null;
  pickupAt: Date;
  dropAt: Date;
}

const AnnouncementBar = ({ visible }: { visible: boolean }) => (
  <div className={`fixed top-0 left-0 right-0 z-[60] bg-gradient-to-r from-amber-500 via-orange-600 to-red-600 py-3 shadow-[0_5px_30px_rgba(0,0,0,0.5)] transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${visible ? 'translate-y-0' : '-translate-y-full'}`}>
    <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/carbon-fibre.png')] opacity-10"></div>
    <div className="max-w-[1400px] mx-auto px-6 flex items-center justify-center gap-4">
      <Sparkles size={14} className="text-white animate-spin-slow hidden sm:block" />
      <p className="text-[9px] md:text-[11px] font-black text-white uppercase tracking-[0.4em] text-center">
        WEEKEND OFFER · PICK UP FRI–SUN · BOOK 3+ DAYS · GET 12 HOURS FREE · TILL 31 DEC 2026
      </p>
      <Sparkles size={14} className="text-white animate-spin-slow hidden sm:block" />
    </div>
  </div>
);

// Its pulse and ping run only while it shows: hidden, they were still re-styled on every frame of every page.
// Over the film it is near-solid without a live blur (fx-solid-on-film), like the panels.
const TransactionOverlay = ({ visible }: { visible: boolean }) => (
  <div aria-hidden={!visible} className={`fx-solid-on-film fixed inset-0 z-[200] bg-[color:color-mix(in_srgb,var(--bg-deep)_90%,transparent)] backdrop-blur-2xl flex items-center justify-center transition-[opacity,transform] duration-700 ${visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none scale-105 invisible [transition:opacity_.7s,transform_.7s,visibility_0s_.7s]'}`}>
    <div className="flex flex-col items-center gap-10 text-center px-10">
      <div className="relative">
        <div className="w-32 h-32 rounded-full border-2 border-[color:color-mix(in_srgb,var(--text-primary)_5%,transparent)] flex items-center justify-center">
          <Cpu size={56} className={`text-amber-500 ${visible ? 'animate-pulse' : ''}`} />
        </div>
        <div className={`absolute inset-0 border-2 border-amber-500/20 rounded-full ${visible ? 'animate-ping' : ''}`}></div>
      </div>
      <div className="space-y-4">
        <h2 className="text-3xl font-[900] text-[var(--text-primary)] uppercase tracking-tighter">Just a moment</h2>
        <p className={`text-[11px] font-black text-[var(--text-secondary)] uppercase tracking-[0.8em] ${visible ? 'animate-pulse' : ''}`}>Opening your car…</p>
      </div>
    </div>
  </div>
);

/** Opens the real admin panel (separate app, its own staff sign-in). */
function GoToAdminPanel() {
  useEffect(() => {
    window.location.assign((import.meta.env.VITE_ADMIN_URL as string | undefined) || '/admin/');
  }, []);
  return null;
}

/** Pages reached from the tab bar on phones and tablets. */
const TOP_PAGES: string[] = ['home', 'listings', 'dashboard'];

const App: React.FC = () => {
  const [currentPage, setCurrentPage] = useState<Page>('home');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [selectedCar, setSelectedCar] = useState<Vehicle | null>(null);
  const [trip, setTrip] = useState<Trip>(() => ({ city: null, ...defaultTrip() }));
  const [carError, setCarError] = useState<string | null>(null);
  const scrolled = useScrolledPast(40);
  const [isSyncing, setIsSyncing] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => {
    return (localStorage.getItem('paradise_theme') as Theme) || 'dark';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('paradise_theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  };

  useEffect(prefetchPages, []);

  // Restore the signed-in session from the API (HttpOnly cookie) once, when the site loads.
  useEffect(() => {
    restoreSession().then((user) => {
      if (user) setCurrentUser(toSiteUser(user));
    });
  }, []);

  // Back and forward move between the site's pages (the phone's Back button used to leave the site).
  // Each page change is a history entry; after signing in, or over an open menu, the entry is replaced instead.
  const pageRef = useRef<Page>(currentPage);
  const fromHistory = useRef(false);
  useEffect(() => {
    if (!(history.state as { page?: string } | null)?.page) history.replaceState({ ...(history.state ?? {}), page: pageRef.current }, '');
    const onPop = (e: PopStateEvent) => {
      const st = e.state as { page?: Page; overlay?: number } | null;
      if (!st?.page || st.overlay || st.page === pageRef.current) return;
      fromHistory.current = true;
      setCurrentPage(st.page);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    const prev = pageRef.current;
    pageRef.current = currentPage;
    if (fromHistory.current) {
      fromHistory.current = false;
      return;
    }
    const st = history.state as { page?: string; overlay?: number } | null;
    if (st?.page === currentPage && !st.overlay) return;
    if (st?.overlay || prev === 'login') history.replaceState({ page: currentPage }, '');
    else history.pushState({ page: currentPage }, '');
  }, [currentPage]);

  // A new page starts at the top at once (smooth-scrolling up through the new page while it animates in looked
  // like a jolt).
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [currentPage]);

  // Stable callbacks: the pages are memoised, and the navbar's scroll state no longer re-renders the whole page.
  const navigate = useCallback((page: string) => setCurrentPage(page as Page), []);

  const handleLogin = (user: User) => {
    setIsSyncing(true);
    setCurrentUser(user);
    setTimeout(() => {
      if (user.role === 'ADMIN') {
        setCurrentPage('admin');
      } else if (selectedCar) {
        setCurrentPage('booking');
      } else {
        setCurrentPage('home');
      }
      setIsSyncing(false);
    }, 400); 
  };

  const handleLogout = async () => {
    setIsSyncing(true);
    await signOut().catch(() => undefined);
    setCurrentUser(null);
    setTimeout(() => {
      setCurrentPage('home');
      setIsSyncing(false);
    }, 400);
  };

  // Home search: the chosen city and pickup date (10:00 by default, one day) carry into the fleet and the booking.
  const handleSearch = useCallback((city: string, pickupAt?: Date) => {
    setTrip((t) => {
      if (!pickupAt) return { ...t, city };
      const length = Math.max(4 * 3_600_000, t.dropAt.getTime() - t.pickupAt.getTime());
      return { city, pickupAt, dropAt: new Date(pickupAt.getTime() + length) };
    });
    setCurrentPage('listings');
  }, []);

  // Cars come from the API (GET /v1/vehicles/:id): real photos, prices, deposit and features.
  const openCar = useCallback(async (id: string, next: () => Page) => {
    setIsSyncing(true);
    setCarError(null);
    try {
      const car = await getVehicle(id);
      setSelectedCar(car);
      setTimeout(() => {
        setCurrentPage(next());
        setIsSyncing(false);
      }, 400);
    } catch (err) {
      setIsSyncing(false);
      setCarError(err instanceof Error ? err.message : 'Could not open this car. Please try again.');
    }
  }, []);
  const handleViewCar = useCallback((id: string) => void openCar(id, () => 'details'), [openCar]);
  const signedIn = Boolean(currentUser);
  const handleBookNow = useCallback((id: string) => void openCar(id, () => (signedIn ? 'booking' : 'login')), [openCar, signedIn]);

  const handleStartBooking = () => {
    if (!currentUser) {
      setCurrentPage('login');
      return;
    }
    setCurrentPage('booking');
  };

  // The booking request was accepted by the API: show it on the dashboard.
  const handleBooked = (_booking: ApiBooking) => {
    setCurrentPage('dashboard');
  };

  // Phones and tablets: the top-level pages show the tab bar; pages slide like the app (deeper pages from the right,
  // Back from the left, tab to tab a short rise).
  const showTabs = TOP_PAGES.includes(currentPage);
  // Decided once per page change: other re-renders (scrolling past the top) must not swap the class and restart an
  // animation mid-scroll.
  const slideFor = useRef<{ page: Page; cls: string }>({ page: currentPage, cls: 'mk-page-tab' });
  if (slideFor.current.page !== currentPage) {
    slideFor.current = { page: currentPage, cls: fromHistory.current ? 'mk-page-back' : TOP_PAGES.includes(pageRef.current) && showTabs ? 'mk-page-tab' : 'mk-page-forward' };
  }
  const slide = slideFor.current.cls;
  useEffect(() => {
    document.body.classList.toggle('has-tabbar', showTabs);
    return () => document.body.classList.remove('has-tabbar');
  }, [showTabs]);
  const [canInstall, install] = useInstallPrompt();

  const renderPage = () => {
    return (
      <div key={currentPage} className={`page-transition-enter ${slide}`}>
        {(() => {
          switch (currentPage) {
            case 'home':
              return <Home onSearch={handleSearch} onViewCar={handleViewCar} onNavigate={navigate} />;
            case 'listings':
              return <Listings trip={trip} onTripChange={setTrip} onViewCar={handleViewCar} onBookNow={handleBookNow} />;
            case 'details':
              return selectedCar ? (
                <CarDetails 
                  car={selectedCar} 
                  pickupCity={trip.city ?? undefined} 
                  onBack={() => setCurrentPage('listings')} 
                  onBook={handleStartBooking} 
                />
              ) : <Listings trip={trip} onTripChange={setTrip} onViewCar={handleViewCar} onBookNow={handleBookNow} />;
            case 'booking':
              return selectedCar && currentUser ? (
                <Booking 
                  car={selectedCar} 
                  user={currentUser} 
                  trip={trip}
                  onTripChange={setTrip}
                  onBooked={handleBooked} 
                  onOpenBookings={() => setCurrentPage('dashboard')}
                  onCancel={() => setCurrentPage('details')} 
                />
              ) : <Home onSearch={handleSearch} onViewCar={handleViewCar} onNavigate={navigate} />;
            case 'login':
              return <Auth onLogin={handleLogin} onNavigate={navigate} />;
            case 'dashboard':
              return currentUser ? (
                <Dashboard user={currentUser} onLogout={handleLogout} onNavigate={navigate} />
              ) : <Auth onLogin={handleLogin} onNavigate={navigate} />;
            case 'admin':
              // Staff work in the real admin panel (its own sign-in); the old browser-only admin page is retired.
              return <GoToAdminPanel />;
            case 'creative':
              return <CreativeStudio />;
            default:
              return <Home onSearch={handleSearch} onViewCar={handleViewCar} onNavigate={navigate} />;
          }
        })()}
      </div>
    );
  };

  const hideLayout = currentPage === 'login' || currentPage === 'dashboard' || currentPage === 'admin';

  return (
    <div className="flex flex-col min-h-screen transition-colors duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] text-[var(--text-primary)]">
      {/* The fleet film behind every page (pages are see-through; the body keeps the background colour underneath). */}
      <DriveBackdrop zIndex={-1} strength={1.1} />
      {/* Phones and tablets: deeper pages (a car, the booking) have their own top bar with Back, as in the app. */}
      <div className={showTabs ? '' : 'hidden lg:block'}>
        {!hideLayout && <AnnouncementBar visible={!scrolled} />}
        {!hideLayout && (
          <Navbar 
            user={currentUser} 
            onLogout={handleLogout} 
            onNavigate={navigate} 
            hasAnnouncement={!scrolled}
            theme={theme}
            toggleTheme={toggleTheme}
          />
        )}
      </div>
      <TransactionOverlay visible={isSyncing} />
      {currentUser && currentUser.role !== 'ADMIN' && <CustomerNotificationBanner onOpen={() => setCurrentPage('dashboard')} />}
      {carError && (
        <div role="alert" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[150] max-w-[calc(100vw-32px)] glass-slab bg-[var(--glass-card-bg)] border border-rose-500/30 rounded-2xl px-6 py-4 flex items-center gap-4 shadow-2xl">
          <span className="text-sm font-bold text-rose-500">{carError}</span>
          <button type="button" onClick={() => setCarError(null)} className="text-xs font-black uppercase tracking-widest text-[var(--text-secondary)] hover:text-[var(--text-primary)]">Close</button>
        </div>
      )}
      <main className="flex-grow">
        <Suspense fallback={<PageFallback />}>{renderPage()}</Suspense>
      </main>
      {currentPage !== 'login' && <NeuralAssistant key={currentUser?.id ?? 'guest'} signedIn={Boolean(currentUser)} />}
      {showTabs && (
        <AppTabBar
          page={currentPage}
          user={currentUser}
          onNavigate={navigate}
          onLogout={handleLogout}
          theme={theme}
          toggleTheme={toggleTheme}
          installPrompt={canInstall}
          onInstall={install}
        />
      )}
      {!hideLayout && <Footer onNavigate={navigate} />}
      <style>{`
        @keyframes spin-slow {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .animate-spin-slow {
          animation: spin-slow 12s linear infinite;
        }
      `}</style>
    </div>
  );
};

export default App;
