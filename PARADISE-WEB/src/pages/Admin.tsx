// RETIRED (22 Nov 2026): the old browser-only data layer / admin page. Not imported by the site any more, excluded
// from tsconfig; kept on disk until the owner approves deleting it. Do not import.

import React, { useEffect, useState, useMemo } from 'react';
import { 
  Users, Car as CarIcon, CheckCircle, XCircle, Eye, ShieldCheck, ArrowLeft, 
  BarChart3, Activity, Search, Plus, Zap, FileText, Info, Shield, X, LogOut,
  ChevronDown, Calendar, Globe, CreditCard, Menu, Smartphone, Mail, Edit, Trash2, Save, Image as ImageIcon, AlertTriangle, Bell
} from 'lucide-react';
import { Booking, Car as CarType, User, BookingStatus, VerificationStatus, CarType as ECarType, FuelType, TransmissionType } from '../types';
import { api } from '../services/api';
import { socketService } from '../services/socket';

interface AdminProps {
  onNavigate: (page: string) => void;
  onLogout: () => void;
}

const StatMetric = ({ icon: Icon, label, value, color }: any) => (
  <div className="glass-slab p-6 md:p-8 rounded-[2rem] md:rounded-[2.5rem] border border-[var(--glass-border)] relative overflow-hidden bg-[var(--glass-card-bg)]">
    <div className={`absolute top-0 right-0 w-24 h-24 md:w-32 md:h-32 blur-[60px] md:blur-[80px] -mr-8 -mt-8 md:-mr-10 md:-mt-10 opacity-20 ${color}`}></div>
    <div className="flex items-center gap-4 mb-2">
      <div className={`p-3 md:p-4 rounded-xl md:rounded-2xl bg-[var(--surface-elevated)] ${color.replace('bg-', 'text-')}`}>
        <Icon size={20} className="md:w-6 md:h-6" />
      </div>
      <div>
        <p className="text-[9px] md:text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{label}</p>
        <p className="text-2xl md:text-3xl font-black text-[var(--text-primary)] tracking-tighter">{value}</p>
      </div>
    </div>
  </div>
);

const BookingItem = ({ booking, car, onInspect }: { booking: Booking, car?: CarType, onInspect: () => void }) => {
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <div className={`glass-slab rounded-[2rem] border transition-all duration-500 overflow-hidden ${isExpanded ? 'bg-[var(--surface-hover)] border-amber-500/30 shadow-[0_0_30px_rgba(0,0,0,0.2)]' : 'border-[var(--glass-border)] bg-[var(--glass-card-bg)] hover:border-[color:color-mix(in_srgb,var(--text-primary)_20%,transparent)]'}`}>
        {/* Header Row */}
        <div className="p-6 md:p-8 flex items-center justify-between cursor-pointer group" onClick={() => setIsExpanded(!isExpanded)}>
            <div className="flex items-center gap-6 md:gap-8">
                <div className={`w-12 h-12 md:w-14 md:h-14 rounded-2xl flex items-center justify-center font-black text-[10px] md:text-xs transition-colors duration-500 flex-shrink-0 ${isExpanded ? 'bg-amber-500 text-black shadow-lg' : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] group-hover:bg-[var(--surface-hover)] group-hover:text-[var(--text-primary)]'}`}>
                    #{booking.id.split('-')[1]}
                </div>
                <div>
                    <h4 className={`text-sm md:text-lg font-black uppercase tracking-wider transition-colors ${isExpanded ? 'text-amber-500' : 'text-[var(--text-primary)]'}`}>
                      {car?.name || 'Unknown Unit'}
                    </h4>
                    <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest flex items-center gap-2 mt-1">
                        <Users size={12} /> {booking.customerName}
                    </p>
                </div>
            </div>

            <div className="flex items-center gap-4 md:gap-8">
                <div className="text-right hidden md:block">
                     <p className="text-[9px] font-black text-[var(--text-tertiary)] uppercase tracking-[0.2em]">Total Value</p>
                     <p className="text-sm font-black text-[var(--text-primary)] tracking-tight">₹{booking.totalAmount.toLocaleString()}</p>
                </div>
                <div className={`px-3 py-1.5 md:px-4 md:py-2 rounded-full text-[8px] font-black uppercase tracking-widest border hidden sm:block ${
                    booking.status === BookingStatus.PENDING_APPROVAL ? 'text-violet-400 border-violet-500/20 bg-violet-500/10' : 
                    booking.status === BookingStatus.APPROVED_FOR_PAYMENT ? 'text-amber-400 border-amber-500/20 bg-amber-500/10' :
                    booking.status === BookingStatus.UPCOMING ? 'text-emerald-400 border-emerald-500/20 bg-emerald-500/10' :
                    booking.status === BookingStatus.REJECTED ? 'text-rose-400 border-rose-500/20 bg-rose-500/10' :
                    'text-[var(--text-secondary)] border-[var(--glass-border)]'
                }`}>
                    {booking.status}
                </div>
                <div className="flex gap-2 md:gap-3">
                    <button 
                        onClick={(e) => { e.stopPropagation(); onInspect(); }} 
                        className="w-10 h-10 md:w-12 md:h-12 rounded-xl bg-[var(--surface-elevated)] hover:bg-emerald-500 hover:text-white flex items-center justify-center text-[var(--text-secondary)] transition-all border border-[var(--glass-border)] hover:border-emerald-400/50"
                        title="Inspect Documents"
                    >
                        <FileText size={18} className="w-4 h-4 md:w-[18px] md:h-[18px]"/>
                    </button>
                    <button className={`w-10 h-10 md:w-12 md:h-12 rounded-xl flex items-center justify-center transition-all border border-transparent ${isExpanded ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] rotate-180 border-[var(--glass-border)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'}`}>
                        <ChevronDown size={18} className="w-4 h-4 md:w-[18px] md:h-[18px]"/>
                    </button>
                </div>
            </div>
        </div>

        {/* Expanded Details */}
        <div className={`px-6 md:px-8 overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] ${isExpanded ? 'max-h-[600px] md:max-h-[500px] pb-8 opacity-100' : 'max-h-0 pb-0 opacity-0'}`}>
            <div className="pt-6 border-t border-[var(--glass-border)] grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-12">
                {/* Column 1: Timeline */}
                <div className="space-y-4">
                    <h5 className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-[0.2em] flex items-center gap-2"><Calendar size={14} className="text-amber-500"/> Mission Timeline</h5>
                    <div className="p-4 rounded-2xl bg-[var(--input-bg)] border border-[var(--glass-border)] space-y-2">
                        <div>
                          <p className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">Duration</p>
                          <p className="text-xs font-bold text-[var(--text-primary)] uppercase mt-0.5">{booking.pickupDate} <span className="text-[var(--text-secondary)] mx-1">→</span> {booking.dropDate}</p>
                        </div>
                        <div>
                          <p className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">Deployment Hub</p>
                          <p className="text-xs font-bold text-[var(--text-primary)] uppercase mt-0.5">{booking.pickupCity}</p>
                        </div>
                    </div>
                </div>

                {/* Column 2: Comms */}
                <div className="space-y-4">
                    <h5 className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-[0.2em] flex items-center gap-2"><Globe size={14} className="text-amber-500"/> Comms Channel</h5>
                    <div className="p-4 rounded-2xl bg-[var(--input-bg)] border border-[var(--glass-border)] space-y-2">
                        <div className="flex justify-between items-center">
                           <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">Email Signal</span>
                           <span className="text-xs font-bold text-[var(--text-primary)] text-right truncate max-w-[120px]">{booking.customerEmail}</span>
                        </div>
                        <div className="flex justify-between items-center">
                           <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">Phone Link</span>
                           <span className="text-xs font-bold text-[var(--text-secondary)] text-right">{booking.customerPhone}</span>
                        </div>
                        <div className="flex justify-between items-center pt-2 mt-2 border-t border-[var(--glass-border)]">
                           <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">Address</span>
                           <span className="text-[10px] font-bold text-[var(--text-secondary)] text-right truncate max-w-[150px]" title={booking.customerAddress}>{booking.customerAddress}</span>
                        </div>
                    </div>
                </div>

                {/* Column 3: Payment Intel */}
                <div className="space-y-4">
                    <h5 className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-[0.2em] flex items-center gap-2"><CreditCard size={14} className="text-amber-500"/> Transaction Log</h5>
                     <div className="p-4 rounded-2xl bg-[var(--input-bg)] border border-[var(--glass-border)] space-y-2">
                        <div className="flex justify-between items-center">
                            <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">Payment ID</span>
                            <span className={`text-[10px] font-mono ${booking.paymentId ? 'text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded' : 'text-zinc-500'}`}>
                              {booking.paymentId || 'PENDING_SETTLEMENT'}
                            </span>
                        </div>
                        <div className="flex justify-between items-center">
                            <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">Security Deposit</span>
                            <span className={`text-[10px] font-black uppercase ${booking.depositStatus === 'Held' ? 'text-emerald-500' : 'text-zinc-500'}`}>{booking.depositStatus}</span>
                        </div>
                        {booking.rejectionReason && (
                           <div className="mt-2 pt-2 border-t border-[var(--glass-border)] text-rose-500 text-[10px] font-bold">
                             Reason: {booking.rejectionReason}
                           </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    </div>
  );
}

const Admin: React.FC<AdminProps> = ({ onNavigate, onLogout }) => {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'bookings' | 'fleet' | 'customers'>('dashboard');
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [cars, setCars] = useState<CarType[]>([]);
  const [customers, setCustomers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  
  // Booking Selection State
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);
  const [liveAlert, setLiveAlert] = useState<{id: string, message: string} | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Car Management State
  const [isCarModalOpen, setIsCarModalOpen] = useState(false);
  const [editingCar, setEditingCar] = useState<Partial<CarType>>({});

  const loadData = async () => {
    const [allBookings, allCars, allCustomers] = await Promise.all([
      api.getAllBookings(), 
      api.getCars(),
      api.getAdminCustomers()
    ]);
    setBookings(allBookings.sort((a, b) => b.timestamp - a.timestamp));
    setCars(allCars);
    setCustomers(allCustomers);
    setLoading(false);
  };

  const playNotificationSound = () => {
    try {
      const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContext) return;
      
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.1);
      
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
      
      osc.start();
      osc.stop(ctx.currentTime + 0.5);
    } catch (e) {
      console.warn("Audio play failed", e);
    }
  };

  useEffect(() => { 
    loadData(); 
    
    socketService.connect();
    socketService.on('admin_alert', (data) => {
      console.log('REALTIME EVENT:', data);
      if (data.type === 'NEW_BOOKING') {
        const msg = data.customerName ? `New Mission: ${data.customerName} (₹${data.amount})` : "New Mission Detected";
        setLiveAlert({ id: data.id, message: msg });
        playNotificationSound();
        // Auto dismiss removed to allow interaction, or longer timeout
        setTimeout(() => setLiveAlert(null), 10000);
        loadData();
      }
    });

    return () => {
      socketService.off('admin_alert');
    };
  }, []);

  const handleApprove = async (id: string) => {
    await api.approveBooking(id);
    setSelectedBooking(null);
    loadData();
  };

  const handleReject = async () => {
    if (!selectedBooking || !rejectionReason.trim()) return;
    await api.rejectBooking(selectedBooking.id, rejectionReason);
    setIsRejecting(false);
    setRejectionReason('');
    setSelectedBooking(null);
    loadData();
  };

  const handleAddCar = () => {
    setEditingCar({
      id: `CAR-${Date.now()}`,
      available: true,
      features: [],
      type: ECarType.HATCHBACK,
      fuel: FuelType.PETROL,
      transmission: TransmissionType.MANUAL,
      seats: 5,
      pricePerDay: 2000,
      securityDeposit: 3000,
    });
    setIsCarModalOpen(true);
  };

  const handleEditCar = (car: CarType) => {
    setEditingCar({ ...car }); // Create a shallow copy
    setIsCarModalOpen(true);
  };

  const handleSaveCar = async () => {
    // Validation
    if (!editingCar.name || !editingCar.brand || !editingCar.image || !editingCar.pricePerDay) {
        alert("Please fill in all required fields (Name, Brand, Price, Image).");
        return;
    }
    
    const carToSave = editingCar as CarType;

    try {
        if (cars.some(c => c.id === carToSave.id)) {
            await api.updateCar(carToSave);
        } else {
            await api.addCar(carToSave);
        }
        setIsCarModalOpen(false);
        await loadData(); // Ensure data is reloaded after save
    } catch (error) {
        console.error("Failed to save car:", error);
        alert("Failed to save car configuration.");
    }
  };

  const handleDeleteCar = async (id: string) => {
    if(confirm('Are you sure you want to decommission this unit from the fleet?')) {
      await api.deleteCar(id);
      loadData();
    }
  };

  const stats = useMemo(() => ({
    revenue: bookings.reduce((a, b) => a + b.totalAmount, 0),
    active: bookings.filter(b => b.status === BookingStatus.UPCOMING).length,
    pending: bookings.filter(b => b.status === BookingStatus.PENDING_APPROVAL).length
  }), [bookings]);

  return (
    <div className="min-h-screen bg-[var(--bg-deep)] flex relative text-[var(--text-primary)]">
      {/* Mobile Menu Backdrop */}
      {mobileMenuOpen && (
        <div 
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-40 lg:hidden animate-in fade-in"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside className={`
        fixed lg:sticky top-0 lg:top-8 left-0 z-50 h-[100dvh] lg:h-[calc(100vh-64px)] 
        w-[85vw] sm:w-80 glass-slab border-r border-[var(--glass-border)] flex flex-col m-0 lg:m-8 lg:rounded-[3.5rem] shadow-2xl
        transition-transform duration-500 cubic-bezier(0.32, 0.72, 0, 1) bg-[var(--glass-card-bg)]
        ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
      `}>
        <div className="p-8 lg:p-12 mb-6 lg:mb-10 flex justify-between items-start">
          <div className="flex items-center gap-5">
            <div className="w-12 h-12 lg:w-16 lg:h-16 bg-emerald-500 rounded-2xl lg:rounded-[1.5rem] flex items-center justify-center text-stone-950 shadow-2xl">
              <ShieldCheck size={24} className="lg:w-8 lg:h-8" />
            </div>
            <h2 className="text-xl lg:text-2xl font-[900] text-[var(--text-primary)] tracking-tighter">COMMAND</h2>
          </div>
          <button onClick={() => setMobileMenuOpen(false)} className="lg:hidden text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-2">
            <X size={24} />
          </button>
        </div>
        
        <nav className="flex-1 px-6 lg:px-8 space-y-3 lg:space-y-4">
          {[
            { id: 'dashboard', icon: BarChart3, label: 'Control Deck' },
            { id: 'bookings', icon: Activity, label: 'Vetting Queue' },
            { id: 'fleet', icon: CarIcon, label: 'Arsenal' },
            { id: 'customers', icon: Users, label: 'Operator Logs' }
          ].map(item => (
            <button 
              key={item.id} 
              onClick={() => { setActiveTab(item.id as any); setMobileMenuOpen(false); }} 
              className={`w-full flex items-center px-6 lg:px-8 py-5 lg:py-6 rounded-2xl lg:rounded-3xl text-[10px] font-black uppercase tracking-[0.3em] transition-all ${activeTab === item.id ? 'bg-[var(--text-primary)] text-[var(--bg-deep)] shadow-2xl translate-x-2' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'}`}
            >
              <item.icon size={20} className="mr-5" /> {item.label}
              {item.id === 'bookings' && stats.pending > 0 && <span className="ml-auto w-5 h-5 bg-amber-500 rounded-full flex items-center justify-center text-[8px] text-black">{stats.pending}</span>}
            </button>
          ))}
        </nav>
        
        <div className="p-8 lg:p-10 border-t border-[var(--glass-border)] space-y-4">
          <button onClick={() => onNavigate('home')} className="flex items-center justify-center w-full py-4 rounded-2xl bg-[var(--surface-elevated)] text-[var(--text-secondary)] font-black text-[10px] uppercase tracking-[0.4em] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-all">
            <ArrowLeft className="mr-3" size={16} /> Home
          </button>
          <button onClick={onLogout} className="flex items-center justify-center w-full py-4 rounded-2xl bg-rose-500/10 text-rose-500 font-black text-[10px] uppercase tracking-[0.4em] hover:bg-rose-500 hover:text-white transition-all shadow-[0_0_20px_rgba(244,63,94,0.1)]">
            <LogOut className="mr-3" size={16} /> Logout
          </button>
        </div>
      </aside>

      <main className="flex-1 p-6 lg:p-16 overflow-y-auto relative w-full">
        {liveAlert && (
          <div className="fixed top-6 right-6 lg:top-10 lg:right-10 glass-slab !bg-zinc-950 text-white pl-6 pr-4 py-4 rounded-[2rem] font-black text-xs uppercase tracking-widest shadow-[0_20px_60px_rgba(245,158,11,0.3)] animate-in slide-in-from-top-10 z-[100] flex items-center gap-6 border border-amber-500/30 max-w-md">
             <div className="relative shrink-0">
                <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center">
                   <Bell size={20} className="text-amber-500" />
                </div>
                <div className="absolute top-0 right-0 w-3 h-3 bg-amber-500 rounded-full animate-ping"></div>
             </div>
             <div className="flex-1">
                <p className="text-[8px] font-black text-amber-500 mb-1">INCOMING SIGNAL</p>
                <p className="leading-tight">{liveAlert.message}</p>
             </div>
             <div className="flex items-center gap-2">
                <button 
                  onClick={() => {
                    setActiveTab('bookings');
                    setLiveAlert(null);
                  }}
                  className="bg-white text-black px-4 py-2 rounded-xl text-[9px] font-black hover:bg-amber-500 hover:scale-105 transition-all"
                >
                  VIEW
                </button>
                <button onClick={() => setLiveAlert(null)} className="w-8 h-8 flex items-center justify-center hover:bg-white/10 rounded-full transition-colors text-zinc-500 hover:text-white">
                  <X size={14}/>
                </button>
             </div>
          </div>
        )}

        {/* Mobile Header Toggle */}
        <div className="lg:hidden flex items-center justify-between mb-8">
            <button 
                onClick={() => setMobileMenuOpen(true)}
                className="w-10 h-10 bg-[var(--surface-elevated)] rounded-xl flex items-center justify-center text-[var(--text-primary)] border border-[var(--glass-border)] active:scale-95 transition-all"
            >
                <Menu size={20} />
            </button>
            <div className="flex items-center gap-2 px-4 py-2 bg-emerald-500/10 rounded-full border border-emerald-500/20">
                <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></div>
                <span className="text-[10px] font-black text-emerald-500 uppercase tracking-widest">System Online</span>
            </div>
        </div>

        <header className="mb-10 lg:mb-16 flex flex-col md:flex-row items-start md:items-end justify-between gap-6">
          <h1 className="text-4xl lg:text-8xl font-[900] text-[var(--text-primary)] tracking-tighter uppercase leading-none break-words">
            {activeTab === 'dashboard' ? 'Insight' : activeTab === 'bookings' ? 'Vetting' : activeTab === 'fleet' ? 'Fleet' : 'Operators'}
          </h1>
          {activeTab === 'fleet' && (
            <button 
              onClick={handleAddCar}
              className="bg-[var(--text-primary)] text-[var(--bg-deep)] px-8 py-4 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-amber-500 hover:text-black active:scale-95 transition-all flex items-center gap-3"
            >
              <Plus size={18} /> Add Unit
            </button>
          )}
        </header>

        {activeTab === 'dashboard' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
            <StatMetric icon={Zap} label="Operational Flow" value={`₹${stats.revenue.toLocaleString()}`} color="bg-amber-500" />
            <StatMetric icon={Activity} label="Active Missions" value={stats.active} color="bg-emerald-500" />
            <StatMetric icon={ShieldCheck} label="Pending Vetting" value={stats.pending} color="bg-violet-500" />
          </div>
        )}

        {activeTab === 'bookings' && (
          <div className="space-y-6">
            {bookings.length === 0 ? (
              <div className="glass-slab py-40 rounded-[3rem] text-center opacity-40">
                <p className="text-[10px] font-black uppercase tracking-[0.5em]">No Missions in Queue</p>
              </div>
            ) : (
              bookings.map(b => (
                <BookingItem 
                  key={b.id} 
                  booking={b} 
                  car={cars.find(c => c.id === b.carId)} 
                  onInspect={() => setSelectedBooking(b)} 
                />
              ))
            )}
          </div>
        )}

        {activeTab === 'fleet' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {cars.map(car => (
              <div key={car.id} className="glass-slab p-6 rounded-[2rem] border border-[var(--glass-border)] group hover:border-amber-500/30 transition-all flex flex-col bg-[var(--glass-card-bg)]">
                <div className="h-40 rounded-3xl overflow-hidden mb-6 relative flex-shrink-0">
                   <img src={car.image} className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700 opacity-80 group-hover:opacity-100" />
                   <div className="absolute top-3 right-3 bg-black/60 backdrop-blur-md px-3 py-1 rounded-full text-[8px] font-black text-white uppercase tracking-widest border border-white/10">
                     {car.available ? 'Ready' : 'In Use'}
                   </div>
                </div>
                <div className="flex justify-between items-start mb-4">
                  <div>
                    <h4 className="text-xl font-black text-[var(--text-primary)] uppercase tracking-tight">{car.name}</h4>
                    <p className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest mt-1">{car.brand} • {car.type}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[9px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">Rate</p>
                    <p className="text-[var(--text-primary)] font-bold">₹{car.pricePerDay}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 mb-6">
                  <span className="bg-[var(--surface-elevated)] px-3 py-1 rounded-lg text-[8px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{car.fuel}</span>
                  <span className="bg-[var(--surface-elevated)] px-3 py-1 rounded-lg text-[8px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{car.transmission}</span>
                </div>
                <div className="mt-auto grid grid-cols-2 gap-4">
                   <button 
                     onClick={() => handleEditCar(car)}
                     className="py-3 rounded-xl bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-black text-[9px] uppercase tracking-widest transition-all flex items-center justify-center gap-2"
                   >
                      <Edit size={14} /> Edit
                   </button>
                   <button 
                     onClick={() => handleDeleteCar(car.id)}
                     className="py-3 rounded-xl bg-[var(--surface-elevated)] hover:bg-rose-500 text-[var(--text-secondary)] hover:text-white font-black text-[9px] uppercase tracking-widest transition-all flex items-center justify-center gap-2"
                   >
                      <Trash2 size={14} /> Remove
                   </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'customers' && (
          <div className="space-y-4">
             {customers.map(customer => (
                <div key={customer.id} className="glass-slab p-6 rounded-[2rem] border border-[var(--glass-border)] flex flex-col md:flex-row md:items-center justify-between gap-6 hover:bg-[var(--surface-hover)] transition-colors bg-[var(--glass-card-bg)]">
                   <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-2xl bg-[var(--surface-elevated)] flex items-center justify-center text-[var(--text-secondary)] font-bold text-lg">
                        {customer.name.charAt(0)}
                      </div>
                      <div>
                        <h4 className="text-[var(--text-primary)] font-black uppercase tracking-wide">{customer.name}</h4>
                        <div className="flex items-center gap-3 mt-1">
                          <span className="flex items-center gap-1 text-[9px] font-bold text-[var(--text-secondary)] uppercase tracking-widest"><Smartphone size={10}/> {customer.phone}</span>
                          <span className="flex items-center gap-1 text-[9px] font-bold text-[var(--text-secondary)] uppercase tracking-widest"><Mail size={10}/> {customer.email}</span>
                        </div>
                      </div>
                   </div>
                   <div className="flex items-center gap-4 self-end md:self-auto">
                      <div className={`px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest border ${customer.role === 'ADMIN' ? 'text-amber-500 border-amber-500/20 bg-amber-500/5' : 'text-[var(--text-secondary)] border-[var(--glass-border)] bg-[var(--surface-elevated)]'}`}>
                        {customer.role}
                      </div>
                      <div className={`px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest border ${customer.isVerified ? 'text-emerald-500 border-emerald-500/20 bg-emerald-500/5' : 'text-[var(--text-secondary)] border-[var(--glass-border)] bg-[var(--surface-elevated)]'}`}>
                        {customer.isVerified ? 'Verified' : 'Pending'}
                      </div>
                   </div>
                </div>
             ))}
          </div>
        )}

        {/* --- MODALS & OVERLAYS --- */}

        {/* Booking Inspection Modal */}
        {selectedBooking && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-3xl p-4 md:p-10">
            <div className="glass-slab w-full max-w-6xl h-[90vh] overflow-y-auto p-6 md:p-12 rounded-[3rem] md:rounded-[4rem] border border-[var(--glass-border)] animate-in zoom-in-95 bg-[var(--glass-card-bg)]">
              <div className="flex justify-between items-start md:items-center mb-10 md:mb-16 gap-4">
                <div>
                  <h3 className="text-2xl md:text-4xl font-black text-[var(--text-primary)] tracking-tighter uppercase leading-none">Archive Inspection</h3>
                  <p className="text-[10px] md:text-[11px] font-black text-emerald-500 uppercase tracking-[0.5em] mt-3 break-all">ID: {selectedBooking.id}</p>
                </div>
                <button onClick={() => { setSelectedBooking(null); setIsRejecting(false); }} className="w-12 h-12 md:w-16 md:h-16 bg-[var(--surface-elevated)] hover:bg-rose-500 text-[var(--text-secondary)] hover:text-white rounded-[1.5rem] flex items-center justify-center transition-all flex-shrink-0"><X size={24} className="md:w-8 md:h-8"/></button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-16">
                <section className="space-y-8 md:space-y-10">
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">DRIVING LICENSE</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="aspect-video rounded-3xl overflow-hidden border border-[var(--glass-border)] bg-[var(--input-bg)]"><img src={selectedBooking.documents.dlFront} className="w-full h-full object-cover"/></div>
                      <div className="aspect-video rounded-3xl overflow-hidden border border-[var(--glass-border)] bg-[var(--input-bg)]"><img src={selectedBooking.documents.dlBack} className="w-full h-full object-cover"/></div>
                    </div>
                  </div>
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">AADHAAR IDENTITY</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="aspect-video rounded-3xl overflow-hidden border border-[var(--glass-border)] bg-[var(--input-bg)]"><img src={selectedBooking.documents.aadhaarFront} className="w-full h-full object-cover"/></div>
                      <div className="aspect-video rounded-3xl overflow-hidden border border-[var(--glass-border)] bg-[var(--input-bg)]"><img src={selectedBooking.documents.aadhaarBack} className="w-full h-full object-cover"/></div>
                    </div>
                  </div>
                </section>

                <section className="space-y-8 md:space-y-10">
                  <div className="glass-slab p-8 md:p-10 rounded-[3rem] border border-[var(--glass-border)] space-y-6 bg-[var(--glass-card-bg)]">
                    <h4 className="text-[10px] font-black text-amber-500 uppercase tracking-widest">OPERATOR INTEL</h4>
                    {[
                      { l: 'Full Name', v: selectedBooking.customerName },
                      { l: 'Contact', v: selectedBooking.customerPhone },
                      { l: 'Email', v: selectedBooking.customerEmail },
                      { l: 'Residential Address', v: selectedBooking.customerAddress }
                    ].map((item, i) => (
                      <div key={i} className="border-b border-[var(--glass-border)] pb-4 last:border-0">
                        <span className="text-[8px] font-black text-[var(--text-secondary)] uppercase tracking-widest block mb-1">{item.l}</span>
                        <span className="text-[var(--text-primary)] font-bold uppercase text-sm break-words">{item.v}</span>
                      </div>
                    ))}
                  </div>

                  {selectedBooking.status === BookingStatus.PENDING_APPROVAL ? (
                    <div className="space-y-4">
                      {!isRejecting ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <button onClick={() => handleApprove(selectedBooking.id)} className="py-5 md:py-6 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl font-black text-[10px] uppercase tracking-[0.4em] shadow-2xl transition-all">APPROVE ARCHIVES</button>
                          <button onClick={() => setIsRejecting(true)} className="py-5 md:py-6 bg-[var(--surface-elevated)] hover:bg-rose-500 text-[var(--text-secondary)] hover:text-white rounded-2xl font-black text-[10px] uppercase tracking-[0.4em] transition-all">DENY ACCESS</button>
                        </div>
                      ) : (
                        <div className="space-y-4 animate-in fade-in slide-in-from-top-4">
                          <textarea placeholder="REASON FOR DENIAL..." className="w-full bg-[var(--input-bg)] border border-rose-500/30 rounded-2xl p-6 text-[var(--text-primary)] text-xs font-bold uppercase outline-none focus:border-rose-500 transition-all resize-none" rows={3} value={rejectionReason} onChange={e => setRejectionReason(e.target.value)} />
                          <div className="grid grid-cols-2 gap-4">
                            <button onClick={() => setIsRejecting(false)} className="py-4 bg-[var(--surface-elevated)] text-[var(--text-secondary)] rounded-xl font-black text-[8px] uppercase tracking-widest">CANCEL</button>
                            <button onClick={handleReject} disabled={!rejectionReason.trim()} className="py-4 bg-rose-600 text-white rounded-xl font-black text-[8px] uppercase tracking-widest disabled:opacity-30">CONFIRM DENIAL</button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className={`p-8 rounded-[2.5rem] border flex items-center gap-6 ${selectedBooking.status === BookingStatus.REJECTED ? 'bg-rose-500/10 border-rose-500/20 text-rose-500' : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'}`}>
                      {selectedBooking.status === BookingStatus.REJECTED ? <XCircle size={32}/> : <CheckCircle size={32}/>}
                      <div>
                        <p className="text-[11px] font-black uppercase tracking-widest">Decision Finalized</p>
                        <p className="text-[9px] font-bold uppercase opacity-60 tracking-tight mt-1">Status: {selectedBooking.status}</p>
                      </div>
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        )}

        {/* Car Edit/Add Modal - REDESIGNED */}
        {isCarModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
             <div className="glass-slab w-full max-w-2xl max-h-[90vh] rounded-[2.5rem] border border-[var(--glass-border)] flex flex-col shadow-2xl relative animate-in zoom-in-95 duration-200 overflow-hidden !bg-[var(--bg-deep)]">
                
                {/* Header - Fixed Flex Item */}
                <div className="flex justify-between items-center p-6 border-b border-[var(--glass-border)] bg-[var(--bg-deep)] shrink-0">
                   <h3 className="text-xl font-black text-[var(--text-primary)] uppercase tracking-tight">Fleet Management</h3>
                   <button onClick={() => setIsCarModalOpen(false)} className="w-10 h-10 bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all"><X size={20}/></button>
                </div>
                
                {/* Scrollable Content - Flexible Item */}
                <div className="overflow-y-auto flex-1 p-6 space-y-6 custom-scrollbar bg-[var(--input-bg)]">
                   <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2 col-span-2 sm:col-span-1">
                         <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-3">Unit Name</label>
                         <input 
                            type="text" 
                            className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl px-4 py-3 text-[var(--text-primary)] text-xs font-bold outline-none focus:border-amber-500 transition-all"
                            value={editingCar.name || ''}
                            onChange={(e) => setEditingCar(prev => ({...prev, name: e.target.value}))}
                            placeholder="e.g. Swift VXI"
                         />
                      </div>
                      <div className="space-y-2 col-span-2 sm:col-span-1">
                         <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-3">Brand</label>
                         <input 
                            type="text" 
                            className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl px-4 py-3 text-[var(--text-primary)] text-xs font-bold outline-none focus:border-amber-500 transition-all"
                            value={editingCar.brand || ''}
                            onChange={(e) => setEditingCar(prev => ({...prev, brand: e.target.value}))}
                            placeholder="e.g. Maruti Suzuki"
                         />
                      </div>
                   </div>

                   <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                         <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-3">Daily Rate (₹)</label>
                         <input 
                            type="number" 
                            className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl px-4 py-3 text-[var(--text-primary)] text-xs font-bold outline-none focus:border-amber-500 transition-all"
                            value={editingCar.pricePerDay || ''}
                            onChange={(e) => setEditingCar(prev => ({...prev, pricePerDay: parseInt(e.target.value) || 0}))}
                         />
                      </div>
                      <div className="space-y-2">
                         <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-3">Deposit (₹)</label>
                         <input 
                            type="number" 
                            className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl px-4 py-3 text-[var(--text-primary)] text-xs font-bold outline-none focus:border-amber-500 transition-all"
                            value={editingCar.securityDeposit || ''}
                            onChange={(e) => setEditingCar(prev => ({...prev, securityDeposit: parseInt(e.target.value) || 0}))}
                         />
                      </div>
                   </div>

                   <div className="space-y-2">
                      <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-3">Image URL</label>
                      <div className="flex gap-2">
                        <div className="flex-1 relative">
                          <ImageIcon size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
                          <input 
                              type="text" 
                              className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl pl-10 pr-4 py-3 text-[var(--text-primary)] text-xs font-bold outline-none focus:border-amber-500 transition-all"
                              value={editingCar.image || ''}
                              onChange={(e) => setEditingCar(prev => ({...prev, image: e.target.value}))}
                              placeholder="https://..."
                          />
                        </div>
                      </div>
                      {editingCar.image ? (
                         <div className="h-32 mt-2 rounded-xl overflow-hidden border border-[var(--glass-border)] relative group">
                            <img src={editingCar.image} className="w-full h-full object-cover" />
                            <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                               <span className="text-[8px] font-black text-white uppercase tracking-widest">Preview</span>
                            </div>
                         </div>
                      ) : (
                         <div className="h-16 mt-2 rounded-xl border border-[var(--glass-border)] border-dashed flex items-center justify-center text-[var(--text-secondary)] text-[9px] font-black uppercase tracking-widest">
                            No Image Preview
                         </div>
                      )}
                   </div>

                   <div className="grid grid-cols-3 gap-3">
                      <div className="space-y-2">
                         <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-1 truncate">Type</label>
                         <select 
                            className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl px-2 py-3 text-[var(--text-primary)] text-[10px] md:text-xs font-bold outline-none focus:border-amber-500 transition-all"
                            value={editingCar.type || ECarType.HATCHBACK}
                            onChange={(e) => setEditingCar(prev => ({...prev, type: e.target.value as ECarType}))}
                         >
                            {Object.values(ECarType).map(t => <option key={t} value={t} className="bg-[var(--bg-deep)]">{t}</option>)}
                         </select>
                      </div>
                      <div className="space-y-2">
                         <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-1 truncate">Fuel</label>
                         <select 
                            className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl px-2 py-3 text-[var(--text-primary)] text-[10px] md:text-xs font-bold outline-none focus:border-amber-500 transition-all"
                            value={editingCar.fuel || FuelType.PETROL}
                            onChange={(e) => setEditingCar(prev => ({...prev, fuel: e.target.value as FuelType}))}
                         >
                            {Object.values(FuelType).map(t => <option key={t} value={t} className="bg-[var(--bg-deep)]">{t}</option>)}
                         </select>
                      </div>
                      <div className="space-y-2">
                         <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-1 truncate">Trans.</label>
                         <select 
                            className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl px-2 py-3 text-[var(--text-primary)] text-[10px] md:text-xs font-bold outline-none focus:border-amber-500 transition-all"
                            value={editingCar.transmission || TransmissionType.MANUAL}
                            onChange={(e) => setEditingCar(prev => ({...prev, transmission: e.target.value as TransmissionType}))}
                         >
                            {Object.values(TransmissionType).map(t => <option key={t} value={t} className="bg-[var(--bg-deep)]">{t}</option>)}
                         </select>
                      </div>
                   </div>

                   <div className="space-y-2">
                      <label className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-3">Features</label>
                      <input 
                         type="text" 
                         placeholder="Comma separated (e.g. AC, Sunroof)"
                         className="w-full bg-[var(--bg-deep)] border border-[var(--glass-border)] rounded-xl px-4 py-3 text-[var(--text-primary)] text-xs font-bold outline-none focus:border-amber-500 transition-all"
                         value={editingCar.features?.join(', ') || ''}
                         onChange={(e) => setEditingCar(prev => ({...prev, features: e.target.value.split(',').map(s => s.trim())}))}
                      />
                   </div>

                   <div className="flex items-center gap-3 bg-[var(--surface-elevated)] p-4 rounded-xl border border-[var(--glass-border)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer" onClick={() => setEditingCar(prev => ({...prev, available: !prev.available}))}>
                      <input 
                        type="checkbox" 
                        id="car-available"
                        checked={editingCar.available} 
                        onChange={() => {}} // Handle via parent click
                        className="w-5 h-5 rounded bg-black/40 border-white/20 text-amber-500 focus:ring-amber-500 pointer-events-none"
                      />
                      <label htmlFor="car-available" className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider pointer-events-none">Unit Available for Deployment</label>
                   </div>
                </div>

                {/* Footer - Fixed Flex Item */}
                <div className="p-6 border-t border-[var(--glass-border)] bg-[var(--bg-deep)] shrink-0">
                   <button 
                     onClick={handleSaveCar}
                     className="w-full py-4 bg-emerald-500 hover:bg-emerald-400 text-stone-900 rounded-xl font-black text-[10px] uppercase tracking-[0.2em] shadow-lg transition-all flex items-center justify-center gap-2 active:scale-95"
                   >
                     <Save size={16} /> Save Configuration
                   </button>
                </div>
             </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default Admin;
