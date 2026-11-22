
import { GoldBeam } from '../shared/GoldBeam';
import PaymentResult, { type PaymentOutcome } from '../shared/PaymentResult';
import RentalPass, { type RentalPassData } from '../shared/RentalPass';
import TestCheckout from '../components/TestCheckout';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { 
  User as UserIcon, Calendar, Clock, MapPin, 
  Car, History, Settings, LogOut, CheckCircle, LayoutGrid, Zap, Shield,
  Loader2, AlertCircle, CreditCard, Gift, Copy, Users, ShieldCheck, Hourglass, XCircle, RefreshCw
} from 'lucide-react';
import type { Booking, City, PublicConfig } from '../../../shared/api-types';
import { User } from '../types';
import { cancelBooking, errorMessage, getConfig, listBookings, NOTIFICATION_EVENT, STATUS_LABELS } from '../services/rental';
import { countdown, dateTime, plural, rupees, shortDate, time } from '../shared/format';
import { fadeIn } from '../shared/motion';

interface DashboardProps {
  user: User;
  onLogout: () => void;
  onNavigate: (page: string) => void;
}

const StatCard = ({ label, value, icon: Icon, color, index }: any) => (
  <div 
    className="fx-card fx-lift glass-slab p-8 rounded-[2.5rem] border-[var(--glass-border)] shadow-2xl stagger-item bg-[var(--glass-card-bg)] hover:border-amber-500/30"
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

/** The shape of a booking card while the list loads (soft shimmer, same size: nothing jumps when it arrives). */
const BookingSkeleton = () => (
  <div aria-hidden className="glass-slab p-6 sm:p-10 bg-[var(--glass-card-bg)] border-[var(--glass-border)] flex flex-col md:flex-row items-center gap-8 lg:gap-10">
    <div className="fx-skel w-full md:w-44 xl:w-52 h-40 md:h-32 xl:h-36 rounded-[2rem] lg:rounded-[2.5rem] shrink-0" />
    <div className="flex-1 w-full space-y-4">
      <div className="fx-skel h-6 w-40 rounded-full" />
      <div className="fx-skel h-8 w-2/3 rounded-xl" />
      <div className="fx-skel h-4 w-1/2 rounded-lg" />
    </div>
    <div className="fx-skel h-16 w-40 rounded-2xl shrink-0" />
  </div>
);

const PAST: Booking['status'][] = ['COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'];
const LIVE: Booking['status'][] = ['IN_REVIEW', 'APPROVED', 'CONFIRMED', 'ON_RENT'];

const statusStyle = (status: Booking['status']) => {
  switch (status) {
    case 'APPROVED': return 'bg-amber-500/10 text-amber-500 border-amber-500/20';
    case 'IN_REVIEW': return 'bg-violet-500/10 text-violet-400 border-violet-500/20';
    case 'REJECTED': return 'bg-rose-500/10 text-rose-500 border-rose-500/20';
    case 'CONFIRMED':
    case 'ON_RENT': return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
    default: return 'bg-[var(--surface-elevated)] text-[var(--text-tertiary)] border-[var(--glass-border)]';
  }
};

/** Rental pass for a paid booking, built from the API booking (status labels as in the app's RentalPass stateOf). */
function passFor(b: Booking, cities: City[], now: number): RentalPassData {
  const pickup = new Date(b.pickupAt);
  const drop = new Date(b.dropAt);
  const sameDay = (d: Date) => shortDate(new Date(now)) === shortDate(d);
  let status: RentalPassData['status'] = { label: 'Confirmed', tone: 'success' };
  let note = `${shortDate(pickup)} · Bring your original driving licence and Aadhaar`;
  if (b.status === 'CONFIRMED' && sameDay(pickup)) {
    status = { label: 'Pickup today', tone: 'accent' };
    note = `Pickup today at ${time(pickup)} · Show this pass at the counter`;
  } else if (b.status === 'ON_RENT') {
    const late = drop.getTime() < now;
    status = late ? { label: 'Return overdue', tone: 'warning' } : { label: 'On trip', tone: 'accent' };
    note = late ? `Return was due ${shortDate(drop)}, ${time(drop)} · Please call us` : `Return by ${shortDate(drop)}, ${time(drop)} · Same fuel level as at pickup`;
  } else if (b.status === 'COMPLETED') {
    status = { label: 'Returned', tone: 'neutral' };
    note = 'Thanks for driving with Paradise';
  }
  const cityName = cities.find((c) => c.code === b.pickupCity)?.name ?? b.pickupCity;
  return {
    reference: b.reference,
    status,
    car: `${b.vehicle.brand} ${b.vehicle.name}`,
    cityCode: cityName.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase(),
    pickup: `${shortDate(pickup)} ${time(pickup)}`,
    drop: `${shortDate(drop)} ${time(drop)}`,
    days: String(b.breakdown.rentalDays),
    seats: String(b.vehicle.seats),
    fuel: b.vehicle.fuel,
    gear: b.vehicle.transmission === 'Automatic' ? 'Auto' : 'Manual',
    driver: b.customer.name,
    note,
  };
}

function BookingCard({ booking, index, cities, config, now, busy, onPay, onChanged }: {
  booking: Booking;
  index: number;
  cities: City[];
  config: PublicConfig | null;
  now: number;
  busy: boolean;
  onPay: (b: Booking) => void;
  onChanged: () => void;
}) {
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const cityName = cities.find((c) => c.code === booking.pickupCity)?.name ?? booking.pickupCity;
  const paid = booking.payments.find((p) => p.status === 'CAPTURED');
  const left = booking.paymentExpiresAt ? countdown(booking.paymentExpiresAt, now) : '';
  const reviewBy = booking.reviewExpiresAt;

  const doCancel = async () => {
    if (reason.trim().length < 3) return setCancelError('Tell us briefly why you are cancelling.');
    setCancelling(true);
    setCancelError(null);
    try {
      await cancelBooking(booking.id, reason.trim());
      setCancelOpen(false);
      setReason('');
      onChanged();
    } catch (err) {
      setCancelError(errorMessage(err));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div 
      data-booking={booking.reference}
      data-status={booking.status}
      data-reveal-item
      className="fx-card glass-slab p-6 sm:p-10 flex flex-col gap-2 hover:border-amber-500/25 transition-[border-color] duration-700 group bg-[var(--glass-card-bg)] border-[var(--glass-border)]"
    >
      <div className="flex flex-col md:flex-row items-center gap-8 lg:gap-10 w-full">
      <div className="w-full md:w-44 xl:w-52 h-40 md:h-32 xl:h-36 rounded-[2rem] lg:rounded-[2.5rem] overflow-hidden border border-[var(--glass-border)] flex-shrink-0 bg-[var(--surface-elevated)]">
         {booking.vehicle.imageUrl && <img src={booking.vehicle.imageUrl} alt={booking.vehicle.name} loading="lazy" decoding="async" {...fadeIn} className="w-full h-full object-cover opacity-60 group-hover:opacity-100 group-hover:scale-110 transition-[opacity,transform] duration-1000" />}
      </div>
      <div className="flex-1 min-w-0 w-full text-center md:text-left">
         <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-4 mb-5">
            <span className={`inline-block self-center md:self-auto px-5 py-2 rounded-full text-[9px] font-black uppercase tracking-widest border transition-all duration-500 ${statusStyle(booking.status)}`}>
               {STATUS_LABELS[booking.status]}
            </span>
            <span className="text-[10px] font-black text-[var(--text-tertiary)] uppercase tracking-widest font-mono">REF: {booking.reference}</span>
         </div>
         <p className="text-[10px] font-black text-amber-500 uppercase tracking-[0.3em] mb-1">{booking.vehicle.brand}</p>
         <h4 className="text-2xl sm:text-3xl font-black text-[var(--text-primary)] tracking-tighter mb-4 uppercase">{booking.vehicle.name}</h4>
         <div className="flex flex-wrap justify-center md:justify-start gap-x-8 gap-y-3">
            {[
              { icon: Calendar, val: `${dateTime(booking.pickupAt)} → ${dateTime(booking.dropAt)}` },
              { icon: MapPin, val: cityName },
              { icon: Clock, val: plural(booking.breakdown.rentalDays, 'day') }
            ].map((info, i) => (
              <div key={i} className="flex items-center gap-3">
                 <info.icon size={14} className="text-amber-500 shrink-0" />
                 <span className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{info.val}</span>
              </div>
            ))}
         </div>
      </div>
      <div className="w-full md:w-auto md:max-w-[200px] md:pl-6 md:border-l border-[var(--glass-border)] text-center md:text-right shrink-0">
         <p className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-[0.3em] mb-2">{paid ? 'Paid' : 'Total Payable'}</p>
         <p className="text-3xl font-black text-[var(--text-primary)] mb-2 tracking-tighter">{rupees(booking.breakdown.payablePaise)}</p>
         <p className="text-[9px] font-bold text-[var(--text-tertiary)] uppercase tracking-widest mb-4">incl. {rupees(booking.breakdown.securityDepositPaise)} deposit</p>
         {paid ? (
           <div className="flex flex-col items-center md:items-end gap-1">
             <span className="text-[8px] font-black text-emerald-500 uppercase tracking-widest">PAYMENT RECEIVED{paid.method ? ` · ${paid.method.toUpperCase()}` : ''}</span>
             {paid.providerPaymentId && <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">{paid.providerPaymentId}</span>}
           </div>
         ) : (
           <span className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest italic">{LIVE.includes(booking.status) ? 'Awaiting payment' : 'Not charged'}</span>
         )}
      </div>
      </div>

      <div className="w-full min-w-0 text-center md:text-left">
         {booking.status === 'IN_REVIEW' && (
           <div className="mt-8 p-6 bg-violet-500/10 border border-violet-500/20 rounded-2xl flex items-start gap-4 text-left">
             <Hourglass className="text-violet-400 shrink-0 mt-1" size={18} />
             <div>
               <p className="text-[10px] font-black text-violet-400 uppercase tracking-widest mb-1">Checking your documents</p>
               <p className="text-xs text-[var(--text-secondary)] font-bold leading-relaxed">We are holding the car for you.{reviewBy ? ` Expect an answer by ${dateTime(reviewBy)}.` : ''} Payment opens once approved.</p>
             </div>
           </div>
         )}

         {booking.status === 'REJECTED' && (
           <div className="mt-8 p-6 bg-rose-500/10 border border-rose-500/20 rounded-2xl flex items-start gap-4 text-left">
             <AlertCircle className="text-rose-500 shrink-0 mt-1" size={18} />
             <div>
               <p className="text-[10px] font-black text-rose-500 uppercase tracking-widest mb-1">Request not approved</p>
               <p className="text-xs text-[var(--text-secondary)] font-bold leading-relaxed">{booking.rejectionReason || 'Please contact support for details.'}</p>
             </div>
           </div>
         )}

         {booking.status === 'CANCELLED' && (
           <div className="mt-8 p-6 bg-[var(--surface-elevated)] border border-[var(--glass-border)] rounded-2xl flex items-start gap-4 text-left">
             <XCircle className="text-[var(--text-tertiary)] shrink-0 mt-1" size={18} />
             <div>
               <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest mb-1">Cancelled</p>
               <p className="text-xs text-[var(--text-secondary)] font-bold leading-relaxed">
                 {booking.cancellationReason || 'This booking was cancelled.'}
                 {booking.refunds.length > 0 && ` Refund: ${rupees(booking.refunds.reduce((n, r) => n + r.amountPaise, 0))} (${booking.refunds.map((r) => r.status.toLowerCase()).join(', ')}).`}
               </p>
             </div>
           </div>
         )}

         {booking.status === 'EXPIRED' && (
           <div className="mt-8 p-6 bg-[var(--surface-elevated)] border border-[var(--glass-border)] rounded-2xl flex items-start gap-4 text-left">
             <Hourglass className="text-[var(--text-tertiary)] shrink-0 mt-1" size={18} />
             <p className="text-xs text-[var(--text-secondary)] font-bold leading-relaxed">This request expired and the car was released. Nothing was charged.</p>
           </div>
         )}

         {(booking.status === 'CONFIRMED' || booking.status === 'ON_RENT' || booking.status === 'COMPLETED') && (
           <div className="mt-8 flex flex-col items-center md:items-start gap-2">
             <RentalPass pass={passFor(booking, cities, now)} />
             {booking.status === 'CONFIRMED' && (
               <p className="text-xs text-[var(--text-secondary)]">Show the pickup code at the counter with your original licence</p>
             )}
           </div>
         )}

         {booking.status === 'APPROVED' && (
           <div className="mt-8 p-6 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-6 animate-in slide-in-from-top-2">
             <div className="flex items-start gap-4 text-left">
               <CheckCircle className="text-amber-500 shrink-0 mt-1" size={18} />
               <div>
                 <p className="text-[10px] font-black text-amber-500 uppercase tracking-widest mb-1">Approved</p>
                 <p className="text-[11px] text-[var(--text-secondary)] font-bold leading-relaxed">
                   {booking.paymentExpiresAt ? `Pay by ${dateTime(booking.paymentExpiresAt)}${left ? ` (${left} left)` : ''} to confirm the car.` : 'Complete payment to confirm the car.'}
                 </p>
                 {config && !config.demoPayments && (
                   <p className="text-[11px] text-rose-500 font-bold mt-2">Online payment is not switched on yet. Please contact support to complete payment.</p>
                 )}
               </div>
             </div>
             {booking.canPay && config?.demoPayments && (
               <button 
                 onClick={() => onPay(booking)}
                 disabled={busy}
                 className="fx-sheen relative overflow-hidden bg-amber-500 text-stone-900 px-8 py-4 rounded-xl font-black text-[10px] uppercase tracking-widest hover:scale-105 active:scale-95 transition-all shadow-xl flex items-center justify-center gap-3 whitespace-nowrap disabled:opacity-50"
               >
                 <CreditCard size={14} /> PAY NOW
               </button>
             )}
           </div>
         )}

         {booking.canCancel && (
           <div className="mt-6 text-left">
             {!cancelOpen ? (
               <button type="button" onClick={() => setCancelOpen(true)} className="text-[10px] font-black uppercase tracking-widest text-rose-500/80 hover:text-rose-500 px-4 py-3 rounded-xl hover:bg-rose-500/5 transition-all">
                 Cancel booking
               </button>
             ) : (
               <div className="p-6 rounded-2xl border border-rose-500/30 bg-rose-500/5 space-y-4" data-testid="cancel-panel">
                 <p className="text-[10px] font-black text-rose-500 uppercase tracking-widest">Cancel {booking.reference}?</p>
                 {booking.cancellationPreview && (
                   <div className="text-xs font-bold text-[var(--text-secondary)] space-y-1">
                     <p>
                       You get back <span className="text-[var(--text-primary)]">{rupees(booking.cancellationPreview.refundPaise)}</span>
                       {booking.cancellationPreview.chargedPaise > 0 && <> · charged {rupees(booking.cancellationPreview.chargedPaise)}</>}
                     </p>
                     <p className="text-[11px] text-[var(--text-tertiary)] leading-relaxed">{booking.cancellationPreview.policy}</p>
                   </div>
                 )}
                 <textarea
                   rows={2}
                   name="cancelReason"
                   value={reason}
                   onChange={(e) => setReason(e.target.value)}
                   placeholder="Why are you cancelling?"
                   className="w-full bg-[var(--input-bg)] border-2 border-[var(--input-border)] rounded-2xl p-4 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-rose-500 resize-none"
                 />
                 {cancelError && <p className="text-xs font-bold text-rose-500" role="alert">{cancelError}</p>}
                 <div className="flex flex-col sm:flex-row gap-3">
                   <button type="button" onClick={() => void doCancel()} disabled={cancelling} className="px-6 py-3 rounded-xl bg-rose-500 text-white text-[10px] font-black uppercase tracking-widest disabled:opacity-50 flex items-center justify-center gap-2">
                     {cancelling && <Loader2 size={14} className="animate-spin" />} Confirm cancellation
                   </button>
                   <button type="button" onClick={() => { setCancelOpen(false); setCancelError(null); }} disabled={cancelling} className="px-6 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]">
                     Keep booking
                   </button>
                 </div>
               </div>
             )}
           </div>
         )}
      </div>
    </div>
  );
}

const Dashboard: React.FC<DashboardProps> = ({ user, onLogout, onNavigate }) => {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [checkout, setCheckout] = useState<Booking | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const bookingsRef = useRef<Booking[]>([]);
  bookingsRef.current = bookings;

  // `quiet`: refresh in place (after a payment, a cancellation or a notification) so the list and its passes stay
  // mounted and can show what changed; only the first load shows the loading state.
  const fetchData = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const list = await listBookings();
      setBookings(list);
      setLoadError(null);
    } catch (error) {
      if (!quiet) setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
    getConfig().then(setConfig).catch(() => undefined);
    // A new notification (approved, payment, ...) refreshes the list at once.
    const onNote = () => void fetchData(true);
    window.addEventListener(NOTIFICATION_EVENT, onNote);
    // While something is waiting on staff or payment, check for updates every 20 s (tab visible only).
    const poll = window.setInterval(() => {
      setNow(Date.now());
      if (!document.hidden && bookingsRef.current.some((b) => b.status === 'IN_REVIEW' || b.status === 'APPROVED')) void fetchData(true);
    }, 20_000);
    return () => {
      window.removeEventListener(NOTIFICATION_EVENT, onNote);
      clearInterval(poll);
    };
  }, [user.id, fetchData]);

  // The big success / failure moment, shown with the payment's answer (as in the app).
  const [result, setResult] = useState<{ outcome: PaymentOutcome; retry?: () => void } | null>(null);
  const openCheckout = (b: Booking) => setCheckout(bookingsRef.current.find((x) => x.id === b.id) ?? b);

  const visible = activeTab === 'history' ? bookings.filter((b) => PAST.includes(b.status)) : bookings;

  return (
    <div className="relative min-h-screen flex pt-32 pb-40">
      {checkout && createPortal(
        <TestCheckout
          booking={checkout}
          onClose={() => setCheckout(null)}
          onResult={(r) => {
            const b = checkout;
            setCheckout(null);
            const amount = rupees(b.breakdown.payablePaise);
            setResult(
              r.kind === 'success'
                ? { outcome: { kind: 'success', amount, reference: b.reference } }
                : { outcome: { kind: 'failure', amount, reference: b.reference, message: r.message }, retry: () => openCheckout(b) },
            );
            void fetchData(true);
          }}
        />,
        document.body,
      )}
      {result && createPortal(
        <PaymentResult
          outcome={result.outcome}
          onRetry={result.retry}
          onClose={() => setResult(null)}
          onContinue={() => {
            setResult(null);
            setActiveTab('overview');
            setTimeout(() => document.getElementById('my-bookings')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
          }}
        />,
        document.body,
      )}
      <aside className="relative z-10 w-80 glass-slab hidden lg:flex flex-col m-8 rounded-[3rem] p-10 shadow-3xl sticky top-40 h-[calc(100vh-200px)] stagger-item bg-[var(--glass-card-bg)] border-[var(--glass-border)]">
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
              className={`fx-press w-full flex items-center px-6 py-5 rounded-2xl font-black text-[9px] transition-all duration-500 uppercase tracking-[0.3em] ${activeTab === item.id ? 'bg-[var(--text-primary)] text-[var(--bg-deep)] shadow-2xl translate-x-2' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'}`}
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

      <main className="relative z-10 flex-1 px-8 md:px-16">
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
              className="fx-sheen relative overflow-hidden bg-[var(--text-primary)] text-[var(--bg-deep)] px-12 py-6 rounded-[2rem] font-black text-[10px] uppercase tracking-[0.4em] shadow-2xl hover:bg-amber-500 hover:text-black active:scale-95 transition-all duration-500 flex items-center gap-4 w-full md:w-auto justify-center"
            >
              DEPLOY NEW UNIT <Zap size={18} />
            </button>
          </header>

          {(activeTab === 'overview' || activeTab === 'history') && (
            <>
              {activeTab === 'overview' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-16">
                <StatCard label="Total Missions" value={bookings.length} icon={History} color="text-violet-400" index={1} />
                <StatCard label="Reward Credits" value="1,240 P" icon={Zap} color="text-amber-400" index={2} />
                <StatCard label="Security Tier" value="T-Prime" icon={Shield} color="text-cyan-400" index={3} />
              </div>
              )}

              <div className="space-y-8">
                <div className="flex items-center justify-between border-b border-[var(--glass-border)] pb-8 mb-8 stagger-item">
                   <h3 className="text-[11px] font-black text-[var(--text-secondary)] uppercase tracking-[0.6em]">{activeTab === 'history' ? 'Past Bookings' : 'My Bookings'}</h3>
                   <button type="button" onClick={() => void fetchData(true)} aria-label="Refresh bookings" className="p-3 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-elevated)]">
                     <RefreshCw size={16} />
                   </button>
                </div>
                
                {loading ? (
                  <div className="grid grid-cols-1 gap-8" aria-busy="true" aria-label="Loading your bookings">
                    {[0, 1].map((i) => <BookingSkeleton key={i} />)}
                  </div>
                ) : loadError ? (
                  <div className="glass-slab py-24 rounded-[3rem] text-center border-[var(--glass-border)] space-y-6">
                     <p className="text-sm font-black text-rose-500 uppercase tracking-widest px-6">{loadError}</p>
                     <button type="button" onClick={() => void fetchData()} className="neon-btn px-10 py-4 !rounded-2xl text-xs font-black">TRY AGAIN</button>
                  </div>
                ) : visible.length === 0 ? (
                  <div className="glass-slab py-40 rounded-[4rem] text-center border-dashed border-[var(--glass-border)] stagger-item">
                     <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-[0.5em] px-6">{activeTab === 'history' ? 'No past bookings yet' : 'No bookings yet'}</p>
                  </div>
                ) : (
                  <div id="my-bookings" className="grid grid-cols-1 gap-8 scroll-mt-40">
                    {visible.map((booking, idx) => (
                      <BookingCard
                        key={booking.id}
                        booking={booking}
                        index={idx}
                        cities={config?.cities ?? []}
                        config={config}
                        now={now}
                        busy={Boolean(checkout)}
                        onPay={openCheckout}
                        onChanged={() => void fetchData(true)}
                      />
                    ))}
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
                         {/* Referral codes come from the server once the programme starts; none is made up here. */}
                         <div className="px-6 py-3 bg-[var(--surface-elevated)] rounded-xl text-[var(--text-secondary)] font-bold tracking-widest text-sm uppercase">
                            Referral codes coming soon
                         </div>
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
                      <GoldBeam key={i} hover size="sm" className="h-full fx-lift">
                      <div className="fx-card glass-slab p-8 rounded-[2.5rem] border-[var(--glass-border)] relative group hover:border-amber-500/30 transition-all duration-500 overflow-hidden bg-[var(--glass-card-bg)] h-full">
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
