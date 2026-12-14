'use client';

import { useState } from 'react';
import { patchJson, postJson } from '@/admin/data/source';
import { formatDate, formatDateTime, formatRelative, humaniseEnum } from '@/admin/primitives/format';
import { Drawer } from '@/admin/primitives/dialog';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { Badge, SelectField, TextArea, TextField, orNull, useLoad } from '@/admin/primitives/simple-form';

/**
 * Monitor records (data framework §5; backend routes/admin/deviceRecords.ts): factory details,
 * installations, calibrations against a reference weight, and online/offline history.
 */
interface Row {
  id: string; serialNumber: string | null; batch: string | null; fw: string | null; hwRev: string | null; provisionedAt: string; claimedAt: string | null; revokedAt: string | null;
  soldAt: string | null; warrantyUntil: string | null; owner: { id: string; name: string } | null;
  state: { online: boolean; lastSeenAt: string | null; lastReadingAt: string | null } | null;
  installations: { installedAt: string; result: string }[];
  calibrations: { calibratedAt: string; result: string; nextDueAt: string | null; differenceKg: number }[];
}
interface Detail {
  device: Omit<Row, 'installations' | 'calibrations' | 'owner'> & {
    manufacturedAt: string | null; emptyWeightKg: number | null; owner: { id: string; name: string; email: string } | null;
    installations: { id: string; installedAt: string; installerName: string; result: string; location: string | null; state: string | null; city: string | null; checklist: { item: string; ok: boolean }[] | null; notes: string | null; recordedByName: string }[];
    calibrations: { id: string; calibratedAt: string; technician: string; referenceKg: number; measuredKg: number; differenceKg: number; toleranceKg: number; result: string; conditions: string | null; nextDueAt: string | null; recordedByName: string }[];
  };
  statusChanges: { id: string; online: boolean; at: string }[];
}

export default function DeviceRecordsPage() {
  const canRead = usePermission('devices.read');
  const canManage = usePermission('devices.manage');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, load } = useLoad<{ data: Row[]; total: number; pageSize: number; calibrationsDue: number }>(canRead ? `/device-records?page=${page}${search ? `&q=${encodeURIComponent(search)}` : ''}` : null);
  const [openId, setOpenId] = useState<string | null>(null);

  if (!canRead) return <ForbiddenState permission="devices.read" />;
  return (
    <div className="adm-page adm-data">
      <h1 className="adm-page-title">Monitor records</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Factory details, installations and calibrations of every 4FG Monitor, and when each went online or offline. Calibration results are
        worked out from the reference and measured weights.
        {data && data.calibrationsDue > 0 && <strong> {data.calibrationsDue} due for recalibration.</strong>}
      </p>
      <form onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); setPage(1); }} style={{ marginTop: 'var(--space-4)', display: 'flex', gap: 'var(--space-2)' }}>
        <input className="adm-input" style={{ maxWidth: 320 }} placeholder="Monitor id or serial" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search monitors" />
        <button type="submit" className="adm-btn adm-btn--sm">Search</button>
      </form>
      {error && <ErrorState title="Could not load monitors" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
          <table className="adm-table">
            <thead><tr><th>Monitor</th><th>Owner</th><th>Online</th><th>Installed</th><th>Calibration</th><th>Firmware</th></tr></thead>
            <tbody>
              {data.data.length === 0 && <tr><td colSpan={6} className="adm-muted">No monitors.</td></tr>}
              {data.data.map((d) => {
                const cal = d.calibrations[0];
                const overdue = cal?.nextDueAt && new Date(cal.nextDueAt).getTime() < Date.now();
                return (
                  <tr key={d.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(d.id)}>
                    <td><strong>{d.id}</strong><span className="adm-td-sub">{d.serialNumber ?? 'no serial recorded'}</span></td>
                    <td>{d.owner?.name ?? (d.claimedAt ? '—' : 'Not claimed')}</td>
                    <td>{d.state ? <Badge tone={d.state.online ? 'success' : 'neutral'}>{d.state.online ? 'Online' : 'Offline'}</Badge> : '—'}<span className="adm-td-sub">{d.state?.lastReadingAt ? `reading ${formatRelative(d.state.lastReadingAt)}` : ''}</span></td>
                    <td>{d.installations[0] ? <>{formatDate(d.installations[0].installedAt)}<span className="adm-td-sub">{humaniseEnum(d.installations[0].result)}</span></> : '—'}</td>
                    <td>{cal ? <><Badge tone={cal.result === 'PASS' ? (overdue ? 'warning' : 'success') : 'error'}>{overdue ? 'Overdue' : cal.result}</Badge><span className="adm-td-sub">{formatDate(cal.calibratedAt)} · {cal.differenceKg} kg</span></> : '—'}</td>
                    <td>{d.fw ?? '—'}<span className="adm-td-sub">{d.hwRev ?? ''}</span></td>
                  </tr>
                );
              })}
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
      {openId && <DeviceDrawer id={openId} canManage={canManage} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  );
}

function DeviceDrawer({ id, canManage, onClose, onChanged }: { id: string; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const { data, error, load } = useLoad<Detail>(`/device-records/${encodeURIComponent(id)}`);
  const [tab, setTab] = useState<'install' | 'calibrate' | 'factory'>('calibrate');
  const refresh = () => { load(); onChanged(); };
  const d = data?.device;
  return (
    <Drawer title={`Monitor ${id}`} subtitle={d ? `${d.owner ? d.owner.name : 'Not claimed'} · firmware ${d.fw ?? '—'}` : undefined} onClose={onClose}>
      {error && <ErrorState title="Could not load" error={error} onRetry={load} />}
      {!d && !error && <LoadingBlock />}
      {d && data && (
        <>
          <section className="adm-detail-section">
            <dl className="adm-muted" style={{ lineHeight: 1.8 }}>
              <div>Serial {d.serialNumber ?? '—'} · batch {d.batch ?? '—'} · made {d.manufacturedAt ? formatDate(d.manufacturedAt) : '—'}</div>
              <div>Sold {d.soldAt ? formatDate(d.soldAt) : '—'} · warranty until {d.warrantyUntil ? formatDate(d.warrantyUntil) : '—'}</div>
              <div>Provisioned {formatDate(d.provisionedAt)} · claimed {d.claimedAt ? formatDate(d.claimedAt) : '—'}{d.revokedAt ? ` · revoked ${formatDate(d.revokedAt)}` : ''}</div>
              <div>Empty cylinder weight {d.emptyWeightKg ?? '—'} kg</div>
            </dl>
          </section>
          {canManage && (
            <section className="adm-detail-section">
              <div className="adm-segmented" role="tablist" aria-label="Record">
                {(['calibrate', 'install', 'factory'] as const).map((t) => (
                  <button key={t} type="button" role="tab" className="adm-segment" aria-pressed={tab === t} aria-selected={tab === t} onClick={() => setTab(t)}>
                    {t === 'calibrate' ? 'Record calibration' : t === 'install' ? 'Record installation' : 'Factory details'}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 'var(--space-3)' }}>
                {tab === 'calibrate' && <CalibrationForm id={id} onSaved={refresh} />}
                {tab === 'install' && <InstallForm id={id} onSaved={refresh} />}
                {tab === 'factory' && <FactoryForm device={d} onSaved={refresh} />}
              </div>
            </section>
          )}
          <section className="adm-detail-section">
            <h3 className="adm-section-title">Calibrations</h3>
            {d.calibrations.length === 0 ? <p className="adm-muted">None recorded.</p> : (
              <table className="adm-table">
                <thead><tr><th>When</th><th>Reference → measured</th><th>Result</th><th>Technician</th><th>Next due</th></tr></thead>
                <tbody>
                  {d.calibrations.map((c) => (
                    <tr key={c.id}>
                      <td>{formatDate(c.calibratedAt)}</td>
                      <td>{c.referenceKg} → {c.measuredKg} kg<span className="adm-td-sub">difference {c.differenceKg} kg, tolerance ±{c.toleranceKg}</span></td>
                      <td><Badge tone={c.result === 'PASS' ? 'success' : 'error'}>{c.result}</Badge></td>
                      <td>{c.technician}<span className="adm-td-sub">recorded by {c.recordedByName}</span></td>
                      <td>{c.nextDueAt ? formatDate(c.nextDueAt) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className="adm-detail-section">
            <h3 className="adm-section-title">Installations</h3>
            {d.installations.length === 0 ? <p className="adm-muted">None recorded.</p> : d.installations.map((i) => (
              <div key={i.id} className="adm-card adm-card-pad" style={{ marginBottom: 'var(--space-2)' }}>
                <strong>{formatDate(i.installedAt)}</strong> · {humaniseEnum(i.result)} · {i.installerName}
                <div className="adm-muted">{[i.location, i.city, i.state].filter(Boolean).join(', ')}</div>
                {i.checklist && <div className="adm-muted">{i.checklist.map((c) => `${c.ok ? '✓' : '✗'} ${c.item}`).join(' · ')}</div>}
                {i.notes && <div className="adm-muted">{i.notes}</div>}
              </div>
            ))}
          </section>
          <section className="adm-detail-section">
            <h3 className="adm-section-title">Online history (latest 50)</h3>
            {data.statusChanges.length === 0 ? <p className="adm-muted">No changes recorded yet.</p> : (
              <ul className="adm-muted" style={{ paddingLeft: '1.2em', lineHeight: 1.7 }}>
                {data.statusChanges.map((s) => <li key={s.id}>{formatDateTime(s.at)}: {s.online ? 'came online' : 'went offline'}</li>)}
              </ul>
            )}
          </section>
        </>
      )}
    </Drawer>
  );
}

function useSubmit(fn: () => Promise<unknown>, onSaved: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, run };
}

function CalibrationForm({ id, onSaved }: { id: string; onSaved: () => void }) {
  const [f, setF] = useState({ calibratedAt: new Date().toISOString().slice(0, 10), technician: '', referenceKg: '', measuredKg: '', toleranceKg: '0.05', conditions: '', evidenceUrl: '', nextDueAt: '' });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const diff = f.referenceKg && f.measuredKg ? Math.round((Number(f.measuredKg) - Number(f.referenceKg)) * 1000) / 1000 : null;
  const { busy, err, run } = useSubmit(() => postJson(`/device-records/${encodeURIComponent(id)}/calibrations`, {
    calibratedAt: f.calibratedAt, technician: f.technician, referenceKg: Number(f.referenceKg), measuredKg: Number(f.measuredKg), toleranceKg: Number(f.toleranceKg),
    conditions: orNull(f.conditions), evidenceUrl: orNull(f.evidenceUrl), nextDueAt: f.nextDueAt || null
  }), onSaved);
  return (
    <>
      <TextField label="Date" type="date" value={f.calibratedAt} onChange={set('calibratedAt')} />
      <TextField label="Technician" value={f.technician} onChange={set('technician')} />
      <TextField label="Reference weight (kg)" type="number" value={f.referenceKg} onChange={set('referenceKg')} help="The certified test weight." />
      <TextField label="Monitor read (kg)" type="number" value={f.measuredKg} onChange={set('measuredKg')} />
      <TextField label="Tolerance (± kg)" type="number" value={f.toleranceKg} onChange={set('toleranceKg')} />
      {diff != null && <p className="adm-muted">Difference {diff} kg: {Math.abs(diff) <= Number(f.toleranceKg) ? 'within tolerance (PASS)' : 'outside tolerance (FAIL)'}</p>}
      <TextField label="Conditions" value={f.conditions} onChange={set('conditions')} placeholder="e.g. 28 °C, level floor" />
      <TextField label="Evidence link" value={f.evidenceUrl} onChange={set('evidenceUrl')} />
      <TextField label="Next calibration due" type="date" value={f.nextDueAt} onChange={set('nextDueAt')} />
      <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy} onClick={run}>{busy ? 'Saving…' : 'Save calibration'}</button>
      {err && <p className="adm-inline-error">{err}</p>}
    </>
  );
}

const DEFAULT_CHECKLIST = ['Platform level and stable', 'Cylinder seated correctly', 'Leak test passed', 'Readings arriving', 'Customer shown the app'];

function InstallForm({ id, onSaved }: { id: string; onSaved: () => void }) {
  const [f, setF] = useState({ installedAt: new Date().toISOString().slice(0, 10), installerName: '', location: '', state: '', city: '', calibrationRef: '', notes: '' });
  const [result, setResult] = useState<'COMMISSIONED' | 'FAILED' | 'PENDING' | ''>('COMMISSIONED');
  const [checks, setChecks] = useState<Record<string, boolean>>(Object.fromEntries(DEFAULT_CHECKLIST.map((c) => [c, false])));
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const { busy, err, run } = useSubmit(() => postJson(`/device-records/${encodeURIComponent(id)}/installations`, {
    installedAt: f.installedAt, installerName: f.installerName, location: orNull(f.location), state: orNull(f.state), city: orNull(f.city),
    calibrationRef: orNull(f.calibrationRef), notes: orNull(f.notes), result, checklist: Object.entries(checks).map(([item, ok]) => ({ item, ok }))
  }), onSaved);
  return (
    <>
      <TextField label="Date" type="date" value={f.installedAt} onChange={set('installedAt')} />
      <TextField label="Installer" value={f.installerName} onChange={set('installerName')} />
      <TextField label="Where" value={f.location} onChange={set('location')} />
      <TextField label="State" value={f.state} onChange={set('state')} />
      <TextField label="City" value={f.city} onChange={set('city')} />
      <fieldset style={{ border: 0, padding: 0, marginBottom: 'var(--space-3)' }}>
        <legend className="adm-field-label">Checklist</legend>
        {DEFAULT_CHECKLIST.map((c) => (
          <label key={c} className="adm-muted" style={{ display: 'flex', gap: 6 }}>
            <input type="checkbox" checked={checks[c]} onChange={(e) => setChecks((x) => ({ ...x, [c]: e.target.checked }))} /> {c}
          </label>
        ))}
      </fieldset>
      <TextField label="Calibration reference" value={f.calibrationRef} onChange={set('calibrationRef')} />
      <SelectField label="Result" value={result} onChange={setResult} options={['COMMISSIONED', 'FAILED', 'PENDING'] as const} />
      <TextArea label="Notes" value={f.notes} onChange={set('notes')} rows={2} />
      <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy} onClick={run}>{busy ? 'Saving…' : 'Save installation'}</button>
      {err && <p className="adm-inline-error">{err}</p>}
    </>
  );
}

function FactoryForm({ device, onSaved }: { device: Detail['device']; onSaved: () => void }) {
  const [f, setF] = useState({
    serialNumber: device.serialNumber ?? '', batch: device.batch ?? '', manufacturedAt: device.manufacturedAt?.slice(0, 10) ?? '',
    soldAt: device.soldAt?.slice(0, 10) ?? '', warrantyUntil: device.warrantyUntil?.slice(0, 10) ?? ''
  });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const { busy, err, run } = useSubmit(() => patchJson(`/device-records/${encodeURIComponent(device.id)}`, {
    serialNumber: orNull(f.serialNumber), batch: orNull(f.batch), manufacturedAt: f.manufacturedAt || null, soldAt: f.soldAt || null, warrantyUntil: f.warrantyUntil || null
  }), onSaved);
  return (
    <>
      <TextField label="Serial number" value={f.serialNumber} onChange={set('serialNumber')} />
      <TextField label="Manufacturing batch" value={f.batch} onChange={set('batch')} />
      <TextField label="Manufactured on" type="date" value={f.manufacturedAt} onChange={set('manufacturedAt')} />
      <TextField label="Sold on" type="date" value={f.soldAt} onChange={set('soldAt')} />
      <TextField label="Warranty until" type="date" value={f.warrantyUntil} onChange={set('warrantyUntil')} />
      <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy} onClick={run}>{busy ? 'Saving…' : 'Save details'}</button>
      {err && <p className="adm-inline-error">{err}</p>}
    </>
  );
}
