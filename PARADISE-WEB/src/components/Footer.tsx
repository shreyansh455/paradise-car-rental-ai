
import React, { memo } from 'react';
import { Instagram, Phone, MapPin, ExternalLink, CarFront, Search, LogIn } from 'lucide-react';

interface FooterProps {
  onNavigate?: (page: string) => void;
}

/*
 * Only things that work: every link goes somewhere (BUG-056 removed seven links that did nothing, "#" social links and
 * an email address that was not the business's). Rows are at least 44 px tall for thumbs.
 */
const MAPS_URL = 'https://maps.app.goo.gl/s85DP8FTGCAvYSxW6';
const INSTAGRAM_URL = 'https://www.instagram.com/the_paradise_carrental?igsh=dDhkbGJ4Z2wyeGJq';
const PHONES = [
  { label: '+91 85168 00098', tel: '+918516800098' },
  { label: '+91 90099 88534', tel: '+919009988534' },
];

const row = 'fx-press min-h-[44px] w-full flex items-center gap-4 text-left text-[13px] font-bold text-[var(--text-secondary)] hover:text-amber-500 transition-colors';

const Footer: React.FC<FooterProps> = ({ onNavigate }) => {
  return (
    <footer data-pause-offscreen className="pt-24 md:pt-40 pb-16 md:pb-20 px-6 md:px-10 border-t border-[var(--glass-border)]" style={{ background: 'color-mix(in srgb, var(--bg-deep) 72%, transparent)' }}>
      <div className="max-w-[1400px] mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-14 md:gap-24">
          <div className="space-y-8">
            <button type="button" className="flex items-center text-[var(--text-primary)] font-[900] text-3xl uppercase tracking-tighter group" onClick={() => onNavigate?.('home')}>
              <span className="w-16 h-16 bg-[var(--surface-elevated)] mr-5 rounded-2xl flex items-center justify-center border border-[var(--glass-border)] group-hover:border-amber-500 transition-colors overflow-hidden">
                <img src="/brand/monogram-192.png" alt="" width={64} height={64} className="w-full h-full object-cover" />
              </span>
              <span className="flex flex-col items-start">
                <span>PARADISE</span>
                <span className="text-[8px] font-black text-amber-500 tracking-[0.5em] mt-1">CAR RENTAL</span>
              </span>
            </button>
            <p className="text-base leading-relaxed text-[var(--text-secondary)] font-medium max-w-sm">Self-drive cars in Bhilai, Durg and Rajnandgaon. Clean, serviced cars and clear prices.</p>
            <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer" aria-label="Paradise Car Rental on Instagram" className="fx-press inline-flex w-12 h-12 bg-[var(--surface-elevated)] rounded-2xl items-center justify-center text-[var(--text-secondary)] hover:text-white hover:bg-amber-500 transition-colors border border-[var(--glass-border)]">
              <Instagram size={22} />
            </a>
          </div>

          <nav aria-label="Footer">
            <h4 className="text-[12px] font-black text-[var(--text-primary)] uppercase tracking-[0.4em] mb-4">Explore</h4>
            <ul className="space-y-1">
              <li>
                <button type="button" onClick={() => onNavigate?.('listings')} className={row}>
                  <CarFront size={18} className="text-amber-500 shrink-0" /> All cars
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate?.('home')} className={row}>
                  <Search size={18} className="text-amber-500 shrink-0" /> Search by city and date
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate?.('login')} className={row}>
                  <LogIn size={18} className="text-amber-500 shrink-0" /> Sign in or create an account
                </button>
              </li>
            </ul>
          </nav>

          <div>
            <h4 className="text-[12px] font-black text-[var(--text-primary)] uppercase tracking-[0.4em] mb-4">Contact</h4>
            <ul className="space-y-1">
              {PHONES.map((p) => (
                <li key={p.tel}>
                  <a href={`tel:${p.tel}`} className={row}>
                    <Phone size={18} className="text-amber-500 shrink-0" /> <span className="num">{p.label}</span>
                  </a>
                </li>
              ))}
              <li>
                <a href={MAPS_URL} target="_blank" rel="noopener noreferrer" className={`${row} items-start py-2`}>
                  <MapPin size={18} className="text-amber-500 shrink-0 mt-0.5" />
                  <span className="flex flex-col">
                    <span>Shop 08, Shree Shyam Park, Junwani Road, Bhilai</span>
                    <span className="flex items-center text-amber-500 text-[11px] mt-1 font-black uppercase tracking-[0.2em]">
                      Directions <ExternalLink size={12} className="ml-2" />
                    </span>
                  </span>
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-16 md:mt-32 pt-10 border-t border-[var(--glass-border)]">
          <p className="text-[11px] text-[var(--text-secondary)] font-bold tracking-wide">© {new Date().getFullYear()} Paradise Car Rental · Bhilai, Chhattisgarh</p>
        </div>
      </div>
    </footer>
  );
};

export default memo(Footer);
