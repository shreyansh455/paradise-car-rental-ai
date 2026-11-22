
import React, { useState, useEffect, memo } from 'react';
import { GoldBeam } from '../shared/GoldBeam';
import { Calendar, MapPin, ArrowRight, Zap, ChevronRight, Search, Activity, Shield, Sparkles, Globe, Radar, Smartphone, ShieldCheck, Gauge, Gift, Users, CreditCard, Car } from 'lucide-react';
import type { City as ApiCity, VehicleSummary } from '../../../shared/api-types';
import { getConfig, listVehiclesPage } from '../services/rental';
import { fromIstKeys, istDateKey, rupees } from '../shared/format';
import { fadeIn } from '../shared/motion';

interface HomeProps {
  /** City code and, when a date was chosen, the pickup time (10:00 India time on that date). */
  onSearch: (city: string, pickupAt?: Date) => void;
  onViewCar: (id: string) => void;
  onNavigate: (page: any) => void;
}

const LocationStatus = ({ label, status, active }: { label: string, status: string, active: boolean }) => (
  <div className={`flex items-center gap-5 p-6 rounded-2xl border transition-all duration-500 ${active ? 'bg-[var(--surface-elevated)] border-[var(--glass-border)] hover:border-amber-500/50 shadow-lg' : 'bg-[var(--surface-elevated)] border-[var(--glass-border)] opacity-60'}`}>
    <div className={`w-4 h-4 rounded-full flex-shrink-0 ${active ? 'bg-amber-500 shadow-[0_0_15px_rgba(245,158,11,0.8)] animate-pulse' : 'bg-[var(--text-tertiary)]'}`}></div>
    <div className="text-left">
      <p className="text-xs md:text-sm font-black text-[var(--text-primary)] uppercase tracking-widest mb-1">{label}</p>
      <p className="text-[10px] md:text-xs font-bold text-[var(--text-secondary)] uppercase tracking-wider">{status}</p>
    </div>
  </div>
);

const SectionDivider = () => (
  <div className="max-w-[1400px] mx-auto px-6">
    <div className="h-px w-full bg-gradient-to-r from-transparent via-[var(--text-secondary)]/30 to-transparent"></div>
  </div>
);

const Home: React.FC<HomeProps> = ({ onSearch, onViewCar, onNavigate }) => {
  const [cities, setCities] = useState<ApiCity[]>([]);
  const [city, setCity] = useState('');
  const [pickup, setPickup] = useState('');
  const [featuredCars, setFeaturedCars] = useState<VehicleSummary[]>([]);

  // Cities and the most booked cars come from the API.
  useEffect(() => {
    getConfig()
      .then((c) => {
        setCities(c.cities);
        setCity((v) => v || c.cities[0]?.code || '');
      })
      .catch(() => undefined);
    listVehiclesPage({ sort: 'popular', limit: 2 })
      .then((p) => setFeaturedCars(p.items))
      .catch(() => undefined);
  }, []);

  // Scroll reveals (.reveal-on-scroll, [data-reveal]) and pausing off-screen animations ([data-pause-offscreen]) are
  // handled by the one shared observer in shared/motion.ts.

  const FEATURED_IMAGE = "https://lh3.googleusercontent.com/gps-cs/AOGcYQTOFkR3O_x8jd1FRvHctOmuJTq6aznRM7ipgXDFcXBfWDWd1SLY6mEPtXF1ISYho2vEM1K6tKSmXRHCZ--egFydMW2C8pTHAyjMChjeGtP_WrTE9xNG_Hje4I4D10xPLomffOxuxB9F6nM=w800";

  return (
    <div className="flex flex-col min-h-screen">
      {/* Hero Section */}
      <section data-pause-offscreen className="relative min-h-screen flex flex-col items-center justify-center overflow-hidden pt-44 md:pt-40 pb-20">
        <div className="absolute inset-0 z-0">
          <div className="absolute inset-0 bg-gradient-to-b from-[var(--bg-deep)]/80 via-[var(--bg-deep)]/50 to-[var(--bg-deep)]"></div>
          <div className="absolute inset-0 tactical-grid opacity-30"></div>
        </div>

        <div className="relative z-20 max-w-[1440px] w-full px-6 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-20 items-center">
          <div className="lg:col-span-3 hidden lg:flex flex-col gap-8 stagger-item" style={{ animationDelay: '0.4s' }}>
            <div className="glass-slab p-8 rounded-[2.5rem] border-[var(--glass-border)] bg-[var(--glass-card-bg)]">
              <div className="flex items-center gap-4 mb-8">
                <Radar size={24} className="text-amber-500" />
                <span className="text-xs font-black uppercase tracking-[0.3em] text-[var(--text-primary)]">FLEET_STATUS</span>
              </div>
              <div className="space-y-4">
                <LocationStatus label="Bhilai Hub" status="High Availability" active={true} />
                <LocationStatus label="Durg Hub" status="8 Units Ready" active={true} />
                <LocationStatus label="Rajnandgaon" status="Standby Mode" active={false} />
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 text-center space-y-10 lg:space-y-12">
            <div className="inline-flex items-center gap-4 bg-[var(--surface-elevated)] border border-[var(--glass-border)] px-8 py-3 rounded-full mb-2 backdrop-blur-3xl stagger-item shadow-xl" style={{ animationDelay: '0.2s' }}>
              <Sparkles size={18} className="text-amber-500" />
              <span className="text-xs font-bold uppercase tracking-[0.4em] text-[var(--text-primary)] whitespace-nowrap">Top Rated Car Rental</span>
            </div>
            <h1 className="text-6xl md:text-8xl lg:text-9xl font-[900] leading-[0.9] tracking-tighter stagger-item uppercase text-glow-white drop-shadow-2xl" style={{ animationDelay: '0.4s' }}>
              <span className="text-[var(--text-primary)] block">PARADISE</span>
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-400 via-amber-200 to-amber-600 block mt-2 pb-4">CAR RENTAL</span>
            </h1>
            <p className="text-[var(--text-secondary)] font-bold uppercase tracking-[0.2em] text-sm md:text-base stagger-item max-w-xl mx-auto leading-relaxed drop-shadow-md" style={{ animationDelay: '0.6s' }}>
              Easy Self-Drive Cars for Every Journey<br/>Reliable Fleet in Bhilai, Durg & Rajnandgaon
            </p>
            <div className="flex flex-col sm:flex-row gap-6 justify-center mt-8 lg:mt-12 stagger-item" style={{ animationDelay: '0.8s' }}>
              <button 
                onClick={() => onNavigate('listings')}
                className="neon-btn h-16 md:h-20 !px-12 md:!px-16 !rounded-[2rem] md:!rounded-[2.5rem] text-sm md:text-base group font-black"
              >
                <span className="relative z-10 flex items-center gap-4">
                  VIEW ALL CARS <ArrowRight size={24} className="group-hover:translate-x-3 transition-transform duration-500" />
                </span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-3 hidden lg:grid grid-cols-1 gap-6 stagger-item" style={{ animationDelay: '0.6s' }}>
             {[
               { icon: Globe, label: "Wide Network", val: "Across Cities", color: 'text-violet-400' },
               { icon: Shield, label: "Safe Booking", val: "Secure Payments", color: 'text-emerald-400' }
             ].map((item, i) => (
               <div key={i} className="fx-card fx-lift glass-slab p-8 rounded-[2.5rem] border-[var(--glass-border)] flex items-center gap-6 hover:border-amber-500/30 bg-[var(--glass-card-bg)]">
                  <div className={`p-4 rounded-2xl bg-[var(--surface-elevated)] ${item.color}`}>
                    <item.icon size={32} />
                  </div>
                  <div className="text-left">
                    <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest mb-1">{item.label}</p>
                    <p className="text-base font-black text-[var(--text-primary)] uppercase tracking-wider">{item.val}</p>
                  </div>
               </div>
             ))}
          </div>
        </div>
      </section>

      <SectionDivider />

      {/* Booking Form */}
      <section className="py-24 px-6 relative z-30 -mt-24 reveal-on-scroll">
        <div className="max-w-[1200px] mx-auto">
          <GoldBeam size="md">
          <div className="p-[2px] rounded-[3.5rem] bg-gradient-to-br from-[var(--glass-border)] to-transparent shadow-3xl">
            <div className="glass-slab !bg-[var(--glass-card-bg)] !rounded-[3.4rem] p-10 md:p-14 flex flex-col lg:flex-row items-center gap-10 shadow-2xl backdrop-blur-3xl border border-[var(--glass-border)]">
              <div className="flex-1 w-full space-y-4">
                <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-[0.4em] ml-6">Choose City</label>
                <div className="relative group flex items-center bg-[var(--input-bg)] border border-[var(--input-border)] rounded-3xl px-8 py-6 focus-within:border-amber-500 transition-all cursor-pointer shadow-inner">
                   <MapPin className="text-amber-500 mr-4" size={28} />
                   <select 
                    className="w-full bg-transparent border-none text-[var(--text-primary)] font-bold outline-none cursor-pointer text-xl appearance-none"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  >
                    {cities.map(c => <option key={c.code} value={c.code} className="bg-[var(--bg-deep)] text-[var(--text-primary)]">{c.name.toUpperCase()}</option>)}
                  </select>
                  <ChevronRight size={24} className="rotate-90 text-[var(--text-secondary)]" />
                </div>
              </div>

              <div className="flex-1 w-full space-y-4">
                <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-[0.4em] ml-6">Booking Date</label>
                <div className="flex items-center bg-[var(--input-bg)] border border-[var(--input-border)] rounded-3xl px-8 py-6 focus-within:border-amber-500 transition-all shadow-inner">
                   <Calendar className="text-amber-500 mr-4" size={28} />
                   <input 
                    type="date" 
                    min={istDateKey(new Date())}
                    className="w-full bg-transparent border-none text-[var(--text-primary)] font-bold outline-none text-xl placeholder-[var(--text-tertiary)]"
                    value={pickup}
                    onChange={(e) => setPickup(e.target.value)}
                  />
                </div>
              </div>

              <button 
                onClick={() => city && onSearch(city, fromIstKeys(pickup, '10:00') ?? undefined)}
                className="fx-sheen relative overflow-hidden bg-[var(--text-primary)] text-[var(--bg-deep)] h-[90px] w-full lg:w-auto px-16 rounded-3xl font-black text-base uppercase tracking-[0.2em] hover:bg-amber-500 hover:text-black hover:scale-105 transition-all shadow-2xl active:scale-95 flex items-center justify-center gap-4"
              >
                <Search size={28} /> FIND CARS
              </button>
            </div>
          </div>
          </GoldBeam>
        </div>
      </section>

      {/* Referral Rewards Section */}
      <section data-pause-offscreen className="py-32 px-6 relative reveal-on-scroll">
         <div className="absolute inset-0 bg-gradient-to-b from-transparent via-amber-500/5 to-transparent pointer-events-none"></div>
         <div className="max-w-[1200px] mx-auto relative">
            <div className="text-center mb-24 space-y-8">
               <div className="inline-flex items-center gap-3 px-6 py-3 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-500 mb-4 animate-pulse">
                  <Gift size={18} />
                  <span className="text-xs font-black uppercase tracking-[0.2em]">Referral Protocol</span>
               </div>
               <h2 className="text-5xl md:text-8xl font-[900] text-[var(--text-primary)] tracking-tighter uppercase leading-none drop-shadow-xl">
                  DRIVE FOR <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-400 to-orange-500">FREE</span>
               </h2>
               <p className="text-[var(--text-secondary)] font-medium uppercase tracking-[0.2em] text-sm max-w-xl mx-auto leading-relaxed">
                  Expand the Paradise network. Invite friends and unlock elite tier rewards.
               </p>
            </div>

            <div data-reveal className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
               {[
                  { count: '01', label: 'Friend', reward: '10% OFF', sub: 'Next Trip', icon: Users, color: 'text-[var(--text-tertiary)]' },
                  { count: '03', label: 'Friends', reward: '₹1500', sub: 'Wallet Credit', icon: CreditCard, color: 'text-violet-400' },
                  { count: '05', label: 'Friends', reward: 'HATCHBACK', sub: 'Free 1 Day Access', icon: Car, color: 'text-amber-500' },
                  { count: '10', label: 'Friends', reward: 'SUV CLASS', sub: 'Free 1 Day Access', icon: ShieldCheck, color: 'text-emerald-500' },
               ].map((tier, i) => (
                  <div key={i} className="fx-card fx-lift glass-slab p-10 rounded-[2.5rem] border-[var(--glass-border)] relative group hover:border-amber-500/30 overflow-hidden bg-[var(--glass-card-bg)] shadow-lg">
                     <div className="absolute -right-10 -top-10 w-32 h-32 bg-[var(--surface-elevated)] rounded-full blur-3xl group-hover:bg-amber-500/20 transition-all"></div>
                     <div className="absolute top-8 right-8 opacity-40 group-hover:opacity-100 transition-opacity">
                        <tier.icon size={40} className={tier.color} />
                     </div>
                     <div className="text-7xl font-[900] text-[var(--text-tertiary)] opacity-20 group-hover:opacity-40 transition-colors mb-12">{tier.count}</div>
                     <div className="relative z-10">
                        <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest mb-2">{tier.label} Join</p>
                        <p className={`text-3xl font-black uppercase tracking-tight ${tier.color} mb-2`}>{tier.reward}</p>
                        <p className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-widest">{tier.sub}</p>
                     </div>
                  </div>
               ))}
            </div>

            <div className="mt-20 flex flex-col items-center gap-6">
               <div className="flex flex-col md:flex-row items-center gap-8 md:gap-16 bg-[var(--surface-elevated)] border border-[var(--glass-border)] p-8 md:p-10 rounded-[2.5rem] shadow-xl">
                  <div className="text-center md:text-left">
                     <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest mb-3">Support Line</p>
                     <div className="flex flex-col md:flex-row gap-4 md:gap-8 text-2xl font-black text-[var(--text-primary)] tracking-tight">
                        <span>+91 85168 00098</span>
                        <span className="hidden md:inline text-[var(--text-secondary)] opacity-30">|</span>
                        <span>+91 90099 88534</span>
                     </div>
                  </div>
                  <button 
                     onClick={() => onNavigate('dashboard')}
                     className="fx-sheen relative overflow-hidden bg-[var(--text-primary)] text-[var(--bg-deep)] px-10 py-5 rounded-2xl font-black text-xs uppercase tracking-[0.2em] hover:bg-amber-500 hover:text-white transition-all shadow-xl hover:scale-105 active:scale-95"
                  >
                     Get Referral Code
                  </button>
               </div>
            </div>
         </div>
      </section>

      {/* How It Works Section */}
      <section data-pause-offscreen className="py-24 px-6 bg-[var(--surface-elevated)] relative reveal-on-scroll border-y border-[var(--glass-border)]">
         <div className="max-w-[1200px] mx-auto">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-32 items-center">
               <div className="space-y-16">
                  <div className="space-y-6">
                    <h2 className="text-xs font-black text-amber-500 uppercase tracking-[0.6em]">Simple Steps</h2>
                    <h3 className="text-6xl font-[900] text-[var(--text-primary)] tracking-tighter uppercase leading-none">HOW TO RENT <br/> A CAR</h3>
                    <div className="h-1.5 w-24 bg-amber-500 rounded-full"></div>
                  </div>
                  
                  <div className="space-y-14">
                     {[
                       { n: '01', title: 'CHOOSE A CAR', desc: 'Browse our big collection of cars in Bhilai, Durg, and Rajnandgaon.' },
                       { n: '02', title: 'UPLOAD ID', desc: 'Quickly share your license and ID proof to confirm your identity.' },
                       { n: '03', title: 'START DRIVING', desc: 'Get your keys and enjoy your self-drive trip anywhere you want.' }
                     ].map((step, i) => (
                       <div key={i} className="flex gap-10 group">
                          <div className="text-6xl font-[900] text-[var(--text-tertiary)] group-hover:text-amber-500 transition-all duration-500 leading-none opacity-50">{step.n}</div>
                          <div className="space-y-4">
                             <h4 className="text-3xl font-black text-[var(--text-primary)] uppercase tracking-tight">{step.title}</h4>
                             <p className="text-[var(--text-secondary)] font-medium tracking-wide text-sm leading-relaxed">{step.desc}</p>
                          </div>
                       </div>
                     ))}
                  </div>

                  <button 
                    onClick={() => onNavigate('listings')}
                    className="flex items-center gap-4 text-[var(--text-primary)] font-black text-sm uppercase tracking-widest group border-b-2 border-[var(--glass-border)] pb-4 hover:border-amber-500 transition-all duration-500"
                  >
                    VIEW ALL CARS <ArrowRight className="group-hover:translate-x-4 transition-transform text-amber-500" />
                  </button>
               </div>

               <div className="relative">
                  <div className="aspect-[4/5] glass-slab rounded-[4rem] overflow-hidden p-3 border-amber-500/20 shadow-[0_50px_100px_-20px_rgba(0,0,0,0.4)]">
                     <div className="w-full h-full relative rounded-[3.5rem] overflow-hidden group">
                        <img 
                            src={FEATURED_IMAGE} 
                            loading="lazy"
                            decoding="async"
                            {...fadeIn}
                            className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-[3s] ease-out" 
                            alt="Paradise Car Rental Featured Car"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black via-transparent to-transparent opacity-60"></div>
                     </div>
                  </div>
                  
                  <div className="absolute -bottom-12 -right-4 md:-right-12 glass-slab p-12 rounded-[3.5rem] border-[var(--glass-border)] animate-bounce-slow backdrop-blur-3xl shadow-4xl z-10 transition-all hover:scale-105 duration-500 bg-[var(--glass-card-bg)]">
                     <div className="flex items-center gap-6 mb-4">
                        <Gauge size={48} className="text-amber-500" />
                        <div>
                           <p className="text-5xl font-[900] text-[var(--text-primary)] tracking-tighter">100%</p>
                           <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">Reliability Score</p>
                        </div>
                     </div>
                     <div className="h-px w-full bg-[var(--text-secondary)]/20 mb-4"></div>
                     <p className="text-[10px] font-black text-emerald-500 uppercase tracking-[0.2em]">OPERATIONAL STATUS: READY</p>
                  </div>
               </div>
            </div>
         </div>
      </section>

      <SectionDivider />

      {/* Featured Cars */}
      <section data-pause-offscreen className="py-48 px-6 reveal-on-scroll">
        <div className="max-w-[1400px] mx-auto">
          <div className="flex flex-col md:flex-row justify-between items-end mb-24 gap-12">
             <div className="space-y-4">
               <h2 className="text-xs font-black text-violet-400 uppercase tracking-[0.6em]">Best Sellers</h2>
               <h3 className="text-6xl md:text-8xl font-[900] text-[var(--text-primary)] tracking-tighter uppercase">POPULAR CARS</h3>
             </div>
             <p className="max-w-md text-[var(--text-secondary)] font-medium uppercase tracking-widest text-xs text-right leading-relaxed">
               Our most booked cars for family trips and highway drives. Comfortable and powerful.
             </p>
          </div>

          <div data-reveal className="grid grid-cols-1 md:grid-cols-2 gap-12">
             {featuredCars.map((car, i) => (
               <div key={car.id}>
               <GoldBeam hover className="fx-lift">
               <div
                 className="fx-card glass-slab !rounded-[4rem] group cursor-pointer overflow-hidden transition-[border-color,box-shadow] duration-700 hover:shadow-[0_0_80px_rgba(245,158,11,0.15)] bg-[var(--glass-card-bg)]"
                 onClick={() => onViewCar(car.id)}
                 role="button"
                 tabIndex={0}
                 aria-label={`${car.brand} ${car.name}`}
                 onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onViewCar(car.id))}
               >
                  <div className="relative h-[450px] overflow-hidden">
                     <img src={car.imageUrl ?? ''} loading="lazy" decoding="async" {...fadeIn} className="w-full h-full object-cover grayscale group-hover:grayscale-0 group-hover:scale-105 transition-[filter,transform] duration-1000" alt={car.name} />
                     <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent"></div>
                     <div className="absolute top-10 right-10 flex gap-4">
                        <span className="px-6 py-2.5 rounded-full glass-slab bg-black/40 border-white/20 font-black text-[10px] text-white tracking-widest uppercase">{car.fuel}</span>
                        <span className="px-6 py-2.5 rounded-full glass-slab bg-black/40 border-white/20 font-black text-[10px] text-white tracking-widest uppercase">{car.transmission}</span>
                     </div>
                     <div className="absolute bottom-10 left-10">
                        <p className="text-xs font-black text-amber-500 uppercase tracking-[0.4em] mb-3">{car.brand}</p>
                        <h4 className="text-6xl font-[900] text-white tracking-tighter uppercase drop-shadow-xl">{car.name}</h4>
                     </div>
                  </div>
                  <div className="p-12 flex justify-between items-center bg-[var(--surface-elevated)]">
                     <div className="flex gap-16">
                        <div>
                           <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest mb-1">Price Per Day</p>
                           <p className="text-3xl font-black text-[var(--text-primary)] uppercase">{rupees(car.basePricePaise)}</p>
                        </div>
                        <div>
                           <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest mb-1">Seats</p>
                           <p className="text-3xl font-black text-[var(--text-primary)] uppercase">{car.seats} Person</p>
                        </div>
                     </div>
                     <button tabIndex={-1} aria-hidden className="fx-press w-20 h-20 rounded-[2rem] bg-[var(--surface-elevated)] border border-[var(--glass-border)] flex items-center justify-center text-[var(--text-primary)] hover:bg-amber-500 hover:text-black hover:scale-110 group-hover:translate-x-1 transition-all duration-500 shadow-xl">
                        <ArrowRight size={32} />
                     </button>
                  </div>
               </div>
               </GoldBeam>
               </div>
             ))}
          </div>
        </div>
      </section>

      <style>{`
        @keyframes slow-zoom {
          from { transform: scale(1) translateZ(0); }
          to { transform: scale(1.1) translateZ(0); }
        }
        .animate-slow-zoom {
          animation: slow-zoom 20s linear infinite alternate;
          will-change: transform;
        }
        .animate-bounce-slow {
          animation: bounce 6s infinite;
        }
      `}</style>
    </div>
  );
};

export default memo(Home);
