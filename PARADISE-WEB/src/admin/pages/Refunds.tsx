import { memo, useState } from 'react';
import { Check, IndianRupee, ReceiptText, Undo2, X } from 'lucide-react';
import type { StaffRefundRequest, User } from '../../../../shared/api-types';
import { get, post, qs } from '../api';
import { CITIES, dateIst, errorText, navigate, refreshLoad, rupees, useLoad, useSectionState } from '../lib';
import { Button, Card, Empty, ErrorBox, Field, Input, Pill, Segmented, Skeleton, TextArea, toast } from '../ui';

/*
 * Refunds waiting for approval (D-037). Every refund (a cancellation, a deposit return, a payment error) waits here
 * until an admin approves it with an amount, or rejects it with a note for the customer. Staff can see the list;
 * only admins can decide. Approval status is kept distinct from real gateway/payout status.
 */

type RefundTab = 'PENDING' | 'APPROVED' | 'COMPLETED' | 'REJECTED' | 'DECIDED';

const toPaise = (rupeesText: string) => Math.round(Number(rupeesText.replace(/[,\s₹]/g, '')) * 100);
const toRupeesText = (paise: number) => (paise / 100).toFixed(paise % 100 ? 2 : 0);

function Decide({ r, onDone }: { r: StaffRefundRequest; onDone: () => void }) {
  const [amount, setAmount] = useState(() => toRupeesText(Math.min(r.suggestedPaise, r.refundablePaise)));
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<'approve' | 'reject'>('approve');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paise = toPaise(amount);
  const valid = Number.isFinite(paise) && paise >= 100 && paise <= r.refundablePaise;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (mode === 'approve') {
        if (!valid) return setError(`Enter an amount from ₹1 to ${rupees(r.refundablePaise)}.`);
        if (!window.confirm(`Refund ${rupees(paise)} for ${r.bookingReference}? The money goes back to the customer.`)) return;
        await post(`/v1/staff/refund-requests/${r.id}/approve`, { amountPaise: paise, note: note.trim() || undefined });
        toast(`Refund of ${rupees(paise)} approved`);
      } else {
        if (note.trim().length < 3) return setError('Tell the customer why there is no refund.');
        await post(`/v1/staff/refund-requests/${r.id}/reject`, { note: note.trim() });
        toast('Refund rejected');
      }
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="refund-decide">
      <Segmented
        options={[
          { key: 'approve', label: 'Approve' },
          { key: 'reject', label: 'No refund' },
        ]}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setError(null);
        }}
      />
      {mode === 'approve' ? (
        <Field label="Refund amount (₹)" hint={`Suggested ${rupees(r.suggestedPaise)} · at most ${rupees(r.refundablePaise)}`} error={amount && !valid ? `From ₹1 to ${rupees(r.refundablePaise)}` : undefined}>
          <div className="input-wrap">
            <span className="input-prefix" aria-hidden>
              <IndianRupee size={15} />
            </span>
            <Input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" aria-label="Refund amount in rupees" className="input input-money num" />
          </div>
        </Field>
      ) : null}
      <Field label={mode === 'approve' ? 'Note to the customer (optional)' : 'Why no refund? (sent to the customer)'}>
        <TextArea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={mode === 'approve' ? 'e.g. Goodwill refund for the trouble.' : 'e.g. Cancelled after the pickup time.'} />
      </Field>
      {error ? (
        <div className="note note-bad" role="alert">
          {error}
        </div>
      ) : null}
      <Button variant={mode === 'approve' ? 'primary' : 'danger'} busy={busy} onClick={() => void submit()} disabled={mode === 'approve' && !valid}>
        {mode === 'approve' ? (
          <>
            <Check size={16} /> Approve {valid ? rupees(paise) : ''}
          </>
        ) : (
          <>
            <X size={16} /> Reject refund
          </>
        )}
      </Button>
    </div>
  );
}

const RequestCard = memo(function RequestCard({ r, canDecide, canMarkProcessed, onDone }: { r: StaffRefundRequest; canDecide: boolean; canMarkProcessed: boolean; onDone: () => void }) {
  const [marking, setMarking] = useState(false);
  const isCompleted = r.status === 'APPROVED' && r.gatewayStatus === 'PROCESSED';
  const tone = isCompleted ? 'good' : r.status === 'APPROVED' ? (r.gatewayStatus === 'FAILED' ? 'bad' : 'info') : r.status === 'REJECTED' ? 'bad' : 'warn';
  const statusLabel =
    r.status === 'PENDING'
      ? 'Waiting'
      : isCompleted
        ? 'Completed'
        : r.status === 'APPROVED'
          ? r.gatewayStatus === 'FAILED'
            ? 'Payout failed'
            : 'Approved · Processing'
          : 'Rejected';

  async function markOfflinePaid() {
    if (!r.pendingOfflineRefundId) return;
    if (!window.confirm(`Confirm you returned ${rupees(r.approvedPaise ?? r.suggestedPaise)} to the customer at the counter?`)) return;
    setMarking(true);
    try {
      await post(`/v1/staff/refunds/${r.pendingOfflineRefundId}/mark-processed`, {});
      toast('Counter refund marked completed');
      onDone();
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setMarking(false);
    }
  }

  return (
    <Card className="refund-card">
      <div className="refund-head">
        <div className="grow">
          <div className="row gap-xs wrap">
            <Pill tone={tone}>{statusLabel}</Pill>
            <Pill tone="muted">{r.purposeLabel}</Pill>
          </div>
          <button className="refund-ref text-left" onClick={() => navigate(`/bookings/${r.bookingId}`)}>
            {r.bookingReference} · {r.customerName ?? 'Customer'}
          </button>
          <div className="muted small">
            {r.vehicleName ?? 'Car'} · {r.customerPhone ?? ''} · asked by {r.requestedBy} · {dateIst(r.createdAt, true)}
          </div>
        </div>
        <div className="refund-amounts num">
          <div className="muted small">Paid</div>
          <div className="strong">{rupees(r.paidPaise)}</div>
          <div className="muted small">{isCompleted ? 'Refunded' : r.status === 'APPROVED' ? 'Approved' : 'Suggested'}</div>
          <div className="strong refund-big">{rupees(r.status === 'APPROVED' ? r.approvedPaise : r.suggestedPaise)}</div>
        </div>
      </div>
      <p className="refund-reason">{r.reason}</p>
      {r.status !== 'PENDING' ? (
        <div className="row spread gap-xs wrap">
          <p className="muted small">
            {r.status === 'APPROVED' ? (isCompleted ? 'Completed' : 'Approved') : 'Rejected'} by {r.decidedBy ?? 'Admin'} · {r.decidedAt ? dateIst(r.decidedAt, true) : ''}
            {r.note ? ` · “${r.note}”` : ''}
          </p>
          {canMarkProcessed && r.pendingOfflineRefundId ? (
            <Button variant="ghost" busy={marking} onClick={() => void markOfflinePaid()}>
              Mark counter refund paid
            </Button>
          ) : null}
        </div>
      ) : canDecide ? (
        <Decide r={r} onDone={onDone} />
      ) : (
        <p className="muted small">Waiting for an admin to approve.</p>
      )}
    </Card>
  );
});

export function Refunds({ user }: { user: User }) {
  const [tab, setTab] = useSectionState<RefundTab>('refunds:tab', 'PENDING');
  const [city, setCity] = useSectionState('refunds:city', '');
  const data = useLoad<{ items: StaffRefundRequest[] }>(
    tab === 'PENDING' && !city ? 'refunds-waiting' : `refunds-${tab}-${city}`,
    () => get(`/v1/staff/refund-requests${qs({ status: tab, city: city || undefined })}`),
    { events: ['refund:requested', 'refund:approved', 'refund:rejected', 'refund:updated', 'booking:cancelled'], pollMs: 20_000 },
  );
  const canDecide = user.role === 'ADMIN';
  const canMarkProcessed = user.role === 'ADMIN' || user.permissions.includes('payments:refund');
  const items = data.data?.items;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">Money back</p>
          <h1>Refunds</h1>
          <p className="muted">{canDecide ? 'No refund goes out until you approve it. Payouts show Completed only after verified processing.' : 'Refunds go out only after an admin approves them.'}</p>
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
          <Segmented<RefundTab>
            options={[
              { key: 'PENDING', label: 'Waiting' },
              { key: 'APPROVED', label: 'Approved' },
              { key: 'COMPLETED', label: 'Completed' },
              { key: 'REJECTED', label: 'Rejected' },
              { key: 'DECIDED', label: 'History' },
            ]}
            value={tab}
            onChange={setTab}
          />
        </div>
      </div>
      {data.error && !items ? (
        <ErrorBox error={data.error} onRetry={data.reload} />
      ) : !items ? (
        <Skeleton h={260} />
      ) : items.length === 0 ? (
        <Empty icon={tab === 'PENDING' ? <Undo2 size={28} /> : <ReceiptText size={28} />} title={tab === 'PENDING' ? 'No refunds waiting' : 'No refunds here'} body={tab === 'PENDING' ? 'Cancellations, deposit returns and payment errors appear here for approval.' : undefined} />
      ) : (
        <div className="refund-list">
          {items.map((r) => (
            <RequestCard key={r.id} r={r} canDecide={canDecide} canMarkProcessed={canMarkProcessed} onDone={() => { data.reload(); refreshLoad('admin-badges'); refreshLoad('refunds-waiting'); }} />
          ))}
        </div>
      )}
    </div>
  );
}
