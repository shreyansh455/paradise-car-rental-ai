import { GoldBeam } from '../../shared/GoldBeam';
import { useState } from 'react';
import { ArrowLeft, Ban, FileText, History, Pencil, Plus, Receipt, ShieldOff, Undo2, Wrench } from 'lucide-react';
import type { FleetUnitDetail, User } from '../../../../shared/api-types';
import { fileUrl, get, post } from '../api';
import { ComboChart } from '../charts';
import { EditCarForm, ExpenseForm, MaintenanceForm, releaseBlock, ServiceForm, VoidForm } from '../forms';
import { BOOKING_STATUS, cityName, dateIst, dayLabel, errorText, EXPENSE_CATEGORIES, km, monthLabel, navigate, rupees, SERVICE_TYPES, STATE, useLoad } from '../lib';
import { Button, Card, CarThumb, Empty, ErrorBox, Pill, Segmented, ServiceBar, Skeleton, Stat, toast } from '../ui';

type Tab = 'profile' | 'bookings' | 'services' | 'expenses' | 'revenue' | 'odometer' | 'history';

const READING: Record<string, string> = { PICKUP: 'Pickup', RETURN: 'Return', SERVICE: 'Service', CORRECTION: 'Correction', MANUAL: 'Entered' };

export async function openFile(path: string) {
  // Open the window first (synchronously) so popup blockers allow it, then load the authorised file into it.
  const w = window.open('', '_blank');
  try {
    const url = await fileUrl(path);
    if (w) {
      w.opener = null;
      w.location.href = url;
    } else window.location.href = url;
    // Customer ID images must not stay addressable in this tab for its whole life: the opened page keeps what it shows.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    w?.close();
    toast(errorText(e), 'bad');
  }
}

export function CarProfile({ id, user }: { id: string; user: User }) {
  const unit = useLoad<FleetUnitDetail>(`unit:${id}`, () => get(`/v1/staff/units/${id}`));
  const [tab, setTab] = useState<Tab>('bookings');
  const [modal, setModal] = useState<null | 'edit' | 'service' | 'expense' | 'maintenance'>(null);
  const [voiding, setVoiding] = useState<{ kind: 'services' | 'expenses'; id: string } | null>(null);
  const u = unit.data;
  const isAdmin = user.role === 'ADMIN';
  const canManage = isAdmin || user.permissions.includes('vehicles:manage');
  const money = u?.revenueTotalPaise !== null && u?.revenueTotalPaise !== undefined;

  if (unit.error && !u) return <div className="page"><ErrorBox error={unit.error} onRetry={unit.reload} /></div>;
  if (!u)
    return (
      <div className="page">
        <Skeleton h={260} />
        <Skeleton h={120} />
      </div>
    );
  const st = STATE[u.state];

  return (
    <div className="page">
      <button className="back" onClick={() => navigate('/fleet')}>
        <ArrowLeft size={16} /> Fleet
      </button>
      <GoldBeam>
      <Card className="car-hero" glow>
        <CarThumb src={u.imageUrl} alt={u.name} className="thumb-xl" />
        <div className="car-hero-text">
          <div className="row gap-xs wrap">
            <Pill tone={st.tone}>{st.label}</Pill>
            {u.serviceAlert !== 'OK' ? <Pill tone={u.serviceAlert === 'OVERDUE' ? 'bad' : 'warn'}>{u.serviceAlert === 'OVERDUE' ? 'Service overdue' : 'Service due soon'}</Pill> : null}
          </div>
          <h1>{u.name}</h1>
          <p className="muted">
            {u.brand} · {u.category} · {u.fuel} · {u.transmission} · {u.seats} seats
          </p>
          <p className="car-reg">
            {u.registrationNumber ?? <span className="warn-text">No registration number</span>} {u.color ? `· ${u.color}` : ''} · {cityName(u.homeCity)}
          </p>
          {u.current ? (
            <p className="small">
              {u.current.bookingId ? (
                <a href={`#/bookings/${u.current.bookingId}`} className="link">
                  {u.current.reference} · with {u.current.drivenBy ?? u.current.customerName} until {dateIst(u.current.to, true)}
                </a>
              ) : (
                <>In the workshop until {dateIst(u.current.to, true)} · {u.current.note}</>
              )}
            </p>
          ) : u.nextBooking ? (
            <p className="small muted">
              Next: <a className="link" href={`#/bookings/${u.nextBooking.bookingId}`}>{u.nextBooking.reference}</a> · {u.nextBooking.customerName} · {dateIst(u.nextBooking.pickupAt, true)}
            </p>
          ) : null}
          {canManage ? (
            <div className="row gap-xs wrap actions">
              <Button onClick={() => setModal('edit')}>
                <Pencil size={15} /> Edit car
              </Button>
              <Button variant="primary" onClick={() => setModal('service')}>
                <Wrench size={15} /> Record service
              </Button>
              {money ? (
                <Button onClick={() => setModal('expense')}>
                  <Plus size={15} /> Add expense
                </Button>
              ) : null}
              {u.state === 'MAINTENANCE' && u.current?.allocationId ? (
                <Button
                  onClick={async () => {
                    try {
                      await releaseBlock(u.current!.allocationId!);
                      toast('Maintenance ended. The car can be booked again.');
                      unit.reload();
                    } catch (e) {
                      toast(errorText(e), 'bad');
                    }
                  }}
                >
                  <ShieldOff size={15} /> End maintenance
                </Button>
              ) : u.status === 'ACTIVE' ? (
                <Button onClick={() => setModal('maintenance')}>
                  <Ban size={15} /> Under maintenance
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>
      </GoldBeam>

      <div className="kpi-strip">
        <Stat label="Odometer" value={km(u.odometerKm)} />
        <Stat label="Driven on rentals" value={km(u.totalKmDriven)} />
        <Stat label="Completed bookings" value={u.completedBookings} sub={`${u.trips} paid trips`} />
        <Stat label="Rental days" value={u.rentalDays} />
        {money ? (
          <>
            <Stat label="Revenue" value={rupees(u.revenueTotalPaise)} tone="gold" />
            <Stat label="Expenses" value={rupees(u.expensesTotalPaise)} />
            <Stat label="Net earnings" value={rupees(u.netEarningsPaise)} tone={(u.netEarningsPaise ?? 0) < 0 ? 'bad' : 'good'} />
            <Stat label="Maintenance / km" value={u.maintenanceCostPerKmPaise !== null ? rupees(u.maintenanceCostPerKmPaise) : '—'} />
          </>
        ) : null}
      </div>

      <Card>
        <div className="card-head">
          <h3>Service</h3>
          <span className="muted small">
            Every {km(u.serviceIntervalKm)} · last {u.lastServiceKm !== null ? `${km(u.lastServiceKm)} on ${dayLabel(u.lastServiceOn)}` : 'not recorded'} · next at {km(u.nextServiceDueKm)}
            {u.nextServiceDueOn ? ` or ${dayLabel(u.nextServiceDueOn)}` : ''}
          </span>
        </div>
        <ServiceBar u={u} />
        {u.maintenance.length ? (
          <div className="list mt">
            {u.maintenance.map((m) => (
              <div className="list-row static" key={m.id}>
                <Wrench size={16} />
                <div className="grow small">
                  Blocked {dateIst(m.from, true)} → {dateIst(m.to, true)} · {m.note}
                </div>
                {canManage ? (
                  <Button
                    variant="ghost"
                    onClick={async () => {
                      try {
                        await releaseBlock(m.id);
                        toast('Block removed');
                        unit.reload();
                      } catch (e) {
                        toast(errorText(e), 'bad');
                      }
                    }}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      {(u.expiryAlerts ?? []).length ? (
        <Card className="note-warn" style={{ padding: '12px 16px' }}>
          <div className="row gap-xs wrap">
            {(u.expiryAlerts ?? []).map((a) => (
              <Pill key={a.kind} tone={a.status === 'EXPIRED' ? 'bad' : 'warn'}>{a.detail}</Pill>
            ))}
          </div>
        </Card>
      ) : null}

      <div className="tabs-row">
        <Segmented<Tab>
          options={[
            { key: 'profile', label: 'Profile' },
            { key: 'bookings', label: `Bookings` },
            { key: 'services', label: 'Services' },
            ...(money ? [{ key: 'expenses' as Tab, label: 'Expenses' }, { key: 'revenue' as Tab, label: 'Revenue' }] : []),
            { key: 'odometer', label: 'Odometer' },
            { key: 'history', label: 'History' },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {tab === 'profile' ? (
        <div className="grid-2" style={{ gap: 16 }}>
          <Card>
            <div className="card-head"><h3>Basic & Identity</h3></div>
            <div className="kv-grid">
              <div><span>Brand</span><b>{u.brand}</b></div>
              <div><span>Model</span><b>{u.name}</b></div>
              <div><span>Variant</span><b>{u.variant ?? '—'}</b></div>
              <div><span>Category</span><b>{u.category}</b></div>
              <div><span>Fuel / Transmission</span><b>{u.fuel} · {u.transmission}</b></div>
              <div><span>Seats</span><b>{u.seats}</b></div>
              <div><span>Colour</span><b>{u.color ?? '—'}</b></div>
              <div><span>Fleet ID</span><b>{u.fleetCode ?? '—'}</b></div>
              <div><span>Nickname</span><b>{u.nickname ?? '—'}</b></div>
              <div><span>Model / Mfg Year</span><b>{u.modelYear ?? '—'} / {u.manufacturingYear ?? '—'}</b></div>
              <div><span>Registration No.</span><b>{u.registrationNumber ?? '—'}</b></div>
              <div><span>Registration Date</span><b>{u.registrationDate ? dayLabel(u.registrationDate) : '—'}</b></div>
              <div><span>Chassis No.</span><b>{u.chassisNumber ?? '—'}</b></div>
              <div><span>Engine No.</span><b>{u.engineNumber ?? '—'}</b></div>
              <div><span>VIN</span><b>{u.vin ?? '—'}</b></div>
              <div>
                <span>RC Document</span>
                <b>{u.rcDocumentPath ? <button className="link" onClick={() => void openFile(u.rcDocumentPath!)}>View RC</button> : 'Not uploaded'}</b>
              </div>
            </div>
          </Card>
          <Card>
            <div className="card-head"><h3>Legal & Insurance</h3></div>
            <div className="kv-grid">
              <div><span>RC Status</span><b>{u.rcStatus ?? '—'}</b></div>
              <div><span>Insurance Provider</span><b>{u.insuranceProvider ?? '—'}</b></div>
              <div><span>Policy Number</span><b>{u.insurancePolicyNumber ?? '—'}</b></div>
              <div><span>Insurance Start</span><b>{u.insuranceStartDate ? dayLabel(u.insuranceStartDate) : '—'}</b></div>
              <div><span>Insurance Expiry</span><b>{u.insuranceExpiryDate ? dayLabel(u.insuranceExpiryDate) : '—'}</b></div>
              <div><span>PUC Number</span><b>{u.pucNumber ?? '—'}</b></div>
              <div><span>PUC Expiry</span><b>{u.pucExpiryDate ? dayLabel(u.pucExpiryDate) : '—'}</b></div>
              <div><span>Fitness Expiry</span><b>{u.fitnessExpiryDate ? dayLabel(u.fitnessExpiryDate) : '—'}</b></div>
              <div><span>Road Tax Valid</span><b>{u.roadTaxValidUntil ? dayLabel(u.roadTaxValidUntil) : '—'}</b></div>
              <div><span>Permit Valid</span><b>{u.permitValidUntil ? dayLabel(u.permitValidUntil) : '—'}</b></div>
            </div>
          </Card>
          <Card>
            <div className="card-head"><h3>Commercial & Pricing</h3></div>
            <div className="kv-grid">
              <div><span>Daily Price</span><b>{rupees(u.basePricePaise)}</b></div>
              <div><span>Weekend Price</span><b>{u.weekendPricePaise !== null ? rupees(u.weekendPricePaise) : '—'}</b></div>
              <div><span>Seasonal Price</span><b>{u.seasonalPricePaise !== null ? rupees(u.seasonalPricePaise) : '—'}</b></div>
              <div><span>Security Deposit</span><b>{rupees(u.securityDepositPaise)}</b></div>
              <div><span>Min / Max Days</span><b>{u.minRentalDays ?? '—'} / {u.maxRentalDays ?? '—'}</b></div>
              {money ? (
                <>
                  <div><span>Acquisition Cost</span><b>{u.acquisitionCostPaise !== null ? rupees(u.acquisitionCostPaise) : '—'}</b></div>
                  <div><span>Estimated Value</span><b>{u.estimatedValuePaise !== null ? rupees(u.estimatedValuePaise) : '—'}</b></div>
                  <div><span>Total Maintenance</span><b>{rupees(u.maintenanceTotalPaise)}</b></div>
                </>
              ) : null}
            </div>
          </Card>
          <Card>
            <div className="card-head"><h3>Operations & Condition</h3></div>
            <div className="kv-grid">
              <div><span>Branch</span><b>{cityName(u.homeCity)}</b></div>
              <div><span>Parking Location</span><b>{u.parkingLocation ?? '—'}</b></div>
              <div><span>Odometer</span><b>{km(u.odometerKm)}</b></div>
              <div><span>Previous Odometer</span><b>{u.previousOdometerKm !== null ? km(u.previousOdometerKm) : '—'}</b></div>
              <div><span>Tyre Condition</span><b>{u.tyreCondition ?? '—'}</b></div>
              <div><span>Battery Condition</span><b>{u.batteryCondition ?? '—'}</b></div>
              <div><span>GPS Tracker</span><b>{u.gpsTracker ? `${u.gpsTracker.deviceId} (${u.gpsTracker.provider})` : 'Not paired'}</b></div>
              <div><span>Last GPS Fix</span><b>{u.gpsTracker?.lastFixAt ? dateIst(u.gpsTracker.lastFixAt, true) : '—'}</b></div>
            </div>
            {u.notes ? <p className="muted small mt">Notes: {u.notes}</p> : null}
          </Card>
        </div>
      ) : null}

      {tab === 'bookings' ? (
        <Card className="flush">
          {u.bookings.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Booking</th>
                    <th>Driven by</th>
                    <th>Out → in</th>
                    <th className="r">Km</th>
                    <th className="r">Days</th>
                    {money ? <th className="r">Earned</th> : null}
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {u.bookings.map((b) => (
                    <tr key={b.bookingId} onClick={() => navigate(`/bookings/${b.bookingId}`)} className="clickable">
                      <td>
                        <div className="strong">{b.reference}</div>
                        <div className="muted small">{dateIst(b.pickupAt)} → {dateIst(b.dropAt)}</div>
                      </td>
                      <td>
                        <div>{b.drivenBy ?? b.customerName}</div>
                        <div className="muted small">{b.customerPhone}</div>
                      </td>
                      <td className="num small">
                        {b.odometerOutKm !== null ? b.odometerOutKm.toLocaleString('en-IN') : '—'} → {b.odometerInKm !== null ? b.odometerInKm.toLocaleString('en-IN') : '—'}
                        {b.photoCount ? <div className="muted small">{b.photoCount} photos</div> : null}
                      </td>
                      <td className="r num">{b.kmDriven !== null ? b.kmDriven.toLocaleString('en-IN') : '—'}</td>
                      <td className="r num">{b.rentalDays}</td>
                      {money ? <td className="r num">{rupees(b.earnedPaise)}</td> : null}
                      <td>
                        <Pill tone={BOOKING_STATUS[b.status].tone}>{BOOKING_STATUS[b.status].label}</Pill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No bookings yet" body="Trips with this car will appear here with km out, km in and who drove." />
          )}
        </Card>
      ) : null}

      {tab === 'services' ? (
        <Card className="flush">
          {u.services.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th className="r">Odometer</th>
                    <th>Centre · parts</th>
                    <th>Next due</th>
                    {money ? <th className="r">Cost</th> : null}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {u.services.map((s) => (
                    <tr key={s.id} className={s.voided ? 'voided' : ''}>
                      <td>{dayLabel(s.servicedOn)}</td>
                      <td>
                        {SERVICE_TYPES[s.serviceType]}
                        {s.voided ? <div className="small bad-text">Voided: {s.voidReason}</div> : null}
                      </td>
                      <td className="r num">{km(s.odometerKm)}</td>
                      <td className="small">
                        <div>{s.serviceCentre ?? '—'}</div>
                        <div className="muted">{[s.partsReplaced, s.note].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="small">{[s.nextDueKm !== null ? km(s.nextDueKm) : null, s.nextDueOn ? dayLabel(s.nextDueOn) : null].filter(Boolean).join(' · ') || '—'}</td>
                      {money ? (
                        <td className="r num">
                          {rupees(s.costPaise + s.additionalCostPaise)}
                          {s.additionalCostPaise ? <div className="muted small">incl. {rupees(s.additionalCostPaise)} extra</div> : null}
                        </td>
                      ) : null}
                      <td className="r nowrap">
                        {s.receiptPath ? (
                          <button className="icon-btn" title="Open receipt" onClick={() => void openFile(s.receiptPath!)}>
                            <Receipt size={16} />
                          </button>
                        ) : null}
                        {isAdmin && !s.voided ? (
                          <button className="icon-btn" title="Void entry" onClick={() => setVoiding({ kind: 'services', id: s.id })}>
                            <Ban size={16} />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={<Wrench size={22} />} title="No services recorded" body="Record the last service so reminders are accurate." />
          )}
        </Card>
      ) : null}

      {tab === 'expenses' && money ? (
        <Card className="flush">
          {u.expenses.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Paid to · note</th>
                    <th className="r">Amount</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {u.expenses.map((e) => (
                    <tr key={e.id} className={e.voided ? 'voided' : ''}>
                      <td>{dayLabel(e.spentOn)}</td>
                      <td>
                        {EXPENSE_CATEGORIES[e.category]}
                        {e.voided ? <div className="small bad-text">Voided: {e.voidReason}</div> : null}
                      </td>
                      <td className="small">{[e.vendor, e.description].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="r num">{rupees(e.amountPaise)}</td>
                      <td className="r nowrap">
                        {e.receiptPath ? (
                          <button className="icon-btn" title="Open receipt" onClick={() => void openFile(e.receiptPath!)}>
                            <FileText size={16} />
                          </button>
                        ) : null}
                        {isAdmin && !e.voided ? (
                          <button className="icon-btn" title="Void entry" onClick={() => setVoiding({ kind: 'expenses', id: e.id })}>
                            <Ban size={16} />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No other expenses" body="Insurance, road tax, permits, fuel and cleaning go here." />
          )}
        </Card>
      ) : null}

      {tab === 'revenue' && money ? (
        <Card>
          <ComboChart points={[...u.months].reverse().map((m) => ({ label: monthLabel(m.month), revenue: m.revenuePaise ?? 0, expenses: m.expensesPaise ?? 0, net: m.netPaise ?? 0 }))} />
          <div className="table-wrap mt">
            <table className="table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="r">Trips</th>
                  <th className="r">Km</th>
                  <th className="r">Revenue</th>
                  <th className="r">Expenses</th>
                  <th className="r">Net</th>
                </tr>
              </thead>
              <tbody>
                {u.months.map((m) => (
                  <tr key={m.month}>
                    <td>{monthLabel(m.month)}</td>
                    <td className="r num">{m.trips}</td>
                    <td className="r num">{m.kmDriven.toLocaleString('en-IN')}</td>
                    <td className="r num">{rupees(m.revenuePaise)}</td>
                    <td className="r num">{rupees(m.expensesPaise)}</td>
                    <td className={`r num strong ${(m.netPaise ?? 0) < 0 ? 'bad-text' : ''}`}>{rupees(m.netPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {tab === 'odometer' ? (
        <Card className="flush">
          {u.odometer.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Reading</th>
                    <th className="r">Km</th>
                    <th className="r">Before</th>
                    <th>Reason · booking</th>
                    <th>By</th>
                  </tr>
                </thead>
                <tbody>
                  {u.odometer.map((r) => (
                    <tr key={r.id}>
                      <td className="small">{dateIst(r.recordedAt, true)}</td>
                      <td>
                        <Pill tone={r.kind === 'CORRECTION' ? 'warn' : r.kind === 'SERVICE' ? 'info' : 'muted'}>{READING[r.kind] ?? r.kind}</Pill>
                      </td>
                      <td className="r num strong">{r.readingKm.toLocaleString('en-IN')}</td>
                      <td className="r num muted">{r.previousKm !== null ? r.previousKm.toLocaleString('en-IN') : '—'}</td>
                      <td className="small">
                        {r.reason ?? ''}
                        {r.bookingReference ? (
                          <>
                            {r.reason ? ' · ' : ''}
                            <a className="link" href={`#/bookings/${r.bookingId}`}>
                              {r.bookingReference}
                            </a>
                          </>
                        ) : null}
                      </td>
                      <td className="small muted">{r.recordedBy ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No readings yet" body="Every pickup, return, service and correction is kept here permanently." />
          )}
        </Card>
      ) : null}

      {tab === 'history' ? (
        <Card className="flush">
          {(u.changeHistory ?? []).length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Field</th>
                    <th>Change</th>
                    <th>Source · By</th>
                    <th>Reason / Command</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(u.changeHistory ?? []).map((h) => (
                    <tr key={h.id}>
                      <td className="small">{dateIst(h.createdAt, true)}</td>
                      <td>
                        <div className="strong">{h.fieldLabel}</div>
                        {h.verified ? <Pill tone="good">Verified</Pill> : null}
                      </td>
                      <td className="small">
                        <span className="muted">{h.oldDisplay}</span> → <b>{h.newDisplay}</b>
                      </td>
                      <td className="small">
                        <div>{h.source}</div>
                        <div className="muted">{h.adminName ?? 'System'}</div>
                      </td>
                      <td className="small muted">{[h.reason, h.originalCommand].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="r nowrap">
                        {canManage && h.source !== 'UNDO' && !h.revertedChangeId ? (
                          <button
                            className="icon-btn"
                            title="Undo this change"
                            onClick={async () => {
                              try {
                                const res = await post<{ unit: FleetUnitDetail }>(`/v1/staff/vehicle-changes/${h.id}/undo`, { reason: `Undone from web admin for ${h.fieldLabel}` });
                                toast(`Reverted ${h.fieldLabel}`);
                                unit.setData(res.unit);
                              } catch (err) {
                                toast(errorText(err), 'bad');
                              }
                            }}
                          >
                            <Undo2 size={15} />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={<History size={22} />} title="No profile updates yet" body="Every field edit, AI assistant update, correction and undo is recorded here permanently." />
          )}
        </Card>
      ) : null}

      {modal === 'edit' ? <EditCarForm unit={u} user={user} open onClose={() => setModal(null)} onSaved={unit.setData} /> : null}
      {modal === 'service' ? <ServiceForm unit={u} open onClose={() => setModal(null)} onSaved={unit.setData} /> : null}
      {modal === 'expense' ? <ExpenseForm unit={u} open onClose={() => setModal(null)} onSaved={unit.setData} /> : null}
      {modal === 'maintenance' ? <MaintenanceForm unit={u} open onClose={() => setModal(null)} onSaved={unit.reload} /> : null}
      {voiding ? <VoidForm open kind={voiding.kind} id={voiding.id} onClose={() => setVoiding(null)} onSaved={unit.setData} /> : null}
    </div>
  );
}
