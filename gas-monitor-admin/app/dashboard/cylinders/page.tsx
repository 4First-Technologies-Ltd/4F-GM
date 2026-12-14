'use client';

import { useState } from 'react';
import { patchJson, postJson } from '@/admin/data/source';
import { formatDate, formatDateTime, humaniseEnum } from '@/admin/primitives/format';
import { Drawer, Modal } from '@/admin/primitives/dialog';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { Badge, SelectField, TextArea, TextField, numOrNull, orNull, useLoad } from '@/admin/primitives/simple-form';

/**
 * Cylinder register (data framework §6; backend routes/admin/cylinders.ts). Operations
 * register cylinders they can identify and record their lifecycle. Refills a monitor sees on
 * a cylinder linked to the customer's cylinder profile are added automatically (Measured).
 */
const KINDS = ['ASSIGNED', 'TRANSFERRED', 'REFILLED', 'INSPECTED', 'MAINTAINED', 'RECERTIFIED', 'DAMAGED', 'REPLACED', 'RETIRED'] as const;
const CONDITIONS = ['GOOD', 'FAIR', 'DAMAGED', 'UNSAFE', 'UNKNOWN'] as const;
const STATUS_TONE: Record<string, string> = { ACTIVE: 'success', OUT_OF_SERVICE: 'warning', RETIRED: 'neutral' };
const COND_TONE: Record<string, string> = { GOOD: 'success', FAIR: 'info', DAMAGED: 'warning', UNSAFE: 'error', UNKNOWN: 'neutral' };
const CLASS_TONE: Record<string, string> = { REPORTED: 'warning', VERIFIED: 'success', MEASURED: 'info' };

interface Cylinder {
  id: string; serialNumber: string | null; manufacturer: string | null; brand: string | null; model: string | null; gasType: string | null;
  capacityKg: number; tareWeightKg: number | null; manufacturedAt: string | null; ownerId: string | null; profileId: string | null; custodianVendorId: string | null;
  condition: string; status: string; lastInspectedAt: string | null; nextInspectionDue: string | null; retiredAt: string | null; notes: string | null;
  createdByName: string; createdAt: string; updatedAt: string;
  owner: { id: string; name: string; email: string } | null; custodian: string | null; _count?: { events: number };
  events?: { id: string; kind: string; occurredAt: string; notes: string | null; result: string | null; classification: string; actorType: string; actorName: string | null; deviceId: string | null }[];
}

export default function CylindersPage() {
  const canRead = usePermission('cylinders.read');
  const canManage = usePermission('cylinders.manage');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, load } = useLoad<{ data: Cylinder[]; total: number; pageSize: number; inspectionsDue: number }>(canRead ? `/cylinders?page=${page}${search ? `&q=${encodeURIComponent(search)}` : ''}` : null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  if (!canRead) return <ForbiddenState permission="cylinders.read" />;
  return (
    <div className="adm-page adm-data">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--space-3)' }}>
        <div>
          <h1 className="adm-page-title">Cylinders</h1>
          <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
            Cylinders we can identify, with their lifecycle: inspections, maintenance, damage, transfers and retirement. Link one to a customer&rsquo;s
            cylinder profile and refills their monitor sees are added by themselves.
            {data && data.inspectionsDue > 0 && <strong> {data.inspectionsDue} past their inspection date.</strong>}
          </p>
        </div>
        {canManage && <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={() => setCreating(true)}>Register a cylinder</button>}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); setPage(1); }} style={{ marginTop: 'var(--space-4)', display: 'flex', gap: 'var(--space-2)' }}>
        <input className="adm-input" style={{ maxWidth: 320 }} placeholder="Serial, brand or manufacturer" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search cylinders" />
        <button type="submit" className="adm-btn adm-btn--sm">Search</button>
      </form>
      {error && <ErrorState title="Could not load cylinders" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
          <table className="adm-table">
            <thead><tr><th>Serial</th><th>Cylinder</th><th>Owner / held by</th><th>Condition</th><th>Status</th><th>Next inspection</th><th>Events</th></tr></thead>
            <tbody>
              {data.data.length === 0 && <tr><td colSpan={7} className="adm-muted">No cylinders registered yet.</td></tr>}
              {data.data.map((c) => (
                <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(c.id)}>
                  <td><strong>{c.serialNumber ?? '—'}</strong></td>
                  <td>{c.capacityKg} kg<span className="adm-td-sub">{[c.brand, c.manufacturer].filter(Boolean).join(' · ') || '—'}</span></td>
                  <td>{c.owner?.name ?? '—'}<span className="adm-td-sub">{c.custodian ?? ''}</span></td>
                  <td><Badge tone={COND_TONE[c.condition]}>{humaniseEnum(c.condition)}</Badge></td>
                  <td><Badge tone={STATUS_TONE[c.status]}>{humaniseEnum(c.status)}</Badge></td>
                  <td>{c.nextInspectionDue ? formatDate(c.nextInspectionDue) : '—'}</td>
                  <td>{c._count?.events ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > data.pageSize && (
        <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
          <button type="button" className="adm-btn adm-btn--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <button type="button" className="adm-btn adm-btn--sm" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
      {openId && <CylinderDrawer id={openId} canManage={canManage} onClose={() => setOpenId(null)} onChanged={load} />}
      {creating && <CylinderForm onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />}
    </div>
  );
}

function CylinderDrawer({ id, canManage, onClose, onChanged }: { id: string; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const { data, error, load } = useLoad<{ cylinder: Cylinder }>(`/cylinders/${id}`);
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<(typeof KINDS)[number] | ''>('INSPECTED');
  const [notes, setNotes] = useState('');
  const [result, setResult] = useState('');
  const [verified, setVerified] = useState(false);
  const [nextDue, setNextDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const c = data?.cylinder;

  async function addEvent() {
    if (!kind) return;
    setBusy(true);
    setErr(null);
    try {
      await postJson(`/cylinders/${id}/events`, {
        kind, notes: orNull(notes), result: orNull(result), classification: verified ? 'VERIFIED' : 'REPORTED',
        ...(nextDue && (kind === 'INSPECTED' || kind === 'RECERTIFIED') ? { nextInspectionDue: nextDue } : {})
      });
      setNotes(''); setResult(''); setNextDue('');
      load();
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer title={c ? `Cylinder ${c.serialNumber ?? c.id.slice(0, 8)}` : 'Cylinder'} subtitle={c ? `${c.capacityKg} kg · ${humaniseEnum(c.status)}` : undefined} onClose={onClose}
      headerExtra={canManage && c ? <button type="button" className="adm-btn adm-btn--sm" onClick={() => setEditing(true)}>Edit</button> : undefined}>
      {error && <ErrorState title="Could not load" error={error} onRetry={load} />}
      {!c && !error && <LoadingBlock />}
      {c && (
        <>
          <section className="adm-detail-section">
            <dl className="adm-muted" style={{ lineHeight: 1.8 }}>
              <div>Manufacturer / brand / model: {[c.manufacturer, c.brand, c.model].filter(Boolean).join(' · ') || '—'}</div>
              <div>Gas: {c.gasType ? humaniseEnum(c.gasType) : '—'} · tare {c.tareWeightKg ?? '—'} kg · made {c.manufacturedAt ? formatDate(c.manufacturedAt) : '—'}</div>
              <div>Owner: {c.owner ? `${c.owner.name} (${c.owner.email})` : '—'}{c.profileId ? ' · linked to their cylinder profile' : ''}</div>
              <div>Held by: {c.custodian ?? '—'}</div>
              <div>Condition: {humaniseEnum(c.condition)} · last inspected {c.lastInspectedAt ? formatDate(c.lastInspectedAt) : 'never'} · next {c.nextInspectionDue ? formatDate(c.nextInspectionDue) : '—'}</div>
              {c.notes && <div>Notes: {c.notes}</div>}
              <div>Registered by {c.createdByName} on {formatDate(c.createdAt)}</div>
            </dl>
          </section>
          {canManage && c.status !== 'RETIRED' && (
            <section className="adm-detail-section">
              <h3 className="adm-section-title">Record an event</h3>
              <SelectField label="What happened" value={kind} onChange={setKind} options={KINDS} />
              <TextField label="Result" value={result} onChange={setResult} placeholder="e.g. passed; valve replaced" />
              <TextArea label="Notes" value={notes} onChange={setNotes} rows={2} />
              {(kind === 'INSPECTED' || kind === 'RECERTIFIED') && <TextField label="Next inspection due" type="date" value={nextDue} onChange={setNextDue} />}
              <label className="adm-muted" style={{ display: 'flex', gap: 6, marginBottom: 'var(--space-3)' }}>
                <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} /> Checked by a qualified inspector (Verified), not just reported
              </label>
              <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy} onClick={addEvent}>{busy ? 'Saving…' : 'Add event'}</button>
              {err && <p className="adm-inline-error">{err}</p>}
            </section>
          )}
          <section className="adm-detail-section">
            <h3 className="adm-section-title">History</h3>
            <table className="adm-table">
              <thead><tr><th>When</th><th>Event</th><th>Detail</th><th>Class</th></tr></thead>
              <tbody>
                {c.events?.map((e) => (
                  <tr key={e.id}>
                    <td>{formatDateTime(e.occurredAt)}</td>
                    <td>{humaniseEnum(e.kind)}<span className="adm-td-sub">{e.actorType === 'DEVICE' ? `monitor ${e.deviceId ?? ''}` : e.actorName ?? ''}</span></td>
                    <td>{[e.result, e.notes].filter(Boolean).join(' · ') || '—'}</td>
                    <td><Badge tone={CLASS_TONE[e.classification] ?? 'neutral'}>{humaniseEnum(e.classification)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {editing && <CylinderForm existing={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); onChanged(); }} />}
        </>
      )}
    </Drawer>
  );
}

function CylinderForm({ existing, onClose, onSaved }: { existing?: Cylinder; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    serialNumber: existing?.serialNumber ?? '', manufacturer: existing?.manufacturer ?? '', brand: existing?.brand ?? '', model: existing?.model ?? '',
    capacityKg: existing ? String(existing.capacityKg) : '12.5', tareWeightKg: existing?.tareWeightKg?.toString() ?? '',
    manufacturedAt: existing?.manufacturedAt?.slice(0, 10) ?? '', ownerId: existing?.ownerId ?? '', profileId: existing?.profileId ?? '',
    custodianVendorId: existing?.custodianVendorId ?? '', nextInspectionDue: existing?.nextInspectionDue?.slice(0, 10) ?? '', notes: existing?.notes ?? ''
  });
  const [gasType, setGasType] = useState<string>(existing?.gasType ?? '');
  const [condition, setCondition] = useState<string>(existing?.condition ?? 'UNKNOWN');
  const [status, setStatus] = useState<string>(existing?.status ?? 'ACTIVE');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    setBusy(true);
    setErr(null);
    const body = {
      serialNumber: orNull(f.serialNumber), manufacturer: orNull(f.manufacturer), brand: orNull(f.brand), model: orNull(f.model),
      capacityKg: Number(f.capacityKg), tareWeightKg: numOrNull(f.tareWeightKg), manufacturedAt: f.manufacturedAt || null,
      ownerId: orNull(f.ownerId), profileId: orNull(f.profileId), custodianVendorId: orNull(f.custodianVendorId),
      nextInspectionDue: f.nextInspectionDue || null, notes: orNull(f.notes), gasType: gasType || null, condition,
      ...(existing ? { status } : {})
    };
    try {
      if (existing) await patchJson(`/cylinders/${existing.id}`, body);
      else await postJson('/cylinders', body);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={existing ? 'Edit cylinder' : 'Register a cylinder'} onClose={onClose} wide
      footer={<><button type="button" className="adm-btn" onClick={onClose}>Cancel</button><button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <TextField label="Serial number" value={f.serialNumber} onChange={set('serialNumber')} help="As stamped on the cylinder." />
      <TextField label="Capacity (kg)" type="number" value={f.capacityKg} onChange={set('capacityKg')} />
      <TextField label="Empty (tare) weight (kg)" type="number" value={f.tareWeightKg} onChange={set('tareWeightKg')} />
      <TextField label="Manufacturer" value={f.manufacturer} onChange={set('manufacturer')} />
      <TextField label="Brand" value={f.brand} onChange={set('brand')} />
      <TextField label="Model" value={f.model} onChange={set('model')} />
      <SelectField label="Gas" value={gasType} onChange={(v) => setGasType(v)} options={['COOKING', 'MEDICAL', 'INDUSTRIAL', 'BULK', 'OTHER']} empty="Not recorded" />
      <TextField label="Manufactured on" type="date" value={f.manufacturedAt} onChange={set('manufacturedAt')} />
      <SelectField label="Condition" value={condition} onChange={(v) => setCondition(v || 'UNKNOWN')} options={CONDITIONS} />
      {existing && <SelectField label="Status" value={status} onChange={(v) => setStatus(v || 'ACTIVE')} options={['ACTIVE', 'OUT_OF_SERVICE', 'RETIRED']} />}
      <TextField label="Owner (customer id)" value={f.ownerId} onChange={set('ownerId')} help="From the customer's page. Changing it records a transfer." />
      <TextField label="Customer's cylinder profile id" value={f.profileId} onChange={set('profileId')} help="Links the monitor's refills to this cylinder." />
      <TextField label="Held by (business id)" value={f.custodianVendorId} onChange={set('custodianVendorId')} />
      <TextField label="Next inspection due" type="date" value={f.nextInspectionDue} onChange={set('nextInspectionDue')} />
      <TextArea label="Notes" value={f.notes} onChange={set('notes')} rows={2} />
      {err && <p className="adm-inline-error">{err}</p>}
    </Modal>
  );
}
