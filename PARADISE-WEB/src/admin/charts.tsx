import { useEffect, useRef, useState } from 'react';
import { rupees, rupeesShort } from './lib';

function useWidth<T extends HTMLElement>(): [{ readonly current: T | null }, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.floor(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};

export interface ComboPoint {
  label: string;
  revenue: number;
  expenses: number;
  net: number;
}

/** Revenue and expense bars per period with the net earnings line on top. Values in paise. */
export function ComboChart({ points, height = 240 }: { points: ComboPoint[]; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [sel, setSel] = useState<number | null>(null);
  const pad = { l: 46, r: 10, t: 14, b: 26 };
  const W = width;
  const H = height;
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const maxV = niceMax(Math.max(1, ...points.flatMap((p) => [p.revenue, p.expenses, p.net])));
  const minV = Math.min(0, ...points.map((p) => p.net));
  const range = maxV - minV || 1;
  const y = (v: number) => pad.t + ih - ((v - minV) / range) * ih;
  const step = iw / Math.max(1, points.length);
  const bw = Math.max(2, Math.min(18, step * 0.32));
  const every = Math.ceil(points.length / Math.max(1, Math.floor(iw / 54)));
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${pad.l + step * i + step / 2},${y(p.net)}`).join(' ');
  const active = sel ?? (points.length ? points.length - 1 : null);
  const ap = active !== null ? points[active] : undefined;
  return (
    <div className="chart" ref={ref}>
      <div className="chart-legend">
        <span>
          <i className="lg lg-rev" />
          Revenue
        </span>
        <span>
          <i className="lg lg-exp" />
          Expenses
        </span>
        <span>
          <i className="lg lg-net" />
          Net
        </span>
        {ap ? (
          <span className="chart-sel num">
            {ap.label}: {rupees(ap.revenue)} · {rupees(ap.expenses)} · <b>{rupees(ap.net)}</b>
          </span>
        ) : null}
      </div>
      <svg width={W} height={H} role="img" aria-label="Revenue, expenses and net earnings by period">
        <defs>
          <linearGradient id="gRev" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--gold-1)" />
            <stop offset="1" stopColor="var(--gold-2)" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const v = minV + range * f;
          return (
            <g key={f}>
              <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="grid" />
              <text x={pad.l - 8} y={y(v) + 4} className="axis" textAnchor="end">
                {rupeesShort(v)}
              </text>
            </g>
          );
        })}
        {points.map((p, i) => {
          const cx = pad.l + step * i + step / 2;
          return (
            <g key={i} onMouseEnter={() => setSel(i)} onClick={() => setSel(i)} className={active === i ? 'bar-on' : ''}>
              <rect x={pad.l + step * i} y={pad.t} width={step} height={ih} fill="transparent" />
              <rect className="bar bar-rev" x={cx - bw - 1} y={y(Math.max(0, p.revenue))} width={bw} height={Math.max(1, y(0) - y(Math.max(0, p.revenue)))} rx={Math.min(4, bw / 2)} />
              <rect className="bar bar-exp" x={cx + 1} y={y(Math.max(0, p.expenses))} width={bw} height={Math.max(1, y(0) - y(Math.max(0, p.expenses)))} rx={Math.min(4, bw / 2)} />
              {i % every === 0 ? (
                <text x={cx} y={H - 8} className="axis" textAnchor="middle">
                  {p.label}
                </text>
              ) : null}
            </g>
          );
        })}
        {points.length > 1 ? <path d={line} className="net-line" /> : null}
        {points.map((p, i) => (
          <circle key={i} cx={pad.l + step * i + step / 2} cy={y(p.net)} r={active === i ? 4.5 : 2.5} className="net-dot" />
        ))}
      </svg>
    </div>
  );
}

/** Simple single-series bars (counts). */
export function Bars({ points, height = 150, format = (v: number) => String(v) }: { points: { label: string; value: number }[]; height?: number; format?: (v: number) => string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const pad = { l: 8, r: 8, t: 18, b: 24 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = Math.max(1, ...points.map((p) => p.value));
  const step = iw / Math.max(1, points.length);
  const bw = Math.max(3, Math.min(26, step * 0.55));
  const every = Math.ceil(points.length / Math.max(1, Math.floor(iw / 44)));
  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label="Bookings by period">
        {points.map((p, i) => {
          const h = Math.max(p.value ? 3 : 1, (p.value / max) * ih);
          const cx = pad.l + step * i + step / 2;
          return (
            <g key={i}>
              <rect className="bar bar-count" x={cx - bw / 2} y={pad.t + ih - h} width={bw} height={h} rx={Math.min(5, bw / 2)} />
              {p.value ? (
                <text x={cx} y={pad.t + ih - h - 5} className="axis axis-strong" textAnchor="middle">
                  {format(p.value)}
                </text>
              ) : null}
              {i % every === 0 ? (
                <text x={cx} y={height - 7} className="axis" textAnchor="middle">
                  {p.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function Ring({ value, size = 120, label }: { value: number; size?: number; label?: string }) {
  const r = size / 2 - 9;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="ring" role="img" aria-label={`${label ?? 'Utilization'} ${Math.round(v * 100)}%`}>
      <defs>
        <linearGradient id="gRing" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--gold-1)" />
          <stop offset="1" stopColor="var(--gold-2)" />
        </linearGradient>
      </defs>
      <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" />
      {v >= 0.005 ? <circle cx={size / 2} cy={size / 2} r={r} className="ring-fill" strokeDasharray={`${c * v} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} /> : null}
      <text x="50%" y="50%" dy="0.35em" textAnchor="middle" className="ring-txt">
        {Math.round(v * 100)}%
      </text>
    </svg>
  );
}

export function HBars({ items }: { items: { label: string; value: number; display: string; tone?: 'gold' | 'muted' }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="hbars">
      {items.map((i) => (
        <div className="hbar" key={i.label}>
          <div className="hbar-top">
            <span>{i.label}</span>
            <span className="num">{i.display}</span>
          </div>
          <div className="hbar-track">
            <div className={`hbar-fill ${i.tone === 'muted' ? 'hbar-muted' : ''}`} style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
