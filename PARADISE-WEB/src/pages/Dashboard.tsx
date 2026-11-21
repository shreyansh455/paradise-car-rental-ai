
import { GoldBeam } from '../shared/GoldBeam';
import React, { useEffect, useState } from 'react';
import { 
  User as UserIcon, Calendar, Clock, MapPin, 
  ChevronRight, Car, History, Settings, LogOut, CheckCircle, XCircle, LayoutGrid, Zap, Shield,
  Loader2, AlertCircle, CreditCard, ArrowUpRight, Gift, Copy, Users, ShieldCheck
} from 'lucide-react';
import { User, Booking, Car as CarType, BookingStatus } from '../types';
import { api } from '../services/api';
import { socketService } from '../services/socket';

interface DashboardProps {
  user: User;
  onLogout: () => void;
  onNavigate: (page: string) => void;
}

const StatCard = ({ label, value, icon: Icon, color, index }: any) => (
  <div 
    className="glass-slab p-8 rounded-[2.5rem] border-[var(--glass-border)] shadow-2xl stagger-item bg-[var(--glass-card-bg)]"
    style={{ animationDelay: `${index * 0.1}s` }}
  >
    <div className="flex items-center justify-between mb-6">
       <div className={`p-3 rounded-2xl bg-[var(--surface-elevated)] ${color}`}><Icon size={20} /></div>
       <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></div>
    </div>
    <p className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-[0.4em] mb-1">{label}</p>
    <p className="text-2xl font-black text-[var(--text-primary)] tracking-tighter">{value}</p>
  </div>
);

const Dashboard: React.FC<DashboardProps> = ({ user, onLogout, onNavigate }) => {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [cars, setCars] = useState<CarType[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingPayment, setProcessingPayment] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('overview');

  const fetchData = async () => {
    setLoading(true);
    try {
      // Fetch bookings and cars in parallel
      const [userBookings, allCars] = await Promise.all([
        api.getUserBookings(user.id),
        api.getCars()
      ]);

      // Safely sort bookings by timestamp in descending order (newest first)
      const sortedBookings = [...userBookings].sort((a, b) => {
        const timeA = a.timestamp || 0;
        const timeB = b.timestamp || 0;
        return timeB - timeA;
      });

      setBookings(sortedBookings);
      setCars(allCars);
    } catch (error) {
      console.error("Failed to load dashboard data:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();

    // Listen for real-time booking status updates (e.g. Admin approved)
    socketService.connect();
    socketService.on('booking_status_change', () => {
      console.log('Dashboard: Booking status updated, refreshing...');
      fetchData();
    });

    return () => {
      socketService.off('booking_status_change');
    };
  }, [user.id]);

  const handlePayment = async (bookingId: string) => {
    setProcessingPayment(bookingId);
    try {
      await api.finalizePayment(bookingId);
      // Wait for neural overlay simulation
      setTimeout(() => {
        fetchData();
        setProcessingPayment(null);
      }, 1500);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Payment error");
      setProcessingPayment(null);
    }
  };

  const getCarForBooking = (carId: string) => cars.find(c => c.id === carId);

  const getStatusStyle = (status: BookingStatus) => {
    switch (status) {
      case BookingStatus.APPROVED_FOR_PAYMENT: return 'bg-amber-500/10 text-amber-500 border-amber-500/20';
      case BookingStatus.PENDING_APPROVAL: return 'bg-violet-500/10 text-violet-400 border-violet-500/20';
      case BookingStatus.REJECTED: return 'bg-rose-500/10 text-rose-500 border-rose-500/20';
      case BookingStatus.UPCOMING: return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
      default: return 'bg-[var(--surface-elevated)] text-[var(--text-tertiary)] border-[var(--glass-border)]';
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-deep)] flex pt-32 pb-40">
      <aside className="w-80 glass-slab hidden lg:flex flex-col m-8 rounded-[3rem] p-10 shadow-3xl sticky top-40 h-[calc(100vh-200px)] stagger-item bg-[var(--glass-card-bg)] border-[var(--glass-border)]">
        <div className="flex items-center mb-16 px-2">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-700 flex items-center justify-center font-black text-black text-2xl shadow-2xl">
            {user.name.charAt(0)}
          </div>
          <div className="ml-5">
            <h4 className="font-black text-[var(--text-primary)] text-lg tracking-tight leading-none mb-2">{user.name.split(' ')[0]}</h4>
            <div className="flex items-center gap-2">
              <Shield size={10} className="text-emerald-500" />
              <p className="text-[8px] text-emerald-500 uppercase font-black tracking-widest">Authorized Pilot</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-4">
          {[
            { id: 'overview', icon: LayoutGrid, label: 'Control Deck' },
            { id: 'history', icon: History, label: 'Mission Logs' },
            { id: 'rewards', icon: Gift, label: 'Rewards' },
            { id: 'profile', icon: UserIcon, label: 'Identity' },
            { id: 'settings', icon: Settings, label: 'Systems' }
          ].map((item) => (
            <button 
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`w-full flex items-center px-6 py-5 rounded-2xl font-black text-[9px] transition-all duration-500 uppercase tracking-[0.3em] ${activeTab === item.id ? 'bg-[var(--text-primary)] text-[var(--bg-deep)] shadow-2xl translate-x-2' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'}`}
            >
              <item.icon size={18} className="mr-5" /> {item.label}
            </button>
          ))}
        </nav>

        <button 
          onClick={onLogout}
          className="w-full flex items-center px-6 py-5 rounded-2xl font-black text-[9px] text-rose-500/60 hover:text-rose-500 hover:bg-rose-500/5 transition-all duration-500 uppercase tracking-[0.3em]"
        >
          <LogOut size={18} className="mr-5" /> Signal Terminate
        </button>
      </aside>

      <main className="flex-1 px-8 md:px-16">
        <div className="max-w-6xl mx-auto">
          <header className="flex flex-col md:flex-row justify-between items-start md:items-end mb-20 gap-10 stagger-item">
            <div className="w-full md:w-auto flex justify-between items-start gap-4">
                <div>
                   <div className="flex items-center gap-3 mb-6">
                      <div className="w-3 h-3 bg-amber-500 rounded-full animate-ping"></div>
                      <span className="text-[10px] font-black text-amber-500 uppercase tracking-[0.5em]">Command Online</span>
                   </div>
                   <h1 className="text-6xl md:text-8xl font-[900] text-[var(--text-primary)] tracking-tighter leading-none uppercase">Pilot Hub</h1>
                </div>
                <button 
                  onClick={onLogout}
                  className="lg:hidden w-14 h-14 rounded-2xl bg-rose-500/10 text-rose-500 border border-rose-500/20 hover:bg-rose-500 hover:text-white flex items-center justify-center transition-all shadow-xl active:scale-95"
                >
                  <LogOut size={24} />
                </button>
            </div>
            <button 
              onClick={() => onNavigate('listings')}
              className="bg-[var(--text-primary)] text-[var(--bg-deep)] px-12 py-6 rounded-[2rem] font-black text-[10px] uppercase tracking-[0.4em] shadow-2xl hover:bg-amber-500 hover:text-black active:scale-95 transition-all duration-500 flex items-center gap-4 w-full md:w-auto justify-center"
            >
              DEPLOY NEW UNIT <Zap size={18} />
            </button>
          </header>

          {activeTab === 'overview' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-16">
                <StatCard label="Total Missions" value={bookings.length} icon={History} color="text-violet-400" index={1} />
                <StatCard label="Reward Credits" value="1,240 P" icon={Zap} color="text-amber-400" index={2} />
                <StatCard label="Security Tier" value="T-Prime" icon={Shield} color="text-cyan-400" index={3} />
              </div>

              <div className="space-y-8">
                <div className="flex items-center justify-between border-b border-[var(--glass-border)] pb-8 mb-8 stagger-item">
                   <h3 className="text-[11px] font-black text-[var(--text-secondary)] uppercase tracking-[0.6em]">Deployment Logs</h3>
                </div>
                
                {loading ? (
                  <div className="flex justify-center py-40">
                    <Loader2 size={40} className="animate-spin text-[var(--text-secondary)]" />
                  </div>
                ) : bookings.length === 0 ? (
                  <div className="glass-slab py-40 rounded-[4rem] text-center border-dashed border-[var(--glass-border)] stagger-item">
                     <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-[0.5em]">No Active Deployments Detected</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-8">
                    {bookings.map((booking, idx) => {
                      const car = getCarForBooking(booking.carId);
                      return (
                        <div 
                          key={booking.id} 
                          className="glass-slab p-10 flex flex-col lg:flex-row items-center gap-10 hover:border-amber-500/20 transition-all duration-700 stagger-item group bg-[var(--glass-card-bg)] border-[var(--glass-border)]"
                          style={{ animationDelay: `${(idx + 3) * 0.1}s` }}
                        >
                          <div className="w-full lg:w-64 h-40 rounded-[2.5rem] overflow-hidden border border-[var(--glass-border)] flex-shrink-0">
                             <img src={car?.image} alt={car?.name} className="w-full h-full object-cover opacity-60 group-hover:opacity-100 group-hover:scale-110 transition-all duration-1000" />
                          </div>
                          <div className="flex-1 text-center lg:text-left">
                             <div className="flex flex-col lg:flex-row lg:items-center gap-4 mb-6">
                                <span className={`inline-block px-5 py-2 rounded-full text-[9px] font-black uppercase tracking-widest border backdrop-blur-3xl transition-all duration-500 ${getStatusStyle(booking.status)}`}>
                                   {booking.status}
                                </span>
                                <span className="text-[10px] font-black text-[var(--text-tertiary)] uppercase tracking-widest font-mono">ID: {booking.id}</span>
                             </div>
                             <h4 className="text-3xl font-black text-[var(--text-primary)] tracking-tighter mb-4 uppercase">{car?.name}</h4>
                             <div className="flex flex-wrap justify-center lg:justify-start gap-10">
                                {[
                                  { icon: Calendar, val: booking.pickupDate },
                                  { icon: MapPin, val: booking.pickupCity },
                                  { icon: Clock, val: "24H Cycle" }
                                ].map((info, i) => (
                                  <div key={i} className="flex items-center gap-3">
                                     <info.icon size={14} className="text-amber-500" />
                                     <span className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{info.val}</span>
                                  </div>
                                ))}
                             </div>
                             
                             {booking.status === BookingStatus.REJECTED && booking.rejectionReason && (
                               <div className="mt-8 p-6 bg-rose-500/10 border border-rose-500/20 rounded-2xl flex items-start gap-4 animate-in slide-in-from-top-2">
                                 <AlertCircle className="text-rose-500 shrink-0 mt-1" size={18} />
                                 <div className="text-left">
                                   <p className="text-[10px] font-black text-rose-500 uppercase tracking-widest mb-1">Command Feedback</p>
                                   <p className="text-xs text-[var(--text-secondary)] font-bold leading-relaxed">{booking.rejectionReason}</p>
                                 </div>
                               </div>
                             )}

                             {booking.status === BookingStatus.APPROVED_FOR_PAYMENT && (
                               <div className="mt-8 p-6 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex items-center justify-between gap-6 animate-in slide-in-from-top-2">
                                 <div className="flex items-start gap-4">
                                   <CheckCircle className="text-amber-500 shrink-0 mt-1" size={18} />
                                   <div className="text-left">
                                     <p className="text-[10px] font-black text-amber-500 uppercase tracking-widest mb-1">Vetting Complete</p>
                                     <p className="text-[10px] text-[var(--text-secondary)] font-bold uppercase tracking-tight">Deployment authorized. Complete payment to secure asset.</p>
                                   </div>
                                 </div>
                                 <button 
                                   onClick={() => handlePayment(booking.id)}
                                   disabled={!!processingPayment}
                                   className="bg-amber-500 text-stone-900 px-8 py-3 rounded-xl font-black text-[10px] uppercase tracking-widest hover:scale-105 active:scale-95 transition-all shadow-xl flex items-center gap-3 whitespace-nowrap"
                                 >
                                   {processingPayment === booking.id ? <Loader2 size={14} className="animate-spin" /> : <><CreditCard size={14} /> PAY NOW</>}
                                 </button>
                               </div>
                             )}
                          </div>
                          <div className="lg:pl-10 lg:border-l border-[var(--glass-border)] text-center lg:text-right">
                             <p className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-[0.3em] mb-2">Total Payable</p>
                             <p className="text-3xl font-black text-[var(--text-primary)] mb-6 tracking-tighter">₹{booking.totalAmount}</p>
                             {booking.paymentId ? (
                               <div className="flex flex-col items-end gap-1">
                                 <span className="text-[8px] font-black text-emerald-500 uppercase tracking-widest">TRANSACTION_SUCCESS</span>
                                 <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">{booking.paymentId}</span>
                               </div>
                             ) : (
                               <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest italic">Awaiting Settlement</span>
                             )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === 'rewards' && (
             <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4">
                {/* Hero Card */}
                <GoldBeam>
                <div className="glass-slab p-10 md:p-14 rounded-[3rem] border border-amber-500/20 bg-gradient-to-br from-amber-500/10 to-transparent relative overflow-hidden">
                   <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/20 blur-[100px] rounded-full -mr-20 -mt-20"></div>
                   <div className="relative z-10">
                      <div className="flex items-center gap-3 mb-6">
                         <Gift className="text-amber-500" size={24} />
                         <span className="text-[10px] font-black text-amber-500 uppercase tracking-[0.4em]">Referral Hub</span>
                      </div>
                      <h2 className="text-4xl md:text-6xl font-[900] text-[var(--text-primary)] tracking-tighter uppercase mb-4">Share Paradise.<br/>Earn Freedom.</h2>
                      <p className="text-[var(--text-secondary)] font-bold max-w-lg mb-10 leading-relaxed text-sm">
                         Your unique signal code is ready. Distribute it to potential operators. When they complete their first mission, you advance in the reward tier.
                      </p>

                      <div className="bg-[var(--input-bg)] backdrop-blur-xl border border-[var(--glass-border)] p-2 rounded-2xl inline-flex items-center gap-4 pr-4">
                         <div className="px-6 py-3 bg-[var(--surface-elevated)] rounded-xl font-mono text-amber-500 font-black tracking-widest text-lg">
                            {user.name.split(' ')[0].toUpperCase()}-{Math.floor(1000 + Math.random() * 9000)}
                         </div>
                         <button className="p-3 hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-primary)] transition-colors" title="Copy Signal">
                            <Copy size={18} />
                         </button>
                      </div>
                   </div>
                </div>
                </GoldBeam>

                {/* Tiers Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                  {[
                      { count: '01', label: 'Friend', reward: '10% OFF', sub: 'Next Trip', icon: Users, color: 'text-zinc-400' },
                      { count: '03', label: 'Friends', reward: '₹1500', sub: 'Wallet Credit', icon: CreditCard, color: 'text-violet-400' },
                      { count: '05', label: 'Friends', reward: 'HATCHBACK', sub: 'Free 1 Day Access', icon: Car, color: 'text-amber-500' },
                      { count: '10', label: 'Friends', reward: 'SUV CLASS', sub: 'Free 1 Day Access', icon: ShieldCheck, color: 'text-emerald-500' },
                  ].map((tier, i) => (
                      <GoldBeam key={i} hover size="sm" className="h-full">
                      <div className="glass-slab p-8 rounded-[2.5rem] border-[var(--glass-border)] relative group hover:border-amber-500/30 transition-all duration-500 overflow-hidden bg-[var(--glass-card-bg)] h-full">
                        <div className="absolute top-6 right-6 opacity-30 group-hover:opacity-100 transition-opacity">
                            <tier.icon size={24} className={tier.color} />
                        </div>
                        <div className="text-4xl font-[900] text-[var(--text-tertiary)] opacity-20 group-hover:opacity-40 transition-colors mb-8">{tier.count}</div>
                        <div className="relative z-10">
                            <p className="text-[8px] font-black text-[var(--text-secondary)] uppercase tracking-widest mb-1">{tier.label}</p>
                            <p className={`text-xl font-black uppercase tracking-tight ${tier.color} mb-1`}>{tier.reward}</p>
                            <p className="text-[7px] font-bold text-[var(--text-tertiary)] uppercase tracking-widest">{tier.sub}</p>
                        </div>
                        {/* Progress Bar Mock */}
                        <div className="mt-6 h-1 w-full bg-[var(--surface-elevated)] rounded-full overflow-hidden">
                           <div className="h-full bg-amber-500 w-[0%]"></div>
                        </div>
                      </div>
                      </GoldBeam>
                  ))}
                </div>
             </div>
          )}

        </div>
      </main>
    </div>
  );
};

export default Dashboard;
