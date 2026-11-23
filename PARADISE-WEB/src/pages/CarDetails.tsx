
import React, { useState } from 'react';
import { 
  ArrowLeft, Users, Fuel, Settings, ShieldCheck, 
  MapPin, CheckCircle2, Star, Calendar, Info, Zap, Cog, Sparkles, CreditCard, Disc
} from 'lucide-react';
import type { Vehicle } from '../../../shared/api-types';
import { rupees } from '../shared/format';
import { fadeIn, useScrolledPast } from '../shared/motion';

interface CarDetailsProps {
  car: Vehicle;
  pickupCity?: string;
  onBack: () => void;
  onBook: () => void;
}

const CarDetails: React.FC<CarDetailsProps> = ({ car, pickupCity, onBack, onBook }) => {
  const scrolled = useScrolledPast(40);
  // Real photos from the API: the main photo first, then any extra gallery photos.
  const photos = [car.imageUrl, ...car.images.map((i) => i.url)].filter((u, i, a): u is string => Boolean(u) && a.indexOf(u) === i);
  const [photo, setPhoto] = useState(0);

  // Dynamic Sub-header positioning
  // Phones and tablets: the top bar of the page (the site header is hidden on deeper pages there).
  const subHeaderTop = scrolled ? 'top-0 lg:top-24' : 'top-0 lg:top-36';

  return (
    <div className="min-h-screen bg-transparent pb-32">
      {/* Sticky Sub-header */}
      <div className={`fx-solid-on-film backdrop-blur-xl bg-[color:color-mix(in_srgb,var(--bg-deep)_90%,transparent)] border-b border-[var(--glass-border)] pb-4 pt-[max(1rem,env(safe-area-inset-top))] lg:py-6 fixed ${subHeaderTop} left-0 right-0 z-40 transition-all duration-500 shadow-lg`}>
        <div className="max-w-7xl mx-auto px-6 flex justify-between items-center">
          <button 
            onClick={onBack}
            className="min-h-[44px] flex items-center text-[var(--text-secondary)] font-black text-xs md:text-sm uppercase tracking-[0.3em] hover:text-amber-500 transition-all group"
          >
            <ArrowLeft className="mr-3 group-hover:-translate-x-1 transition-transform" size={20} /> BACK
          </button>
          <div className="flex items-center gap-3">
             <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></div>
             <span className="text-[10px] md:text-xs font-black text-[var(--text-primary)] uppercase tracking-widest hidden sm:inline">UNIT ACTIVE IN {pickupCity || 'ALL HUBS'}</span>
             <span className="text-xs font-black text-[var(--text-primary)] uppercase tracking-widest sm:hidden">READY</span>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 pt-28 lg:pt-64">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-16">
          
          {/* Visual Showcase */}
          <div className="lg:col-span-7 space-y-10">
            {/* A fixed 16:9 frame (the car photos' own shape), so the page does not jump when the photo arrives. */}
            <div className="glass-card fx-card rounded-[3rem] overflow-hidden border border-[var(--glass-border)] group relative shadow-2xl aspect-video bg-[var(--surface-elevated)]">
              <img 
                key={photos[photo]}
                src={photos[photo] ?? ''} 
                alt={`${car.brand} ${car.name}`} 
                decoding="async"
                {...fadeIn}
                className="w-full h-full object-cover opacity-90 group-hover:scale-105 transition-transform duration-1000"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black via-transparent to-transparent opacity-60"></div>
              <div className="absolute bottom-10 left-10">
                <span className="bg-amber-500 text-black px-8 py-3 rounded-full font-black text-xs uppercase tracking-widest shadow-2xl border border-amber-400">
                  {car.brand} EXCLUSIVE
                </span>
              </div>
            </div>

            {photos.length > 1 && (
              <div className="flex gap-4 overflow-x-auto pb-2">
                {photos.map((u, i) => (
                  <button key={u} type="button" onClick={() => setPhoto(i)} aria-label={`Photo ${i + 1}`} className={`fx-press w-28 h-20 shrink-0 rounded-2xl overflow-hidden border-2 transition-all hover:-translate-y-0.5 ${i === photo ? 'border-amber-500' : 'border-[var(--glass-border)] opacity-70 hover:opacity-100'}`}>
                    <img src={u} alt="" loading="lazy" decoding="async" width={112} height={80} {...fadeIn} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}

            <div className="h-px w-full bg-[var(--glass-border)] my-8"></div>

            <div data-reveal className="grid grid-cols-1 sm:grid-cols-2 gap-8">
              <div className="glass-card fx-card p-10 rounded-[2.5rem] border border-[var(--glass-border)] bg-[var(--surface-elevated)]">
                <h4 className="text-xs font-black text-amber-500 uppercase tracking-[0.4em] mb-6">Insurance</h4>
                <div className="flex items-center gap-5">
                  <ShieldCheck size={40} className="text-emerald-500" />
                  <div>
                    <p className="text-3xl font-black text-[var(--text-primary)]">Fully insured</p>
                    <p className="text-[10px] text-[var(--text-secondary)] font-bold uppercase tracking-widest mt-1">Every car is covered</p>
                  </div>
                </div>
              </div>
              <div className="glass-card fx-card p-10 rounded-[2.5rem] border border-[var(--glass-border)] bg-[var(--surface-elevated)]">
                <h4 className="text-xs font-black text-violet-400 uppercase tracking-[0.4em] mb-6">Security Deposit</h4>
                <div className="flex items-center gap-5">
                  <CreditCard size={40} className="text-amber-500" />
                  <div>
                    <p className="text-3xl font-black text-[var(--text-primary)]">{rupees(car.securityDepositPaise)}</p>
                    <p className="text-[10px] text-[var(--text-secondary)] font-bold uppercase tracking-widest mt-1">Refundable Deposit</p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Configuration & Controls */}
          <div className="lg:col-span-5 space-y-12">
            <div>
              <div className="flex items-center gap-3 mb-6">
                <Sparkles size={20} className="text-cyan-400" />
                <span className="text-xs font-black text-cyan-400 uppercase tracking-[0.5em]">Self-drive</span>
              </div>
              <h1 className="text-5xl md:text-7xl font-heading text-[var(--text-primary)] tracking-tighter leading-none mb-6 uppercase drop-shadow-lg">{car.name}</h1>
              <p className="text-xs font-black text-amber-500 uppercase tracking-[0.4em] mb-4">{car.brand}</p>
              <p className="text-[var(--text-secondary)] font-medium text-lg md:text-xl leading-relaxed mb-10">
                {car.description || 'The pinnacle of engineering for Chhattisgarh roads. A masterclass in comfort and performance, ready for your trip.'}
              </p>
            </div>

            <div className="h-px w-full bg-[var(--glass-border)]"></div>

            <div className="space-y-8">
              <h3 className="text-xs font-black text-[var(--text-tertiary)] uppercase tracking-[0.4em]">Specifications</h3>
              <div data-reveal className="grid grid-cols-2 gap-5">
                {[
                  { icon: <Users size={22} />, label: 'Seating Capacity', val: `${car.seats} Person` },
                  { icon: <Zap size={22} />, label: 'Energy Source', val: car.fuel },
                  { icon: <Disc size={22} />, label: 'Transmission', val: car.transmission },
                  { icon: <Settings size={22} />, label: 'Unit Class', val: car.category }
                ].map((item, i) => (
                  <div key={i} className="flex items-center gap-5 p-6 glass-card fx-card rounded-3xl border border-[var(--glass-border)] bg-[var(--surface-elevated)]">
                    <div className="text-amber-500">{item.icon}</div>
                    <div>
                      <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest mb-1">{item.label}</p>
                      <p className="text-base font-bold text-[var(--text-primary)]">{item.val}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="h-px w-full bg-[var(--glass-border)]"></div>

            <div className="space-y-8">
              <h3 className="text-xs font-black text-[var(--text-tertiary)] uppercase tracking-[0.4em]">Included Features</h3>
              <div data-reveal className="flex flex-wrap gap-4">
                {car.features.map((feature, i) => (
                  <span key={i} className="flex items-center gap-3 bg-[var(--surface-elevated)] border border-[var(--glass-border)] px-5 py-3 rounded-2xl text-xs font-bold text-[var(--text-secondary)] tracking-wide uppercase shadow-sm transition-[border-color,color,transform] duration-300 hover:border-amber-500/40 hover:text-[var(--text-primary)] hover:-translate-y-0.5">
                    <CheckCircle2 size={16} className="text-emerald-500" /> {feature}
                  </span>
                ))}
              </div>
            </div>

            <div className="pt-12 border-t border-[var(--glass-border)] flex flex-col sm:flex-row items-center justify-between gap-10">
              <div>
                <p className="text-[10px] font-black text-[var(--text-tertiary)] uppercase tracking-[0.4em] mb-2">Price</p>
                <div className="flex items-baseline gap-2">
                   <span className="text-5xl font-black text-[var(--text-primary)]">{rupees(car.basePricePaise)}</span>
                   <span className="text-sm font-black text-[var(--text-secondary)] tracking-widest">/ day</span>
                </div>
                <p className="text-[10px] font-bold text-[var(--text-tertiary)] uppercase tracking-widest mt-2">Base rate · your exact price is shown for your dates</p>
              </div>
              <button 
                onClick={onBook}
                className="neon-btn w-full sm:w-auto px-16 py-6 !rounded-[2rem] text-xs shadow-[0_20px_50px_rgba(139,92,246,0.3)]"
              >
                BOOK THIS CAR
              </button>
            </div>
          </div>

        </div>
      </div>

      {/* Phones and tablets: the price and Book now stay under the thumb while scrolling, as in the app. */}
      <div className="lg:hidden fixed left-3 right-3 z-[60] bottom-[calc(10px+env(safe-area-inset-bottom))] flex items-center gap-4 rounded-[1.6rem] border border-[var(--glass-border)] px-5 py-3 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.6)] mk-cta">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-black text-[var(--text-primary)]">{rupees(car.basePricePaise)}</span>
            <span className="text-xs font-bold text-[var(--text-secondary)]">/ day</span>
          </div>
          <p className="text-[10px] font-bold text-[var(--text-tertiary)] truncate">Exact price for your dates next</p>
        </div>
        <button type="button" onClick={onBook} className="ml-auto shrink-0 h-12 px-6 rounded-2xl font-black text-sm text-stone-900 bg-gradient-to-br from-[#f3ddae] to-[#c9a36a] active:scale-95 transition-transform">
          Book now
        </button>
      </div>
    </div>
  );
};

export default CarDetails;
