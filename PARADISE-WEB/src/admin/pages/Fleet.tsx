import { memo, useMemo } from 'react';
import { Search } from 'lucide-react';
import type { FleetUnit, FleetUnitState, User } from '../../../../shared/api-types';
import { get } from '../api';
import { cityName, km, navigate, rupeesShort, STATE, useLoad, useSectionState } from '../lib';
import { Card, CarThumb, Empty, ErrorBox, Input, Pill, ServiceBar, Skeleton } from '../ui';

const FILTERS: { key: 'all' | FleetUnitState | 'SERVICE' | 'ALERTS'; label: string }[] = [
  { key: 'all', label: 'All active' },
  { key: 'AVAILABLE', label: 'Available' },
  { key: 'BOOKED', label: 'Booked' },
  { key: 'ON_RENT', label: 'Rented' },
  { key: 'MAINTENANCE', label: 'Maintenance' },
  { key: 'SERVICE', label: 'Service due' },
  { key: 'ALERTS', label: 'Alerts' },
  { key: 'RETIRED', label: 'Inactive' },
];

export const FleetCard = memo(function FleetCard({ u }: { u: FleetUnit }) {
  const st = STATE[u.state];
  const line =
    u.state === 'ON_RENT' || u.state === 'OVERDUE'
      ? `With ${u.current?.drivenBy ?? u.current?.customerName ?? 'customer'} · ${u.current?.reference ?? ''}`
      : u.state === 'MAINTENANCE'
        ? (u.current?.note ?? 'In the workshop')
        : u.nextBooking
          ? `Next: ${u.nextBooking.customerName} · ${new Date(u.nextBooking.pickupAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
          : 'No upcoming booking';
  return (
    <Card className={`fleet-card fleet-hover fx-lift ${u.state === 'OVERDUE' ? 'card-alert' : ''}`} onClick={() => navigate(`/car/${u.unitId}`)}>
      <div className="fleet-media">
        <CarThumb src={u.imageUrl} alt={u.name} className="thumb-hero" />
        <div className="fleet-pill">
          <Pill tone={st.tone}>{st.label}</Pill>
        </div>
      </div>
      <div className="fleet-body">
        <div>
          <div className="strong truncate">{u.name}{u.nickname ? ` · "${u.nickname}"` : ''}</div>
          <div className={`small ${u.registrationNumber ? 'muted' : 'warn-text'}`}>
            {u.registrationNumber ?? 'Add registration number'} · {cityName(u.homeCity)}{u.fleetCode ? ` · ${u.fleetCode}` : ''}
          </div>
          <div className="muted small truncate">{line}</div>
          {(u.expiryAlerts ?? []).filter((a) => a.status === 'EXPIRED' || a.status === 'DUE_SOON').length ? (
            <div className="row gap-xs wrap" style={{ marginTop: 4 }}>
              {(u.expiryAlerts ?? []).filter((a) => a.status === 'EXPIRED' || a.status === 'DUE_SOON').slice(0, 2).map((a) => (
                <Pill key={a.kind} tone={a.status === 'EXPIRED' ? 'bad' : 'warn'}>{a.label} {a.status === 'EXPIRED' ? 'expired' : 'due soon'}</Pill>
              ))}
            </div>
          ) : null}
        </div>
        <div className="kv-grid">
          <div>
            <span>Odometer</span>
            <b className="num">{km(u.odometerKm)}</b>
          </div>
          <div>
            <span>Trips</span>
            <b className="num">{u.trips}</b>
          </div>
          <div>
            <span>Rental days</span>
            <b className="num">{u.rentalDays}</b>
          </div>
          {u.revenueTotalPaise !== null ? (
            <>
              <div>
                <span>Revenue</span>
                <b className="num">{rupeesShort(u.revenueTotalPaise)}</b>
              </div>
              <div>
                <span>Expenses</span>
                <b className="num">{rupeesShort(u.expensesTotalPaise)}</b>
              </div>
              <div>
                <span>Net</span>
                <b className={`num ${(u.netEarningsPaise ?? 0) < 0 ? 'bad-text' : 'gold-text'}`}>{rupeesShort(u.netEarningsPaise)}</b>
              </div>
            </>
          ) : null}
        </div>
        {u.status === 'ACTIVE' ? <ServiceBar u={u} /> : null}
      </div>
    </Card>
  );
});

export function Fleet({ user: _user }: { user: User }) {
  const fleet = useLoad<FleetUnit[]>('fleet', () => get('/v1/staff/fleet'));
  const [q, setQ] = useSectionState('fleet:q', '');
  const [filter, setFilter] = useSectionState<(typeof FILTERS)[number]['key']>('fleet:filter', 'all');

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0, AVAILABLE: 0, BOOKED: 0, ON_RENT: 0, MAINTENANCE: 0, SERVICE: 0, ALERTS: 0, RETIRED: 0 };
    for (const u of fleet.data ?? []) {
      if (u.status === 'ACTIVE') {
        c.all++;
        if (u.serviceAlert !== 'OK') c.SERVICE++;
        if ((u.expiryAlerts ?? []).length > 0) c.ALERTS++;
      }
      if (u.state === 'ON_RENT' || u.state === 'OVERDUE') c.ON_RENT++;
      else if (u.state in c) c[u.state]++;
    }
    return c;
  }, [fleet.data]);

  const list = useMemo(() => {
    const term = q.trim().toLowerCase().replace(/[\s\-]/g, '');
    return (fleet.data ?? []).filter((u) => {
      if (term) {
        const hay = `${u.name}${u.brand}${u.variant ?? ''}${u.registrationNumber ?? ''}${u.fleetCode ?? ''}${u.nickname ?? ''}${u.vin ?? ''}${u.chassisNumber ?? ''}${u.engineNumber ?? ''}${u.color ?? ''}${u.homeCity ?? ''}${u.unitId}${u.vehicleId}`.toLowerCase().replace(/[\s\-]/g, '');
        if (!hay.includes(term)) return false;
      }
      if (filter === 'all') return u.status === 'ACTIVE';
      if (filter === 'SERVICE') return u.status === 'ACTIVE' && u.serviceAlert !== 'OK';
      if (filter === 'ALERTS') return u.status === 'ACTIVE' && (u.expiryAlerts ?? []).length > 0;
      if (filter === 'ON_RENT') return u.state === 'ON_RENT' || u.state === 'OVERDUE';
      return u.state === filter;
    });
  }, [fleet.data, q, filter]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Inventory</p>
          <h1>Fleet</h1>
        </div>
        <div className="search">
          <Search size={16} />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, reg, VIN, chassis, Fleet ID, branch" aria-label="Search fleet" />
        </div>
      </div>
      <div className="chips">
        {FILTERS.map((f) => (
          <button key={f.key} className={`chip ${filter === f.key ? 'on' : ''}`} onClick={() => setFilter(f.key)}>
            {f.label}
            {fleet.data ? <span className="chip-n">{counts[f.key] ?? 0}</span> : null}
          </button>
        ))}
      </div>
      {fleet.error && !fleet.data ? (
        <ErrorBox error={fleet.error} onRetry={fleet.reload} />
      ) : !fleet.data ? (
        <div className="fleet-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} h={330} />
          ))}
        </div>
      ) : list.length ? (
        <>
          {fleet.error ? <ErrorBox error={fleet.error} onRetry={fleet.reload} /> : null}
          <div className="fleet-grid">
            {list.map((u) => (
              <FleetCard key={u.unitId} u={u} />
            ))}
          </div>
        </>
      ) : (
        <Card>
          <Empty title="No cars here" body={filter === 'SERVICE' ? 'Every car is well within its service interval.' : 'Try another filter or search.'} />
        </Card>
      )}
    </div>
  );
}
