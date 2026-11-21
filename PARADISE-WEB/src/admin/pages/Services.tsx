import { useState } from 'react';
import { AlertOctagon, Clock, Receipt, Wrench } from 'lucide-react';
import type { FleetUnit, ServiceOverview, User } from '../../../../shared/api-types';
import { get } from '../api';
import { ServiceForm } from '../forms';
import { dateIst, dayLabel, km, navigate, rupees, SERVICE_TYPES, useLoad } from '../lib';
import { Button, Card, CarThumb, Empty, ErrorBox, Pill, ServiceBar, Skeleton, Stat } from '../ui';
import { openFile } from './Car';

function UnitList({ units, onService }: { units: FleetUnit[]; onService?: (u: FleetUnit) => void }) {
  return (
    <div className="list">
      {units.map((u) => (
        <div className="list-row" key={u.unitId}>
          <CarThumb src={u.imageUrl} alt={u.name} className="thumb-sm" />
          <button className="grow text-left" onClick={() => navigate(`/car/${u.unitId}`)}>
            <div className="strong">{u.name}</div>
            <div className="muted small">
              {u.registrationNumber ?? 'No registration'} · {km(u.odometerKm)}
              {u.nextServiceDueOn ? ` · due by ${dayLabel(u.nextServiceDueOn)}` : ''}
              {u.state === 'MAINTENANCE' && u.current ? ` · until ${dateIst(u.current.to, true)} · ${u.current.note ?? ''}` : ''}
            </div>
            {u.state !== 'MAINTENANCE' ? <ServiceBar u={u} /> : null}
          </button>
          {onService ? (
            <Button onClick={() => onService(u)}>
              <Wrench size={15} /> Record
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function Services({ user }: { user: User }) {
  const data = useLoad<ServiceOverview>('svc-page', () => get('/v1/staff/services'));
  const [servicing, setServicing] = useState<FleetUnit | null>(null);
  const canManage = user.role === 'ADMIN' || user.permissions.includes('vehicles:manage');
  const d = data.data;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Maintenance</p>
          <h1>Service</h1>
        </div>
      </div>
      {data.error && !d ? (
        <ErrorBox error={data.error} onRetry={data.reload} />
      ) : !d ? (
        <Skeleton h={300} />
      ) : (
        <>
          <div className="grid-3">
            <Stat label="Overdue" value={d.overdue.length} tone={d.overdue.length ? 'bad' : 'good'} icon={<AlertOctagon size={15} />} sub="Past the due km or date" />
            <Stat label="Due soon" value={d.dueSoon.length} tone={d.dueSoon.length ? 'warn' : undefined} icon={<Clock size={15} />} sub="Within 1,000 km or 14 days" />
            <Stat label="In the workshop" value={d.inMaintenance.length} icon={<Wrench size={15} />} sub="Cannot be booked right now" />
          </div>
          <div className="grid-2">
            <Card>
              <div className="card-head">
                <h3>Overdue</h3>
              </div>
              {d.overdue.length ? <UnitList units={d.overdue} onService={canManage ? setServicing : undefined} /> : <p className="muted">Nothing overdue.</p>}
            </Card>
            <Card>
              <div className="card-head">
                <h3>Due soon</h3>
              </div>
              {d.dueSoon.length ? <UnitList units={d.dueSoon} onService={canManage ? setServicing : undefined} /> : <p className="muted">No service due in the next 1,000 km or 14 days.</p>}
            </Card>
          </div>
          <Card>
            <div className="card-head">
              <h3>Under maintenance now</h3>
            </div>
            {d.inMaintenance.length ? <UnitList units={d.inMaintenance} /> : <p className="muted">Every car is out of the workshop.</p>}
          </Card>
          <Card className="flush">
            <div className="card-head pad">
              <h3>Recent service entries</h3>
            </div>
            {d.recent.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Car</th>
                      <th>Type</th>
                      <th className="r">Odometer</th>
                      <th>Centre</th>
                      <th className="r">Cost</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {d.recent.map((s) => (
                      <tr key={s.id} className={`clickable ${s.voided ? 'voided' : ''}`} onClick={() => navigate(`/car/${s.unitId}`)}>
                        <td>{dayLabel(s.servicedOn)}</td>
                        <td>
                          <div className="strong">{s.unitName}</div>
                          <div className="muted small">{s.registrationNumber ?? ''}</div>
                        </td>
                        <td>
                          {SERVICE_TYPES[s.serviceType]}
                          {s.voided ? <Pill tone="bad">voided</Pill> : null}
                        </td>
                        <td className="r num">{km(s.odometerKm)}</td>
                        <td className="small">{s.serviceCentre ?? '—'}</td>
                        <td className="r num">{rupees(s.costPaise + s.additionalCostPaise)}</td>
                        <td className="r">
                          {s.receiptPath ? (
                            <button
                              className="icon-btn"
                              title="Open receipt"
                              onClick={(e) => {
                                e.stopPropagation();
                                void openFile(s.receiptPath!);
                              }}
                            >
                              <Receipt size={16} />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty icon={<Wrench size={22} />} title="No services recorded yet" body="Open a car and record its last service so reminders are accurate." />
            )}
          </Card>
        </>
      )}
      {servicing ? (
        <ServiceForm
          unit={servicing}
          open
          onClose={() => setServicing(null)}
          onSaved={() => {
            data.reload();
          }}
        />
      ) : null}
    </div>
  );
}
