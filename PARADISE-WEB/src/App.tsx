
import React, { useState, useEffect } from 'react';
import { Sparkles, Loader2, Cpu } from 'lucide-react';
import { User, Car, City } from './types';
import { api } from './services/api';
import { restoreSession, signOut, toSiteUser } from './services/auth';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import Home from './pages/Home';
import Listings from './pages/Listings';
import CarDetails from './pages/CarDetails';
import Booking from './pages/Booking';
import Auth from './pages/Auth';
import Dashboard from './pages/Dashboard';
import Admin from './pages/Admin';
import CreativeStudio from './pages/CreativeStudio';
import NeuralAssistant from './components/NeuralAssistant';

type Page = 'home' | 'listings' | 'details' | 'booking' | 'login' | 'dashboard' | 'admin' | 'about' | 'creative';
type Theme = 'dark' | 'light';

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

const TransactionOverlay = ({ visible }: { visible: boolean }) => (
  <div className={`fixed inset-0 z-[200] bg-[var(--bg-deep)]/90 backdrop-blur-2xl flex items-center justify-center transition-all duration-700 ${visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none scale-105'}`}>
    <div className="flex flex-col items-center gap-10 text-center px-10">
      <div className="relative">
        <div className="w-32 h-32 rounded-full border-2 border-[var(--text-primary)]/5 flex items-center justify-center">
          <Cpu size={56} className="text-amber-500 animate-pulse" />
        </div>
        <div className="absolute inset-0 border-2 border-amber-500/20 rounded-full animate-ping"></div>
      </div>
      <div className="space-y-4">
        <h2 className="text-3xl font-[900] text-[var(--text-primary)] uppercase tracking-tighter">Neural Gateway Sync</h2>
        <p className="text-[11px] font-black text-[var(--text-secondary)] uppercase tracking-[0.8em] animate-pulse">Authorizing Transaction Cluster...</p>
      </div>
    </div>
  </div>
);

const App: React.FC = () => {
  const [currentPage, setCurrentPage] = useState<Page>('home');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [selectedCar, setSelectedCar] = useState<Car | null>(null);
  const [filterCity, setFilterCity] = useState<City | undefined>(undefined);
  const [scrolled, setScrolled] = useState(false);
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

  useEffect(() => {
    let ticking = false;
    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          setScrolled(window.scrollY > 40);
          ticking = false;
        });
        ticking = true;
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Restore the signed-in session from the API (HttpOnly cookie) once, when the site loads.
  useEffect(() => {
    restoreSession().then((user) => {
      if (user) setCurrentUser(toSiteUser(user));
    });
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [currentPage]);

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
    await api.logout();
    setCurrentUser(null);
    setTimeout(() => {
      setCurrentPage('home');
      setIsSyncing(false);
    }, 400);
  };

  const handleSearch = (city: City, pickup: string, drop: string) => {
    setFilterCity(city);
    setCurrentPage('listings');
  };

  const handleViewCar = async (id: string) => {
    setIsSyncing(true);
    const car = await api.getCarById(id);
    if (car) {
      setSelectedCar(car);
      setTimeout(() => {
        setCurrentPage('details');
        setIsSyncing(false);
      }, 400);
    } else {
      setIsSyncing(false);
    }
  };

  const handleBookNow = async (id: string) => {
    setIsSyncing(true);
    const car = await api.getCarById(id);
    if (car) {
      setSelectedCar(car);
      setTimeout(() => {
        if (!currentUser) {
          setCurrentPage('login');
        } else {
          setCurrentPage('booking');
        }
        setIsSyncing(false);
      }, 400);
    } else {
      setIsSyncing(false);
    }
  };

  const handleStartBooking = () => {
    if (!currentUser) {
      setCurrentPage('login');
      return;
    }
    setCurrentPage('booking');
  };

  const handleConfirmBooking = async (details: any) => {
    if (selectedCar && currentUser) {
      setIsSyncing(true);
      const chosenCity = filterCity || 'BHILAI';
      
      const rentalAmount = selectedCar.pricePerDay;
      const gstAmount = rentalAmount * 0.18;
      
      try {
        console.log("Submitting booking for:", selectedCar.name);
        await api.createBooking({
          carId: selectedCar.id,
          userId: currentUser.id,
          customerName: details.formData.name,
          customerPhone: details.formData.phone,
          customerEmail: details.formData.email,
          customerAddress: details.formData.address,
          emergencyContact: details.formData.emergencyContact,
          pickupCity: chosenCity,
          pickupDate: new Date().toLocaleDateString(),
          dropDate: new Date(Date.now() + 86400000).toLocaleDateString(),
          totalDays: 1,
          rentalAmount,
          gstAmount,
          securityDeposit: selectedCar.securityDeposit,
          totalAmount: details.total,
          documents: {
            dlFront: details.files.dlFront,
            dlBack: details.files.dlBack,
            aadhaarFront: details.files.aadhaarFront,
            aadhaarBack: details.files.aadhaarBack
          },
          paymentId: `PAY-${Math.random().toString(36).substr(2, 9).toUpperCase()}`
        });

        // Delay to allow overlay to show processing, then switch page
        setTimeout(() => {
          setCurrentPage('dashboard');
          setIsSyncing(false);
        }, 1200);
      } catch (err) {
        console.error("Booking Confirm Error:", err);
        setIsSyncing(false);
        throw err; // Allow child component to handle retry if needed
      }
    }
  };

  const renderPage = () => {
    return (
      <div key={currentPage} className="page-transition-enter will-change-transform">
        {(() => {
          switch (currentPage) {
            case 'home':
              return <Home onSearch={handleSearch} onViewCar={handleViewCar} onNavigate={(page) => setCurrentPage(page as Page)} />;
            case 'listings':
              return <Listings initialCity={filterCity} onViewCar={handleViewCar} onBookNow={handleBookNow} />;
            case 'details':
              return selectedCar ? (
                <CarDetails 
                  car={selectedCar} 
                  pickupCity={filterCity} 
                  onBack={() => setCurrentPage('listings')} 
                  onBook={handleStartBooking} 
                />
              ) : <Listings onViewCar={handleViewCar} onBookNow={handleBookNow} />;
            case 'booking':
              return selectedCar && currentUser ? (
                <Booking 
                  car={selectedCar} 
                  user={currentUser} 
                  pickupCity={filterCity || 'BHILAI'}
                  onConfirm={handleConfirmBooking} 
                  onCancel={() => setCurrentPage('details')} 
                />
              ) : <Home onSearch={handleSearch} onViewCar={handleViewCar} onNavigate={(page) => setCurrentPage(page as Page)} />;
            case 'login':
              return <Auth onLogin={handleLogin} onNavigate={(page) => setCurrentPage(page as Page)} />;
            case 'dashboard':
              return currentUser ? (
                <Dashboard user={currentUser} onLogout={handleLogout} onNavigate={(page) => setCurrentPage(page as Page)} />
              ) : <Auth onLogin={handleLogin} onNavigate={(page) => setCurrentPage(page as Page)} />;
            case 'admin':
              return currentUser?.role === 'ADMIN' ? (
                <Admin 
                  onNavigate={(page) => setCurrentPage(page as Page)} 
                  onLogout={handleLogout}
                />
              ) : <Home onSearch={handleSearch} onViewCar={handleViewCar} onNavigate={(page) => setCurrentPage(page as Page)} />;
            case 'creative':
              return <CreativeStudio />;
            default:
              return <Home onSearch={handleSearch} onViewCar={handleViewCar} onNavigate={(page) => setCurrentPage(page as Page)} />;
          }
        })()}
      </div>
    );
  };

  const hideLayout = currentPage === 'login' || currentPage === 'dashboard' || currentPage === 'admin';

  return (
    <div className="flex flex-col min-h-screen bg-[var(--bg-deep)] transition-colors duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] text-[var(--text-primary)]">
      {!hideLayout && <AnnouncementBar visible={!scrolled} />}
      {!hideLayout && (
        <Navbar 
          user={currentUser} 
          onLogout={handleLogout} 
          onNavigate={(page) => setCurrentPage(page as Page)} 
          hasAnnouncement={!scrolled}
          theme={theme}
          toggleTheme={toggleTheme}
        />
      )}
      <TransactionOverlay visible={isSyncing} />
      <main className="flex-grow">
        {renderPage()}
      </main>
      {currentPage !== 'login' && <NeuralAssistant />}
      {!hideLayout && <Footer onNavigate={(page) => setCurrentPage(page as Page)} />}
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
