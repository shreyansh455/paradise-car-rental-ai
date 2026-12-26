import { GoldBeam } from '../../shared/GoldBeam';
import { useMemo } from 'react';
import { ArrowDownUp, Lock } from 'lucide-react';
import type { AnalyticsGranularity, AnalyticsReport, AnalyticsUnitRow, FleetUnit, User } from '../../../../shared/api-types';
import { get, qs } from '../api';
import { Bars, ComboChart, HBars } from '../charts';
import { addDays, CITIES, EXPENSE_CATEGORIES, km, navigate, pct, rupees, SERVICE_TYPES, todayIst, useLoad, useSectionState } from '../lib';
import { Card, Empty, ErrorBox, Field, Input, Segmented, Select, Skeleton, Stat } from '../ui';
import { canSeeMoney } from './Dashboard';

type Preset = 'today' | 'week' | 'month' | 'year' | 'custom';

function presetRange(p: Preset): { from: string; to: string } {
  const t = todayIst();
  const d = new Date(`${t}T00:00:00Z`);
  if (p === 'today') return { from: t, to: t };
  if (p === 'week') {
    const start = addDays(t, -((d.getUTCDay() + 6) % 7));
    return { from: start, to: addDays(start, 6) };
  }
  if (p === 'month') {
    const [y, m] = t.split('-').map(Number);
    return { from: `${t.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }
  return { from: `${t.slice(0, 4)}-01-01`, to: `${t.slice(0, 4)}-12-31` };
}

type SortKey = 'netPaise' | 'revenuePaise' | 'maintenancePaise' | 'otherExpensesPaise' | 'utilization' | 'maintenanceCostPerKmPaise' | 'kmDriven';

export function Analytics({ user }: { user: User }) {
  const [preset, setPreset] = useSectionState<Preset>('analytics:preset', 'month');
  const [custom, setCustom] = useSectionState('analytics:custom', { from: addDays(todayIst(), -29), to: todayIst() });
  const [gran, setGran] = useSectionState<'' | AnalyticsGranularity>('analytics:gran', '');
  const [unitId, setUnitId] = useSectionState('analytics:unit', '');
  const [city, setCity] = useSectionState('analytics:city', '');
  const [sort, setSort] = useSectionState<SortKey>('analytics:sort', 'netPaise');
  const range = preset === 'custom' ? custom : presetRange(preset);
  const query = qs({ from: range.from, to: range.to, granularity: gran || undefined, unitId: unitId || undefined, city: city || undefined });
  const money = canSeeMoney(user);
  const report = useLoad<AnalyticsReport>(money ? `analytics:${query}` : null, () => get(`/v1/staff/analytics${query}`));
  const fleet = useLoad<FleetUnit[]>('fleet', () => get('/v1/staff/fleet'));
  const r = report.data;
  const rows = useMemo(() => [...(r?.byUnit ?? [])].sort((a, b) => ((b[sort] as number | null) ?? -Infinity) - ((a[sort] as number | null) ?? -Infinity)), [r, sort]);

  if (!money)
    return (
      <div className="page">
        <Card>
          <Empty icon={<Lock size={22} />} title="Admins only" body="Ask an admin for the reports permission to see revenue and profit." />
        </Card>
      </div>
    );

  const t = r?.totals;
  const th = (k: SortKey, label: string) => (
    <th className="r sortable" onClick={() => setSort(k)}>
      {label} {sort === k ? <ArrowDownUp size={12} /> : null}
    </th>
  );
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Revenue & profit</p>
          <h1>Analytics</h1>
        </div>
      </div>
      <Card className="filters">
        <Segmented<Preset>
          options={[
            { key: 'today', label: 'Today' },
            { key: 'week', label: 'Week' },
            { key: 'month', label: 'Month' },
            { key: 'year', label: 'Year' },
            { key: 'custom', label: 'Custom' },
          ]}
          value={preset}
          onChange={setPreset}
        />
        <div className="filter-row">
          {preset === 'custom' ? (
            <>
              <Field label="From">
                <Input type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
              </Field>
              <Field label="To">
                <Input type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
              </Field>
            </>
          ) : null}
          <Field label="Group by">
            <Select value={gran} onChange={(e) => setGran(e.target.value as '' | AnalyticsGranularity)} aria-label="Group by">
              <option value="">Automatic</option>
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
              <option value="year">Year</option>
            </Select>
          </Field>
          <Field label="Car">
            <Select value={unitId} onChange={(e) => setUnitId(e.target.value)} aria-label="Car">
              <option value="">All cars</option>
              {(fleet.data ?? []).map((u) => (
                <option key={u.unitId} value={u.unitId}>
                  {u.name}
                  {u.registrationNumber ? ` · ${u.registrationNumber}` : ''}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Branch">
            <Select value={city} onChange={(e) => setCity(e.target.value)} aria-label="Branch">
              <option value="">All branches</option>
              {CITIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <p className="muted small">
          {range.from === range.to ? range.from : `${range.from} → ${range.to}`} · revenue by pickup date, expenses by service/spend date · excludes GST and deposits
          {city ? ' · branch = the car’s home branch' : ''}
        </p>
      </Card>

      {report.error ? <ErrorBox error={report.error} onRetry={report.reload} /> : null}
      {!t ? (
        !report.error ? (
          <div className="grid-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} h={110} />
            ))}
          </div>
        ) : null
      ) : (
        <div className={report.loading ? 'loading-fade' : ''}>
          <div className="grid-4">
            <Stat label="Earned revenue" value={rupees(t.rentalRevenuePaise)} tone="gold" sub={`Gross ${rupees(t.grossRentalPaise)} − refunds ${rupees(t.refundsPaise)}`} />
            <Stat label="Total expenses" value={rupees(t.totalExpensesPaise)} sub={`Routine ${rupees(t.routineMaintenancePaise)} · repairs ${rupees(t.repairsPaise)} · other ${rupees(t.otherExpensesPaise)}`} />
            <GoldBeam size="sm" className="beam-fill">
              <Stat label="Net earnings" value={rupees(t.netEarningsPaise)} tone={t.netEarningsPaise < 0 ? 'bad' : 'good'} />
            </GoldBeam>
            <Stat label="Utilization" value={pct(t.utilization)} sub="Share of car-time rented" />
          </div>
          <div className="grid-4 mt">
            <Stat label="Bookings" value={t.bookings} />
            <Stat label="Rental days" value={t.rentalDays} />
            <Stat label="Km driven" value={km(t.kmDriven)} />
            <Stat label="Discounts given" value={rupees(t.discountsPaise)} sub="Already taken off the rental" />
          </div>

          <Card className="mt">
            <div className="card-head">
              <h3>Revenue vs expenses</h3>
              <span className="muted small">by {r!.query.granularity}</span>
            </div>
            <ComboChart points={r!.series.map((p) => ({ label: p.label, revenue: p.revenuePaise, expenses: p.expensesPaise, net: p.netPaise }))} />
          </Card>

          <div className="grid-2 mt">
            <Card>
              <div className="card-head">
                <h3>Bookings</h3>
              </div>
              <Bars points={r!.series.map((p) => ({ label: p.label, value: p.bookings }))} />
            </Card>
            <Card>
              <div className="card-head">
                <h3>Expenses by category</h3>
              </div>
              {r!.expensesByCategory.length ? (
                <HBars
                  items={r!.expensesByCategory.map((c) => ({
                    label: c.kind === 'service' ? SERVICE_TYPES[c.category as keyof typeof SERVICE_TYPES] : EXPENSE_CATEGORIES[c.category as keyof typeof EXPENSE_CATEGORIES],
                    value: c.amountPaise,
                    display: rupees(c.amountPaise),
                    tone: c.kind === 'service' ? 'gold' : 'muted',
                  }))}
                />
              ) : (
                <p className="muted">No expenses in this period.</p>
              )}
            </Card>
          </div>

          <Card className="flush mt">
            <div className="card-head pad">
              <h3>By car</h3>
              <span className="muted small">Tap a column to sort</span>
            </div>
            {rows.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Car</th>
                      <th className="r">Bookings</th>
                      {th('kmDriven', 'Km')}
                      {th('revenuePaise', 'Revenue')}
                      {th('maintenancePaise', 'Maintenance')}
                      {th('otherExpensesPaise', 'Other')}
                      {th('netPaise', 'Net')}
                      {th('utilization', 'Use')}
                      {th('maintenanceCostPerKmPaise', '₹/km')}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((u: AnalyticsUnitRow) => (
                      <tr key={u.unitId} className="clickable" onClick={() => navigate(`/car/${u.unitId}`)}>
                        <td>
                          <div className="strong">{u.name}</div>
                          <div className="muted small">{u.registrationNumber ?? '—'}</div>
                        </td>
                        <td className="r num">{u.bookings}</td>
                        <td className="r num">{u.kmDriven.toLocaleString('en-IN')}</td>
                        <td className="r num">{rupees(u.revenuePaise)}</td>
                        <td className="r num">{rupees(u.maintenancePaise)}</td>
                        <td className="r num">{rupees(u.otherExpensesPaise)}</td>
                        <td className={`r num strong ${u.netPaise < 0 ? 'bad-text' : ''}`}>{rupees(u.netPaise)}</td>
                        <td className="r num">{pct(u.utilization)}</td>
                        <td className="r num">{u.maintenanceCostPerKmPaise !== null ? rupees(u.maintenanceCostPerKmPaise) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No cars match" body="Change the branch or car filter." />
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
