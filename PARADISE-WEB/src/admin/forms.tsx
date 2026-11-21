import { useState, type FormEvent } from 'react';
import type { ExpenseCategory, FleetUnit, FleetUnitDetail, ServiceType, User } from '../../../shared/api-types';
import { ApiError, del, patch, post, upload } from './api';
import { addDays, CITIES, EXPENSE_CATEGORIES, localInputToIso, SERVICE_TYPES, toInt, toPaise, todayIst } from './lib';
import { Button, Field, Input, Modal, Select, TextArea, toast } from './ui';

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        setFields(e.fields ?? {});
      } else setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, fields, run };
}

const Err = ({ error }: { error: string | null }) => (error ? <div className="note note-bad">{error}</div> : null);

const fileOk = (f: File | null) => !f || f.size <= 8 * 1024 * 1024;

export function ServiceForm({ unit, open, onClose, onSaved }: { unit: Pick<FleetUnit, 'unitId' | 'name' | 'odometerKm'>; open: boolean; onClose: () => void; onSaved: (u: FleetUnitDetail) => void }) {
  const s = useSubmit();
  const [type, setType] = useState<ServiceType>('ROUTINE');
  const [odo, setOdo] = useState(String(unit.odometerKm || ''));
  const [date, setDate] = useState(todayIst());
  const [cost, setCost] = useState('');
  const [extra, setExtra] = useState('');
  const [parts, setParts] = useState('');
  const [centre, setCentre] = useState('');
  const [nextKm, setNextKm] = useState('');
  const [nextOn, setNextOn] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      if (!fileOk(file)) throw new ApiError(400, 'FILE_TOO_LARGE', 'The receipt must be 8 MB or smaller.');
      const r = await post<{ serviceId: string; unit: FleetUnitDetail }>(`/v1/staff/units/${unit.unitId}/services`, {
        serviceType: type,
        odometerKm: toInt(odo),
        servicedOn: date,
        costPaise: toPaise(cost),
        additionalCostPaise: toPaise(extra),
        partsReplaced: parts.trim() || undefined,
        serviceCentre: centre.trim() || undefined,
        nextDueKm: nextKm ? toInt(nextKm) : undefined,
        nextDueOn: nextOn || undefined,
        note: note.trim() || undefined,
      });
      let unitAfter = r.unit;
      if (file) {
        try {
          await upload(`/v1/staff/services/${r.serviceId}/receipt`, {}, file);
          unitAfter = { ...unitAfter, services: unitAfter.services.map((x) => (x.id === r.serviceId ? { ...x, receiptPath: `/v1/staff/services/${r.serviceId}/receipt` } : x)) };
        } catch (err) {
          toast(`Service saved, but the receipt failed: ${err instanceof ApiError ? err.message : 'upload error'}`, 'bad');
        }
      }
      toast('Service recorded');
      onSaved(unitAfter);
      onClose();
    });
  };

  return (
    <Modal open={open} onClose={onClose} title="Record a service" subtitle={unit.name} wide>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Service type">
            <Select value={type} onChange={(e) => setType(e.target.value as ServiceType)}>
              {Object.entries(SERVICE_TYPES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Service date" error={s.fields.servicedOn}>
            <Input type="date" value={date} max={todayIst()} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="Odometer at service (km)" error={s.fields.odometerKm}>
            <Input inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value)} required />
          </Field>
          <Field label="Service centre / mechanic">
            <Input value={centre} onChange={(e) => setCentre(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Service cost (₹)" error={s.fields.costPaise}>
            <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0" />
          </Field>
          <Field label="Additional expenses (₹)" hint="Parts bought separately, towing…" error={s.fields.additionalCostPaise}>
            <Input inputMode="decimal" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="0" />
          </Field>
          <Field label="Next service due (km)" hint={`Blank = last service + interval`} error={s.fields.nextDueKm}>
            <Input inputMode="numeric" value={nextKm} onChange={(e) => setNextKm(e.target.value)} />
          </Field>
          <Field label="Next service due (date)" error={s.fields.nextDueOn}>
            <Input type="date" value={nextOn} min={addDays(date, 1)} onChange={(e) => setNextOn(e.target.value)} />
          </Field>
        </div>
        <Field label="Parts replaced">
          <Input value={parts} onChange={(e) => setParts(e.target.value)} maxLength={500} placeholder="Oil filter, brake pads…" />
        </Field>
        <Field label="Notes">
          <TextArea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
        <Field label="Invoice / receipt" hint="Photo or PDF, up to 8 MB">
          <Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Err error={s.error} />
        <div className="form-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={s.busy}>
            Save service
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ExpenseForm({ unit, open, onClose, onSaved }: { unit: Pick<FleetUnit, 'unitId' | 'name'>; open: boolean; onClose: () => void; onSaved: (u: FleetUnitDetail) => void }) {
  const s = useSubmit();
  const [cat, setCat] = useState<ExpenseCategory>('INSURANCE');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIst());
  const [vendor, setVendor] = useState('');
  const [desc, setDesc] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      if (!fileOk(file)) throw new ApiError(400, 'FILE_TOO_LARGE', 'The receipt must be 8 MB or smaller.');
      const r = await post<{ expenseId: string; unit: FleetUnitDetail }>(`/v1/staff/units/${unit.unitId}/expenses`, {
        category: cat,
        amountPaise: toPaise(amount),
        spentOn: date,
        vendor: vendor.trim() || undefined,
        description: desc.trim() || undefined,
      });
      let after = r.unit;
      if (file) {
        try {
          await upload(`/v1/staff/expenses/${r.expenseId}/receipt`, {}, file);
          after = { ...after, expenses: after.expenses.map((x) => (x.id === r.expenseId ? { ...x, receiptPath: `/v1/staff/expenses/${r.expenseId}/receipt` } : x)) };
        } catch (err) {
          toast(`Expense saved, but the receipt failed: ${err instanceof ApiError ? err.message : 'upload error'}`, 'bad');
        }
      }
      toast('Expense added');
      onSaved(after);
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title="Add an expense" subtitle={unit.name}>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Category">
            <Select value={cat} onChange={(e) => setCat(e.target.value as ExpenseCategory)}>
              {Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Amount (₹)" error={s.fields.amountPaise}>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </Field>
          <Field label="Date" error={s.fields.spentOn}>
            <Input type="date" value={date} max={todayIst()} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="Paid to">
            <Input value={vendor} onChange={(e) => setVendor(e.target.value)} maxLength={120} />
          </Field>
        </div>
        <Field label="Description">
          <Input value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={300} />
        </Field>
        <Field label="Receipt" hint="Photo or PDF, up to 8 MB">
          <Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Err error={s.error} />
        <div className="form-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={s.busy}>
            Add expense
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function EditCarForm({ unit, user, open, onClose, onSaved }: { unit: FleetUnitDetail; user: User; open: boolean; onClose: () => void; onSaved: (u: FleetUnitDetail) => void }) {
  const s = useSubmit();
  const [reg, setReg] = useState(unit.registrationNumber ?? '');
  const [color, setColor] = useState(unit.color ?? '');
  const [city, setCity] = useState(unit.homeCity ?? '');
  const [intervalKm, setIntervalKm] = useState(String(unit.serviceIntervalKm));
  const [nextKm, setNextKm] = useState('');
  const [nextOn, setNextOn] = useState(unit.nextServiceDueOn ?? '');
  const [odo, setOdo] = useState(String(unit.odometerKm));
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState(unit.notes ?? '');
  const odoChanged = toInt(odo) !== unit.odometerKm;
  const lowering = odoChanged && toInt(odo) < unit.odometerKm;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const body: Record<string, unknown> = {
        registrationNumber: reg.trim() || null,
        color: color.trim() || null,
        homeCity: city || null,
        serviceIntervalKm: toInt(intervalKm),
        notes: notes.trim() || null,
      };
      if (nextKm) body.nextServiceDueKm = toInt(nextKm);
      if (nextOn !== (unit.nextServiceDueOn ?? '')) body.nextServiceDueOn = nextOn || null;
      if (odoChanged) {
        body.odometerKm = toInt(odo);
        if (reason.trim()) body.odometerReason = reason.trim();
      }
      const u = await patch<FleetUnitDetail>(`/v1/staff/units/${unit.unitId}`, body);
      toast('Car updated');
      onSaved(u);
      onClose();
    });
  };
  const setStatus = (status: 'ACTIVE' | 'RETIRED') =>
    void s.run(async () => {
      const u = await patch<FleetUnitDetail>(`/v1/staff/units/${unit.unitId}`, { status });
      toast(status === 'RETIRED' ? 'Car marked inactive' : 'Car active again');
      onSaved(u);
      onClose();
    });

  return (
    <Modal open={open} onClose={onClose} title="Edit car" subtitle={unit.name} wide>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Registration number" error={s.fields.registrationNumber}>
            <Input value={reg} onChange={(e) => setReg(e.target.value.toUpperCase())} placeholder="CG 07 AB 1234" />
          </Field>
          <Field label="Colour">
            <Input value={color} onChange={(e) => setColor(e.target.value)} maxLength={30} />
          </Field>
          <Field label="Branch">
            <Select value={city} onChange={(e) => setCity(e.target.value)}>
              <option value="">No branch</option>
              {CITIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Service every (km)" error={s.fields.serviceIntervalKm}>
            <Input inputMode="numeric" value={intervalKm} onChange={(e) => setIntervalKm(e.target.value)} />
          </Field>
          <Field label="Next service due (km)" hint={`Now ${unit.nextServiceDueKm.toLocaleString('en-IN')} km; blank keeps it`} error={s.fields.nextServiceDueKm}>
            <Input inputMode="numeric" value={nextKm} onChange={(e) => setNextKm(e.target.value)} />
          </Field>
          <Field label="Next service due (date)" error={s.fields.nextServiceDueOn}>
            <Input type="date" value={nextOn} onChange={(e) => setNextOn(e.target.value)} />
          </Field>
        </div>
        <div className="subcard">
          <Field label="Odometer (km)" hint={unit.odometerKm === 0 ? 'First reading for this car' : 'Change only to correct a mistake or after a meter replacement'} error={s.fields.odometerKm}>
            <Input inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value)} />
          </Field>
          {odoChanged && unit.odometerKm > 0 ? (
            <Field label="Reason for the change" hint={lowering && user.role !== 'ADMIN' ? 'Only an admin can lower a reading.' : 'Kept permanently in the odometer history'} error={s.fields.odometerReason}>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={300} required />
            </Field>
          ) : null}
        </div>
        <Field label="Notes">
          <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
        </Field>
        <Err error={s.error} />
        <div className="form-actions spread">
          {unit.status === 'ACTIVE' ? (
            <Button type="button" variant="danger" onClick={() => setStatus('RETIRED')} busy={s.busy}>
              Mark inactive
            </Button>
          ) : (
            <Button type="button" onClick={() => setStatus('ACTIVE')} busy={s.busy}>
              Make active
            </Button>
          )}
          <div className="row gap-xs">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" busy={s.busy}>
              Save
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function MaintenanceForm({ unit, open, onClose, onSaved }: { unit: Pick<FleetUnit, 'unitId' | 'name'>; open: boolean; onClose: () => void; onSaved: () => void }) {
  const s = useSubmit();
  const now = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 16);
  const [from, setFrom] = useState(now);
  const [to, setTo] = useState(`${addDays(todayIst(), 2)}T18:00`);
  const [note, setNote] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await post(`/v1/staff/units/${unit.unitId}/blocks`, { from: localInputToIso(from), to: localInputToIso(to), note: note.trim() });
      toast('Car marked under maintenance');
      onSaved();
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title="Mark under maintenance" subtitle={`${unit.name} cannot be booked during this time`}>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="From">
            <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} required />
          </Field>
          <Field label="Until">
            <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} required />
          </Field>
        </div>
        <Field label="Reason" error={s.fields.note}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} minLength={3} maxLength={200} placeholder="Clutch work at the dealer" required />
        </Field>
        <Err error={s.error} />
        <div className="form-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={s.busy}>
            Block car
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export async function releaseBlock(id: string) {
  await del(`/v1/staff/blocks/${id}`);
}

export function VoidForm({ open, kind, id, onClose, onSaved }: { open: boolean; kind: 'services' | 'expenses'; id: string; onClose: () => void; onSaved: (u: FleetUnitDetail) => void }) {
  const s = useSubmit();
  const [reason, setReason] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const u = await post<FleetUnitDetail>(`/v1/staff/${kind}/${id}/void`, { reason: reason.trim() });
      toast('Entry voided. It stays in the record but no longer counts.');
      onSaved(u);
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={`Void this ${kind === 'services' ? 'service' : 'expense'}?`} subtitle="Voided entries stay in the history for the record but are not counted in costs.">
      <form className="form" onSubmit={submit}>
        <Field label="Reason" error={s.fields.reason}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={300} required placeholder="Entered twice" />
        </Field>
        <Err error={s.error} />
        <div className="form-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" variant="danger" busy={s.busy}>
            Void entry
          </Button>
        </div>
      </form>
    </Modal>
  );
}
