
import { GoldBeam } from '../shared/GoldBeam';
import React, { useState } from 'react';
import { 
  Shield, CreditCard, Upload, CheckCircle2, 
  ChevronRight, AlertCircle, FileText, User, ArrowLeft,
  MapPin, Phone, Mail, Home, Loader2, Info, Eye
} from 'lucide-react';
import { Car as CarType, User as UserInterface, City } from '../types';

interface BookingProps {
  car: CarType;
  user: UserInterface;
  pickupCity: City;
  onConfirm: (bookingDetails: any) => void;
  onCancel: () => void;
}

const Booking: React.FC<BookingProps> = ({ car, user, pickupCity, onConfirm, onCancel }) => {
  const [step, setStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    name: user.name || '',
    phone: user.phone || '',
    email: user.email || '',
    address: user.address || '',
    emergencyContact: '',
  });

  const [files, setFiles] = useState<{
    dlFront?: string;
    dlBack?: string;
    aadhaarFront?: string;
    aadhaarBack?: string;
  }>({});

  const [agreements, setAgreements] = useState({
    correctInfo: false,
    originalDocs: false,
    securityDeposit: false,
    termsAccepted: false
  });

  const handleFileUpload = (type: keyof typeof files, e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.size > 5 * 1024 * 1024) {
        alert("File size exceeds 5MB limit.");
        return;
      }
      
      const reader = new FileReader();
      reader.onload = (event) => {
        setFiles(prev => ({ ...prev, [type]: event.target?.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  const gst = car.pricePerDay * 0.18;
  const securityDeposit = car.securityDeposit;
  const total = car.pricePerDay + gst + securityDeposit;

  const isStep1Valid = formData.name && formData.phone.length === 10 && formData.email && formData.address && formData.emergencyContact;
  const isStep2Valid = files.dlFront && files.dlBack && files.aadhaarFront && files.aadhaarBack;
  const isStep3Valid = agreements.correctInfo && agreements.originalDocs && agreements.securityDeposit && agreements.termsAccepted;

  const handleFinalConfirm = async () => {
    if (!isStep3Valid || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onConfirm({ formData, files, total });
    } catch (err) {
      console.error("Booking submission error:", err);
      setIsSubmitting(false);
    }
  };

  const toggleAgreement = (key: keyof typeof agreements) => {
    setAgreements(prev => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="min-h-screen bg-transparent pt-32 md:pt-40 pb-32 px-4 md:px-6">
      <div className="max-w-7xl mx-auto">
        <button 
          onClick={onCancel}
          className="flex items-center text-[var(--text-secondary)] font-bold hover:text-amber-400 transition-colors mb-8 md:mb-12 ml-2 p-2 rounded-lg hover:bg-[var(--surface-elevated)]"
        >
          <ArrowLeft className="mr-3" size={24} /> <span className="text-sm uppercase tracking-widest font-black">Back to Unit</span>
        </button>

        <div className="flex justify-between items-center mb-12 md:mb-16 max-w-4xl mx-auto glass-card p-5 md:p-8 rounded-[1.5rem] md:rounded-full border border-[var(--glass-border)] overflow-hidden bg-[var(--surface-elevated)]">
          {[
            { n: 1, label: 'Identity' },
            { n: 2, label: 'Archives' },
            { n: 3, label: 'Authorize' }
          ].map((s) => (
            <div key={s.n} className="flex items-center">
              <div className={`w-10 h-10 md:w-12 md:h-12 rounded-full flex items-center justify-center font-bold border-2 transition-all ${step >= s.n ? 'bg-amber-500 text-stone-900 border-amber-400 shadow-[0_0_15px_rgba(245,158,11,0.3)]' : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--glass-border)]'}`}>
                {step > s.n ? <CheckCircle2 size={24} /> : <span className="text-sm md:text-base">{s.n}</span>}
              </div>
              <span className={`ml-3 md:ml-4 font-black text-[10px] md:text-xs uppercase tracking-widest ${step >= s.n ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>{s.label}</span>
              {s.n < 3 && <div className={`w-8 md:w-24 h-0.5 mx-2 md:mx-4 ${step > s.n ? 'bg-amber-500' : 'bg-[var(--text-secondary)]/20'}`}></div>}
            </div>
          ))}
        </div>

        <div className="flex flex-col lg:flex-row gap-10 md:gap-14">
          <div className="flex-1 order-2 lg:order-1">
            {step === 1 && (
              <div className="space-y-10 animate-in fade-in duration-500">
                <div className="glass-card p-8 md:p-14 rounded-[2.5rem] md:rounded-[3.5rem] border border-[var(--glass-border)] shadow-3xl bg-[var(--glass-card-bg)]">
                  <h3 className="text-2xl md:text-4xl font-[900] mb-10 md:mb-12 text-[var(--text-primary)] uppercase tracking-tight flex items-center">
                    <User className="mr-5 text-amber-500" size={36} /> Operator Profile
                  </h3>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-10">
                    <div className="space-y-3">
                      <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">Full Legal Name</label>
                      <input 
                        type="text" 
                        value={formData.name}
                        onChange={e => setFormData({...formData, name: e.target.value})}
                        className="w-full bg-[var(--input-bg)] border-2 border-[var(--input-border)] rounded-3xl p-5 md:p-6 text-[var(--text-primary)] outline-none focus:border-amber-500 transition-all text-base font-bold shadow-sm"
                        placeholder="e.g. John Doe"
                      />
                    </div>
                    <div className="space-y-3">
                      <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">Mobile Hub</label>
                      <input 
                        type="tel" 
                        maxLength={10}
                        value={formData.phone}
                        onChange={e => setFormData({...formData, phone: e.target.value.replace(/\D/g, '')})}
                        className="w-full bg-[var(--input-bg)] border-2 border-[var(--input-border)] rounded-3xl p-5 md:p-6 text-[var(--text-primary)] outline-none focus:border-amber-500 transition-all text-base font-bold shadow-sm"
                        placeholder="10 Digit Number"
                      />
                    </div>
                    <div className="space-y-3">
                      <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">System Email</label>
                      <input 
                        type="email" 
                        value={formData.email}
                        onChange={e => setFormData({...formData, email: e.target.value})}
                        className="w-full bg-[var(--input-bg)] border-2 border-[var(--input-border)] rounded-3xl p-5 md:p-6 text-[var(--text-primary)] outline-none focus:border-amber-500 transition-all text-base font-bold shadow-sm"
                        placeholder="your@email.com"
                      />
                    </div>
                    <div className="space-y-3">
                      <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">Emergency Line</label>
                      <input 
                        type="tel" 
                        maxLength={10}
                        value={formData.emergencyContact}
                        onChange={e => setFormData({...formData, emergencyContact: e.target.value.replace(/\D/g, '')})}
                        className="w-full bg-[var(--input-bg)] border-2 border-[var(--input-border)] rounded-3xl p-5 md:p-6 text-[var(--text-primary)] outline-none focus:border-amber-500 transition-all text-base font-bold shadow-sm"
                        placeholder="Alternate Contact"
                      />
                    </div>
                    <div className="md:col-span-2 space-y-3">
                      <label className="text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest ml-4">Residential Vector (Full Address)</label>
                      <textarea 
                        rows={4}
                        value={formData.address}
                        onChange={e => setFormData({...formData, address: e.target.value})}
                        className="w-full bg-[var(--input-bg)] border-2 border-[var(--input-border)] rounded-3xl p-5 md:p-6 text-[var(--text-primary)] outline-none focus:border-amber-500 transition-all resize-none text-base font-bold shadow-sm"
                        placeholder="Enter your complete permanent address here..."
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button 
                    onClick={() => setStep(2)}
                    disabled={!isStep1Valid}
                    className="neon-btn w-full md:w-auto px-16 py-7 !rounded-2xl md:!rounded-full font-black text-sm flex items-center justify-center shadow-2xl disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    NEXT PROTOCOL <ChevronRight className="ml-3" size={24} />
                  </button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-10 animate-in fade-in duration-500">
                <div className="glass-card p-8 md:p-14 rounded-[2.5rem] md:rounded-[3.5rem] border border-[var(--glass-border)] shadow-3xl bg-[var(--glass-card-bg)]">
                  <h3 className="text-2xl md:text-4xl font-[900] mb-10 md:mb-12 text-[var(--text-primary)] uppercase tracking-tight flex items-center">
                    <FileText className="mr-5 text-amber-500" size={36} /> Identity Archives
                  </h3>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-12">
                    <div className="space-y-6">
                      <h4 className="text-xs font-black text-amber-500 uppercase tracking-[0.4em] flex items-center gap-2">Driving License <Info size={14}/></h4>
                      <div className="grid grid-cols-2 gap-5">
                        {[
                          { key: 'dlFront', label: 'FRONT SIDE' },
                          { key: 'dlBack', label: 'BACK SIDE' }
                        ].map(doc => (
                          <div key={doc.key} className="space-y-3">
                            <label className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest block ml-2">{doc.label}</label>
                            <div className="aspect-[4/3] bg-[var(--input-bg)] border-2 border-dashed border-[var(--input-border)] rounded-3xl relative overflow-hidden group hover:border-amber-500/50 transition-all cursor-pointer shadow-inner">
                              {files[doc.key as keyof typeof files] ? (
                                <img src={files[doc.key as keyof typeof files]} className="w-full h-full object-cover" />
                              ) : (
                                <div className="absolute inset-0 flex flex-col items-center justify-center">
                                  <Upload className="text-[var(--text-tertiary)] mb-2 group-hover:text-amber-500 transition-colors" size={28} />
                                  <span className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest">TAP TO UPLOAD</span>
                                </div>
                              )}
                              <input 
                                type="file" 
                                accept="image/*"
                                onChange={e => handleFileUpload(doc.key as any, e)}
                                className="absolute inset-0 opacity-0 cursor-pointer"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-6">
                      <h4 className="text-xs font-black text-amber-500 uppercase tracking-[0.4em] flex items-center gap-2">Aadhaar Card <Info size={14}/></h4>
                      <div className="grid grid-cols-2 gap-5">
                        {[
                          { key: 'aadhaarFront', label: 'FRONT SIDE' },
                          { key: 'aadhaarBack', label: 'BACK SIDE' }
                        ].map(doc => (
                          <div key={doc.key} className="space-y-3">
                            <label className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest block ml-2">{doc.label}</label>
                            <div className="aspect-[4/3] bg-[var(--input-bg)] border-2 border-dashed border-[var(--input-border)] rounded-3xl relative overflow-hidden group hover:border-amber-500/50 transition-all cursor-pointer shadow-inner">
                              {files[doc.key as keyof typeof files] ? (
                                <img src={files[doc.key as keyof typeof files]} className="w-full h-full object-cover" />
                              ) : (
                                <div className="absolute inset-0 flex flex-col items-center justify-center">
                                  <Upload className="text-[var(--text-tertiary)] mb-2 group-hover:text-amber-500 transition-colors" size={28} />
                                  <span className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest">TAP TO UPLOAD</span>
                                </div>
                              )}
                              <input 
                                type="file" 
                                accept="image/*"
                                onChange={e => handleFileUpload(doc.key as any, e)}
                                className="absolute inset-0 opacity-0 cursor-pointer"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="mt-12 p-8 bg-amber-500/10 border border-amber-500/20 rounded-[2rem] flex items-start gap-6 shadow-sm">
                    <AlertCircle className="text-amber-500 shrink-0 mt-1" size={28} />
                    <p className="text-xs md:text-sm text-[var(--text-secondary)] leading-relaxed font-bold uppercase tracking-tight">
                      Important: You must bring the <strong className="text-amber-500">ORIGINAL HARDCOPIES</strong> of these documents for physical verification at the pickup hub.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col md:flex-row justify-between gap-6">
                  <button onClick={() => setStep(1)} className="font-black text-xs uppercase tracking-[0.3em] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all text-center px-10 py-4 hover:bg-[var(--surface-elevated)] rounded-2xl">PREVIOUS STEP</button>
                  <button 
                    onClick={() => setStep(3)}
                    disabled={!isStep2Valid}
                    className="neon-btn w-full md:w-auto px-16 py-7 !rounded-2xl md:!rounded-full font-black text-sm flex items-center justify-center shadow-2xl disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    VETTING REQUEST <ChevronRight className="ml-3" size={24} />
                  </button>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-10 animate-in fade-in duration-500">
                <div className="glass-card p-8 md:p-14 rounded-[2.5rem] md:rounded-[3.5rem] border border-[var(--glass-border)] shadow-3xl bg-[var(--glass-card-bg)]">
                  <h3 className="text-2xl md:text-4xl font-[900] mb-10 md:mb-12 text-[var(--text-primary)] uppercase tracking-tight flex items-center">
                    <Shield className="mr-5 text-amber-500" size={36} /> Deployment Vetting
                  </h3>
                  
                  <div className="p-8 bg-amber-500/10 rounded-[2rem] border border-amber-500/20 mb-12 flex items-start gap-6">
                    <Info className="text-amber-500 shrink-0 mt-1" size={28} />
                    <div className="space-y-3">
                       <p className="text-base font-black text-[var(--text-primary)] uppercase tracking-tight">Vetting Protocol Active</p>
                       <p className="text-xs text-[var(--text-secondary)] font-bold leading-relaxed uppercase tracking-widest">
                          Paradise requires manual document approval before authorizing payment. Once submitted, Command will review your archives within 30-60 minutes.
                       </p>
                    </div>
                  </div>

                  <div className="space-y-6 mb-12">
                    {[
                      { key: 'correctInfo', label: 'All identity data provided is correct' },
                      { key: 'originalDocs', label: 'I possess the original hardcopies for hub check' },
                      { key: 'securityDeposit', label: `Agree to refundable ₹${securityDeposit} deposit` },
                      { key: 'termsAccepted', label: 'Accept Paradise Operational Terms' }
                    ].map(item => (
                      <label 
                        key={item.key} 
                        className="flex items-center gap-5 cursor-pointer group select-none p-3 hover:bg-[var(--surface-elevated)] rounded-xl transition-colors"
                        onClick={() => toggleAgreement(item.key as any)}
                      >
                        <div 
                          className={`w-8 h-8 rounded-xl border-2 flex items-center justify-center transition-all flex-shrink-0 ${agreements[item.key as keyof typeof agreements] ? 'bg-amber-500 border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.5)]' : 'border-[var(--glass-border)] bg-[var(--surface-elevated)] group-hover:border-amber-500/50'}`}
                        >
                          {agreements[item.key as keyof typeof agreements] && <CheckCircle2 size={20} className="text-stone-900" />}
                        </div>
                        <span className="text-xs md:text-sm font-black text-[var(--text-secondary)] uppercase tracking-widest group-hover:text-[var(--text-primary)] transition-colors leading-relaxed">
                          {item.label}
                        </span>
                      </label>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {[
                      { icon: <Eye size={24} />, title: 'Manual Review', desc: 'IDENTITY_VETTING' },
                      { icon: <CreditCard size={24} />, title: 'Payment Lock', desc: 'UNLOCKS_POST_APPROVAL' }
                    ].map((feature, i) => (
                      <div key={i} className="bg-[var(--surface-elevated)] border border-[var(--glass-border)] p-6 rounded-3xl flex items-center gap-5">
                        <div className="text-amber-500 p-3 bg-amber-500/10 rounded-2xl">{feature.icon}</div>
                        <div>
                          <p className="text-[10px] font-black text-[var(--text-primary)] uppercase tracking-widest leading-none mb-2">{feature.title}</p>
                          <p className="text-[8px] font-black text-[var(--text-tertiary)] uppercase tracking-widest">{feature.desc}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col md:flex-row justify-between items-center gap-8">
                  <button onClick={() => setStep(2)} className="font-black text-xs uppercase tracking-[0.3em] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all px-10 py-4 hover:bg-[var(--surface-elevated)] rounded-2xl">PREVIOUS STEP</button>
                  <button 
                    onClick={handleFinalConfirm}
                    disabled={!isStep3Valid || isSubmitting}
                    className="neon-btn w-full md:w-auto px-16 py-7 !rounded-2xl md:!rounded-full font-black text-sm flex items-center justify-center shadow-[0_20px_60px_rgba(0,0,0,0.4)] disabled:opacity-30 relative overflow-hidden"
                  >
                    {isSubmitting ? (
                      <div className="flex items-center gap-3">
                        <Loader2 className="animate-spin" size={24} />
                        TRANSMITTING...
                      </div>
                    ) : (
                      <>REQUEST APPROVAL <ChevronRight className="ml-3" size={24} /></>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          <aside className="lg:w-[450px] order-1 lg:order-2">
            <GoldBeam className="sticky top-24 md:top-40" strength={0.9}>
            <div className="glass-card rounded-[2.5rem] md:rounded-[3.5rem] overflow-hidden border border-[var(--glass-border)] shadow-3xl bg-[var(--glass-card-bg)]">
              <div className="p-10 border-b border-[var(--glass-border)]">
                <h4 className="text-xs font-black text-amber-500 uppercase tracking-[0.4em] mb-8">Mission Summary</h4>
                <div className="flex gap-6 items-center">
                  <div className="w-24 h-24 rounded-3xl overflow-hidden border border-[var(--glass-border)] flex-shrink-0 bg-[var(--surface-elevated)]">
                    <img src={car.image} alt={car.name} className="w-full h-full object-cover" />
                  </div>
                  <div>
                    <h5 className="font-black text-2xl text-[var(--text-primary)] tracking-tighter leading-none mb-3 uppercase">{car.name}</h5>
                    <p className="text-[10px] md:text-xs font-black text-[var(--text-secondary)] uppercase tracking-widest">{car.type} • {pickupCity}</p>
                  </div>
                </div>
              </div>

              <div className="p-10 space-y-6">
                <div className="flex justify-between text-xs md:text-sm font-black uppercase tracking-widest items-center">
                  <span className="text-[var(--text-secondary)]">Base Unit Rate</span>
                  <span className="text-[var(--text-primary)] text-base">₹{car.pricePerDay}</span>
                </div>
                <div className="flex justify-between text-xs md:text-sm font-black uppercase tracking-widest items-center">
                  <span className="text-[var(--text-secondary)]">Service Tax (18%)</span>
                  <span className="text-[var(--text-primary)] text-base">₹{gst.toFixed(0)}</span>
                </div>
                <div className="flex justify-between text-xs md:text-sm font-black uppercase tracking-widest p-6 bg-amber-500/10 rounded-2xl border border-amber-500/20 items-center">
                  <span className="text-amber-500">Security Deposit</span>
                  <span className="text-amber-500 font-bold text-base">₹{securityDeposit}</span>
                </div>
                
                <div className="pt-8 border-t border-[var(--glass-border)] flex justify-between items-end">
                  <span className="font-black text-[var(--text-primary)] text-xs uppercase tracking-widest mb-1">TOTAL ESTIMATE</span>
                  <span className="text-4xl font-black text-[var(--text-primary)] tracking-tighter">₹{total.toFixed(0)}</span>
                </div>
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
