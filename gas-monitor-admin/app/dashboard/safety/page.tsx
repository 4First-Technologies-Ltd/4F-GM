'use client';

import { useState } from 'react';
import { patchJson, postJson } from '@/admin/data/source';
import { formatDateTime, humaniseEnum } from '@/admin/primitives/format';
import { Drawer, Modal } from '@/admin/primitives/dialog';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { Badge, SelectField, TextArea, TextField, orNull, useLoad } from '@/admin/primitives/simple-form';

/**
 * Safety and incident register (data framework §16; backend routes/admin/safety.ts).
 * Reports come from customers and businesses (website and app); Operations record device
 * alerts and their own findings. A report is never confirmed until someone inspected it.
 */
const STATUSES = ['REPORTED', 'UNDER_INVESTIGATION', 'INSPECTED', 'CONFIRMED', 'UNCONFIRMED', 'RESOLVED'] as const;
const CATEGORIES = ['LEAK_SUSPECTED', 'FIRE', 'EXPLOSION', 'CYLINDER_DAMAGE', 'REGULATOR_FAULT', 'HOSE_FAULT', 'APPLIANCE_FAULT', 'INJURY', 'NEAR_MISS', 'OTHER'] as const;
const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
type Status = (typeof STATUSES)[number];

const STATUS_TONE: Record<Status, string> = { REPORTED: 'warning', UNDER_INVESTIGATION: 'info', INSPECTED: 'info', CONFIRMED: 'error', UNCONFIRMED: 'neutral', RESOLVED: 'success' };
const SEV_TONE: Record<string, string> = { LOW: 'neutral', MEDIUM: 'info', HIGH: 'warning', CRITICAL: 'error' };

interface Incident {
  id: string; number: number; source: string; reporterId: string | null; vendorId: string | null; deviceId: string | null; deviceAlertRef: string | null;
  orderId: string | null; cylinderId: string | null; category: string; description: string; equipment: string | null; location: string | null;
  state: string | null; city: string | null; reportedSeverity: string; status: Status; assignedToName: string | null; inspectedBy: string | null;
  findings: string | null; correctiveAction: string | null; evidence: string | null; resolvedAt: string | null; followUpAt: string | null; followUpNotes: string | null;
  createdAt: string; updatedAt: string;
  reporter: { id: string; name: string; email: string; phone: string | null } | null; business: string | null;
}

export default function SafetyPage() {
  const canRead = usePermission('safety.read');
  const canManage = usePermission('safety.manage');
  const [status, setStatus] = useState<Status | ''>('');
  const [openOnly, setOpenOnly] = useState(true);
  const [page, setPage] = useState(1);
  const q = `/safety?page=${page}${status ? `&status=${status}` : openOnly ? '&open=1' : ''}`;
  const { data, error, load } = useLoad<{ data: Incident[]; total: number; pageSize: number; summary: Record<string, number> }>(canRead ? q : null);
  const [open, setOpen] = useState<Incident | null>(null);
  const [creating, setCreating] = useState(false);

  if (!canRead) return <ForbiddenState permission="safety.read" />;
  return (
    <div className="adm-page adm-data">
      <div className="adm-page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--space-3)' }}>
        <div>
          <h1 className="adm-page-title">Safety incidents</h1>
          <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
            Reports from customers and businesses, and device alerts. Nothing is confirmed until someone has inspected it: confirming needs who
            inspected and what they found, resolving needs the corrective action. High and critical reports are posted to the ops chat.
          </p>
        </div>
        {canManage && (
          <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={() => setCreating(true)}>
            Record an incident
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center', marginTop: 'var(--space-4)' }}>
        <select className="adm-input" style={{ width: 'auto' }} value={status} onChange={(e) => { setStatus(e.target.value as Status | ''); setPage(1); }} aria-label="Status">
          <option value="">{openOnly ? 'All open' : 'All'}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{humaniseEnum(s)} ({data?.summary[s] ?? 0})</option>
          ))}
        </select>
        {!status && (
          <label className="adm-muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={openOnly} onChange={(e) => { setOpenOnly(e.target.checked); setPage(1); }} /> Open only
          </label>
        )}
      </div>

      {error && <ErrorState title="Could not load incidents" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
          <table className="adm-table">
            <thead>
              <tr><th>#</th><th>What</th><th>Severity</th><th>Status</th><th>Where</th><th>From</th><th>Reported</th></tr>
            </thead>
            <tbody>
              {data.data.length === 0 && (
                <tr><td colSpan={7} className="adm-muted">Nothing here.</td></tr>
              )}
              {data.data.map((i) => (
                <tr key={i.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(i)}>
                  <td><strong>#{i.number}</strong></td>
                  <td>
                    {humaniseEnum(i.category)}
                    <span className="adm-td-sub">{i.description.slice(0, 90)}{i.description.length > 90 ? '…' : ''}</span>
                  </td>
                  <td><Badge tone={SEV_TONE[i.reportedSeverity]}>{humaniseEnum(i.reportedSeverity)}</Badge></td>
                  <td><Badge tone={STATUS_TONE[i.status]}>{humaniseEnum(i.status)}</Badge></td>
                  <td>{[i.city, i.state].filter(Boolean).join(', ') || '—'}</td>
                  <td>
                    {humaniseEnum(i.source)}
                    <span className="adm-td-sub">{i.business ?? i.reporter?.name ?? ''}</span>
                  </td>
                  <td>{formatDateTime(i.createdAt)}</td>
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

      {open && <IncidentDrawer incident={open} canManage={canManage} onClose={() => setOpen(null)} onSaved={(i) => { setOpen(i); load(); }} />}
      {creating && <CreateIncident onClose={() => setCreating(false)} onCreated={() => { setCreating(false); load(); }} />}
    </div>
  );
}

function IncidentDrawer({ incident: i, canManage, onClose, onSaved }: { incident: Incident; canManage: boolean; onClose: () => void; onSaved: (i: Incident) => void }) {
  const [status, setStatus] = useState<Status | ''>(i.status);
  const [assigned, setAssigned] = useState(i.assignedToName ?? '');
  const [inspectedBy, setInspectedBy] = useState(i.inspectedBy ?? '');
  const [findings, setFindings] = useState(i.findings ?? '');
  const [corrective, setCorrective] = useState(i.correctiveAction ?? '');
  const [evidence, setEvidence] = useState(i.evidence ?? '');
  const [followUpAt, setFollowUpAt] = useState(i.followUpAt ? i.followUpAt.slice(0, 10) : '');
  const [followUpNotes, setFollowUpNotes] = useState(i.followUpNotes ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await patchJson<{ incident: Incident }>(`/safety/${i.number}`, {
        status: status || undefined, assignedToName: orNull(assigned), inspectedBy: orNull(inspectedBy), findings: orNull(findings),
        correctiveAction: orNull(corrective), evidence: orNull(evidence), followUpAt: followUpAt || null, followUpNotes: orNull(followUpNotes)
      });
      onSaved(r.incident);
      setMsg('Saved');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      title={`Safety incident #${i.number}`}
      subtitle={`${humaniseEnum(i.category)} · ${humaniseEnum(i.reportedSeverity)} · reported ${formatDateTime(i.createdAt)}`}
      onClose={onClose}
      footer={canManage ? (
        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
          <button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
          {msg && <span className={msg === 'Saved' ? 'adm-muted' : 'adm-inline-error'}>{msg}</span>}
        </div>
      ) : undefined}
    >
      <section className="adm-detail-section">
        <h3 className="adm-section-title">Report</h3>
        <p style={{ whiteSpace: 'pre-wrap' }}>{i.description}</p>
        <dl className="adm-muted" style={{ lineHeight: 1.8 }}>
          <div>Source: {humaniseEnum(i.source)}{i.deviceAlertRef ? ` (alert ${i.deviceAlertRef})` : ''}</div>
          {i.reporter && <div>Reported by: {i.reporter.name} · {i.reporter.email}{i.reporter.phone ? ` · ${i.reporter.phone}` : ''}</div>}
          {i.business && <div>Business: {i.business}</div>}
          {i.equipment && <div>Equipment: {i.equipment}</div>}
          <div>Where: {[i.location, i.city, i.state].filter(Boolean).join(', ') || 'not given'}</div>
          {i.orderId && <div>Order: {i.orderId.slice(0, 8)}</div>}
          {i.deviceId && <div>Monitor: {i.deviceId}</div>}
        </dl>
      </section>
      <section className="adm-detail-section">
        <h3 className="adm-section-title">Investigation</h3>
        {canManage ? (
          <>
            <SelectField label="Status" value={status} onChange={setStatus} options={STATUSES} />
            <TextField label="Assigned to" value={assigned} onChange={setAssigned} />
            <TextField label="Inspected by" value={inspectedBy} onChange={setInspectedBy} help="Needed to mark it inspected, confirmed or not confirmed." />
            <TextArea label="Findings" value={findings} onChange={setFindings} help="What the inspection found." />
            <TextArea label="Corrective action" value={corrective} onChange={setCorrective} help="Needed to resolve it. The reporter sees this." />
            <TextArea label="Evidence" value={evidence} onChange={setEvidence} rows={2} help="Links or notes (photos, inspection report)." />
            <TextField label="Follow up on" type="date" value={followUpAt} onChange={setFollowUpAt} />
            <TextArea label="Follow-up notes" value={followUpNotes} onChange={setFollowUpNotes} rows={2} />
          </>
        ) : (
          <dl className="adm-muted" style={{ lineHeight: 1.8 }}>
            <div>Status: {humaniseEnum(i.status)}</div>
            <div>Inspected by: {i.inspectedBy ?? '—'}</div>
            <div>Findings: {i.findings ?? '—'}</div>
            <div>Corrective action: {i.correctiveAction ?? '—'}</div>
          </dl>
        )}
      </section>
    </Drawer>
  );
}

function CreateIncident({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [source, setSource] = useState<'ADMIN' | 'DEVICE_ALERT' | ''>('ADMIN');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number] | ''>('LEAK_SUSPECTED');
  const [severity, setSeverity] = useState<(typeof SEVERITIES)[number] | ''>('MEDIUM');
  const [description, setDescription] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [alertRef, setAlertRef] = useState('');
  const [location, setLocation] = useState('');
  const [state, setState] = useState('');
  const [city, setCity] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      await postJson('/safety', {
        source, category, severity, description, deviceId: orNull(deviceId), deviceAlertRef: orNull(alertRef),
        location: orNull(location), state: orNull(state), city: orNull(city)
      });
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not record it');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Record a safety incident"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="adm-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={create}>{busy ? 'Saving…' : 'Record'}</button>
        </>
      }
    >
      <p className="adm-muted">It starts as Reported, like any other report. A device alert is never a confirmed leak.</p>
      <SelectField label="Source" value={source} onChange={setSource} options={['ADMIN', 'DEVICE_ALERT'] as const} />
      <SelectField label="Category" value={category} onChange={setCategory} options={CATEGORIES} />
      <SelectField label="Severity reported" value={severity} onChange={setSeverity} options={SEVERITIES} />
      <TextArea label="What happened" value={description} onChange={setDescription} />
      {source === 'DEVICE_ALERT' && (
        <>
          <TextField label="Monitor id" value={deviceId} onChange={setDeviceId} placeholder="FG-2024-0047" />
          <TextField label="Alert reference" value={alertRef} onChange={setAlertRef} />
        </>
      )}
      <TextField label="Where" value={location} onChange={setLocation} />
      <TextField label="State" value={state} onChange={setState} />
      <TextField label="City" value={city} onChange={setCity} />
      {err && <p className="adm-inline-error">{err}</p>}
    </Modal>
  );
}
