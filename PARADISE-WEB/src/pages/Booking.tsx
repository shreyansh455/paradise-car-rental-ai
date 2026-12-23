import { GoldBeam } from '../shared/GoldBeam';
import StepProgress from '../shared/StepProgress';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Shield, CreditCard, Upload, CheckCircle2,
  ChevronRight, ChevronDown, AlertCircle, FileText, User, ArrowLeft,
  MapPin, Loader2, Info, Eye, CalendarClock, Clock, RefreshCw, XCircle, Tag, Sparkles,
} from 'lucide-react';
import type { Booking as ApiBooking, DiscoverCouponsResponse, DocumentRequirements, DocumentType, PriceBreakdown, PublicConfig, Quote, User as ApiUser, UserDocument, Vehicle } from '../../../shared/api-types';
import type { User as UserInterface } from '../types';
import type { Trip } from '../App';
import { authed } from '../services/auth';
import { ApiError, createBooking, createQuote, discoverCoupons, DOCUMENT_LABELS, errorMessage, getConfig, getDocuments, uploadDocument } from '../services/rental';
import { dateTime, fromIstKeys, istDateKey, istTimeKey, plural, rupees } from '../shared/format';

/*
 * Booking request on the central API, mirroring the app (PARADISE-ANDROID/src/app/book/[vehicleId].tsx):
 *   Trip (city + times → server quote) → Driver → Documents (reuse what is on file, upload what is missing)
 *   → Review (terms) → POST /v1/bookings. Staff then review the documents; payment opens after approval.
 * Prices, availability and every rule come from the API; this page only shows them.
 */

interface BookingProps {
  car: Vehicle;
  user: UserInterface;
  trip: Trip;
  onTripChange: (trip: Trip) => void;
  onBooked: (booking: ApiBooking) => void;
  /** Opens My bookings (e.g. to finish or cancel an open request when the API says there are too many). */
  onOpenBookings: () => void;
  onCancel: () => void;
}

const STEPS = ['Trip', 'Driver', 'Documents', 'Review'];
const FALLBACK_REQUIRED: DocumentType[] = ['DL_FRONT', 'DL_BACK', 'AADHAAR_FRONT', 'AADHAAR_BACK'];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const newRequestId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const phoneOk = (p: string) => /^[6-9]\d{9}$/.test(p.replace(/\D/g, '').slice(-10));
const label12 = (t: string) => {
  const [h, m] = t.split(':').map(Number) as [number, number];
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

const inputCls = 'w-full bg-[var(--input-bg)] border-2 border-[var(--input-border)] rounded-3xl p-5 md:p-6 text-[var(--text-primary)] outline-none focus:border-amber-500 transition-all text-base font-bold shadow-sm';
const labelCls = 'text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4';
const cardCls = 'glass-card p-6 sm:p-8 md:p-14 rounded-[2rem] md:rounded-[3.5rem] border border-[var(--glass-border)] shadow-3xl bg-[var(--glass-card-bg)]';
const titleCls = 'text-2xl md:text-4xl font-[900] mb-8 md:mb-12 text-[var(--text-primary)] uppercase tracking-tight flex items-center';
const primaryBtn = 'neon-btn w-full md:w-auto px-16 py-7 !rounded-2xl md:!rounded-full font-black text-sm flex items-center justify-center shadow-2xl disabled:opacity-30 disabled:cursor-not-allowed';
const backBtn = 'font-black text-xs uppercase tracking-[0.3em] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all text-center px-10 py-4 hover:bg-[var(--surface-elevated)] rounded-2xl';

/** The server's price, line by line (same lines as the app's PriceBreakdown). */
function PriceLines({ b }: { b: PriceBreakdown }) {
  const gstPct = b.gstRateBasisPoints / 100;
  const row = 'flex justify-between gap-4 text-xs md:text-sm font-black uppercase tracking-widest items-center';
  return (
    <div className="space-y-5" data-testid="price-breakdown">
      <div className={row}>
        <span className="text-[var(--text-secondary)]">{rupees(b.basePricePaise)} × {plural(b.rentalDays, 'day')}</span>
        <span className="text-[var(--text-primary)] text-base">{rupees(b.baseSubtotalPaise)}</span>
      </div>
      {b.factors.length > 0 && (
        <div className="rounded-2xl bg-[var(--surface-elevated)] border border-[var(--glass-border)] p-4 space-y-3">
          {b.factors.map((f, i) => (
            <div key={`${f.code}-${i}`} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-black text-[var(--text-primary)] uppercase tracking-wider">{f.label}</p>
                <p className="text-[10px] font-bold text-[var(--text-tertiary)]">{f.scope}</p>
              </div>
              {f.code === 'WEEKEND_EXTENSION' && <span className="text-[11px] font-black text-emerald-500 uppercase">1 day free</span>}
              {f.percent !== 0 && (
                <span className={`text-[11px] font-black tabular-nums ${f.percent < 0 ? 'text-emerald-500' : 'text-amber-500'}`}>
                  {f.percent > 0 ? '+' : ''}
                  {f.percent}%
                </span>
              )}
            </div>
          ))}
          <div className="flex justify-between text-[11px] font-black uppercase tracking-widest pt-2 border-t border-[var(--glass-border)]">
            <span className="text-[var(--text-secondary)]">Adjustments</span>
            <span className={b.adjustmentsPaise < 0 ? 'text-emerald-500' : 'text-[var(--text-primary)]'}>
              {b.adjustmentsPaise >= 0 ? '+' : '−'}
              {rupees(Math.abs(b.adjustmentsPaise))}
            </span>
          </div>
        </div>
      )}
      {b.coupon ? (
        <div className={row} data-testid="coupon-line">
          <span className="text-emerald-500">Original rental</span>
          <span className="text-[var(--text-secondary)] line-through text-base">{rupees(b.coupon.originalRentalPaise)}</span>
        </div>
      ) : null}
      {b.coupon ? (
        <div className={`${row} p-4 bg-emerald-500/10 rounded-2xl border border-emerald-500/25`}>
          <span className="text-emerald-500">Coupon {b.coupon.code}</span>
          <span className="text-emerald-500 font-bold text-base">−{rupees(b.coupon.discountPaise)}</span>
        </div>
      ) : null}
      <div className={row}>
        <span className="text-[var(--text-secondary)]">{b.coupon ? 'Discounted rental' : 'Rental'}</span>
        <span className="text-[var(--text-primary)] text-base">{rupees(b.rentalPaise)}</span>
      </div>
      <div className={row}>
        <span className="text-[var(--text-secondary)]">GST ({gstPct % 1 ? gstPct.toFixed(2) : gstPct}%)</span>
        <span className="text-[var(--text-primary)] text-base">{rupees(b.gstPaise)}</span>
      </div>
      <div className={`${row} p-5 bg-amber-500/10 rounded-2xl border border-amber-500/20`}>
        <span className="text-amber-500">Refundable deposit</span>
        <span className="text-amber-500 font-bold text-base">{rupees(b.securityDepositPaise)}</span>
      </div>
      <div className="pt-6 border-t border-[var(--glass-border)] flex justify-between items-end gap-4">
        <span className="font-black text-[var(--text-primary)] text-xs uppercase tracking-widest mb-1">Total payable</span>
        <span className="text-4xl font-black text-[var(--text-primary)] tracking-tighter" data-testid="total-payable">
          {rupees(b.payablePaise)}
        </span>
      </div>
      <p className="text-[10px] font-bold text-[var(--text-tertiary)] uppercase tracking-widest leading-relaxed">
        Paid only after approval. The deposit is refunded after you return the car.
      </p>
    </div>
  );
}

const DOC_STATUS: Record<UserDocument['status'], { text: string; cls: string }> = {
  VERIFIED: { text: 'Verified · on file', cls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' },
  PENDING: { text: 'Uploaded · being checked', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' },
  REJECTED: { text: 'Rejected · upload again', cls: 'bg-rose-500/15 text-rose-500 border-rose-500/30' },
};

function DocumentTile({
  type,
  doc,
  preview,
  busy,
  error,
  accept,
  onPick,
}: {
  type: DocumentType;
  doc?: UserDocument;
  preview?: string;
  busy: boolean;
  error?: string;
  accept: string;
  onPick: (file: File) => void;
}) {
  const status = doc ? DOC_STATUS[doc.status] : null;
  const locked = doc?.status === 'VERIFIED';
  return (
    <div className="space-y-3" data-doc={type}>
      <div className="flex items-center justify-between gap-2 ml-2">
        <label className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{DOCUMENT_LABELS[type]}</label>
        {status && <span className={`px-3 py-1 rounded-full border text-[9px] font-black uppercase tracking-widest ${status.cls}`}>{status.text}</span>}
      </div>
      <div className={`aspect-[4/3] bg-[var(--input-bg)] border-2 border-dashed rounded-3xl relative overflow-hidden group transition-all shadow-inner ${doc?.status === 'REJECTED' ? 'border-rose-500/50' : 'border-[var(--input-border)] hover:border-amber-500/50'} ${locked ? '' : 'cursor-pointer'}`}>
        {preview ? (
          <img src={preview} alt={DOCUMENT_LABELS[type]} className="w-full h-full object-cover" />
        ) : doc && doc.status !== 'REJECTED' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center">
            <CheckCircle2 className={doc.status === 'VERIFIED' ? 'text-emerald-500' : 'text-amber-500'} size={32} />
            <span className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{doc.status === 'VERIFIED' ? 'Already verified. No need to upload again' : 'On file. Tap to replace'}</span>
          </div>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
            <Upload className="text-[var(--text-tertiary)] mb-2 group-hover:text-amber-500 transition-colors" size={28} />
            <span className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{doc?.status === 'REJECTED' ? 'Upload a clearer photo' : 'Tap to upload'}</span>
          </div>
        )}
        {busy && (
          <div className="absolute inset-0 bg-[color:color-mix(in_srgb,var(--bg-deep)_70%,transparent)] flex items-center justify-center">
            <Loader2 className="animate-spin text-amber-500" size={32} />
          </div>
        )}
        {!locked && (
          <input
            type="file"
            accept={accept}
            aria-label={`Upload ${DOCUMENT_LABELS[type]}`}
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onPick(f);
            }}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        )}
      </div>
      {doc?.status === 'REJECTED' && doc.rejectionReason && <p className="text-[11px] font-bold text-rose-500 ml-2">{doc.rejectionReason}</p>}
      {error && <p className="text-[11px] font-bold text-rose-500 ml-2" role="alert">{error}</p>}
    </div>
  );
}

const Booking: React.FC<BookingProps> = ({ car, user, trip, onTripChange, onBooked, onOpenBookings, onCancel }) => {
  const [step, setStep] = useState(0);
  const [config, setConfig] = useState<PublicConfig | null>(null);

  // ---- Trip
  const [city, setCity] = useState<string | null>(trip.city);
  const [pickupDate, setPickupDate] = useState(istDateKey(trip.pickupAt));
  const [pickupTime, setPickupTime] = useState(istTimeKey(trip.pickupAt));
  const [dropDate, setDropDate] = useState(istDateKey(trip.dropAt));
  const [dropTime, setDropTime] = useState(istTimeKey(trip.dropAt));
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteNonce, setQuoteNonce] = useState(0);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [offers, setOffers] = useState<DiscoverCouponsResponse | null>(null);
  const [showOtherOffers, setShowOtherOffers] = useState(false);

  // ---- Driver
  const [formData, setFormData] = useState({
    name: user.name || '',
    phone: (user.phone || '').replace(/^\+91/, ''),
    email: user.email || '',
    address: user.address || '',
    emergencyContact: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  // ---- Documents
  const [docs, setDocs] = useState<{ documents: UserDocument[]; requirements: DocumentRequirements } | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<Partial<Record<DocumentType, boolean>>>({});
  const [uploadErrors, setUploadErrors] = useState<Partial<Record<DocumentType, string>>>({});
  const [previews, setPreviews] = useState<Partial<Record<DocumentType, string>>>({});
  const previewsRef = useRef(previews);
  previewsRef.current = previews;

  // ---- Review
  const [agreements, setAgreements] = useState({ correctInfo: false, originalDocs: false, securityDeposit: false, termsAccepted: false });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string; openBookings?: boolean } | null>(null);
  const requestId = useRef(newRequestId());

  useEffect(() => {
    getConfig().then(setConfig).catch(() => undefined);
    void loadDocs();
    // Fill in what the profile already knows (address, emergency contact) without overwriting typed values.
    authed<ApiUser>('GET', '/v1/me')
      .then((me) =>
        setFormData((f) => ({
          ...f,
          name: f.name || me.name || '',
          email: f.email || me.email || '',
          address: f.address || me.address || '',
          emergencyContact: f.emergencyContact || (me.emergencyContact ?? '').replace(/^\+91/, ''),
        })),
      )
      .catch(() => undefined);
    return () => Object.values(previewsRef.current).forEach((u) => typeof u === 'string' && URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadDocs = async () => {
    try {
      setDocs(await getDocuments());
      setDocsError(null);
    } catch (err) {
      setDocsError(errorMessage(err));
    }
  };

  const cities = config?.cities ?? [];
  const cityCode = city ?? cities[0]?.code ?? null;
  const cityName = (code: string | null) => cities.find((c) => c.code === code)?.name ?? code ?? '';
  const pickupAt = useMemo(() => fromIstKeys(pickupDate, pickupTime), [pickupDate, pickupTime]);
  const dropAt = useMemo(() => fromIstKeys(dropDate, dropTime), [dropDate, dropTime]);

  // A fresh server quote whenever the trip changes (debounced); the trip is shared with the fleet page.
  useEffect(() => {
    if (!cityCode || !pickupAt || !dropAt) return;
    let alive = true;
    setQuoting(true);
    const t = window.setTimeout(async () => {
      try {
        const q = await createQuote({
          vehicleId: car.id,
          pickupCity: cityCode,
          pickupAt: pickupAt.toISOString(),
          dropAt: dropAt.toISOString(),
          couponCode: appliedCoupon ?? undefined,
        });
        if (!alive) return;
        setQuote(q);
        setQuoteError(null);
        setCouponError(null);
        onTripChange({ city: cityCode, pickupAt, dropAt });
      } catch (err) {
        if (!alive) return;
        if (appliedCoupon && err instanceof ApiError && err.code.startsWith('COUPON_')) {
          setCouponError(err.message);
          setAppliedCoupon(null);
        } else {
          setQuote(null);
          setQuoteError(errorMessage(err));
        }
      } finally {
        if (alive) setQuoting(false);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [car.id, cityCode, pickupAt?.getTime(), dropAt?.getTime(), quoteNonce, appliedCoupon]);

  // Automatically discover eligible coupons whenever car, city, dates, duration or customer changes.
  useEffect(() => {
    if (!cityCode || !pickupAt || !dropAt) return;
    let alive = true;
    const t = window.setTimeout(() => {
      discoverCoupons({
        vehicleId: car.id,
        pickupCity: cityCode,
        pickupAt: pickupAt.toISOString(),
        dropAt: dropAt.toISOString(),
      })
        .then((res) => {
          if (alive) setOffers(res);
        })
        .catch(() => {
          if (alive) setOffers(null);
        });
    }, 320);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [car.id, cityCode, pickupAt?.getTime(), dropAt?.getTime(), user.id]);

  const changePickupDate = (d: string) => {
    setPickupDate(d);
    // Keep the drop-off after the pickup: move it to the next day when needed, as the app does.
    const p = fromIstKeys(d, pickupTime);
    if (p && dropAt && dropAt.getTime() < p.getTime() + 4 * 3_600_000) {
      const next = new Date(p.getTime() + 86_400_000);
      setDropDate(istDateKey(next));
      setDropTime(istTimeKey(next));
    }
  };

  const required = docs?.requirements.required ?? config?.documents.required ?? FALLBACK_REQUIRED;
  const maxBytes = docs?.requirements.maxBytes ?? config?.documents.maxBytes ?? 5 * 1024 * 1024;
  const accepted = docs?.requirements.acceptedMimeTypes ?? config?.documents.acceptedMimeTypes ?? ['image/jpeg', 'image/png', 'image/webp'];
  const docFor = (t: DocumentType) => docs?.documents.find((d) => d.type === t);
  const docsReady = Boolean(docs) && required.every((t) => docs!.documents.some((d) => d.type === t && d.status !== 'REJECTED'));

  const handleUpload = async (type: DocumentType, file: File) => {
    setUploadErrors((e) => ({ ...e, [type]: undefined }));
    if (file.size > maxBytes) return setUploadErrors((e) => ({ ...e, [type]: `The photo is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.` }));
    if (!accepted.includes(file.type)) return setUploadErrors((e) => ({ ...e, [type]: 'Upload a JPEG, PNG or WebP photo.' }));
    setUploading((u) => ({ ...u, [type]: true }));
    try {
      await uploadDocument(type, file, file.name || undefined);
      const url = URL.createObjectURL(file);
      setPreviews((p) => {
        const old = p[type];
        if (old) setTimeout(() => URL.revokeObjectURL(old), 0);
        return { ...p, [type]: url };
      });
      await loadDocs();
    } catch (err) {
      setUploadErrors((e) => ({ ...e, [type]: errorMessage(err) }));
    } finally {
      setUploading((u) => ({ ...u, [type]: false }));
    }
  };

  const validateDriver = () => {
    const e: Record<string, string> = {};
    if (formData.name.trim().length < 2) e.name = 'Enter the driver’s full name as on the licence.';
    if (!phoneOk(formData.phone)) e.phone = 'Enter a valid 10-digit mobile number.';
    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(formData.email.trim())) e.email = 'Enter a valid email address.';
    if (formData.address.trim().length < 10) e.address = 'Enter the full residential address.';
    if (!phoneOk(formData.emergencyContact)) e.emergencyContact = 'Enter a valid 10-digit mobile number.';
    else if (formData.emergencyContact.slice(-10) === formData.phone.slice(-10)) e.emergencyContact = 'Use a different number from the driver’s.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const goTo = (s: number) => {
    setNotice(null);
    setStep(s);
  };
  const next = () => {
    if (step === 1 && !validateDriver()) return;
    goTo(Math.min(STEPS.length - 1, step + 1));
  };

  const allAgreed = Object.values(agreements).every(Boolean);
  const handleFinalConfirm = async () => {
    if (!quote || !allAgreed || isSubmitting || sent) return;
    setIsSubmitting(true);
    setNotice(null);
    try {
      const b = await createBooking({
        quoteId: quote.id,
        clientRequestId: requestId.current,
        acceptTerms: true,
        customer: {
          name: formData.name.trim(),
          phone: formData.phone,
          email: formData.email.trim() || null,
          address: formData.address.trim(),
          emergencyContact: formData.emergencyContact,
        },
      });
      setSent(true); // every step turns gold while the button says "Request sent"
      window.setTimeout(() => onBooked(b), 1100);
    } catch (err) {
      setIsSubmitting(false);
      if (err instanceof ApiError && err.code === 'QUOTE_EXPIRED') {
        setQuoteNonce((n) => n + 1);
        setNotice({ tone: 'info', text: 'Your price was refreshed. Please review it and submit again.' });
        return;
      }
      if (err instanceof ApiError && err.code === 'TOO_MANY_OPEN') {
        // The customer already has the most unpaid requests allowed: point them to My bookings to pay or cancel one.
        setNotice({ tone: 'info', text: err.message, openBookings: true });
        return;
      }
      if (err instanceof ApiError && err.code === 'DOCUMENTS_MISSING') {
        void loadDocs();
        setStep(2);
      } else if (err instanceof ApiError && (err.code === 'NOT_AVAILABLE' || err.code.startsWith('PICKUP') || err.code.startsWith('TRIP'))) {
        setQuoteNonce((n) => n + 1);
        setStep(0);
      } else if (err instanceof ApiError && err.fields && Object.keys(err.fields).some((k) => k.startsWith('customer.'))) {
        setErrors(Object.fromEntries(Object.entries(err.fields).filter(([k]) => k.startsWith('customer.')).map(([k, v]) => [k.slice(9), v])));
        setStep(1);
      }
      setNotice({ tone: 'error', text: errorMessage(err) });
    }
  };

  const toggleAgreement = (key: keyof typeof agreements) => setAgreements((prev) => ({ ...prev, [key]: !prev[key] }));

  const noticeBox = notice && (
    <div role="alert" className={`p-6 rounded-[1.5rem] border flex items-start gap-4 ${notice.tone === 'error' ? 'bg-rose-500/10 border-rose-500/30' : 'bg-amber-500/10 border-amber-500/30'}`}>
      {notice.tone === 'error' ? <AlertCircle className="text-rose-500 shrink-0 mt-0.5" size={20} /> : <Info className="text-amber-500 shrink-0 mt-0.5" size={20} />}
      <div className="space-y-4">
        <p className={`text-sm font-bold ${notice.tone === 'error' ? 'text-rose-500' : 'text-amber-500'}`}>{notice.text}</p>
        {notice.openBookings && (
          <button type="button" onClick={onOpenBookings} className="px-6 py-3 rounded-xl bg-amber-500 text-stone-900 text-[10px] font-black uppercase tracking-widest">
            Open my bookings
          </button>
        )}
      </div>
    </div>
  );

  const availabilityBox = quote ? (
    quote.available ? (
      <div className="inline-flex items-center gap-3 px-5 py-3 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 text-[11px] font-black uppercase tracking-widest">
        <CheckCircle2 size={16} /> Available · {plural(quote.breakdown.rentalDays, 'day')}
      </div>
    ) : (
      <div className="p-6 rounded-[1.5rem] border border-rose-500/30 bg-rose-500/10 space-y-1" role="alert">
        <p className="text-sm font-black text-rose-500 uppercase tracking-widest">Not available for these times</p>
        <p className="text-xs font-bold text-[var(--text-secondary)]">Try different dates, or go back and choose another car.</p>
      </div>
    )
  ) : null;

  return (
    <div className="min-h-screen bg-transparent pt-[max(1rem,env(safe-area-inset-top))] lg:pt-40 pb-32 px-4 md:px-6">
      <div className="max-w-7xl mx-auto">
        <button
          onClick={onCancel}
          className="min-h-[44px] flex items-center text-[var(--text-secondary)] font-bold hover:text-amber-400 transition-colors mb-6 md:mb-12 ml-2 p-2 rounded-lg hover:bg-[var(--surface-elevated)]"
        >
          <ArrowLeft className="mr-3" size={24} /> <span className="text-sm uppercase tracking-widest font-black">Back to the car</span>
        </button>

        <div className="mb-12 md:mb-16 max-w-4xl mx-auto glass-card px-5 py-6 md:px-10 md:py-8 rounded-[1.5rem] md:rounded-[2rem] border border-[var(--glass-border)] bg-[var(--surface-elevated)]">
          <StepProgress steps={STEPS} current={step} complete={sent} onStep={sent ? undefined : goTo} />
        </div>

        <div className="flex flex-col lg:flex-row gap-10 md:gap-14">
          <div className="flex-1 min-w-0 order-2 lg:order-1">
            {step === 0 && (
              <div className="space-y-10 animate-in fade-in duration-500">
                <div className={cardCls}>
                  <h3 className={titleCls}>
                    <CalendarClock className="mr-5 text-amber-500 shrink-0" size={36} /> Your Trip
                  </h3>
                  <div className="space-y-10">
                    <div className="space-y-4">
                      <label className={labelCls}>Pickup city</label>
                      <div className="flex flex-wrap gap-3">
                        {cities.map((c) => (
                          <button
                            key={c.code}
                            type="button"
                            data-city={c.code}
                            onClick={() => setCity(c.code)}
                            aria-pressed={cityCode === c.code}
                            className={`flex items-center gap-2 px-6 py-4 rounded-2xl text-[11px] font-black uppercase tracking-widest border transition-all ${cityCode === c.code ? 'bg-amber-500 border-amber-400 text-black shadow-lg' : 'border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] bg-[var(--surface-elevated)]'}`}
                          >
                            <MapPin size={14} /> {c.name}
                          </button>
                        ))}
                        {!config && <Loader2 className="animate-spin text-[var(--text-secondary)]" size={24} />}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                      <div className="space-y-3">
                        <label className={labelCls}>Pickup</label>
                        <div className="flex gap-3">
                          <input type="date" name="pickupDate" min={istDateKey(new Date())} value={pickupDate} onChange={(e) => changePickupDate(e.target.value)} className={`${inputCls} min-w-0`} />
                          <select name="pickupTime" value={pickupTime} onChange={(e) => setPickupTime(e.target.value)} className={`${inputCls} !w-auto cursor-pointer`}>
                            {TIMES.map((t) => <option key={t} value={t} className="bg-[var(--bg-deep)]">{label12(t)}</option>)}
                          </select>
                        </div>
                      </div>
                      <div className="space-y-3">
                        <label className={labelCls}>Drop-off</label>
                        <div className="flex gap-3">
                          <input type="date" name="dropDate" min={pickupDate} value={dropDate} onChange={(e) => setDropDate(e.target.value)} className={`${inputCls} min-w-0`} />
                          <select name="dropTime" value={dropTime} onChange={(e) => setDropTime(e.target.value)} className={`${inputCls} !w-auto cursor-pointer`}>
                            {TIMES.map((t) => <option key={t} value={t} className="bg-[var(--bg-deep)]">{label12(t)}</option>)}
                          </select>
                        </div>
                      </div>
                    </div>
                    {quoting && !quote && (
                      <div className="flex items-center gap-3 text-[11px] font-black text-[var(--text-secondary)] uppercase tracking-widest">
                        <Loader2 className="animate-spin" size={18} /> Checking price and availability…
                      </div>
                    )}
                    {quoteError && !quoting && (
                      <div className="p-6 rounded-[1.5rem] border border-rose-500/30 bg-rose-500/10 flex items-start gap-4" role="alert">
                        <AlertCircle className="text-rose-500 shrink-0 mt-0.5" size={20} />
                        <p className="text-sm font-bold text-rose-500">{quoteError}</p>
                      </div>
                    )}
                    {availabilityBox}
                  </div>
                </div>
                {noticeBox}
                <div className="flex justify-end">
                  <button onClick={next} disabled={!quote?.available || quoting} className={primaryBtn}>
                    {quoting ? <Loader2 className="animate-spin mr-3" size={20} /> : null} CONTINUE <ChevronRight className="ml-3" size={24} />
                  </button>
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-10 animate-in fade-in duration-500">
                <div className={cardCls}>
                  <h3 className={titleCls}>
                    <User className="mr-5 text-amber-500 shrink-0" size={36} /> Driver Details
                  </h3>
                  <p className="text-xs font-bold text-[var(--text-secondary)] uppercase tracking-widest mb-8 -mt-4">The person who will drive. They must hold a valid driving licence.</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-10">
                    {([
                      { key: 'name', label: 'Full name (as on licence)', type: 'text', placeholder: 'e.g. Rahul Sharma', auto: 'name' },
                      { key: 'phone', label: 'Mobile number', type: 'tel', placeholder: '10-digit number', auto: 'tel-national' },
                      { key: 'email', label: 'Email (for the receipt)', type: 'email', placeholder: 'your@email.com', auto: 'email' },
                      { key: 'emergencyContact', label: 'Emergency contact', type: 'tel', placeholder: 'Family member or friend', auto: 'off' },
                    ] as const).map((f) => (
                      <div key={f.key} className="space-y-3">
                        <label className={labelCls} htmlFor={`bk-${f.key}`}>{f.label}</label>
                        <input
                          id={`bk-${f.key}`}
                          name={f.key}
                          type={f.type}
                          autoComplete={f.auto}
                          maxLength={f.type === 'tel' ? 10 : undefined}
                          value={formData[f.key]}
                          onChange={(e) => setFormData({ ...formData, [f.key]: f.type === 'tel' ? e.target.value.replace(/\D/g, '').slice(-10) : e.target.value })}
                          className={`${inputCls} ${errors[f.key] ? '!border-rose-500' : ''}`}
                          placeholder={f.placeholder}
                        />
                        {errors[f.key] && <p className="text-[11px] font-bold text-rose-500 ml-4">{errors[f.key]}</p>}
                      </div>
                    ))}
                    <div className="md:col-span-2 space-y-3">
                      <label className={labelCls} htmlFor="bk-address">Residential address</label>
                      <textarea
                        id="bk-address"
                        name="address"
                        rows={4}
                        autoComplete="street-address"
                        value={formData.address}
                        onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                        className={`${inputCls} resize-none ${errors.address ? '!border-rose-500' : ''}`}
                        placeholder="Enter your complete permanent address here..."
                      />
                      {errors.address && <p className="text-[11px] font-bold text-rose-500 ml-4">{errors.address}</p>}
                    </div>
                  </div>
                </div>
                {noticeBox}
                <div className="flex flex-col md:flex-row justify-between gap-6">
                  <button onClick={() => goTo(0)} className={backBtn}>PREVIOUS STEP</button>
                  <button onClick={next} className={primaryBtn}>
                    CONTINUE <ChevronRight className="ml-3" size={24} />
                  </button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-10 animate-in fade-in duration-500">
                <div className={cardCls}>
                  <h3 className={titleCls}>
                    <FileText className="mr-5 text-amber-500 shrink-0" size={36} /> Documents
                  </h3>
                  <p className="text-xs font-bold text-[var(--text-secondary)] uppercase tracking-widest mb-10 -mt-4 leading-relaxed">
                    Clear photos of the original documents. They are encrypted and only our verification team can see them. Documents already on file are reused.
                  </p>
                  {docsError && (
                    <div className="mb-8 p-6 rounded-[1.5rem] border border-rose-500/30 bg-rose-500/10 flex items-center justify-between gap-4" role="alert">
                      <p className="text-sm font-bold text-rose-500">{docsError}</p>
                      <button type="button" onClick={() => void loadDocs()} className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-[var(--text-primary)]">
                        <RefreshCw size={14} /> Retry
                      </button>
                    </div>
                  )}
                  {!docs && !docsError ? (
                    <div className="flex justify-center py-16">
                      <Loader2 className="animate-spin text-[var(--text-secondary)]" size={36} />
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 md:gap-10">
                      {required.map((t) => (
                        <DocumentTile
                          key={t}
                          type={t}
                          doc={docFor(t)}
                          preview={previews[t]}
                          busy={Boolean(uploading[t])}
                          error={uploadErrors[t]}
                          accept={accepted.join(',')}
                          onPick={(f) => void handleUpload(t, f)}
                        />
                      ))}
                    </div>
                  )}
                  {required.some((t) => t.startsWith('AADHAAR')) && (
                    <div className="mt-10 p-6 bg-[var(--surface-elevated)] border border-[var(--glass-border)] rounded-[1.5rem] flex items-start gap-4">
                      <Info className="text-amber-500 shrink-0 mt-0.5" size={20} />
                      <p className="text-xs text-[var(--text-secondary)] font-bold leading-relaxed">You may cover the first 8 digits of your Aadhaar number (masked Aadhaar). We never need the full number.</p>
                    </div>
                  )}
                  <div className="mt-6 p-8 bg-amber-500/10 border border-amber-500/20 rounded-[2rem] flex items-start gap-6 shadow-sm">
                    <AlertCircle className="text-amber-500 shrink-0 mt-1" size={28} />
                    <p className="text-xs md:text-sm text-[var(--text-secondary)] leading-relaxed font-bold uppercase tracking-tight">
                      Important: You must bring the <strong className="text-amber-500">ORIGINAL HARDCOPIES</strong> of these documents for physical verification at the pickup hub.
                    </p>
                  </div>
                </div>
                {noticeBox}
                <div className="flex flex-col md:flex-row justify-between gap-6">
                  <button onClick={() => goTo(1)} className={backBtn}>PREVIOUS STEP</button>
                  <button onClick={next} disabled={!docsReady} className={primaryBtn}>
                    {docsReady ? <>CONTINUE <ChevronRight className="ml-3" size={24} /></> : 'UPLOAD ALL DOCUMENTS TO CONTINUE'}
                  </button>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-10 animate-in fade-in duration-500">
                <div className={cardCls}>
                  <h3 className={titleCls}>
                    <Shield className="mr-5 text-amber-500 shrink-0" size={36} /> Review &amp; Submit
                  </h3>

                  <div className="mb-10 p-6 md:p-8 rounded-[2rem] bg-[var(--surface-elevated)] border border-[var(--glass-border)] space-y-3">
                    <p className="text-lg md:text-xl font-black text-[var(--text-primary)] uppercase tracking-tight">{car.brand} {car.name}</p>
                    {quote && (
                      <p className="text-xs font-bold text-[var(--text-secondary)] uppercase tracking-widest flex items-start gap-2">
                        <MapPin size={14} className="text-amber-500 shrink-0" /> {cityName(quote.pickupCity)} · {dateTime(quote.pickupAt)} → {dateTime(quote.dropAt)}
                      </p>
                    )}
                    <p className="text-xs font-bold text-[var(--text-secondary)] uppercase tracking-widest flex items-start gap-2">
                      <User size={14} className="text-amber-500 shrink-0" /> {formData.name} · +91 {formData.phone}
                    </p>
                  </div>

                  <div className="p-8 bg-amber-500/10 rounded-[2rem] border border-amber-500/20 mb-12 flex items-start gap-6">
                    <Clock className="text-amber-500 shrink-0 mt-1" size={28} />
                    <div className="space-y-3">
                      <p className="text-base font-black text-[var(--text-primary)] uppercase tracking-tight">What happens next</p>
                      <ol className="text-xs text-[var(--text-secondary)] font-bold leading-relaxed space-y-1 list-decimal ml-4">
                        <li>We hold the car while our team checks your documents (usually within {config?.reviewWindowMinutes ?? 120} minutes).</li>
                        <li>Once approved, pay within {config?.paymentWindowMinutes ?? 120} minutes by UPI, card or net banking.</li>
                        <li>Your booking is confirmed. Nothing is charged until step 2.</li>
                      </ol>
                    </div>
                  </div>

                  <div className="space-y-4 mb-12">
                    {[
                      { key: 'correctInfo', label: 'The details and documents I provided are correct and belong to the driver.' },
                      { key: 'originalDocs', label: 'The driver will show the original driving licence at pickup.' },
                      { key: 'securityDeposit', label: `I understand the refundable deposit${quote ? ` of ${rupees(quote.breakdown.securityDepositPaise)}` : ''}. ${config?.depositPolicy ?? ''}` },
                      { key: 'termsAccepted', label: `I accept the rental terms and cancellation policy. ${config?.cancellationPolicy ?? ''}` },
                    ].map((item) => {
                      const on = agreements[item.key as keyof typeof agreements];
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          data-agree={item.key}
                          className="w-full flex items-start gap-5 cursor-pointer group select-none p-3 hover:bg-[var(--surface-elevated)] rounded-xl transition-colors text-left"
                          onClick={() => toggleAgreement(item.key as keyof typeof agreements)}
                        >
                          <span className={`w-8 h-8 rounded-xl border-2 flex items-center justify-center transition-all flex-shrink-0 ${on ? 'bg-amber-500 border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.5)]' : 'border-[var(--glass-border)] bg-[var(--surface-elevated)] group-hover:border-amber-500/50'}`}>
                            {on && <CheckCircle2 size={20} className="text-stone-900" />}
                          </span>
                          <span className="text-xs md:text-sm font-bold text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-colors leading-relaxed pt-1">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {[
                      { icon: <Eye size={24} />, title: 'Manual Review', desc: 'Documents checked by our team' },
                      { icon: <CreditCard size={24} />, title: 'Payment Lock', desc: 'Payment opens after approval' },
                    ].map((feature, i) => (
                      <div key={i} className="bg-[var(--surface-elevated)] border border-[var(--glass-border)] p-6 rounded-3xl flex items-center gap-5">
                        <div className="text-amber-500 p-3 bg-amber-500/10 rounded-2xl">{feature.icon}</div>
                        <div>
                          <p className="text-[10px] font-black text-[var(--text-primary)] uppercase tracking-widest leading-none mb-2">{feature.title}</p>
                          <p className="text-[9px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">{feature.desc}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                {noticeBox}
                <div className="flex flex-col md:flex-row justify-between items-center gap-8">
                  <button onClick={() => goTo(2)} disabled={sent} className={backBtn}>PREVIOUS STEP</button>
                  <button
                    onClick={handleFinalConfirm}
                    disabled={!allAgreed || !quote?.available || isSubmitting || sent}
                    className={`neon-btn w-full md:w-auto px-16 py-7 !rounded-2xl md:!rounded-full font-black text-sm flex items-center justify-center shadow-[0_20px_60px_rgba(0,0,0,0.4)] relative overflow-hidden ${sent ? '' : 'disabled:opacity-30'}`}
                  >
                    {sent ? (
                      <span className="flex items-center gap-3">
                        <CheckCircle2 size={22} /> REQUEST SENT
                      </span>
                    ) : isSubmitting ? (
                      <span className="flex items-center gap-3">
                        <Loader2 className="animate-spin" size={24} />
                        SENDING…
                      </span>
                    ) : (
                      <>SUBMIT BOOKING REQUEST <ChevronRight className="ml-3" size={24} /></>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          <aside className="lg:w-[450px] order-1 lg:order-2">
            <GoldBeam className="sticky top-24 md:top-40" strength={0.9}>
              <div className="glass-card rounded-[2rem] md:rounded-[3.5rem] overflow-hidden border border-[var(--glass-border)] shadow-3xl bg-[var(--glass-card-bg)]">
                <div className="p-8 md:p-10 border-b border-[var(--glass-border)]">
                  <h4 className="text-xs font-black text-amber-500 uppercase tracking-[0.4em] mb-8">Booking Summary</h4>
                  <div className="flex gap-6 items-center">
                    <div className="w-24 h-24 rounded-3xl overflow-hidden border border-[var(--glass-border)] flex-shrink-0 bg-[var(--surface-elevated)]">
                      {car.imageUrl && <img src={car.imageUrl} alt={car.name} className="w-full h-full object-cover" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-black text-amber-500 uppercase tracking-widest mb-1">{car.brand}</p>
                      <h5 className="font-black text-2xl text-[var(--text-primary)] tracking-tighter leading-none mb-3 uppercase">{car.name}</h5>
                      <p className="text-[10px] md:text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest">{car.category} • {cityName(cityCode)}</p>
                    </div>
                  </div>
                  {pickupAt && dropAt && (
                    <p className="mt-6 text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest leading-relaxed">
                      {dateTime(pickupAt)} → {dateTime(dropAt)}
                    </p>
                  )}
                </div>

                <div className="p-8 md:p-10">
                  <div className="mb-6 space-y-3">
                    {offers && offers.eligible.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-black text-amber-400 uppercase tracking-widest flex items-center gap-1.5">
                            <Sparkles size={13} /> Available offers ({offers.eligible.length})
                          </span>
                          {!offers.stackingAllowed && offers.eligible.length > 1 ? (
                            <span className="text-[10px] font-semibold text-[var(--text-secondary)]">Best 1 coupon per booking</span>
                          ) : null}
                        </div>
                        {offers.eligible.slice(0, 4).map((o) => {
                          const isApplied = appliedCoupon?.toUpperCase() === o.code.toUpperCase() && quote?.breakdown.coupon?.code.toUpperCase() === o.code.toUpperCase();
                          const discLabel = o.discountType === 'PERCENTAGE' ? `${o.discountValue}% off` : o.discountType === 'FIXED' ? `${rupees(o.discountValue)} off` : (o.addonBenefit ?? 'Free add-on');
                          return (
                            <div
                              key={o.id}
                              className={`rounded-2xl border p-3.5 transition-colors ${isApplied ? 'border-emerald-500/60 bg-emerald-500/10' : o.recommended ? 'border-amber-400/60 bg-amber-500/10' : 'border-[var(--input-border)] bg-[var(--input-bg)]'}`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="inline-flex items-center gap-1 text-xs font-black tracking-wider text-[var(--text-primary)]">
                                      <Tag size={12} className={isApplied ? 'text-emerald-400' : 'text-amber-400'} /> {o.code}
                                    </span>
                                    <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">{discLabel}</span>
                                    {o.recommended && !isApplied ? (
                                      <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-400 text-black">Best Deal</span>
                                    ) : null}
                                    {isApplied ? (
                                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-500 text-black">
                                        <CheckCircle2 size={11} /> Applied
                                      </span>
                                    ) : null}
                                  </div>
                                  <p className="text-xs font-semibold text-[var(--text-primary)] truncate">{o.name}</p>
                                  <p className="text-[10px] text-[var(--text-secondary)]">
                                    {o.estimatedSavingsPaise > 0 ? <b className="text-emerald-400">Save {rupees(o.estimatedSavingsPaise)}</b> : o.addonBenefit}
                                    {o.recommended && o.savingsVsNextBestPaise > 0 ? ` · ${rupees(o.savingsVsNextBestPaise)} more than next offer` : ''}
                                    {o.maxDiscountPaise ? ` · Up to ${rupees(o.maxDiscountPaise)}` : ''}
                                    {o.minBookingPaise > 0 ? ` · Min ${rupees(o.minBookingPaise)}` : ''}
                                  </p>
                                  <p className="text-[10px] text-[var(--text-secondary)]">
                                    {o.scopeLabel}
                                    {o.expiresAt ? ` · Valid till ${new Date(o.expiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
                                  </p>
                                </div>
                                {isApplied ? (
                                  <button
                                    type="button"
                                    onClick={() => { setAppliedCoupon(null); setCouponInput(''); setCouponError(null); }}
                                    className="shrink-0 px-3 py-2 rounded-xl border border-rose-500/40 text-rose-400 text-[10px] font-black uppercase tracking-wider hover:bg-rose-500/10"
                                  >
                                    Remove
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={quoting}
                                    onClick={() => { setCouponError(null); setCouponInput(o.code); setAppliedCoupon(o.code); }}
                                    className="shrink-0 px-3.5 py-2 rounded-xl bg-amber-400 text-black text-[10px] font-black uppercase tracking-wider hover:bg-amber-300 disabled:opacity-40"
                                  >
                                    Apply
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {offers && offers.ineligible.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setShowOtherOffers((v) => !v)}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider hover:text-[var(--text-primary)]"
                        >
                          <ChevronDown size={13} className={`transition-transform ${showOtherOffers ? 'rotate-180' : ''}`} />
                          {offers.ineligible.length} other {offers.ineligible.length === 1 ? 'offer' : 'offers'} not eligible for this trip
                        </button>
                        {showOtherOffers && (
                          <div className="mt-2 space-y-1.5">
                            {offers.ineligible.map((o) => (
                              <div key={o.id} className="rounded-xl border border-[var(--input-border)]/70 p-2.5 opacity-75">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-black tracking-wider text-[var(--text-primary)]">{o.code}</span>
                                  <span className="text-[10px] font-semibold text-[var(--text-secondary)]">
                                    {o.discountType === 'PERCENTAGE' ? `${o.discountValue}% off` : o.discountType === 'FIXED' ? `${rupees(o.discountValue)} off` : o.addonBenefit}
                                  </span>
                                </div>
                                <p className="text-[10px] text-amber-400/90 mt-0.5">{o.ineligibleReason}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <label className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest block pt-1">Have a coupon code?</label>
                    <div className="flex gap-2">
                      <input
                        className="flex-1 bg-[var(--input-bg)] border border-[var(--input-border)] rounded-2xl px-4 py-3 text-sm font-black uppercase tracking-wider text-[var(--text-primary)] outline-none focus:border-amber-500"
                        placeholder="PARADISE10"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        maxLength={24}
                      />
                      {appliedCoupon ? (
                        <button
                          type="button"
                          onClick={() => { setAppliedCoupon(null); setCouponInput(''); setCouponError(null); }}
                          className="px-4 py-3 rounded-2xl border border-rose-500/40 text-rose-500 text-xs font-black uppercase tracking-wider"
                        >
                          Remove
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!couponInput.trim() || quoting}
                          onClick={() => { setCouponError(null); setAppliedCoupon(couponInput.trim().toUpperCase()); }}
                          className="px-5 py-3 rounded-2xl bg-amber-500 text-black text-xs font-black uppercase tracking-wider disabled:opacity-40"
                        >
                          Apply
                        </button>
                      )}
                    </div>
                    {couponError ? (
                      <p className="text-[11px] font-bold text-rose-500">{couponError} Pick another eligible offer above if available.</p>
                    ) : null}
                    {quote?.breakdown.coupon ? (
                      <p className="text-[11px] font-bold text-emerald-500 flex items-center gap-1.5">
                        <CheckCircle2 size={14} /> Applied {quote.breakdown.coupon.code} — saved {rupees(quote.breakdown.coupon.discountPaise)} (deposit excluded)
                      </p>
                    ) : null}
                  </div>
                  {quote ? (
                    <>
                      {!quote.available && (
                        <p className="mb-6 flex items-center gap-2 text-[11px] font-black text-rose-500 uppercase tracking-widest">
                          <XCircle size={16} /> Not available for these times
                        </p>
                      )}
                      <div className={quoting ? 'opacity-50 transition-opacity' : 'transition-opacity'}>
                        <PriceLines b={quote.breakdown} />
                      </div>
                    </>
                  ) : quoting ? (
                    <div className="flex items-center gap-3 text-[11px] font-black text-[var(--text-secondary)] uppercase tracking-widest">
                      <Loader2 className="animate-spin" size={18} /> Getting your price…
                    </div>
                  ) : (
                    <p className="text-[11px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{quoteError ?? 'Choose your city and times to see the price.'}</p>
                  )}
                </div>
              </div>
            </GoldBeam>
          </aside>
        </div>
      </div>
    </div>
  );
};

export default Booking;
