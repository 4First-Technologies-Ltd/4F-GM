'use client';

import { useState } from 'react';
import { deleteJson, patchJson, postJson } from '@/admin/data/source';
import { formatDate } from '@/admin/primitives/format';
import { Modal } from '@/admin/primitives/dialog';
import { ErrorState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { Badge, SelectField, TextArea, TextField, orNull, useLoad } from '@/admin/primitives/simple-form';
import { GEO_LEVELS, num } from './shared';

interface Dataset {
  id: string; name: string; publisher: string; originalSource: string | null; url: string | null; publishedAt: string | null; periodStart: string | null; periodEnd: string | null;
  coverage: string; populationCovered: string | null; methodology: string | null; units: string | null; updateFrequency: string | null; licence: string | null;
  reliability: string; limitations: string | null; createdByName: string; updatedAt: string; _count: { points: number };
}
interface Point { id: string; datasetId: string; metric: string; geoLevel: string; geography: string; value: number; unit: string; period: string; notes: string | null }
const REL_TONE: Record<string, string> = { HIGH: 'success', MEDIUM: 'info', LOW: 'warning', UNKNOWN: 'neutral' };
const COMMON_METRICS = ['population', 'households', 'household_size', 'lpg_adoption_rate', 'lpg_users', 'lpg_kg_per_household_year', 'lpg_price_per_kg', 'lpg_spend_per_household_year', 'gas_suppliers', 'gas_stations', 'restaurants', 'hotels', 'hospitals'];

/** External dataset register (§18.5) and the figures recorded from each (§18.1–18.4). */
export function DatasetsTab() {
  const canManage = usePermission('market.manage');
  const { data, error, load } = useLoad<{ datasets: Dataset[] }>('/market/datasets');
  const [editing, setEditing] = useState<Dataset | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function remove(id: string) {
    try {
      await deleteJson(`/market/datasets/${id}`);
      load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not remove');
    }
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        <p className="adm-muted" style={{ maxWidth: 820 }}>
          Every outside figure we use, with who published it, how it was gathered, when, where it covers, its licence and how reliable it is. Market
          models can only cite figures recorded here (or carry a written assumption).
        </p>
        {canManage && <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={() => setEditing('new')}>Add a dataset</button>}
      </div>
      {msg && <p className="adm-inline-error">{msg}</p>}
      {error && <ErrorState title="Could not load datasets" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
          <table className="adm-table">
            <thead><tr><th>Dataset</th><th>Coverage and period</th><th>Reliability</th><th>Figures</th><th /></tr></thead>
            <tbody>
              {data.datasets.length === 0 && <tr><td colSpan={5} className="adm-muted">No datasets recorded yet.</td></tr>}
              {data.datasets.map((d) => (
                <FragmentRows key={d.id} d={d} open={open === d.id} canManage={canManage} onToggle={() => setOpen(open === d.id ? null : d.id)} onEdit={() => setEditing(d)} onRemove={() => remove(d.id)} onChanged={load} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <DatasetForm existing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </>
  );
}

function FragmentRows({ d, open, canManage, onToggle, onEdit, onRemove, onChanged }: { d: Dataset; open: boolean; canManage: boolean; onToggle: () => void; onEdit: () => void; onRemove: () => void; onChanged: () => void }) {
  return (
    <>
      <tr>
        <td>
          <strong>{d.name}</strong>
          <span className="adm-td-sub">{d.publisher}{d.originalSource ? ` · from ${d.originalSource}` : ''}{d.publishedAt ? ` · published ${formatDate(d.publishedAt)}` : ''}</span>
          {d.url && <span className="adm-td-sub"><a className="adm-link" href={d.url} target="_blank" rel="noreferrer">{d.url.slice(0, 60)}</a></span>}
        </td>
        <td>
          {d.coverage}
          <span className="adm-td-sub">{d.periodStart || d.periodEnd ? `${d.periodStart ? formatDate(d.periodStart) : '?'} – ${d.periodEnd ? formatDate(d.periodEnd) : '?'}` : 'Period not given'}{d.updateFrequency ? ` · updated ${d.updateFrequency}` : ''}</span>
        </td>
        <td>
          <Badge tone={REL_TONE[d.reliability]}>{d.reliability.toLowerCase()}</Badge>
          {d.limitations && <span className="adm-td-sub">{d.limitations.slice(0, 120)}</span>}
        </td>
        <td>{d._count.points}</td>
        <td>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <button type="button" className="adm-link" onClick={onToggle}>{open ? 'Hide figures' : 'Figures'}</button>
            {canManage && <button type="button" className="adm-link" onClick={onEdit}>Edit</button>}
            {canManage && d._count.points === 0 && <button type="button" className="adm-link" onClick={onRemove}>Remove</button>}
          </div>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5}>
            <Points dataset={d} canManage={canManage} onChanged={onChanged} />
            {(d.methodology || d.populationCovered || d.licence || d.units) && (
              <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
                {d.methodology && <>Method: {d.methodology}. </>}{d.populationCovered && <>Covers: {d.populationCovered}. </>}{d.units && <>Units: {d.units}. </>}{d.licence && <>Licence: {d.licence}.</>}
              </p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function Points({ dataset, canManage, onChanged }: { dataset: Dataset; canManage: boolean; onChanged: () => void }) {
  const { data, load } = useLoad<{ points: Point[] }>(`/market/points?datasetId=${dataset.id}`);
  const [f, setF] = useState({ metric: '', geography: 'Nigeria', value: '', unit: '', period: String(new Date().getFullYear() - 1), notes: '' });
  const [geoLevel, setGeoLevel] = useState<string>('COUNTRY');
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function add() {
    setErr(null);
    try {
      await postJson('/market/points', { datasetId: dataset.id, metric: f.metric.trim(), geoLevel, geography: f.geography, value: Number(f.value), unit: f.unit, period: f.period, notes: orNull(f.notes) });
      setF((x) => ({ ...x, value: '', notes: '' }));
      load();
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    }
  }
  async function remove(id: string) {
    setErr(null);
    try {
      await deleteJson(`/market/points/${id}`);
      load();
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not remove');
    }
  }

  return (
    <>
      <table className="adm-table" style={{ margin: 0 }}>
        <thead><tr><th>Metric</th><th>Place</th><th>Period</th><th style={{ textAlign: 'right' }}>Value</th><th /></tr></thead>
        <tbody>
          {data?.points.length === 0 && <tr><td colSpan={5} className="adm-muted">No figures from this dataset yet.</td></tr>}
          {data?.points.map((p) => (
            <tr key={p.id}>
              <td><code>{p.metric}</code>{p.notes && <span className="adm-td-sub">{p.notes}</span>}</td>
              <td>{p.geography}<span className="adm-td-sub">{p.geoLevel.toLowerCase()}</span></td>
              <td>{p.period}</td>
              <td style={{ textAlign: 'right' }}>{num(p.value)} {p.unit}</td>
              <td>{canManage && <button type="button" className="adm-link" onClick={() => remove(p.id)}>Remove</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canManage && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 'var(--space-2)', marginTop: 'var(--space-3)', alignItems: 'end' }}>
          <label className="adm-field"><span className="adm-field-label">Metric</span>
            <input className="adm-input" list="metric-list" value={f.metric} onChange={(e) => set('metric')(e.target.value)} placeholder="lpg_adoption_rate" />
            <datalist id="metric-list">{COMMON_METRICS.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <SelectField label="Level" value={geoLevel} onChange={(v) => setGeoLevel(v || 'COUNTRY')} options={GEO_LEVELS} />
          <TextField label="Place" value={f.geography} onChange={set('geography')} />
          <TextField label="Period" value={f.period} onChange={set('period')} />
          <TextField label="Value" type="number" value={f.value} onChange={set('value')} />
          <TextField label="Unit" value={f.unit} onChange={set('unit')} placeholder="households, %, ₦/kg" />
          <TextField label="Note" value={f.notes} onChange={set('notes')} />
          <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={add} style={{ marginBottom: 'var(--space-3)' }}>Add figure</button>
        </div>
      )}
      {err && <p className="adm-inline-error">{err}</p>}
    </>
  );
}

function DatasetForm({ existing, onClose, onSaved }: { existing: Dataset | null; onClose: () => void; onSaved: () => void }) {
  const d = (v: string | null | undefined) => (v ? v.slice(0, 10) : '');
  const [f, setF] = useState({
    name: existing?.name ?? '', publisher: existing?.publisher ?? '', originalSource: existing?.originalSource ?? '', url: existing?.url ?? '',
    publishedAt: d(existing?.publishedAt), periodStart: d(existing?.periodStart), periodEnd: d(existing?.periodEnd), coverage: existing?.coverage ?? 'Nigeria',
    populationCovered: existing?.populationCovered ?? '', methodology: existing?.methodology ?? '', units: existing?.units ?? '', updateFrequency: existing?.updateFrequency ?? '',
    licence: existing?.licence ?? '', limitations: existing?.limitations ?? ''
  });
  const [reliability, setReliability] = useState<string>(existing?.reliability ?? 'UNKNOWN');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    setBusy(true);
    setErr(null);
    const body = {
      name: f.name, publisher: f.publisher, originalSource: orNull(f.originalSource), url: f.url.trim() || null, publishedAt: f.publishedAt || null,
      periodStart: f.periodStart || null, periodEnd: f.periodEnd || null, coverage: f.coverage, populationCovered: orNull(f.populationCovered),
      methodology: orNull(f.methodology), units: orNull(f.units), updateFrequency: orNull(f.updateFrequency), licence: orNull(f.licence), reliability, limitations: orNull(f.limitations)
    };
    try {
      if (existing) await patchJson(`/market/datasets/${existing.id}`, body);
      else await postJson('/market/datasets', body);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={existing ? 'Edit dataset' : 'Add a dataset'} onClose={onClose} wide
      footer={<><button type="button" className="adm-btn" onClick={onClose}>Cancel</button><button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <TextField label="Name" value={f.name} onChange={set('name')} placeholder="e.g. Nigeria Living Standards Survey 2023" />
      <TextField label="Publisher" value={f.publisher} onChange={set('publisher')} placeholder="e.g. National Bureau of Statistics" />
      <TextField label="Original source (if republished)" value={f.originalSource} onChange={set('originalSource')} />
      <TextField label="Link" value={f.url} onChange={set('url')} />
      <TextField label="Published on" type="date" value={f.publishedAt} onChange={set('publishedAt')} />
      <TextField label="Data collected from" type="date" value={f.periodStart} onChange={set('periodStart')} />
      <TextField label="Data collected to" type="date" value={f.periodEnd} onChange={set('periodEnd')} />
      <TextField label="Geographic coverage" value={f.coverage} onChange={set('coverage')} />
      <TextField label="Population covered" value={f.populationCovered} onChange={set('populationCovered')} placeholder="e.g. 22,000 households, all states" />
      <TextArea label="Methodology" value={f.methodology} onChange={set('methodology')} rows={2} />
      <TextField label="Units" value={f.units} onChange={set('units')} />
      <TextField label="Update frequency" value={f.updateFrequency} onChange={set('updateFrequency')} placeholder="e.g. every 5 years" />
      <TextField label="Licence or terms of use" value={f.licence} onChange={set('licence')} />
      <SelectField label="Reliability" value={reliability} onChange={(v) => setReliability(v || 'UNKNOWN')} options={['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']} />
      <TextArea label="Limitations" value={f.limitations} onChange={set('limitations')} rows={2} help="What it does not cover, sample size, age, known biases." />
      {err && <p className="adm-inline-error">{err}</p>}
    </Modal>
  );
}
