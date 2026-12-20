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
  const [section, setSection] = useState<'basic' | 'legal' | 'commercial' | 'ops'>('basic');
  const [reg, setReg] = useState(unit.registrationNumber ?? '');
  const [fleetCode, setFleetCode] = useState(unit.fleetCode ?? '');
  const [nickname, setNickname] = useState(unit.nickname ?? '');
  const [variant, setVariant] = useState(unit.variant ?? '');
  const [modelYear, setModelYear] = useState(unit.modelYear ? String(unit.modelYear) : '');
  const [mfgYear, setMfgYear] = useState(unit.manufacturingYear ? String(unit.manufacturingYear) : '');
  const [regDate, setRegDate] = useState(unit.registrationDate ?? '');
  const [color, setColor] = useState(unit.color ?? '');
  const [chassis, setChassis] = useState(unit.chassisNumber ?? '');
  const [engine, setEngine] = useState(unit.engineNumber ?? '');
  const [vin, setVin] = useState(unit.vin ?? '');
  const [rcStatus, setRcStatus] = useState(unit.rcStatus ?? '');
  const [rcFile, setRcFile] = useState<File | null>(null);
  const [insProvider, setInsProvider] = useState(unit.insuranceProvider ?? '');
  const [insPolicy, setInsPolicy] = useState(unit.insurancePolicyNumber ?? '');
  const [insStart, setInsStart] = useState(unit.insuranceStartDate ?? '');
  const [insExpiry, setInsExpiry] = useState(unit.insuranceExpiryDate ?? '');
  const [pucNo, setPucNo] = useState(unit.pucNumber ?? '');
  const [pucExpiry, setPucExpiry] = useState(unit.pucExpiryDate ?? '');
  const [fitnessExpiry, setFitnessExpiry] = useState(unit.fitnessExpiryDate ?? '');
  const [roadTax, setRoadTax] = useState(unit.roadTaxValidUntil ?? '');
  const [permit, setPermit] = useState(unit.permitValidUntil ?? '');
  const [basePrice, setBasePrice] = useState(String(Math.round(unit.basePricePaise / 100)));
  const [weekendPrice, setWeekendPrice] = useState(unit.weekendPricePaise !== null ? String(Math.round(unit.weekendPricePaise / 100)) : '');
  const [seasonalPrice, setSeasonalPrice] = useState(unit.seasonalPricePaise !== null ? String(Math.round(unit.seasonalPricePaise / 100)) : '');
  const [deposit, setDeposit] = useState(String(Math.round(unit.securityDepositPaise / 100)));
  const [minDays, setMinDays] = useState(unit.minRentalDays ? String(unit.minRentalDays) : '');
  const [maxDays, setMaxDays] = useState(unit.maxRentalDays ? String(unit.maxRentalDays) : '');
  const [acqCost, setAcqCost] = useState(unit.acquisitionCostPaise !== null ? String(Math.round(unit.acquisitionCostPaise / 100)) : '');
  const [estValue, setEstValue] = useState(unit.estimatedValuePaise !== null ? String(Math.round(unit.estimatedValuePaise / 100)) : '');
  const [city, setCity] = useState(unit.homeCity ?? '');
  const [parking, setParking] = useState(unit.parkingLocation ?? '');
  const [intervalKm, setIntervalKm] = useState(String(unit.serviceIntervalKm));
  const [nextKm, setNextKm] = useState(unit.nextServiceDueKm ? String(unit.nextServiceDueKm) : '');
  const [nextOn, setNextOn] = useState(unit.nextServiceDueOn ?? '');
  const [tyre, setTyre] = useState(unit.tyreCondition ?? '');
  const [battery, setBattery] = useState(unit.batteryCondition ?? '');
  const [odo, setOdo] = useState(String(unit.odometerKm));
  const [reason, setReason] = useState('');
  const [isCorrection, setIsCorrection] = useState(false);
  const [notes, setNotes] = useState(unit.notes ?? '');

  const isAdmin = user.role === 'ADMIN';
  const canMoney = isAdmin || user.permissions.includes('reports:view');
  const odoChanged = toInt(odo) !== unit.odometerKm;
  const lowering = odoChanged && toInt(odo) < unit.odometerKm;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      if (!fileOk(rcFile)) throw new ApiError(400, 'FILE_TOO_LARGE', 'The RC document must be 8 MB or smaller.');
      const updates: Record<string, unknown> = {};
      const setIfChanged = (key: string, nextVal: unknown, prevVal: unknown) => {
        if (JSON.stringify(nextVal ?? null) !== JSON.stringify(prevVal ?? null)) updates[key] = nextVal;
      };
      setIfChanged('registrationNumber', reg.trim() || null, unit.registrationNumber);
      setIfChanged('fleetCode', fleetCode.trim() || null, unit.fleetCode);
      setIfChanged('nickname', nickname.trim() || null, unit.nickname);
      setIfChanged('variant', variant.trim() || null, unit.variant);
      setIfChanged('modelYear', modelYear.trim() ? toInt(modelYear) : null, unit.modelYear);
      setIfChanged('manufacturingYear', mfgYear.trim() ? toInt(mfgYear) : null, unit.manufacturingYear);
      setIfChanged('registrationDate', regDate || null, unit.registrationDate);
      setIfChanged('color', color.trim() || null, unit.color);
      setIfChanged('chassisNumber', chassis.trim() || null, unit.chassisNumber);
      setIfChanged('engineNumber', engine.trim() || null, unit.engineNumber);
      setIfChanged('vin', vin.trim() || null, unit.vin);
      setIfChanged('rcStatus', rcStatus || null, unit.rcStatus);
      setIfChanged('insuranceProvider', insProvider.trim() || null, unit.insuranceProvider);
      setIfChanged('insurancePolicyNumber', insPolicy.trim() || null, unit.insurancePolicyNumber);
      setIfChanged('insuranceStartDate', insStart || null, unit.insuranceStartDate);
      setIfChanged('insuranceExpiryDate', insExpiry || null, unit.insuranceExpiryDate);
      setIfChanged('pucNumber', pucNo.trim() || null, unit.pucNumber);
      setIfChanged('pucExpiryDate', pucExpiry || null, unit.pucExpiryDate);
      setIfChanged('fitnessExpiryDate', fitnessExpiry || null, unit.fitnessExpiryDate);
      setIfChanged('roadTaxValidUntil', roadTax || null, unit.roadTaxValidUntil);
      setIfChanged('permitValidUntil', permit || null, unit.permitValidUntil);
      setIfChanged('basePricePaise', toPaise(basePrice), unit.basePricePaise);
      setIfChanged('weekendPricePaise', weekendPrice.trim() ? toPaise(weekendPrice) : null, unit.weekendPricePaise);
      setIfChanged('seasonalPricePaise', seasonalPrice.trim() ? toPaise(seasonalPrice) : null, unit.seasonalPricePaise);
      setIfChanged('securityDepositPaise', toPaise(deposit), unit.securityDepositPaise);
      setIfChanged('minRentalDays', minDays.trim() ? toInt(minDays) : null, unit.minRentalDays);
      setIfChanged('maxRentalDays', maxDays.trim() ? toInt(maxDays) : null, unit.maxRentalDays);
      if (isAdmin) setIfChanged('acquisitionCostPaise', acqCost.trim() ? toPaise(acqCost) : null, unit.acquisitionCostPaise);
      if (canMoney) setIfChanged('estimatedValuePaise', estValue.trim() ? toPaise(estValue) : null, unit.estimatedValuePaise);
      setIfChanged('homeCity', city || null, unit.homeCity);
      setIfChanged('parkingLocation', parking.trim() || null, unit.parkingLocation);
      setIfChanged('serviceIntervalKm', toInt(intervalKm), unit.serviceIntervalKm);
      if (nextKm.trim()) setIfChanged('nextServiceDueKm', toInt(nextKm), unit.nextServiceDueKm);
      setIfChanged('nextServiceDueOn', nextOn || null, unit.nextServiceDueOn);
      setIfChanged('tyreCondition', tyre.trim() || null, unit.tyreCondition);
      setIfChanged('batteryCondition', battery.trim() || null, unit.batteryCondition);
      setIfChanged('notes', notes.trim() || null, unit.notes);
      if (odoChanged) updates.odometerKm = toInt(odo);

      let latest: FleetUnitDetail = unit;
      if (Object.keys(updates).length) {
        const res = await patch<{ unit: FleetUnitDetail; verified: boolean; warnings: string[] }>(`/v1/staff/units/${unit.unitId}/fields`, {
          updates,
          reason: reason.trim() || undefined,
          expectedVersion: unit.version,
          expectedVehicleVersion: unit.vehicleVersion,
          isCorrection: lowering || isCorrection,
          source: 'WEB_ADMIN',
        });
        latest = res.unit;
        if (res.warnings?.length) toast(res.warnings[0]!, 'good');
      }
      if (rcFile) {
        const up = await upload(`/v1/staff/units/${unit.unitId}/rc-document`, {}, rcFile) as { rcDocumentPath?: string };
        latest = { ...latest, rcDocumentPath: up?.rcDocumentPath ?? `/v1/staff/units/${unit.unitId}/rc-document` };
      }
      toast(Object.keys(updates).length ? 'Vehicle profile saved and verified' : rcFile ? 'RC document uploaded' : 'No changes to save');
      onSaved(latest);
      onClose();
    });
  };

  const setStatus = (status: 'ACTIVE' | 'RETIRED') =>
    void s.run(async () => {
      const res = await patch<{ unit: FleetUnitDetail }>(`/v1/staff/units/${unit.unitId}/fields`, {
        updates: { status },
        expectedVersion: unit.version,
        source: 'WEB_ADMIN',
      });
      toast(status === 'RETIRED' ? 'Car marked inactive' : 'Car active again');
      onSaved(res.unit);
      onClose();
    });

  return (
    <Modal open={open} onClose={onClose} title="Edit vehicle profile" subtitle={`${unit.name} · v${unit.version}`} wide>
      <div className="chips" style={{ marginBottom: 12 }}>
        {([['basic', 'Basic & IDs'], ['legal', 'Legal & Insurance'], ['commercial', 'Commercial'], ['ops', 'Ops & Service']] as const).map(([k, lbl]) => (
          <button key={k} type="button" className={`chip ${section === k ? 'on' : ''}`} onClick={() => setSection(k)}>{lbl}</button>
        ))}
      </div>
      <form className="form" onSubmit={submit}>
        {section === 'basic' ? (
          <div className="form-grid">
            <Field label="Registration number" error={s.fields.registrationNumber}>
              <Input value={reg} onChange={(e) => setReg(e.target.value.toUpperCase())} placeholder="CG 08 AB 1234" />
            </Field>
            <Field label="Fleet ID" error={s.fields.fleetCode}>
              <Input value={fleetCode} onChange={(e) => setFleetCode(e.target.value.toUpperCase())} placeholder="PCR-001" />
            </Field>
            <Field label="Nickname" error={s.fields.nickname}>
              <Input value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={40} placeholder="White Swift" />
            </Field>
            <Field label="Colour" error={s.fields.color}>
              <Input value={color} onChange={(e) => setColor(e.target.value)} maxLength={30} />
            </Field>
            <Field label="Variant" error={s.fields.variant}>
              <Input value={variant} onChange={(e) => setVariant(e.target.value)} maxLength={60} />
            </Field>
            <Field label="Model year" error={s.fields.modelYear}>
              <Input inputMode="numeric" value={modelYear} onChange={(e) => setModelYear(e.target.value)} placeholder="2024" />
            </Field>
            <Field label="Manufacturing year" error={s.fields.manufacturingYear}>
              <Input inputMode="numeric" value={mfgYear} onChange={(e) => setMfgYear(e.target.value)} placeholder="2024" />
            </Field>
            <Field label="Registration date" error={s.fields.registrationDate}>
              <Input type="date" value={regDate} onChange={(e) => setRegDate(e.target.value)} />
            </Field>
            <Field label="Chassis number" error={s.fields.chassisNumber}>
              <Input value={chassis} onChange={(e) => setChassis(e.target.value.toUpperCase())} maxLength={30} />
            </Field>
            <Field label="Engine number" error={s.fields.engineNumber}>
              <Input value={engine} onChange={(e) => setEngine(e.target.value.toUpperCase())} maxLength={30} />
            </Field>
            <Field label="VIN (17 chars)" error={s.fields.vin}>
              <Input value={vin} onChange={(e) => setVin(e.target.value.toUpperCase())} maxLength={17} />
            </Field>
            <Field label="RC document" hint="Photo or PDF, up to 8 MB">
              <Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setRcFile(e.target.files?.[0] ?? null)} />
            </Field>
          </div>
        ) : null}

        {section === 'legal' ? (
          <div className="form-grid">
            <Field label="Insurance provider" error={s.fields.insuranceProvider}>
              <Input value={insProvider} onChange={(e) => setInsProvider(e.target.value)} maxLength={80} />
            </Field>
            <Field label="Policy number" error={s.fields.insurancePolicyNumber}>
              <Input value={insPolicy} onChange={(e) => setInsPolicy(e.target.value.toUpperCase())} maxLength={60} />
            </Field>
            <Field label="Insurance start date" error={s.fields.insuranceStartDate}>
              <Input type="date" value={insStart} onChange={(e) => setInsStart(e.target.value)} />
            </Field>
            <Field label="Insurance expiry date" error={s.fields.insuranceExpiryDate}>
              <Input type="date" value={insExpiry} onChange={(e) => setInsExpiry(e.target.value)} />
            </Field>
            <Field label="PUC certificate number" error={s.fields.pucNumber}>
              <Input value={pucNo} onChange={(e) => setPucNo(e.target.value.toUpperCase())} maxLength={60} />
            </Field>
            <Field label="PUC expiry date" error={s.fields.pucExpiryDate}>
              <Input type="date" value={pucExpiry} onChange={(e) => setPucExpiry(e.target.value)} />
            </Field>
            <Field label="Fitness certificate expiry" error={s.fields.fitnessExpiryDate}>
              <Input type="date" value={fitnessExpiry} onChange={(e) => setFitnessExpiry(e.target.value)} />
            </Field>
            <Field label="Road tax valid until" error={s.fields.roadTaxValidUntil}>
              <Input type="date" value={roadTax} onChange={(e) => setRoadTax(e.target.value)} />
            </Field>
            <Field label="Permit valid until" error={s.fields.permitValidUntil}>
              <Input type="date" value={permit} onChange={(e) => setPermit(e.target.value)} />
            </Field>
            <Field label="RC status" error={s.fields.rcStatus}>
              <Select value={rcStatus} onChange={(e) => setRcStatus(e.target.value)}>
                <option value="">Not set</option>
                <option value="ACTIVE">Active</option>
                <option value="PENDING">Pending</option>
                <option value="EXPIRED">Expired</option>
                <option value="SUSPENDED">Suspended</option>
              </Select>
            </Field>
          </div>
        ) : null}

        {section === 'commercial' ? (
          <div className="form-grid">
            <Field label="Daily rental price (₹)" hint="Applies to future quotes only" error={s.fields.basePricePaise}>
              <Input inputMode="decimal" value={basePrice} onChange={(e) => setBasePrice(e.target.value)} />
            </Field>
            <Field label="Weekend rental price (₹)" error={s.fields.weekendPricePaise}>
              <Input inputMode="decimal" value={weekendPrice} onChange={(e) => setWeekendPrice(e.target.value)} placeholder="Optional" />
            </Field>
            <Field label="Seasonal price (₹)" error={s.fields.seasonalPricePaise}>
              <Input inputMode="decimal" value={seasonalPrice} onChange={(e) => setSeasonalPrice(e.target.value)} placeholder="Optional" />
            </Field>
            <Field label="Security deposit (₹)" error={s.fields.securityDepositPaise}>
              <Input inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
            </Field>
            <Field label="Min rental days" error={s.fields.minRentalDays}>
              <Input inputMode="numeric" value={minDays} onChange={(e) => setMinDays(e.target.value)} placeholder="Optional" />
            </Field>
            <Field label="Max rental days" error={s.fields.maxRentalDays}>
              <Input inputMode="numeric" value={maxDays} onChange={(e) => setMaxDays(e.target.value)} placeholder="Optional" />
            </Field>
            {isAdmin ? (
              <Field label="Acquisition cost (₹)" error={s.fields.acquisitionCostPaise}>
                <Input inputMode="decimal" value={acqCost} onChange={(e) => setAcqCost(e.target.value)} placeholder="Admin only" />
              </Field>
            ) : null}
            {canMoney ? (
              <Field label="Estimated vehicle value (₹)" error={s.fields.estimatedValuePaise}>
                <Input inputMode="decimal" value={estValue} onChange={(e) => setEstValue(e.target.value)} placeholder="Optional" />
              </Field>
            ) : null}
          </div>
        ) : null}

        {section === 'ops' ? (
          <>
            <div className="form-grid">
              <Field label="Branch">
                <Select value={city} onChange={(e) => setCity(e.target.value)}>
                  <option value="">No branch</option>
                  {CITIES.map((c) => (
                    <option key={c.code} value={c.code}>{c.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Parking location" error={s.fields.parkingLocation}>
                <Input value={parking} onChange={(e) => setParking(e.target.value)} maxLength={120} placeholder="Bay A2" />
              </Field>
              <Field label="Service every (km)" error={s.fields.serviceIntervalKm}>
                <Input inputMode="numeric" value={intervalKm} onChange={(e) => setIntervalKm(e.target.value)} />
              </Field>
              <Field label="Next service due (km)" error={s.fields.nextServiceDueKm}>
                <Input inputMode="numeric" value={nextKm} onChange={(e) => setNextKm(e.target.value)} />
              </Field>
              <Field label="Next service due (date)" error={s.fields.nextServiceDueOn}>
                <Input type="date" value={nextOn} onChange={(e) => setNextOn(e.target.value)} />
              </Field>
              <Field label="Tyre condition" error={s.fields.tyreCondition}>
                <Input value={tyre} onChange={(e) => setTyre(e.target.value)} maxLength={60} placeholder="Good / Replace soon" />
              </Field>
              <Field label="Battery condition" error={s.fields.batteryCondition}>
                <Input value={battery} onChange={(e) => setBattery(e.target.value)} maxLength={60} placeholder="Healthy / Weak" />
              </Field>
            </div>
            <div className="subcard">
              <Field label="Odometer (km)" hint={unit.odometerKm === 0 ? 'First reading for this car' : 'Lowering requires Admin + correction reason'} error={s.fields.odometerKm}>
                <Input inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value)} />
              </Field>
              {lowering ? (
                <label className="row gap-xs small" style={{ marginTop: 6 }}>
                  <input type="checkbox" checked={isCorrection} onChange={(e) => setIsCorrection(e.target.checked)} />
                  Authorized odometer correction (admin only)
                </label>
              ) : null}
            </div>
            <Field label="Admin notes">
              <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
            </Field>
          </>
        ) : null}

        <Field label={lowering ? 'Reason for odometer correction (required, 10+ chars)' : 'Reason for update (optional, recorded in audit trail)'} error={s.fields.reason}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required={lowering && unit.odometerKm > 0} placeholder={lowering ? 'Meter replaced / typo corrected' : 'e.g. Renewed insurance policy'} />
        </Field>
        <Err error={s.error} />
        <div className="form-actions spread">
          {unit.status === 'ACTIVE' ? (
            <Button type="button" variant="danger" onClick={() => setStatus('RETIRED')} busy={s.busy}>Mark inactive</Button>
          ) : (
            <Button type="button" onClick={() => setStatus('ACTIVE')} busy={s.busy}>Make active</Button>
          )}
          <div className="row gap-xs">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" busy={s.busy}>Save & verify</Button>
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
