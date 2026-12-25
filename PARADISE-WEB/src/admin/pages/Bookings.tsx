import { memo, useEffect, useState, type FormEvent } from 'react';
import { Camera, CarFront, Check, ImagePlus, KeyRound, Search, Undo2, X } from 'lucide-react';
import type { BookingPhoto, BookingStatus, FuelLevel, HandoverChecklist, Paginated, StaffBooking, StaffBookingDocument, User } from '../../../../shared/api-types';
import { ApiError, fileUrl, get, post, qs, upload } from '../api';
import { BOOKING_STATUS, CITIES, dateIst, errorText, km, localInputNow, localInputToIso, navigate, refreshLoad, rupees, toInt, toPaise, useLoad, useSectionState } from '../lib';
import { Button, Card, Empty, ErrorBox, Field, Input, Modal, Pill, Segmented, Skeleton, TextArea, toast } from '../ui';
import { DocumentGallery } from '../components/DocumentViewer';

type Filter = BookingStatus | 'ALL';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'IN_REVIEW', label: 'To review' },
  { key: 'APPROVED', label: 'Awaiting payment' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'ON_RENT', label: 'On trip' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'EXPIRED', label: 'Expired' },
  { key: 'ALL', label: 'All' },
];

const BookingRow = memo(function BookingRow({ b }: { b: StaffBooking }) {
  return (
    <button className="list-row booking-row" onClick={() => navigate(`/bookings/${b.id}`)}>
      <div className="booking-ref">
        <div className="strong">{b.reference}</div>
        <div className="muted small">{b.channel.replace('_', '-').toLowerCase()}</div>
      </div>
      <div className="grow">
        <div className="strong truncate">
          {b.vehicle.name} {b.unitRegistration ? <span className="muted">· {b.unitRegistration}</span> : null}
        </div>
        <div className="muted small truncate">
          {b.customer.name} · {dateIst(b.pickupAt, true)} → {dateIst(b.dropAt, true)}
        </div>
      </div>
      <div className="booking-right">
        <Pill tone={BOOKING_STATUS[b.status].tone}>{BOOKING_STATUS[b.status].label}</Pill>
        <span className="num small muted">{rupees(b.breakdown.payablePaise)}</span>
      </div>
    </button>
  );
});

export function Bookings({ user, openId }: { user: User; openId?: string }) {
  const [filter, setFilter] = useSectionState<Filter>('bookings:filter', 'IN_REVIEW');
  const [city, setCity] = useSectionState('bookings:city', '');
  const [q, setQ] = useSectionState('bookings:q', '');
  const [term, setTerm] = useState(() => q.trim());
  const [extraItems, setExtraItems] = useState<StaffBooking[]>([]);
  const [extraCursor, setExtraCursor] = useState<string | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 260);
    return () => clearTimeout(t);
  }, [q]);

  const queryKey = `b:${filter}:${city}:${term}`;
  useEffect(() => {
    setExtraItems([]);
    setExtraCursor(undefined);
  }, [queryKey]);

  const list = useLoad<Paginated<StaffBooking>>(
    queryKey,
    () =>
      get(
        `/v1/staff/bookings${qs({
          status: filter === 'ALL' ? undefined : filter,
          city: city || undefined,
          q: term || undefined,
          limit: 50,
        })}`,
      ),
    { events: ['booking:created', 'booking:updated', 'booking:cancelled', 'payment:updated', 'refund:requested'], pollMs: 20_000 },
  );
  const close = () => navigate('/bookings');

  const firstItems = list.data?.items ?? [];
  const rows = extraItems.length ? [...firstItems, ...extraItems] : firstItems;
  const nextCursor = extraCursor !== undefined ? extraCursor : (list.data?.nextCursor ?? null);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await get<Paginated<StaffBooking>>(
        `/v1/staff/bookings${qs({
          status: filter === 'ALL' ? undefined : filter,
          city: city || undefined,
          q: term || undefined,
          cursor: nextCursor,
          limit: 50,
        })}`,
      );
      setExtraItems((prev) => {
        const seen = new Set([...firstItems, ...prev].map((x) => x.id));
        return [...prev, ...page.items.filter((x) => !seen.has(x.id))];
      });
      setExtraCursor(page.nextCursor);
    } catch (e) {
      toast(errorText(e), 'bad');
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Operations</p>
          <h1>Bookings</h1>
        </div>
        <div className="row gap-xs wrap">
          <select className="input" aria-label="Filter by branch" value={city} onChange={(e) => setCity(e.target.value)} style={{ width: 'auto' }}>
            <option value="">All branches</option>
            {CITIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="search">
            <Search size={16} />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Reference, name or phone" aria-label="Search bookings" />
          </div>
        </div>
      </div>
      <div className="chips">
        {FILTERS.map((f) => (
          <button key={f.key} className={`chip ${filter === f.key ? 'on' : ''}`} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>
      {list.error && !list.data ? (
        <ErrorBox error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <Skeleton h={300} />
      ) : rows.length ? (
        <>
          {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : null}
          <div className="list cards">
            {rows.map((b) => (
              <BookingRow key={b.id} b={b} />
            ))}
          </div>
          {nextCursor ? (
            <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
              <Button variant="ghost" busy={loadingMore} onClick={() => void loadMore()}>
                Show more bookings
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <Card>
          <Empty title="No bookings here" body={filter === 'IN_REVIEW' ? 'Nothing is waiting for review.' : 'Try another filter.'} />
        </Card>
      )}
      {openId ? <BookingDrawer id={openId} user={user} onClose={close} onChanged={() => { list.reload(); refreshLoad('admin-badges'); }} /> : null}
    </div>
  );
}

function Photo({ p }: { p: BookingPhoto }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    fileUrl(p.filePath)
      .then((u) => {
        url = u;
        setSrc(u);
      })
      .catch(() => setSrc(null));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [p.filePath]);
  return <div className="photo">{src ? <img src={src} alt={`${p.stage.toLowerCase()} photo`} onClick={() => window.open(src)} /> : <Camera size={18} />}</div>;
}

function PhotoStrip({ booking, stage, canAdd, onAdded }: { booking: StaffBooking; stage: 'PICKUP' | 'RETURN'; canAdd: boolean; onAdded: (p: BookingPhoto) => void }) {
  const [busy, setBusy] = useState(false);
  const photos = booking.handover.photos.filter((p) => p.stage === stage);
  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    for (const f of Array.from(files)) {
      try {
        onAdded(await upload<BookingPhoto>(`/v1/staff/bookings/${booking.id}/photos`, { stage }, f));
      } catch (e) {
        toast(errorText(e), 'bad');
      }
    }
    setBusy(false);
  }
  return (
    <div className="photos">
      {photos.map((p) => (
        <Photo key={p.id} p={p} />
      ))}
      {canAdd ? (
        <label className={`photo photo-add ${busy ? 'busy' : ''}`} title="Add condition photos">
          <ImagePlus size={18} />
          <span className="small">{busy ? 'Uploading…' : 'Add'}</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" multiple hidden onChange={(e) => void add(e.target.files)} />
        </label>
      ) : null}
      {!photos.length && !canAdd ? <span className="muted small">No photos</span> : null}
    </div>
  );
}

function BookingDrawer({ id, user, onClose, onChanged }: { id: string; user: User; onClose: () => void; onChanged: () => void }) {
  const b = useLoad<StaffBooking>(`bk:${id}`, () => get(`/v1/staff/bookings/${id}`), {
    events: ['booking:updated', 'booking:cancelled', 'payment:updated', 'refund:requested', 'refund:updated', 'refund:approved', 'refund:rejected'],
    pollMs: 20_000,
  });
  const [mode, setMode] = useState<'none' | 'start' | 'complete' | 'reject' | 'correct'>('none');
  const data = b.data;
  const isAdmin = user.role === 'ADMIN';
  const canManage = isAdmin || user.permissions.includes('bookings:manage');
  const canViewDocs = isAdmin || user.permissions.includes('documents:view');
  const update = (s: StaffBooking) => {
    b.setData(s);
    onChanged();
  };
  const onDocUpdated = (doc: StaffBookingDocument) => {
    if (!data) return;
    update({ ...data, documents: data.documents.map((d) => (d.id === doc.id ? doc : d)) });
  };

  return (
    <Modal open onClose={onClose} title={data ? `${data.reference} · ${data.vehicle.name}` : 'Booking'} subtitle={data ? `${BOOKING_STATUS[data.status].label} · ${data.channel.replace('_', '-').toLowerCase()}` : undefined} wide>
      {b.error && !data ? (
        <ErrorBox error={b.error} onRetry={b.reload} />
      ) : !data ? (
        <Skeleton h={300} />
      ) : (
        <div className="drawer">
          <div className="drawer-grid">
            <div className="subcard">
              <div className="eyebrow">Customer</div>
              <div className="strong">{data.customer.name}</div>
              <div className="small">{data.customer.phone}</div>
              {data.customer.email ? <div className="small muted">{data.customer.email}</div> : null}
              <div className="small muted">{data.customer.address}</div>
              <div className="small muted">Emergency: {data.customer.emergencyContact}</div>
            </div>
            <div className="subcard">
              <div className="eyebrow">Trip</div>
              <div className="small">
                Scheduled: {dateIst(data.handover.scheduledPickupAt ?? data.pickupAt, true)} → {dateIst(data.dropAt, true)}
              </div>
              {data.handover.actualHandoverAt ? (
                <div className="small gold-text">Actual handover: {dateIst(data.handover.actualHandoverAt, true)}</div>
              ) : null}
              <div className="small muted">
                {data.breakdown.rentalDays} days · {data.pickupCity.toLowerCase()} · car{' '}
                <a className="link" href={`#/car/${data.unitId}`}>
                  {data.unitRegistration ?? 'unit'}
                </a>
              </div>
              <div className="money-lines">
                <span>Rental</span>
                <b className="num">{rupees(data.breakdown.rentalPaise)}</b>
                <span>GST</span>
                <b className="num">{rupees(data.breakdown.gstPaise)}</b>
                <span>Deposit</span>
                <b className="num">{rupees(data.breakdown.securityDepositPaise)}</b>
                <span>Total</span>
                <b className="num">{rupees(data.breakdown.payablePaise)}</b>
              </div>
            </div>
          </div>

          {canViewDocs ? <DocumentGallery documents={data.documents} canReview={canViewDocs} onUpdated={onDocUpdated} /> : null}

          <div className="handover">
            <div className="handover-col">
              <div className="row spread">
                <div className="eyebrow">
                  <CarFront size={13} /> Pickup
                </div>
                {data.handover.handedOverAt ? <span className="small muted">{dateIst(data.handover.handedOverAt, true)}</span> : null}
              </div>
              <div className="big-num num">{data.handover.odometerOutKm !== null ? km(data.handover.odometerOutKm) : '—'}</div>
              <div className="small muted">
                {data.handover.drivenBy ? `Driven by ${data.handover.drivenBy}` : 'Not handed over yet'}
                {data.handover.handedOverAt && data.handover.handedOverBy ? ` · handed over by ${data.handover.handedOverBy}` : ''}
              </div>
              {data.handover.fuelLevelOut ? (
                <div className="small">Fuel out: <b>{FUEL_LABELS[data.handover.fuelLevelOut]}</b></div>
              ) : null}
              {data.handover.handoverChecklist && Object.values(data.handover.handoverChecklist).some(Boolean) ? (
                <div className="row gap-xs wrap">
                  {CHECKLIST_ITEMS.filter((item) => data.handover.handoverChecklist?.[item.key]).map((item) => (
                    <Pill key={item.key} tone="good">{item.label}</Pill>
                  ))}
                </div>
              ) : null}
              {data.handover.handoverNotes ? <div className="small muted">Notes: {data.handover.handoverNotes}</div> : null}
              <PhotoStrip booking={data} stage="PICKUP" canAdd={canManage && ['CONFIRMED', 'ON_RENT', 'COMPLETED'].includes(data.status)} onAdded={(p) => b.setData({ ...data, handover: { ...data.handover, photos: [...data.handover.photos, p] } })} />
            </div>
            <div className="handover-col">
              <div className="row spread">
                <div className="eyebrow">
                  <Undo2 size={13} /> Return
                </div>
                {data.handover.returnedAt ? <span className="small muted">{dateIst(data.handover.returnedAt, true)}</span> : null}
              </div>
              <div className="big-num num">{data.handover.odometerInKm !== null ? km(data.handover.odometerInKm) : '—'}</div>
              <div className="small muted">
                {data.handover.kmDriven !== null ? <b className="gold-text">{km(data.handover.kmDriven)} driven</b> : 'Not returned yet'}
                {data.handover.returnedAt && data.handover.returnedBy ? ` · received by ${data.handover.returnedBy}` : ''}
              </div>
              <PhotoStrip booking={data} stage="RETURN" canAdd={canManage && ['ON_RENT', 'COMPLETED'].includes(data.status)} onAdded={(p) => b.setData({ ...data, handover: { ...data.handover, photos: [...data.handover.photos, p] } })} />
            </div>
          </div>

          {canManage ? (
            <div className="row gap-xs wrap">
              {data.status === 'IN_REVIEW' ? (
                <Button
                  variant="primary"
                  onClick={async () => {
                    try {
                      update(await post<StaffBooking>(`/v1/staff/bookings/${data.id}/approve`, {}));
                      toast('Approved. The customer can now pay.');
                    } catch (e) {
                      toast(errorText(e), 'bad');
                    }
                  }}
                >
                  <Check size={15} /> Approve
                </Button>
              ) : null}
              {data.status === 'IN_REVIEW' || data.status === 'APPROVED' ? (
                <Button variant="danger" onClick={() => setMode('reject')}>
                  <X size={15} /> Reject
                </Button>
              ) : null}
              {data.status === 'CONFIRMED' ? (
                <Button variant="primary" onClick={() => setMode('start')}>
                  <KeyRound size={15} /> Hand over car
                </Button>
              ) : null}
              {data.status === 'ON_RENT' ? (
                <Button variant="primary" onClick={() => setMode('complete')}>
                  <Undo2 size={15} /> Car returned
                </Button>
              ) : null}
              {isAdmin && (data.handover.odometerOutKm !== null || data.handover.odometerInKm !== null) ? (
                <Button variant="ghost" onClick={() => setMode('correct')}>
                  Correct a reading
                </Button>
              ) : null}
            </div>
          ) : null}

          {mode === 'start' ? <HandoverForm booking={data} onDone={(s) => { update(s); setMode('none'); }} onCancel={() => setMode('none')} /> : null}
          {mode === 'complete' ? <ReturnForm booking={data} onDone={(s) => { update(s); setMode('none'); }} onCancel={() => setMode('none')} /> : null}
          {mode === 'reject' ? <RejectForm booking={data} onDone={(s) => { update(s); setMode('none'); }} onCancel={() => setMode('none')} /> : null}
          {mode === 'correct' ? <CorrectionForm booking={data} onDone={(s) => { update(s); setMode('none'); }} onCancel={() => setMode('none')} /> : null}

          {data.refundRequests.length ? (
            <div className="subcard">
              <div className="eyebrow">Refunds (need an admin's approval)</div>
              <div className="list">
                {data.refundRequests.map((r) => (
                  <button key={r.id} className="list-row text-left" onClick={() => navigate('/refunds')}>
                    <div className="grow">
                      <div className="strong">
                        {r.status === 'PENDING' ? `Waiting · suggested ${rupees(r.suggestedPaise)}` : r.status === 'APPROVED' ? `Approved · ${rupees(r.approvedPaise)}` : 'Rejected · no refund'}
                      </div>
                      <div className="muted small">
                        {r.purpose === 'DEPOSIT' ? 'Deposit return' : r.purpose === 'CANCELLATION' ? 'Cancellation' : 'Payment error'} · {dateIst(r.createdAt, true)}
                        {r.note ? ` · “${r.note}”` : ''}
                      </div>
                    </div>
                    <Pill tone={r.status === 'APPROVED' ? 'good' : r.status === 'REJECTED' ? 'bad' : 'warn'}>{r.status === 'PENDING' ? 'Waiting' : r.status === 'APPROVED' ? 'Approved' : 'Rejected'}</Pill>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {data.handover.readings.length ? (
            <div className="subcard">
              <div className="eyebrow">Odometer readings</div>
              <div className="list">
                {data.handover.readings.map((r) => (
                  <div className="list-row static small" key={r.id}>
                    <Pill tone={r.kind === 'CORRECTION' ? 'warn' : 'muted'}>{r.kind.toLowerCase()}</Pill>
                    <span className="num strong">{km(r.readingKm)}</span>
                    {r.previousKm !== null ? <span className="muted num">was {km(r.previousKm)}</span> : null}
                    <span className="grow muted truncate">{r.reason ?? ''}</span>
                    <span className="muted">{r.recordedBy ?? ''} · {dateIst(r.recordedAt, true)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="subcard">
            <div className="eyebrow">Timeline</div>
            <ol className="timeline">
              {data.timeline.map((t, i) => (
                <li key={i}>
                  <span className="dot" />
                  <div>
                    <div className="small strong">{BOOKING_STATUS[t.status].label}</div>
                    <div className="small muted">
                      {dateIst(t.at, true)}
                      {t.note ? ` · ${t.note}` : ''}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </Modal>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'ERROR', String(e)));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run, setError };
}

const FUEL_OPTIONS: { key: FuelLevel; label: string }[] = [
  { key: 'EMPTY', label: 'Empty' },
  { key: 'QUARTER', label: '1/4' },
  { key: 'HALF', label: '1/2' },
  { key: 'THREE_QUARTER', label: '3/4' },
  { key: 'FULL', label: 'Full' },
];
const FUEL_LABELS: Record<FuelLevel, string> = { EMPTY: 'Empty', QUARTER: '1/4', HALF: '1/2', THREE_QUARTER: '3/4', FULL: 'Full' };
const CHECKLIST_ITEMS: { key: keyof HandoverChecklist; label: string }[] = [
  { key: 'spareTyre', label: 'Spare tyre' },
  { key: 'jackAndTools', label: 'Jack & tools' },
  { key: 'firstAidKit', label: 'First-aid kit' },
  { key: 'warningTriangle', label: 'Warning triangle' },
  { key: 'rcCopy', label: 'RC copy' },
  { key: 'insuranceCopy', label: 'Insurance copy' },
  { key: 'cleanInterior', label: 'Clean interior' },
  { key: 'noNewDamage', label: 'Condition checked' },
];

function HandoverForm({ booking, onDone, onCancel }: { booking: StaffBooking; onDone: (b: StaffBooking) => void; onCancel: () => void }) {
  const a = useAction();
  const [odo, setOdo] = useState(booking.handover.unitOdometerKm ? String(booking.handover.unitOdometerKm) : '');
  const [driver, setDriver] = useState(booking.customer.name);
  const [at, setAt] = useState(localInputNow());
  const [fuel, setFuel] = useState<FuelLevel>('HALF');
  const [checklist, setChecklist] = useState<HandoverChecklist>({});
  const [notes, setNotes] = useState('');
  const verifiedDocs = booking.documents.filter((d) => d.status === 'VERIFIED').length;
  const docsReady = booking.channel !== 'APP' || (booking.documents.length > 0 && booking.documents.every((d) => d.status === 'VERIFIED'));
  const paidTotal = booking.payments.filter((p) => p.status === 'CAPTURED').reduce((n, p) => n + p.amountPaise, 0);
  const toggleCheck = (key: keyof HandoverChecklist) => setChecklist((c) => ({ ...c, [key]: !c[key] }));

  const send = (confirmUnusual = false) =>
    void a
      .run(() =>
        post<StaffBooking>(`/v1/staff/bookings/${booking.id}/start`, {
          odometerOutKm: toInt(odo),
          drivenBy: driver.trim() || undefined,
          handedOverAt: localInputToIso(at),
          confirmUnusual,
          fuelLevelOut: fuel,
          handoverChecklist: checklist,
          handoverNotes: notes.trim() || undefined,
        }),
      )
      .then((r) => {
        if (r) {
          toast('Vehicle handover completed');
          onDone(r);
        }
      });

  return (
    <form className="subcard form accent-card" onSubmit={(e: FormEvent) => (e.preventDefault(), send())}>
      <div className="row spread gap-xs wrap">
        <div className="eyebrow">Vehicle Handover</div>
        <div className="row gap-xs wrap">
          <Pill tone={docsReady ? 'good' : 'warn'}>{booking.channel !== 'APP' ? 'Docs checked in person' : `${verifiedDocs}/${booking.documents.length} docs verified`}</Pill>
          <Pill tone={paidTotal >= booking.breakdown.payablePaise ? 'good' : 'warn'}>{paidTotal >= booking.breakdown.payablePaise ? 'Payment & deposit verified' : `Paid ${rupees(paidTotal)}`}</Pill>
        </div>
      </div>
      <p className="small muted">
        Scheduled pickup: <b>{dateIst(booking.pickupAt, true)}</b>. Handover is flexible — no 3-hour wait applies. The scheduled pickup time stays preserved separately from the actual handover timestamp.
      </p>
      <div className="form-grid">
        <Field label="Odometer now (km)" hint={`Last reading ${km(booking.handover.unitOdometerKm)}`} error={a.error?.fields?.odometerOutKm}>
          <Input inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value)} required autoFocus />
        </Field>
        <Field label="Who is driving">
          <Input value={driver} onChange={(e) => setDriver(e.target.value)} maxLength={80} />
        </Field>
        <Field label="Actual handover date & time">
          <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
        </Field>
      </div>
      <div>
        <div className="small strong" style={{ marginBottom: 6 }}>Fuel level</div>
        <div className="chips">
          {FUEL_OPTIONS.map((f) => (
            <button key={f.key} type="button" className={`chip ${fuel === f.key ? 'on' : ''}`} onClick={() => setFuel(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="small strong" style={{ marginBottom: 6 }}>Accessories &amp; inspection checklist</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
          {CHECKLIST_ITEMS.map((item) => (
            <label key={item.key} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
              <input type="checkbox" checked={Boolean(checklist[item.key])} onChange={() => toggleCheck(item.key)} />
              <span>{item.label}</span>
            </label>
          ))}
        </div>
      </div>
      <Field label="Handover notes (optional)">
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="Existing scratches, extra items handed over, early/late handover reason…" />
      </Field>
      <p className="small muted">Add pickup condition photos above, before or after completing handover.</p>
      <ActionError a={a} onConfirm={() => send(true)} />
      <div className="form-actions">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={a.busy}>
          Complete Vehicle Handover
        </Button>
      </div>
    </form>
  );
}

function ReturnForm({ booking, onDone, onCancel }: { booking: StaffBooking; onDone: (b: StaffBooking) => void; onCancel: () => void }) {
  const a = useAction();
  const [odo, setOdo] = useState('');
  const [at, setAt] = useState(localInputNow());
  const [deduct, setDeduct] = useState('');
  const [reason, setReason] = useState('');
  const out = booking.handover.odometerOutKm;
  const driven = odo && out !== null ? toInt(odo) - out : null;
  const send = (confirmUnusual = false) =>
    void a
      .run(() =>
        post<StaffBooking>(`/v1/staff/bookings/${booking.id}/complete`, {
          odometerInKm: toInt(odo),
          returnedAt: localInputToIso(at),
          confirmUnusual,
          deductionPaise: toPaise(deduct),
          deductionReason: reason.trim() || undefined,
        }),
      )
      .then((r) => {
        if (r) {
          toast('Return recorded; the deposit refund is waiting for admin approval');
          onDone(r);
        }
      });
  return (
    <form className="subcard form accent-card" onSubmit={(e: FormEvent) => (e.preventDefault(), send())}>
      <div className="eyebrow">Car returned</div>
      <div className="form-grid">
        <Field label="Odometer now (km)" hint={out !== null ? `Went out at ${km(out)}` : undefined} error={a.error?.fields?.odometerInKm}>
          <Input inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value)} required autoFocus />
        </Field>
        <Field label="Returned at">
          <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
        </Field>
        <Field label="Deposit deduction (₹)" hint={`Deposit ${rupees(booking.breakdown.securityDepositPaise)}`} error={a.error?.fields?.deductionPaise}>
          <Input inputMode="decimal" value={deduct} onChange={(e) => setDeduct(e.target.value)} placeholder="0" />
        </Field>
        {toPaise(deduct) > 0 ? (
          <Field label="Reason for deduction" error={a.error?.fields?.deductionReason}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required />
          </Field>
        ) : null}
      </div>
      <div className={`km-live ${driven !== null && driven < 0 ? 'bad-text' : ''}`}>{driven === null ? 'Enter the reading to see the distance' : driven < 0 ? 'Lower than the pickup reading' : `${km(driven)} driven`}</div>
      <ActionError a={a} onConfirm={() => send(true)} />
      <div className="form-actions">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={a.busy}>
          Record return
        </Button>
      </div>
    </form>
  );
}

function ActionError({ a, onConfirm }: { a: ReturnType<typeof useAction>; onConfirm: () => void }) {
  if (!a.error) return null;
  if (a.error.code === 'ODOMETER_UNUSUAL') {
    return (
      <div className="note note-warn">
        <span>{a.error.message}</span>
        <Button type="button" onClick={onConfirm} busy={a.busy}>
          Reading is correct — confirm
        </Button>
      </div>
    );
  }
  return <div className="note note-bad">{a.error.message}</div>;
}

function RejectForm({ booking, onDone, onCancel }: { booking: StaffBooking; onDone: (b: StaffBooking) => void; onCancel: () => void }) {
  const a = useAction();
  const [reason, setReason] = useState('');
  return (
    <form
      className="subcard form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void a.run(() => post<StaffBooking>(`/v1/staff/bookings/${booking.id}/reject`, { reason: reason.trim() })).then((r) => r && (toast('Booking rejected'), onDone(r)));
      }}
    >
      <Field label="Reason (shown to the customer)" error={a.error?.fields?.reason}>
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required />
      </Field>
      {a.error ? <div className="note note-bad">{a.error.message}</div> : null}
      <div className="form-actions">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="danger" busy={a.busy}>
          Reject booking
        </Button>
      </div>
    </form>
  );
}

function CorrectionForm({ booking, onDone, onCancel }: { booking: StaffBooking; onDone: (b: StaffBooking) => void; onCancel: () => void }) {
  const a = useAction();
  const [reading, setReading] = useState<'PICKUP' | 'RETURN'>(booking.handover.odometerInKm !== null ? 'RETURN' : 'PICKUP');
  const current = reading === 'PICKUP' ? booking.handover.odometerOutKm : booking.handover.odometerInKm;
  const [kmv, setKm] = useState(current !== null ? String(current) : '');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  return (
    <form
      className="subcard form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void a
          .run(() => post<StaffBooking>(`/v1/staff/bookings/${booking.id}/odometer-correction`, { reading, km: toInt(kmv), reason: reason.trim(), confirm }))
          .then((r) => r && (toast('Reading corrected; the old value stays in the history'), onDone(r)));
      }}
    >
      <div className="eyebrow">Correct an odometer reading (admin)</div>
      <Segmented
        options={[
          ...(booking.handover.odometerOutKm !== null ? [{ key: 'PICKUP' as const, label: 'Pickup reading' }] : []),
          ...(booking.handover.odometerInKm !== null ? [{ key: 'RETURN' as const, label: 'Return reading' }] : []),
        ]}
        value={reading}
        onChange={(r) => {
          setReading(r);
          const v = r === 'PICKUP' ? booking.handover.odometerOutKm : booking.handover.odometerInKm;
          setKm(v !== null ? String(v) : '');
        }}
      />
      <div className="form-grid">
        <Field label="Correct reading (km)" hint={current !== null ? `Recorded: ${km(current)}` : undefined} error={a.error?.fields?.km}>
          <Input inputMode="numeric" value={kmv} onChange={(e) => setKm(e.target.value)} required />
        </Field>
        <Field label="Reason (kept permanently)" error={a.error?.fields?.reason}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={300} required />
        </Field>
      </div>
      <label className="check">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> I confirm this correction. The original reading stays in the history.
      </label>
      {a.error ? <div className="note note-bad">{a.error.message}</div> : null}
      <div className="form-actions">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={a.busy} disabled={!confirm}>
          Save correction
        </Button>
      </div>
    </form>
  );
}
