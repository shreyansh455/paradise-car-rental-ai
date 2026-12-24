import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { Archive, Pause, Play, Plus, Search, Tag } from 'lucide-react';
import type {
  Coupon,
  CouponAnalyticsReport,
  CouponDiscountType,
  CouponRedemptionRow,
  CouponScope,
  CouponWriteBody,
  FleetUnit,
  User,
} from '../../../../shared/api-types';
import { del, get, patch, post } from '../api';
import { errorText, invalidateLoad, rupees, useLoad, useSectionState } from '../lib';
import { ErrorBox, Modal, Skeleton, toast } from '../ui';

const STATUS_TABS = ['ALL', 'ACTIVE', 'SCHEDULED', 'PAUSED', 'INACTIVE', 'EXPIRED', 'EXHAUSTED', 'ARCHIVED'] as const;
const CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Luxury'] as const;
const CITIES = ['BHILAI', 'DURG', 'RAJNANDGAON'] as const;

const emptyForm = (): CouponWriteBody => ({
  code: '',
  autoGenerateCode: false,
  name: '',
  description: '',
  discountType: 'PERCENTAGE',
  discountValue: 10,
  addonBenefit: '',
  maxDiscountPaise: null,
  minBookingPaise: 0,
  discountIncludesTax: false,
  scope: 'ALL',
  applicableVehicleIds: [],
  applicableCategories: [],
  applicableCities: [],
  startsAt: null,
  expiresAt: null,
  unlimitedUses: false,
  maxTotalRedemptions: 100,
  maxUsesPerCustomer: 1,
  newCustomersOnly: false,
  existingCustomersOnly: false,
  minRentalDays: null,
  maxRentalDays: null,
  status: 'ACTIVE',
});

export function Coupons({ user }: { user: User }) {
  const canManage = user.role === 'ADMIN' || user.permissions.includes('pricing:manage');
  const canReports = user.role === 'ADMIN' || user.permissions.includes('reports:view');

  const [statusTab, setStatusTab] = useSectionState<(typeof STATUS_TABS)[number]>('coupons:tab', 'ALL');
  const [q, setQ] = useSectionState('coupons:q', '');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Coupon | null>(null);
  const [form, setForm] = useState<CouponWriteBody>(emptyForm());
  const [vehFilter, setVehFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [selectedHistory, setSelectedHistory] = useSectionState<string | null>('coupons:history', null);

  const couponsKey = statusTab === 'ARCHIVED' ? 'coupons:ARCHIVED' : 'coupons:active';
  const couponsLoad = useLoad<{ items: Coupon[] }>(
    couponsKey,
    () => get(`/v1/staff/coupons${statusTab === 'ARCHIVED' ? '?status=ARCHIVED' : ''}`),
  );
  const fleetLoad = useLoad<FleetUnit[]>('fleet', () => get('/v1/staff/fleet'));
  const redemptionsLoad = useLoad<{ items: CouponRedemptionRow[] }>(
    `coupons:redemptions:${selectedHistory ?? 'all'}`,
    () => get(`/v1/staff/coupons/redemptions${selectedHistory ? `?couponId=${selectedHistory}` : ''}`),
  );
  const analyticsLoad = useLoad<CouponAnalyticsReport>(
    canReports ? 'coupons:analytics' : null,
    () => get('/v1/staff/coupons/analytics'),
  );

  const loadAll = useCallback(() => {
    invalidateLoad('coupons');
    couponsLoad.reload();
    redemptionsLoad.reload();
    if (canReports) analyticsLoad.reload();
  }, [couponsLoad, redemptionsLoad, analyticsLoad, canReports]);

  const items = couponsLoad.data?.items ?? [];
  const fleet = fleetLoad.data ?? [];
  const redemptions = redemptionsLoad.data?.items ?? [];
  const analytics = analyticsLoad.data ?? null;
  const loading = !couponsLoad.data && couponsLoad.loading;

  const uniqueModels = useMemo(() => {
    const map = new Map<string, { vehicleId: string; name: string; category: string; regs: string[] }>();
    for (const u of fleet) {
      const existing = map.get(u.vehicleId);
      if (existing) {
        if (u.registrationNumber) existing.regs.push(u.registrationNumber);
      } else {
        map.set(u.vehicleId, {
          vehicleId: u.vehicleId,
          name: u.name,
          category: u.category,
          regs: u.registrationNumber ? [u.registrationNumber] : [],
        });
      }
    }
    const list = [...map.values()];
    if (!vehFilter.trim()) return list;
    const f = vehFilter.toLowerCase();
    return list.filter((v) => v.name.toLowerCase().includes(f) || v.vehicleId.toLowerCase().includes(f) || v.regs.some((r) => r.toLowerCase().includes(f)));
  }, [fleet, vehFilter]);

  const filtered = useMemo(() => {
    return items.filter((c) => {
      if (statusTab !== 'ALL' && c.effectiveStatus !== statusTab) return false;
      if (!q.trim()) return true;
      const needle = q.toLowerCase();
      return c.code.toLowerCase().includes(needle) || c.name.toLowerCase().includes(needle) || (c.description ?? '').toLowerCase().includes(needle);
    });
  }, [items, statusTab, q]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm());
    setModalOpen(true);
  };

  const openEdit = (c: Coupon) => {
    setEditing(c);
    setForm({
      code: c.code,
      autoGenerateCode: false,
      name: c.name,
      description: c.description ?? '',
      discountType: c.discountType,
      discountValue: c.discountValue,
      addonBenefit: c.addonBenefit ?? '',
      maxDiscountPaise: c.maxDiscountPaise,
      minBookingPaise: c.minBookingPaise,
      discountIncludesTax: c.discountIncludesTax,
      scope: c.scope,
      applicableVehicleIds: c.applicableVehicleIds,
      applicableCategories: c.applicableCategories,
      applicableCities: c.applicableCities,
      startsAt: c.startsAt,
      expiresAt: c.expiresAt,
      unlimitedUses: c.unlimitedUses,
      maxTotalRedemptions: c.maxTotalRedemptions,
      maxUsesPerCustomer: c.maxUsesPerCustomer,
      newCustomersOnly: c.newCustomersOnly,
      existingCustomersOnly: c.existingCustomersOnly,
      minRentalDays: c.minRentalDays,
      maxRentalDays: c.maxRentalDays,
      status: c.status === 'ARCHIVED' ? 'INACTIVE' : c.status,
    });
    setModalOpen(true);
  };

  const submitForm = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: CouponWriteBody = {
        ...form,
        code: form.autoGenerateCode ? undefined : form.code?.trim().toUpperCase(),
        description: form.description?.trim() || null,
        addonBenefit: form.addonBenefit?.trim() || null,
      };
      if (editing) await patch(`/v1/staff/coupons/${editing.id}`, payload);
      else await post('/v1/staff/coupons', payload);
      toast(editing ? 'Coupon updated.' : 'Coupon created.');
      setModalOpen(false);
      loadAll();
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (c: Coupon, next: 'ACTIVE' | 'PAUSED' | 'INACTIVE') => {
    try {
      await post(`/v1/staff/coupons/${c.id}/status`, { status: next });
      toast(`${c.code} set to ${next}.`);
      loadAll();
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  const archive = async (c: Coupon) => {
    if (!window.confirm(`Archive coupon ${c.code}? Historical bookings remain untouched.`)) return;
    try {
      await del(`/v1/staff/coupons/${c.id}`);
      toast(`${c.code} archived.`);
      loadAll();
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  if (couponsLoad.error && !couponsLoad.data) {
    return (
      <div className="page">
        <ErrorBox error={couponsLoad.error} onRetry={loadAll} />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="page">
        <Skeleton h={44} className="skel-title" />
        <div className="grid-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={96} />)}</div>
        <Skeleton h={260} />
      </div>
    );
  }

  return (
    <div className="page">
      {couponsLoad.error ? <ErrorBox error={couponsLoad.error} onRetry={loadAll} /> : null}
      <div className="page-head row spread" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div className="row gap-xs"><Tag size={18} className="gold-text" /><h1>Marketing · Coupons &amp; Discounts</h1></div>
          <p className="muted small">Single server-side discount engine powering Website, Android, and Paradise Assistant. Refundable deposits are never discounted.</p>
        </div>
        {canManage ? (
          <button className="btn btn-primary" onClick={openCreate}><Plus size={16} /> New coupon</button>
        ) : null}
      </div>

      {analytics ? (
        <div className="grid-4" style={{ marginBottom: 16 }}>
          <div className="card glass">
            <div className="muted small">Active / Total coupons</div>
            <div className="kpi num">{analytics.activeCoupons} / {analytics.totalCoupons}</div>
            <div className="muted tiny">Scheduled {analytics.scheduledCoupons} · Expired {analytics.expiredCoupons} · Exhausted {analytics.exhaustedCoupons}</div>
          </div>
          <div className="card glass">
            <div className="muted small">Redeemed discounts</div>
            <div className="kpi num">{analytics.totalRedemptions}</div>
            <div className="muted tiny">Total given: {rupees(analytics.totalDiscountGivenPaise)}</div>
          </div>
          <div className="card glass">
            <div className="muted small">Revenue with coupons</div>
            <div className="kpi num">{rupees(analytics.totalCouponRevenuePaise)}</div>
            <div className="muted tiny">Avg booking: {analytics.avgBookingValuePaise !== null ? rupees(analytics.avgBookingValuePaise) : '—'}</div>
          </div>
          <div className="card glass">
            <div className="muted small">Checkout funnel (non-redeemed)</div>
            <div className="kpi num">{analytics.appliedCheckoutCount}</div>
            <div className="muted tiny">Released/abandoned: {analytics.abandonedOrReleasedCount} · Failed: {analytics.failedAttemptCount}</div>
          </div>
        </div>
      ) : null}

      <div className="row spread" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <div className="chips">
          {STATUS_TABS.map((t) => (
            <button key={t} className={`chip ${statusTab === t ? 'on' : ''}`} onClick={() => setStatusTab(t)}>{t}</button>
          ))}
        </div>
        <div className="row gap-xs" style={{ minWidth: 220 }}>
          <Search size={15} className="muted" />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code or name…" />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card glass muted small">No coupons match this filter yet.</div>
      ) : (
        <div className="grid-2" style={{ gap: 12 }}>
          {filtered.map((c) => {
            const badge = c.discountType === 'PERCENTAGE' ? `${c.discountValue}% OFF` : c.discountType === 'FIXED' ? `${rupees(c.discountValue)} OFF` : 'FREE ADD-ON';
            const pillTone = c.effectiveStatus === 'ACTIVE' ? 'good' : c.effectiveStatus === 'SCHEDULED' ? 'warn' : c.effectiveStatus === 'EXPIRED' || c.effectiveStatus === 'EXHAUSTED' ? 'bad' : '';
            return (
              <div key={c.id} className="card glass" style={{ display: 'grid', gap: 8 }}>
                <div className="row spread" style={{ gap: 8 }}>
                  <div>
                    <div className="row gap-xs">
                      <b style={{ letterSpacing: '0.06em' }}>{c.code}</b>
                      <span className="pill pill-warn">{badge}</span>
                      <span className={`pill pill-${pillTone}`}>{c.effectiveStatus}</span>
                    </div>
                    <div className="small strong" style={{ marginTop: 4 }}>{c.name}</div>
                    {c.description ? <div className="muted tiny">{c.description}</div> : null}
                  </div>
                </div>
                <div className="muted tiny">
                  Scope: <b>{c.scope}</b>
                  {c.scope === 'CATEGORIES' ? ` (${c.applicableCategories.join(', ')})` : ''}
                  {c.scope === 'VEHICLES' ? ` (${c.applicableVehicleIds.length} cars)` : ''}
                  {c.applicableCities.length ? ` · Cities: ${c.applicableCities.join(', ')}` : ' · All branches'}
                </div>
                <div className="muted tiny num">
                  Redeemed: <b>{c.redeemedCount}</b>
                  {c.reservedCount ? ` (${c.reservedCount} reserved)` : ''}
                  {' / '}{c.unlimitedUses ? '∞' : c.maxTotalRedemptions ?? '—'}
                  {' · Discount given: '}{rupees(c.totalDiscountGivenPaise)}
                  {' · Failed: '}{c.failedAttempts}
                </div>
                <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                  <button className="btn btn-secondary" onClick={() => setSelectedHistory(selectedHistory === c.id ? null : c.id)}>History</button>
                  {canManage && c.status !== 'ARCHIVED' ? (
                    <>
                      <button className="btn btn-secondary" onClick={() => openEdit(c)}>Edit</button>
                      {c.status === 'ACTIVE' ? (
                        <button className="btn btn-secondary" onClick={() => void setStatus(c, 'PAUSED')}><Pause size={14} /> Pause</button>
                      ) : (
                        <button className="btn btn-primary" onClick={() => void setStatus(c, 'ACTIVE')}><Play size={14} /> Activate</button>
                      )}
                      <button className="btn btn-secondary" onClick={() => void archive(c)} aria-label="Archive coupon"><Archive size={14} /></button>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Usage History */}
      <section className="card glass" style={{ marginTop: 16 }}>
        <div className="row spread">
          <b>Coupon Usage History {selectedHistory ? '(filtered)' : '(recent)'}</b>
          {selectedHistory ? <button className="btn btn-secondary" onClick={() => setSelectedHistory(null)}>Show all</button> : null}
        </div>
        {redemptions.length === 0 ? (
          <p className="muted small" style={{ marginTop: 8 }}>No coupon reservations or redemptions recorded yet.</p>
        ) : (
          <div style={{ overflowX: 'auto', marginTop: 8 }}>
            <table className="table">
              <thead>
                <tr><th>Code</th><th>Booking</th><th>Car</th><th>Status</th><th>Discount</th><th>Final Payable</th></tr>
              </thead>
              <tbody>
                {redemptions.slice(0, 30).map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.couponCode}</b></td>
                    <td>{r.bookingReference ?? r.bookingId.slice(0, 8)}</td>
                    <td>{r.vehicleName ?? r.vehicleId}</td>
                    <td><span className={`pill pill-${r.status === 'REDEEMED' ? 'good' : r.status === 'RESERVED' ? 'warn' : ''}`}>{r.status}</span></td>
                    <td className="num">{rupees(r.discountPaise)}</td>
                    <td className="num">{rupees(r.finalPayablePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit ${editing.code}` : 'Create coupon'} wide>
        <form onSubmit={(e) => void submitForm(e)} style={{ display: 'grid', gap: 12 }}>
          <div className="grid-2" style={{ gap: 10 }}>
            <label className="field">
              <span className="field-label">Coupon code</span>
              <input
                className="input"
                value={form.code ?? ''}
                disabled={Boolean(form.autoGenerateCode)}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="PARADISE10"
              />
            </label>
            <label className="field">
              <span className="field-label">Coupon name</span>
              <input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Festive 10% Off" />
            </label>
          </div>
          {!editing ? (
            <label className="row gap-xs small">
              <input type="checkbox" checked={Boolean(form.autoGenerateCode)} onChange={(e) => setForm({ ...form, autoGenerateCode: e.target.checked })} />
              Auto-generate unique readable code
            </label>
          ) : null}
          <div className="grid-3" style={{ gap: 10 }}>
            <label className="field">
              <span className="field-label">Discount type</span>
              <select className="input" value={form.discountType} onChange={(e) => setForm({ ...form, discountType: e.target.value as CouponDiscountType })}>
                <option value="PERCENTAGE">Percentage (%)</option>
                <option value="FIXED">Fixed amount (₹)</option>
                <option value="FREE_ADDON">Free add-on</option>
              </select>
            </label>
            {form.discountType !== 'FREE_ADDON' ? (
              <label className="field">
                <span className="field-label">{form.discountType === 'PERCENTAGE' ? 'Percent (1–100)' : 'Amount (₹)'}</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={form.discountType === 'PERCENTAGE' ? 100 : 100000}
                  value={form.discountType === 'PERCENTAGE' ? form.discountValue : Math.round(form.discountValue / 100)}
                  onChange={(e) => setForm({ ...form, discountValue: form.discountType === 'PERCENTAGE' ? Number(e.target.value) : Number(e.target.value) * 100 })}
                />
              </label>
            ) : (
              <label className="field">
                <span className="field-label">Add-on benefit</span>
                <input className="input" value={form.addonBenefit ?? ''} onChange={(e) => setForm({ ...form, addonBenefit: e.target.value })} placeholder="Free GPS mount" />
              </label>
            )}
            <label className="field">
              <span className="field-label">Max discount cap (₹, optional)</span>
              <input
                className="input"
                type="number"
                min={0}
                value={form.maxDiscountPaise !== null && form.maxDiscountPaise !== undefined ? Math.round(form.maxDiscountPaise / 100) : ''}
                onChange={(e) => setForm({ ...form, maxDiscountPaise: e.target.value === '' ? null : Number(e.target.value) * 100 })}
              />
            </label>
          </div>
          <div className="grid-3" style={{ gap: 10 }}>
            <label className="field">
              <span className="field-label">Scope</span>
              <select className="input" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value as CouponScope })}>
                <option value="ALL">All eligible cars</option>
                <option value="VEHICLES">Particular cars</option>
                <option value="CATEGORIES">Vehicle categories</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Min booking (₹)</span>
              <input className="input" type="number" min={0} value={Math.round((form.minBookingPaise ?? 0) / 100)} onChange={(e) => setForm({ ...form, minBookingPaise: Number(e.target.value) * 100 })} />
            </label>
            <label className="field">
              <span className="field-label">Max uses / customer</span>
              <input className="input" type="number" min={1} value={form.maxUsesPerCustomer ?? ''} onChange={(e) => setForm({ ...form, maxUsesPerCustomer: e.target.value === '' ? null : Number(e.target.value) })} />
            </label>
          </div>
          {form.scope === 'CATEGORIES' ? (
            <div className="chips">
              {CATEGORIES.map((cat) => {
                const selected = (form.applicableCategories ?? []).includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    className={`chip ${selected ? 'on' : ''}`}
                    onClick={() => setForm({ ...form, applicableCategories: selected ? (form.applicableCategories ?? []).filter((x) => x !== cat) : [...(form.applicableCategories ?? []), cat] })}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          ) : null}
          {form.scope === 'VEHICLES' ? (
            <div style={{ display: 'grid', gap: 6 }}>
              <input className="input" placeholder="Filter cars by model, reg or ID…" value={vehFilter} onChange={(e) => setVehFilter(e.target.value)} />
              <div className="chips" style={{ maxHeight: 140, overflowY: 'auto' }}>
                {uniqueModels.map((v) => {
                  const selected = (form.applicableVehicleIds ?? []).includes(v.vehicleId);
                  return (
                    <button
                      key={v.vehicleId}
                      type="button"
                      className={`chip ${selected ? 'on' : ''}`}
                      onClick={() => setForm({ ...form, applicableVehicleIds: selected ? (form.applicableVehicleIds ?? []).filter((x) => x !== v.vehicleId) : [...(form.applicableVehicleIds ?? []), v.vehicleId] })}
                    >
                      {v.name}{v.regs[0] ? ` · ${v.regs[0]}` : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
            <span className="muted tiny">Cities (empty = all):</span>
            {CITIES.map((ct) => {
              const selected = (form.applicableCities ?? []).includes(ct);
              return (
                <button
                  key={ct}
                  type="button"
                  className={`chip ${selected ? 'on' : ''}`}
                  onClick={() => setForm({ ...form, applicableCities: selected ? (form.applicableCities ?? []).filter((x) => x !== ct) : [...(form.applicableCities ?? []), ct] })}
                >
                  {ct}
                </button>
              );
            })}
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <label className="field">
              <span className="field-label">Start date</span>
              <input className="input" type="date" value={form.startsAt ? form.startsAt.slice(0, 10) : ''} onChange={(e) => setForm({ ...form, startsAt: e.target.value ? `${e.target.value}T00:00:00+05:30` : null })} />
            </label>
            <label className="field">
              <span className="field-label">Expiry date</span>
              <input className="input" type="date" value={form.expiresAt ? form.expiresAt.slice(0, 10) : ''} onChange={(e) => setForm({ ...form, expiresAt: e.target.value ? `${e.target.value}T23:59:59+05:30` : null })} />
            </label>
          </div>
          <div className="grid-3" style={{ gap: 10, alignItems: 'end' }}>
            <label className="row gap-xs small">
              <input type="checkbox" checked={Boolean(form.unlimitedUses)} onChange={(e) => setForm({ ...form, unlimitedUses: e.target.checked, maxTotalRedemptions: e.target.checked ? null : 100 })} />
              Unlimited redemptions
            </label>
            {!form.unlimitedUses ? (
              <label className="field">
                <span className="field-label">Total redemption limit</span>
                <input className="input" type="number" min={1} value={form.maxTotalRedemptions ?? 100} onChange={(e) => setForm({ ...form, maxTotalRedemptions: Number(e.target.value) })} />
              </label>
            ) : <div />}
            <label className="row gap-xs small">
              <input type="checkbox" checked={Boolean(form.newCustomersOnly)} onChange={(e) => setForm({ ...form, newCustomersOnly: e.target.checked, existingCustomersOnly: false })} />
              New customers only
            </label>
          </div>
          <div className="row spread" style={{ marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Create coupon'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
