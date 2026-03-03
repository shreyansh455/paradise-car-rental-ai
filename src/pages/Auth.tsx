
import React, { useState, useEffect, useRef } from 'react';
import { 
  Mail, Lock, ArrowRight, Car, User, Smartphone, 
  ShieldCheck, RefreshCw, Key, ShieldAlert, Fingerprint, 
  ChevronLeft, CheckCircle2, Zap, Globe, Shield,
  Cpu, Activity, Database, Wifi, Monitor, LockKeyhole,
  MapPin, Home as HomeIcon, Send, Sparkles
} from 'lucide-react';
import { api } from '../services/api';
import { City, User as UserType } from '../types';

interface AuthProps {
  onLogin: (user: UserType) => void;
  onNavigate: (page: string) => void;
}

const Auth: React.FC<AuthProps> = ({ onLogin, onNavigate }) => {
  const [isLogin, setIsLogin] = useState(true);
  const [authMode, setAuthMode] = useState<'email' | 'phone'>('email');
  const [loginMethod, setLoginMethod] = useState<'password' | 'otp'>('password');
  const [step, setStep] = useState<'identify' | 'verify'>('identify');
  
  // Form States
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState<City>('BHILAI');
  const [address, setAddress] = useState('');
  
  const [otp, setOtp] = useState(['', '', '', '']);
  const [generatedOtp, setGeneratedOtp] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [timer, setTimer] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notification, setNotification] = useState<string | null>(null);

  const otpRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null)
  ];

  useEffect(() => {
    let interval: any;
    if (timer > 0) {
      interval = setInterval(() => setTimer((t) => t - 1), 1000);
    }
    return () => clearInterval(interval);
  }, [timer]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotification(null);
    setLoading(true);

    try {
      if (isLogin) {
        if (loginMethod === 'otp') {
          // Simulate OTP Generation
          await new Promise(resolve => setTimeout(resolve, 1500));
          
          const mockCode = Math.floor(1000 + Math.random() * 9000).toString();
          setGeneratedOtp(mockCode);
          
          setStep('verify');
          setTimer(60);
          setLoading(false);
          setNotification(`DEMO MODE: Your Verification Code is ${mockCode}`);
          
          setTimeout(() => otpRefs[0].current?.focus(), 100);
          return;
        } else {
          const identifier = authMode === 'email' ? email : phone;
          const user = await api.login(identifier, password);
          setSuccess(true);
          setLoading(false);
          setTimeout(() => onLogin(user), 600);
        }
      } else {
        const user = await api.register({
          name,
          email,
          phone,
          password,
          address,
          city
        });
        setSuccess(true);
        setLoading(false);
        setTimeout(() => onLogin(user), 600);
      }
    } catch (err: any) {
      setError(err.message || 'System authorization failure.');
      setLoading(false);
      setSuccess(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    const enteredOtp = otp.join('');
    if (enteredOtp.length !== 4) return;

    setLoading(true);
    setError(null);

    try {
      // Verify against generated OTP (or '1234' as universal backdoor for demo)
      if (enteredOtp !== generatedOtp && enteredOtp !== '1234') {
        throw new Error("Invalid Code provided.");
      }

      await new Promise(resolve => setTimeout(resolve, 1000));
      
      const identifier = authMode === 'email' ? email : phone;
      
      // Attempt login or auto-register if user doesn't exist
      const user = await api.loginOrRegisterOTP(identifier);
      
      setSuccess(true);
      setLoading(false);
      setTimeout(() => onLogin(user), 600);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Verification Failed');
      setLoading(false);
      setSuccess(false);
    }
  };

  const handleOtpChange = (index: number, value: string) => {
    if (isNaN(Number(value))) return;
    const newOtp = [...otp];
    newOtp[index] = value.slice(-1);
    setOtp(newOtp);

    if (value && index < 3) {
      otpRefs[index + 1].current?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      otpRefs[index - 1].current?.focus();
    }
  };

  const handleResendOtp = () => {
    const mockCode = Math.floor(1000 + Math.random() * 9000).toString();
    setGeneratedOtp(mockCode);
    setTimer(60);
    setNotification(`DEMO MODE: New Code is ${mockCode}`);
  };

  return (
    <div className="min-h-screen bg-[var(--bg-deep)] flex items-center justify-center p-6 relative overflow-hidden">
      {/* Background elements */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 left-1/4 w-[600px] h-[600px] bg-amber-500/10 rounded-full blur-[180px] animate-pulse"></div>
        <div className="absolute bottom-1/4 right-1/4 w-[500px] h-[500px] bg-violet-500/10 rounded-full blur-[150px] animate-pulse" style={{ animationDelay: '3s' }}></div>
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full h-full tactical-grid opacity-20"></div>
      </div>

      <button 
        onClick={() => onNavigate('home')}
        className="fixed top-6 left-4 md:top-10 md:left-10 z-[60] flex items-center gap-2 md:gap-3 bg-[var(--surface-elevated)] backdrop-blur-xl hover:bg-[var(--surface-hover)] border border-[var(--glass-border)] px-4 md:px-6 py-2.5 md:py-3.5 rounded-xl md:rounded-2xl text-[8px] md:text-[10px] font-black text-[var(--text-primary)] uppercase tracking-[0.3em] md:tracking-[0.4em] transition-all group shadow-2xl active:scale-95"
      >
        <HomeIcon size={14} className="text-amber-500 group-hover:scale-110 transition-transform md:w-[18px] md:h-[18px]" />
        <span>Return Home</span>
      </button>

      <div className="relative z-10 w-full max-w-lg lg:max-w-3xl flex flex-col items-center">
        <div className="w-full flex justify-between items-end mb-8 px-4">
           <div className="flex flex-col items-start gap-2">
              <div className="flex items-center gap-2 text-[8px] font-black text-amber-500/60 tracking-[0.4em] uppercase">
                 <Monitor size={12} /> Console_Session: Active
              </div>
              <div className="flex items-center gap-3">
                 <div className="bg-[var(--surface-elevated)] w-10 h-10 md:w-12 md:h-12 rounded-xl flex items-center justify-center border border-[var(--glass-border)] shadow-2xl">
                    <Car size={20} className="text-amber-500" />
                 </div>
                 <div className="flex flex-col">
                    <h2 className="text-lg md:text-xl font-[900] text-[var(--text-primary)] tracking-tighter md:tracking-[0.4em] uppercase leading-none">PARADISE</h2>
                    <p className="text-[7px] font-black text-amber-500/50 uppercase tracking-[0.5em] mt-2 text-glow-amber">Core Auth Node</p>
                 </div>
              </div>
           </div>
        </div>

        <div className="glass-slab !rounded-[3rem] md:!rounded-[4rem] border border-[var(--glass-border)] shadow-[0_50px_100px_-20px_rgba(0,0,0,0.8)] relative overflow-hidden w-full bg-[var(--glass-card-bg)]">
          <div className="h-1.5 w-full bg-black/40 flex overflow-hidden border-b border-[var(--glass-border)]">
             <div className="w-1/3 bg-amber-500/40 animate-[progress_10s_ease-in-out_infinite]"></div>
             <div className="w-1/4 bg-violet-500/40 animate-[progress_15s_ease-in-out_infinite_reverse]"></div>
             <div className="w-1/2 bg-cyan-500/40 animate-[progress_12s_ease-in-out_infinite_2s]"></div>
          </div>

          <div className="p-8 md:p-14 lg:p-16 relative z-10">
            <div className="absolute inset-0 bg-gradient-to-b from-white/[0.02] to-transparent h-2 animate-[scan_4s_linear_infinite] pointer-events-none opacity-50"></div>

            <div className="relative z-10">
              {step === 'verify' && (
                <button 
                  onClick={() => {
                    setStep('identify');
                    setNotification(null);
                    setError(null);
                  }}
                  className="flex items-center text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-[0.4em] mb-10 hover:text-[var(--text-primary)] transition-colors group"
                >
                  <ChevronLeft size={16} className="mr-2 group-hover:-translate-x-1 transition-transform" /> REVERT TO TERMINAL
                </button>
              )}

              <div className="mb-12 flex flex-col md:flex-row md:items-end justify-between gap-6">
                <div>
                  <div className="flex items-center gap-4 mb-4">
                    {step === 'identify' ? <Fingerprint className="text-amber-500" size={20} /> : <ShieldCheck className="text-cyan-500" size={20} />}
                    <span className={`text-[10px] font-black uppercase tracking-[0.5em] ${step === 'identify' ? 'text-amber-500' : 'text-cyan-500'}`}>
                      {step === 'identify' ? 'Access Protocol' : 'Identity Handshake'}
                    </span>
                  </div>
                  <h2 className="text-3xl md:text-6xl font-[900] text-[var(--text-primary)] uppercase tracking-tighter leading-none">
                    {step === 'identify' ? (isLogin ? 'Sign In' : 'Register') : 'Verify OTP'}
                  </h2>
                </div>
              </div>

              {notification && (
                <div className="mb-10 p-6 bg-emerald-500/10 border border-emerald-500/20 rounded-[2rem] flex items-center gap-4 text-emerald-400 text-xs font-black uppercase tracking-tight animate-in zoom-in-95 shadow-[0_0_30px_rgba(16,185,129,0.1)]">
                  <Sparkles size={20} className="shrink-0 animate-pulse" />
                  {notification}
                </div>
              )}

              {error && (
                <div className="mb-10 p-6 bg-rose-500/10 border border-rose-500/20 rounded-[2rem] flex items-center gap-4 text-rose-400 text-xs font-black uppercase tracking-tight animate-in zoom-in-95">
                  <ShieldAlert size={20} className="shrink-0" />
                  {error}
                </div>
              )}

              {step === 'identify' ? (
                <form onSubmit={handleSubmit} className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-700">
                  <div className="space-y-6">
                    <div className="flex p-2 bg-[var(--input-bg)] rounded-[2.5rem] border border-[var(--glass-border)] shadow-inner mb-6">
                      <button 
                        type="button"
                        onClick={() => setAuthMode('email')}
                        className={`flex-1 flex items-center justify-center gap-3 py-4 rounded-[1.8rem] text-[10px] font-black uppercase tracking-widest transition-all ${authMode === 'email' ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xl scale-[1.02]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
                      >
                        <Mail size={16} /> Email
                      </button>
                      <button 
                        type="button"
                        onClick={() => setAuthMode('phone')}
                        className={`flex-1 flex items-center justify-center gap-3 py-4 rounded-[1.8rem] text-[10px] font-black uppercase tracking-widest transition-all ${authMode === 'phone' ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xl scale-[1.02]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
                      >
                        <Smartphone size={16} /> Phone
                      </button>
                    </div>

                    {isLogin && (
                      <div className="flex justify-center mb-4">
                        <button
                          type="button"
                          onClick={() => setLoginMethod(loginMethod === 'password' ? 'otp' : 'password')}
                          className="flex items-center gap-2 text-[9px] font-black text-amber-500 uppercase tracking-widest hover:text-[var(--text-primary)] transition-colors border-b border-dashed border-amber-500/50 pb-0.5"
                        >
                          {loginMethod === 'password' ? (
                            <>SWITCH TO ONE-TIME CODE <Zap size={12} /></>
                          ) : (
                            <>SWITCH TO PASSWORD <LockKeyhole size={12} /></>
                          )}
                        </button>
                      </div>
                    )}

                    {!isLogin && (
                      <div className="space-y-3">
                        <label className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-6">Authorized Name</label>
                        <div className="relative group">
                          <User className="absolute left-7 top-1/2 -translate-y-1/2 text-zinc-600 group-focus-within:text-amber-500 transition-colors" size={20} />
                          <input 
                            type="text" 
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="OPERATOR NAME" 
                            className="w-full pl-16 pr-8 py-6 rounded-[2rem] md:rounded-[2.5rem] outline-none bg-[var(--input-bg)] border border-[var(--glass-border)] focus:border-amber-500/40 text-[var(--text-primary)] font-bold text-base tracking-wider transition-all placeholder:text-[var(--text-tertiary)] focus:shadow-[0_0_40px_rgba(245,158,11,0.05)]"
                            required
                          />
                        </div>
                      </div>
                    )}

                    <div className="space-y-3">
                      <label className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-6">
                        {authMode === 'email' ? 'System Email' : 'Signal Line'}
                      </label>
                      <div className="relative group">
                        {authMode === 'email' ? (
                          <>
                            <Mail className="absolute left-7 top-1/2 -translate-y-1/2 text-zinc-600 group-focus-within:text-amber-500 transition-colors" size={20} />
                            <input 
                              type="email" 
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="OPERATOR@PARADISE.COM" 
                              className="w-full pl-16 pr-8 py-6 rounded-[2rem] md:rounded-[2.5rem] outline-none bg-[var(--input-bg)] border border-[var(--glass-border)] focus:border-amber-500/40 text-[var(--text-primary)] font-bold text-base tracking-wider transition-all placeholder:text-[var(--text-tertiary)]"
                              required
                            />
                          </>
                        ) : (
                          <>
                            <Smartphone className="absolute left-7 top-1/2 -translate-y-1/2 text-zinc-600 group-focus-within:text-amber-500 transition-colors" size={20} />
                            <input 
                              type="tel" 
                              value={phone}
                              onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                              placeholder="99999 99999" 
                              className="w-full pl-16 pr-8 py-6 rounded-[2rem] md:rounded-[2.5rem] outline-none bg-[var(--input-bg)] border border-[var(--glass-border)] focus:border-amber-500/40 text-[var(--text-primary)] font-bold text-base tracking-wider transition-all placeholder:text-[var(--text-tertiary)]"
                              required
                            />
                          </>
                        )}
                      </div>
                    </div>

                    {(loginMethod === 'password' || !isLogin) && (
                      <div className="space-y-3 animate-in fade-in slide-in-from-top-2">
                        <label className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest ml-6">Access Passphrase</label>
                        <div className="relative group">
                          <Lock className="absolute left-7 top-1/2 -translate-y-1/2 text-zinc-600 group-focus-within:text-amber-500 transition-colors" size={20} />
                          <input 
                            type="password" 
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••" 
                            className="w-full pl-16 pr-8 py-6 rounded-[2rem] md:rounded-[2.5rem] outline-none bg-[var(--input-bg)] border border-[var(--glass-border)] focus:border-amber-500/40 text-[var(--text-primary)] font-bold text-base tracking-wider transition-all placeholder:text-[var(--text-tertiary)]"
                            required
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-6">
                    <button 
                      type="submit"
                      disabled={loading || success}
                      className={`w-full py-6 md:py-8 rounded-[2rem] md:rounded-[3rem] font-black text-sm uppercase tracking-[0.5em] flex items-center justify-center shadow-2xl transition-all disabled:opacity-50 group ${success ? 'bg-emerald-500 text-stone-950' : 'bg-[var(--text-primary)] text-[var(--bg-deep)] hover:bg-amber-500 hover:text-black active:scale-95'}`}
                    >
                      {loading ? (
                        <RefreshCw className="animate-spin" size={20} />
                      ) : success ? (
                        <><CheckCircle2 className="mr-3" size={20} /> ACCESS GRANTED</>
                      ) : (
                        loginMethod === 'otp' && isLogin ? (
                           <>SEND CODE <Send className="ml-4" size={20} /></>
                        ) : (
                           <>AUTHORIZE <ArrowRight className="ml-4" size={20} /></>
                        )
                      )}
                    </button>
                    
                    <p className="text-[8px] text-[var(--text-secondary)] text-center uppercase tracking-[0.2em] font-black">
                       Instant Access: Any credentials will auto-provision a profile.
                    </p>
                  </div>
                </form>
              ) : (
                <div className="w-full max-w-sm mx-auto animate-in fade-in zoom-in-95">
                  <p className="text-[10px] font-black text-[var(--text-secondary)] text-center mb-8 uppercase tracking-[0.3em]">
                    ENTER 4-DIGIT CODE SENT TO {authMode === 'email' ? 'EMAIL' : 'DEVICE'}
                  </p>
                  
                  <form onSubmit={handleVerifyOTP} className="space-y-8">
                    <div className="flex gap-4 justify-center">
                      {otp.map((digit, index) => (
                        <input
                          key={index}
                          ref={otpRefs[index]}
                          type="text"
                          maxLength={1}
                          value={digit}
                          onChange={(e) => handleOtpChange(index, e.target.value)}
                          onKeyDown={(e) => handleKeyDown(index, e)}
                          className="w-16 h-20 bg-[var(--input-bg)] border border-[var(--glass-border)] rounded-2xl text-center text-3xl font-black text-[var(--text-primary)] outline-none focus:border-amber-500 focus:shadow-[0_0_30px_rgba(245,158,11,0.2)] transition-all caret-transparent selection:bg-transparent"
                        />
                      ))}
                    </div>

                    <button 
                      type="submit"
                      disabled={loading || otp.join('').length !== 4}
                      className="w-full py-6 rounded-[2rem] bg-amber-500 hover:bg-amber-400 text-black font-black text-xs uppercase tracking-[0.4em] shadow-2xl transition-all flex items-center justify-center gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {loading ? <RefreshCw className="animate-spin" size={18}/> : <><Key size={18} /> VERIFY SIGNAL</>}
                    </button>

                    <div className="text-center">
                       {timer > 0 ? (
                         <span className="text-[9px] font-black text-[var(--text-secondary)] uppercase tracking-widest">Resend Signal in {timer}s</span>
                       ) : (
                         <button 
                           type="button" 
                           onClick={handleResendOtp}
                           className="text-[9px] font-black text-amber-500 uppercase tracking-widest hover:text-[var(--text-primary)] transition-colors"
                         >
                           Resend Code
                         </button>
                       )}
                    </div>
                  </form>
                </div>
              )}

              <div className="mt-16 pt-10 border-t border-[var(--glass-border)] text-center">
                <p className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-[0.4em]">
                  {isLogin ? "NEW OPERATOR?" : "ALREADY ENROLLED?"}
                  <button 
                    onClick={() => { 
                      setIsLogin(!isLogin); 
                      setStep('identify'); 
                      setError(null);
                      setNotification(null);
                    }}
                    className="ml-4 text-[var(--text-primary)] hover:text-amber-500 transition-colors font-black underline underline-offset-[10px] decoration-amber-500/30"
                  >
                    {isLogin ? 'REGISTER' : 'SIGN IN'}
                  </button>
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Auth;
