import { GoldBeam } from '../../shared/GoldBeam';
import { AlertTriangle, ArrowUpRight, Award, CarFront, Gauge, Lock, Undo2, Wrench } from 'lucide-react';
import type { AnalyticsReport, ServiceOverview, StaffRefundRequest, User } from '../../../../shared/api-types';
import { get, qs } from '../api';
import { Bars, ComboChart, Ring } from '../charts';
import { addDays, km, navigate, pct, rupees, todayIst, useLoad } from '../lib';
import { Card, CarThumb, Empty, ErrorBox, Pill, Skeleton, Stat } from '../ui';

export const canSeeMoney = (u: User) => u.role === 'ADMIN' || u.permissions.includes('reports:view');

function greeting() {
  const h = Number(new Date().toLocaleString('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function monthEndIso(today: string): string {
  const [y, m] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function Dashboard({ user }: { user: User }) {
  const today = todayIst();
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = monthEndIso(today);
  const yearAgo = `${addDays(monthStart, -330).slice(0, 7)}-01`;
  const money = canSeeMoney(user);
  const month = useLoad<AnalyticsReport>(
    money ? `m${today}` : null,
    () => get(`/v1/staff/analytics${qs({ from: monthStart, to: monthEnd })}`),
    { events: ['booking:created', 'booking:updated', 'booking:cancelled', 'payment:updated', 'refund:approved'], pollMs: 30_000 },
  );
  const year = useLoad<AnalyticsReport>(
    money ? `y${today}` : null,
    () => get(`/v1/staff/analytics${qs({ from: yearAgo, to: monthEnd, granularity: 'month' })}`),
    { events: ['payment:updated', 'refund:approved'], pollMs: 120_000 },
  );
  const services = useLoad<ServiceOverview>('svc-page', () => get('/v1/staff/services'), { events: ['inventory:updated'], pollMs: 60_000 });
  // Refunds waiting for approval (D-037): only users with payments:refund or ADMIN role see refund badges/alerts.
  const seesRefunds = user.role === 'ADMIN' || user.permissions.includes('payments:refund');
  const refunds = useLoad<{ items: StaffRefundRequest[] }>(
    seesRefunds ? 'refunds-waiting' : null,
    () => get('/v1/staff/refund-requests?status=PENDING'),
    { events: ['refund:requested', 'refund:approved', 'refund:rejected', 'refund:updated', 'booking:cancelled'], pollMs: 20_000 },
  );
  const waiting = refunds.data?.items ?? [];

  const m = month.data;
  const f = m?.fleet;
  const firstName = (user.name ?? '').split(' ')[0];
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}</p>
          <h1>
            {greeting()}
            {firstName ? `, ${firstName}` : ''}
          </h1>
        </div>
      </div>

      {seesRefunds && (waiting.length > 0 || refunds.data) ? (
        <button className={`refund-banner ${waiting.length ? 'is-waiting' : ''}`} onClick={() => navigate('/refunds')}>
          <Undo2 size={20} />
          <span className="grow text-left">
            <span className="strong">{waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'refund is' : 'refunds are'} waiting for approval` : 'No refunds waiting'}</span>
            <span className="muted small block">
              {waiting.length ? `${rupees(waiting.reduce((n, r) => n + r.suggestedPaise, 0))} suggested in total${user.role === 'ADMIN' ? ' · you choose each amount' : ''}` : 'Refunds and decisions'}
            </span>
          </span>
          <ArrowUpRight size={18} />
        </button>
      ) : null}

      {!money ? (
        <Card>
          <Empty icon={<Lock size={22} />} title="Money figures are for admins" body="Ask an admin for the reports permission to see revenue, expenses and profit. Fleet and bookings are open to you." />
        </Card>
      ) : month.error && !m ? (
        <ErrorBox error={month.error} onRetry={month.reload} />
      ) : !m ? (
        <div className="grid-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} h={128} />
          ))}
        </div>
      ) : (
        <>
          {month.error ? <ErrorBox error={month.error} onRetry={month.reload} /> : null}
          <div className="hero-grid">
            <GoldBeam className="beam-fill">
            <Card glow className="hero-card">
              <div className="hero-top">
                <span className="eyebrow">Net earnings · this month</span>
                <Pill tone={m.totals.netEarningsPaise >= 0 ? 'good' : 'bad'}>{m.totals.netEarningsPaise >= 0 ? 'Profit' : 'Loss'}</Pill>
              </div>
              <div className="hero-value num">{rupees(m.totals.netEarningsPaise)}</div>
              <div className="hero-split">
                <div>
                  <span className="muted small">Rental revenue</span>
                  <b className="num">{rupees(m.totals.rentalRevenuePaise)}</b>
                </div>
                <div>
                  <span className="muted small">Expenses</span>
                  <b className="num">{rupees(m.totals.totalExpensesPaise)}</b>
                </div>
                <div>
                  <span className="muted small">Bookings</span>
                  <b className="num">{m.totals.bookings}</b>
                </div>
              </div>
              <p className="muted small">Excludes GST and refundable deposits. Refunds are already taken off.</p>
            </Card>
            </GoldBeam>
            <Card className="util-card">
              <span className="eyebrow">Utilization · this month</span>
              <Ring value={m.totals.utilization} size={132} />
              <span className="muted small center">Share of car-time rented out</span>
            </Card>
          </div>

          <div className="grid-4">
            <Stat label="Fleet size" value={f?.size ?? 0} sub={`${f?.inactive ?? 0} inactive`} icon={<CarFront size={15} />} />
            <Stat label="Available" value={f?.available ?? 0} sub={`${f?.booked ?? 0} booked in next 24 h`} tone="good" />
            <Stat label="Rented" value={f?.rented ?? 0} sub={f?.overdue ? `${f.overdue} overdue` : 'None overdue'} tone={f?.overdue ? 'bad' : 'gold'} />
            <Stat label="Under maintenance" value={f?.maintenance ?? 0} sub={`${f?.serviceOverdue ?? 0} service overdue · ${f?.serviceDueSoon ?? 0} due soon`} tone={f?.serviceOverdue ? 'warn' : undefined} icon={<Wrench size={15} />} />
          </div>

          <div className="grid-3">
            <Stat label="Km driven · this month" value={km(m.totals.kmDriven)} sub={`Fleet odometers total ${km(f?.totalOdometerKm ?? 0)}`} icon={<Gauge size={15} />} />
            <Card className="mini-car" onClick={m.mostProfitable ? () => navigate(`/car/${m.mostProfitable!.unitId}`) : undefined}>
              <span className="eyebrow">
                <Award size={13} /> Most profitable · this month
              </span>
              {m.mostProfitable ? (
                <>
                  <div className="mini-car-name">{m.mostProfitable.name}</div>
                  <div className="muted small">{m.mostProfitable.registrationNumber ?? 'No registration'}</div>
                  <div className="num big-gold">{rupees(m.mostProfitable.netPaise)}</div>
                </>
              ) : (
                <p className="muted">No earnings recorded this month yet.</p>
              )}
            </Card>
            <Card className="mini-car" onClick={m.highestMaintenance ? () => navigate(`/car/${m.highestMaintenance!.unitId}`) : undefined}>
              <span className="eyebrow">
                <Wrench size={13} /> Highest maintenance · this month
              </span>
              {m.highestMaintenance ? (
                <>
                  <div className="mini-car-name">{m.highestMaintenance.name}</div>
                  <div className="muted small">{m.highestMaintenance.registrationNumber ?? 'No registration'}</div>
                  <div className="num big-warn">{rupees(m.highestMaintenance.maintenancePaise)}</div>
                </>
              ) : (
                <p className="muted">No service costs recorded this month.</p>
              )}
            </Card>
          </div>

          <div className="grid-2-1">
            <Card>
              <div className="card-head">
                <h3>Revenue trend · 12 months</h3>
                <a href="#/analytics" className="link">
                  Analytics <ArrowUpRight size={14} />
                </a>
              </div>
              {year.data ? (
                <ComboChart points={year.data.series.map((p) => ({ label: p.label, revenue: p.revenuePaise, expenses: p.expensesPaise, net: p.netPaise }))} />
              ) : year.error ? (
                <ErrorBox error={year.error} onRetry={year.reload} />
              ) : (
                <Skeleton h={240} />
              )}
            </Card>
            <Card>
              <div className="card-head">
                <h3>Bookings per month</h3>
              </div>
              {year.data ? <Bars points={year.data.series.map((p) => ({ label: p.label.split(' ')[0]!, value: p.bookings }))} height={240} /> : <Skeleton h={240} />}
            </Card>
          </div>
        </>
      )}

      <Card>
        <div className="card-head">
          <h3>
            <AlertTriangle size={16} /> Service alerts
          </h3>
          <a href="#/services" className="link">
            Service <ArrowUpRight size={14} />
          </a>
        </div>
        {services.data ? (
          [...services.data.overdue, ...services.data.dueSoon].length ? (
            <div className="list">
              {[...services.data.overdue, ...services.data.dueSoon].slice(0, 6).map((u) => (
                <button key={u.unitId} className="list-row" onClick={() => navigate(`/car/${u.unitId}`)}>
                  <CarThumb src={u.imageUrl} alt={u.name} className="thumb-sm" />
                  <div className="grow">
                    <div className="strong">{u.name}</div>
                    <div className="muted small">
                      {u.registrationNumber ?? 'No registration'} · {km(u.odometerKm)}
                    </div>
                  </div>
                  <Pill tone={u.serviceAlert === 'OVERDUE' ? 'bad' : 'warn'}>{u.kmToService < 0 ? `${km(-u.kmToService)} overdue` : `due in ${km(u.kmToService)}`}</Pill>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">Every car is well within its service interval.</p>
          )
        ) : services.error ? (
          <ErrorBox error={services.error} onRetry={services.reload} />
        ) : (
          <Skeleton h={90} />
        )}
      </Card>
      {money && m ? <p className="muted small center">Updated {new Date(m.generatedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} · utilization {pct(m.totals.utilization)}</p> : null}
    </div>
  );
}
