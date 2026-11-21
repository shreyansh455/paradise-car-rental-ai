
import { GoldBeam } from '../shared/GoldBeam';
import React, { useState, useMemo, useEffect, memo } from 'react';
import { Search, SlidersHorizontal, Users, Zap, ChevronRight, Cog, Info, CreditCard, Sparkles, Fan, CheckCircle2, Disc, X, Filter } from 'lucide-react';
import { MOCK_CARS, CITIES, CAR_TYPES } from '../constants';
import { CarType, City, FuelType, TransmissionType } from '../types';

interface ListingsProps {
  initialCity?: City;
  onViewCar: (id: string) => void;
  onBookNow: (id: string) => void;
}

const CarCard = memo(({ car, onViewCar, onBookNow, index }: { car: any, onViewCar: (id: string) => void, onBookNow: (id: string) => void, index: number }) => {
  return (
    <GoldBeam hover className="h-full">
    <div 
      className="glass-card group flex flex-col w-full h-full overflow-hidden border border-[var(--glass-border)] hover:border-amber-500/40 stagger-item rounded-[2.5rem] shadow-lg" 
      style={{ animationDelay: `${index * 0.1}s` }}
    >
      <div className="relative h-72 sm:h-80 overflow-hidden cursor-pointer w-full" onClick={() => onViewCar(car.id)}>
        <img 
          src={car.image} 
          alt={car.name} 
          loading="lazy"
          className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-all duration-1000 group-hover:scale-110" 
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/20 to-transparent opacity-90"></div>
        <div className="absolute top-6 left-6 z-10">
          <span className={`px-5 py-2.5 rounded-full font-black text-[10px] uppercase tracking-[0.2em] border backdrop-blur-3xl shadow-xl transition-all duration-500 ${car.available ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' : 'bg-rose-500/20 text-rose-400 border-rose-500/30'}`}>
            {car.available ? '● AVAILABLE' : '● BOOKED'}
          </span>
        </div>
        <div className="absolute bottom-8 left-8 right-8 z-10">
          <p className="text-xs font-black text-amber-500 uppercase tracking-[0.4em] mb-2 text-glow-amber drop-shadow-md">{car.brand}</p>
          <h3 className="text-3xl md:text-4xl lg:text-5xl font-[900] text-white tracking-tighter uppercase leading-none truncate drop-shadow-xl">{car.name}</h3>
        </div>
      </div>
      
      <div className="p-8 md:p-10 flex flex-col flex-1 bg-[var(--glass-card-bg)]">
        <div className="grid grid-cols-3 gap-3 md:gap-4 mb-10">
          {[
            { icon: <Users size={20}/>, val: car.seats, color: 'text-violet-400', label: 'SEATS' },
            { icon: <Disc size={20}/>, val: car.transmission.toUpperCase(), color: car.transmission === 'Automatic' ? 'text-amber-400' : 'text-indigo-400', label: 'GEARBOX' },
            { icon: <Zap size={20}/>, val: car.fuel.toUpperCase(), color: 'text-emerald-400', label: 'FUEL' }
          ].map((stat, i) => (
            <div key={i} className="flex flex-col items-center justify-center p-4 rounded-[1.5rem] bg-[var(--surface-elevated)] border border-[var(--glass-border)] hover:bg-[var(--surface-hover)] transition-all group/stat">
              <div className={`${stat.color} mb-2 group-hover/stat:scale-125 transition-transform duration-500`}>{stat.icon}</div>
              <span className="text-xs md:text-sm font-black text-[var(--text-primary)] text-center leading-none">{stat.val}</span>
              <span className="text-[9px] font-black text-[var(--text-secondary)] tracking-widest mt-2 uppercase">{stat.label}</span>
            </div>
          ))}
        </div>

        <div className="mt-auto pt-8 border-t border-[var(--glass-border)] flex items-center justify-between gap-6">
          <div className="flex-shrink-0">
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl md:text-4xl font-[900] text-[var(--text-primary)] tracking-tighter">₹{car.pricePerDay}</span>
              <span className="text-[10px] font-bold text-[var(--text-secondary)] tracking-widest uppercase">/DAY</span>
            </div>
          </div>
          
          <button 
            onClick={() => onBookNow(car.id)}
            className="neon-btn flex-1 !py-0 h-16 !px-0 !rounded-3xl text-xs font-black shadow-2xl active:scale-95 whitespace-nowrap flex items-center justify-center"
          >
            BOOK NOW
          </button>
        </div>
      </div>
    </div>
    </GoldBeam>
  );
});

const Listings: React.FC<ListingsProps> = ({ initialCity, onViewCar, onBookNow }) => {
  const [filterCity, setFilterCity] = useState<City | 'All'>(initialCity || 'All');
  const [filterType, setFilterType] = useState<CarType | 'All'>('All');
  const [filterTransmission, setFilterTransmission] = useState<TransmissionType | 'All'>('All');
  const [maxPrice, setMaxPrice] = useState(15000);
  const [searchQuery, setSearchQuery] = useState('');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  // Sync initial city if prop changes
  useEffect(() => {
    if (initialCity) setFilterCity(initialCity);
  }, [initialCity]);

  const filteredCars = useMemo(() => {
    return MOCK_CARS.filter(car => {
      const typeMatch = filterType === 'All' || car.type === filterType;
      const transMatch = filterTransmission === 'All' || car.transmission === filterTransmission;
      const priceMatch = car.pricePerDay <= maxPrice;
      const searchMatch = car.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          car.brand.toLowerCase().includes(searchQuery.toLowerCase());
      return typeMatch && transMatch && priceMatch && searchMatch;
    });
  }, [filterType, filterTransmission, maxPrice, searchQuery, filterCity]);

  // Filter content component for reuse
  const FilterContent = () => (
    <div className="space-y-12">
      <div className="space-y-4">
        <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">Select City</label>
        <div className="relative">
          <select 
            className="w-full bg-[var(--input-bg)] border border-[var(--input-border)] rounded-2xl py-5 px-6 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-amber-500 transition-all cursor-pointer appearance-none shadow-sm"
            value={filterCity}
            onChange={(e) => setFilterCity(e.target.value as any)}
          >
            <option value="All" className="bg-[var(--bg-deep)] text-[var(--text-primary)]">ALL HUBS</option>
            {CITIES.map(c => <option key={c} value={c} className="bg-[var(--bg-deep)] text-[var(--text-primary)]">{c}</option>)}
          </select>
          <div className="absolute right-6 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--text-secondary)]">
            <ChevronRight className="rotate-90" size={20} />
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">Transmission</label>
        <div className="flex gap-3">
          {['All', ...Object.values(TransmissionType)].map((trans) => (
            <button
              key={trans}
              onClick={() => setFilterTransmission(trans as any)}
              className={`flex-1 py-4 rounded-xl text-[10px] font-black transition-all border tracking-widest uppercase ${filterTransmission === trans ? 'bg-amber-500 border-amber-400 text-black shadow-lg' : 'border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] bg-[var(--surface-elevated)]'}`}
            >
              {trans}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">Budget Range</label>
        <div className="flex justify-between items-center px-2 mb-3">
            <span className="text-xs font-black text-[var(--text-primary)] tracking-widest">₹1,000</span>
            <span className="text-lg font-black text-amber-500">₹{maxPrice}</span>
        </div>
        <input 
          type="range" min="1000" max="15000" step="500" value={maxPrice}
          onChange={(e) => setMaxPrice(Number(e.target.value))}
          className="w-full accent-amber-500 bg-[var(--surface-elevated)] h-2 rounded-full appearance-none cursor-pointer border border-[var(--glass-border)]"
        />
      </div>
      
      <div className="space-y-4">
        <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">Vehicle Type</label>
         <div className="grid grid-cols-2 gap-3">
            {['All', ...Object.values(CarType)].map((type) => (
               <button
                  key={type}
                  onClick={() => setFilterType(type as any)}
                  className={`py-4 rounded-xl text-[10px] font-black transition-all border tracking-widest uppercase ${filterType === type ? 'bg-amber-500 border-amber-400 text-black' : 'border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] bg-[var(--surface-elevated)]'}`}
               >
                  {type}
               </button>
            ))}
         </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen pt-36 md:pt-48 pb-32 md:pb-48 px-4 md:px-10 relative bg-[var(--bg-deep)]">
      {/* Mobile Filters Modal */}
      {showMobileFilters && (
        <div className="fixed inset-0 z-[100] bg-[var(--bg-deep)]/95 backdrop-blur-2xl p-6 overflow-y-auto animate-in fade-in slide-in-from-bottom-10 lg:hidden flex flex-col">
          <div className="flex justify-between items-center mb-10">
            <h2 className="text-3xl font-[900] text-[var(--text-primary)] uppercase tracking-tight flex items-center gap-3">
              <Filter className="text-amber-500" /> Filters
            </h2>
            <button 
              onClick={() => setShowMobileFilters(false)}
              className="w-14 h-14 rounded-full bg-[var(--surface-elevated)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] shadow-lg"
            >
              <X size={28} />
            </button>
          </div>
          <div className="flex-1">
            <FilterContent />
          </div>
          <button 
            onClick={() => setShowMobileFilters(false)}
            className="w-full py-6 bg-[var(--text-primary)] text-[var(--bg-deep)] font-black text-sm uppercase tracking-widest rounded-2xl mt-8 shadow-xl"
          >
            Apply Filters
          </button>
        </div>
      )}

      <div className="max-w-[1440px] mx-auto">
        <header className="mb-12 md:mb-24 flex flex-col lg:flex-row lg:items-end justify-between gap-8 md:gap-16 border-b border-[var(--glass-border)] pb-12 md:pb-20 px-2 md:px-4">
          <div className="text-left stagger-item">
            <div className="flex items-center gap-4 mb-4 md:mb-6">
              <div className="w-8 md:w-12 h-1.5 text-amber-500 bg-amber-500 rounded-full"></div>
              <p className="text-xs md:text-sm text-amber-500 font-black uppercase tracking-[0.4em]">Our Best Cars</p>
            </div>
            <h1 className="text-6xl md:text-9xl font-[900] text-[var(--text-primary)] tracking-tighter leading-none uppercase text-glow-white drop-shadow-xl">OUR FLEET</h1>
          </div>
          
          <div className="flex flex-col md:flex-row gap-4 w-full lg:w-[600px] stagger-item" style={{ animationDelay: '0.2s' }}>
            <div className="glass-slab !bg-[var(--surface-elevated)] px-6 md:px-10 py-5 md:py-7 border-[var(--glass-border)] flex items-center space-x-4 md:space-x-6 w-full rounded-[1.5rem] md:rounded-[2.5rem] focus-within:border-amber-500 transition-all duration-500 shadow-xl">
              <Search className="text-amber-500" size={28} />
              <input 
                type="text" 
                placeholder="Search unit..." 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-transparent border-none outline-none text-xl font-bold text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] w-full tracking-wider uppercase"
              />
            </div>
            <button 
              onClick={() => setShowMobileFilters(true)}
              className="lg:hidden flex items-center justify-center gap-3 bg-[var(--surface-elevated)] border border-[var(--glass-border)] rounded-[1.5rem] py-6 text-xs font-black text-[var(--text-primary)] uppercase tracking-widest active:scale-95 transition-all hover:bg-[var(--surface-hover)] shadow-lg"
            >
              <SlidersHorizontal size={20} className="text-amber-500" />
              Toggle Filters
            </button>
          </div>
        </header>

        <div className="flex flex-col xl:flex-row gap-12 md:gap-20">
          <aside className="hidden xl:block xl:w-96 flex-shrink-0 stagger-item" style={{ animationDelay: '0.4s' }}>
            <div className="sticky top-40 space-y-8">
              <div className="glass-slab p-12 !rounded-[3rem] border border-[var(--glass-border)] bg-[var(--surface-elevated)] shadow-2xl">
                <h3 className="text-xs font-[900] text-[var(--text-primary)] uppercase tracking-[0.4em] mb-12">Search Filters</h3>
                <FilterContent />
              </div>
            </div>
          </aside>

          <main className="flex-1">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-y-16 gap-x-8 md:gap-14">
              {filteredCars.map((car, idx) => (
                <CarCard key={car.id} car={car} onViewCar={onViewCar} onBookNow={onBookNow} index={idx} />
              ))}
              {filteredCars.length === 0 && (
                <div className="col-span-full py-40 text-center opacity-50">
                   <p className="text-2xl font-black text-[var(--text-secondary)] uppercase tracking-widest">No Units Found</p>
                </div>
              )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
};

export default memo(Listings);
