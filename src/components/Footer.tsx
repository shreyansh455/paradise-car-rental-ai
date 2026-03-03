
import React from 'react';
import { Instagram, Twitter, Mail, Phone, MapPin, Facebook, ExternalLink } from 'lucide-react';

interface FooterProps {
  onNavigate?: (page: string) => void;
}

const ParadiseEmblem = ({ className = "w-10 h-10" }: { className?: string }) => (
  <svg viewBox="0 0 100 100" className={className} fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="footer-emblem-gold" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="50%" stopColor="#f59e0b" />
        <stop offset="100%" stopColor="#000000" />
      </linearGradient>
    </defs>
    <path 
      d="M50 5L15 20V45C15 65 30 85 50 95C70 85 85 65 85 45V20L50 5Z" 
      fill="currentColor" 
      className="opacity-10"
    />
    <path 
      d="M42 25C42 25 68 25 68 42C68 59 42 59 42 59V75M42 25V59M42 25L52 35M42 42L50 48" 
      stroke="currentColor" 
      strokeWidth="7" 
      strokeLinecap="round" 
      strokeLinejoin="round"
    />
  </svg>
);

const Footer: React.FC<FooterProps> = ({ onNavigate }) => {
  const MAPS_URL = "https://maps.app.goo.gl/s85DP8FTGCAvYSxW6";
  const INSTAGRAM_URL = "https://www.instagram.com/the_paradise_carrental?igsh=dDhkbGJ4Z2wyeGJq";

  const SOCIAL_LINKS = [
    { icon: Instagram, url: INSTAGRAM_URL },
    { icon: Twitter, url: "#" },
    { icon: Facebook, url: "#" }
  ];

  return (
    <footer className="bg-[var(--bg-deep)] pt-40 pb-20 px-6 md:px-10 border-t border-[var(--glass-border)]">
      <div className="max-w-[1400px] mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-24">
          <div className="space-y-12">
            <div 
              className="flex items-center text-[var(--text-primary)] font-[900] text-3xl cursor-pointer uppercase tracking-tighter group" 
              onClick={() => onNavigate?.('home')}
            >
              <div className="w-16 h-16 bg-[var(--surface-elevated)] mr-5 rounded-2xl flex items-center justify-center text-amber-500 border border-[var(--glass-border)] group-hover:border-amber-500 transition-all shadow-2xl shrink-0">
                <ParadiseEmblem className="w-10 h-10 group-hover:scale-110 transition-transform" />
              </div> 
              <div className="flex flex-col">
                <span>PARADISE</span>
                <span className="text-[8px] font-black text-amber-500 tracking-[0.5em] mt-1">CAR RENTAL</span>
              </div>
            </div>
            <p className="text-lg leading-relaxed text-[var(--text-secondary)] font-medium">
              Elite self-drive vehicle logistics. Engineered for reliability, comfort, and absolute road dominance across Chhattisgarh.
            </p>
            <div className="flex space-x-5 pt-4">
               {SOCIAL_LINKS.map((item, i) => (
                 <a 
                   key={i} 
                   href={item.url} 
                   target="_blank" 
                   rel="noopener noreferrer"
                   className="w-14 h-14 bg-[var(--surface-elevated)] rounded-2xl flex items-center justify-center text-[var(--text-secondary)] hover:text-white hover:bg-amber-500 transition-all border border-[var(--glass-border)]"
                 >
                   <item.icon size={24} />
                 </a>
               ))}
            </div>
          </div>

          <div>
            <h4 className="text-[12px] font-black text-[var(--text-primary)] uppercase tracking-[0.6em] mb-12">Fleet Hub</h4>
            <ul className="space-y-6 text-[13px] text-[var(--text-secondary)] font-black uppercase tracking-widest">
              <li><button onClick={() => onNavigate?.('listings')} className="hover:text-amber-500 transition-colors">Browse Arsenal</button></li>
              <li><button className="hover:text-amber-500 transition-colors">Deployment Protocol</button></li>
              <li><button className="hover:text-amber-500 transition-colors">Active Cities</button></li>
              <li><button className="hover:text-amber-500 transition-colors">Safety Shield</button></li>
            </ul>
          </div>

          <div>
            <h4 className="text-[12px] font-black text-[var(--text-primary)] uppercase tracking-[0.6em] mb-12">Operations</h4>
            <ul className="space-y-6 text-[13px] text-[var(--text-secondary)] font-black uppercase tracking-widest">
              <li><button className="hover:text-amber-500 transition-colors">Privacy Matrix</button></li>
              <li><button className="hover:text-amber-500 transition-colors">User Terms</button></li>
              <li><button className="hover:text-amber-500 transition-colors">Unit Rules</button></li>
              <li><button className="hover:text-amber-500 transition-colors">Support Line</button></li>
            </ul>
          </div>

          <div>
            <h4 className="text-[12px] font-black text-[var(--text-primary)] uppercase tracking-[0.6em] mb-12">Location Signal</h4>
            <ul className="space-y-8 text-sm text-[var(--text-secondary)] font-bold uppercase tracking-tight">
              <li className="flex items-center text-[var(--text-primary)]">
                <Phone size={24} className="mr-6 text-amber-500" /> 
                <div className="flex flex-col font-black tracking-widest text-[11px]">
                  <span>+91 85168 00098</span>
                  <span className="mt-1 opacity-60">+91 90099 98534</span>
                </div>
              </li>
              <li className="flex items-center text-[11px] font-black tracking-widest">
                <Mail size={24} className="mr-6 text-amber-500" /> MISSION@PARADISE.COM
              </li>
              <li className="flex items-start group">
                <MapPin size={24} className="mr-6 text-amber-500 mt-1 shrink-0" /> 
                <div className="flex flex-col">
                  <span className="text-[var(--text-primary)] block mb-3 font-black uppercase tracking-[0.4em] text-[10px]">Headquarters:</span>
                  <a 
                    href={MAPS_URL} 
                    target="_blank" 
                    rel="noopener noreferrer" 
                    className="hover:text-[var(--text-primary)] transition-colors flex flex-col gap-1 text-[11px] font-black tracking-widest opacity-70"
                  >
                    <span>Shop 08, Shree Shyam Park,</span>
                    <span>Junwani Road, Bhilai</span>
                    <span className="flex items-center text-amber-500 text-[9px] mt-4 font-black uppercase tracking-[0.4em] group-hover:translate-x-2 transition-transform">
                      GPS VECTOR <ExternalLink size={14} className="ml-3" />
                    </span>
                  </a>
                </div>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-40 pt-16 border-t border-[var(--glass-border)] flex flex-col md:flex-row justify-between items-center">
          <p className="text-[10px] text-[var(--text-secondary)] font-black uppercase tracking-[0.5em]">© 2025 PARADISE ARMORY • ALL SYSTEMS NOMINAL</p>
          <div className="flex items-center space-x-6 mt-8 md:mt-0">
             <div className="flex items-center space-x-3 bg-[var(--surface-elevated)] px-8 py-4 rounded-2xl border border-[var(--glass-border)]">
                <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></div>
                <span className="text-[10px] text-[var(--text-primary)] font-black uppercase tracking-[0.4em]">Signal Active</span>
             </div>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
