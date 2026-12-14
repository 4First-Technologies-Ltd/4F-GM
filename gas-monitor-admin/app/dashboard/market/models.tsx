'use client';

import { useState } from 'react';
import { deleteJson, patchJson, postJson } from '@/admin/data/source';
import { formatDate } from '@/admin/primitives/format';
import { Modal } from '@/admin/primitives/dialog';
import { ErrorState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { Badge, SelectField, TextArea, TextField, downloadCsv, orNull, useLoad } from '@/admin/primitives/simple-form';
import { BASIS_LABEL, GEO_LEVELS, SEGMENTS, SEGMENT_LABEL, STREAMS, STREAM_LABEL, bigNaira, num } from './shared';

interface Point { id: string; metric: string; geography: string; value: number; unit: string; period: string; dataset: { name: string; publisher: string; reliability?: string } }
interface Model {
  id: string; name: string; segment: string; stream: string; geoLevel: string; geography: string; year: number; unitLabel: string;
  units: number; unitsPointId: string | null; unitsAssumption: string | null; valuePerUnit: number; valuePointId: string | null; valueAssumption: string | null;
  serviceableShare: number; serviceableReason: string; obtainableShare: number; obtainableReason: string; horizonYears: number; methodology: string | null;
  confidence: string; lastValidatedAt: string | null; validatedByName: string | null; createdByName: string;
  figures: { tam: number; sam: number; som: number; basis: string };
  unitsSource: Point | null; valueSource: Point | null;
  penetration: { ours: number; ourLabel: string; penetration: number | null; note?: string };
}

export function SummaryTab() {
  const { data, error, load } = useLoad<{ streams: { stream: string; tam: number; sam: number; som: number; models: number; assumed: number; unvalidated: number }[]; total: { tam: number; sam: number; som: number }; note: string }>('/market/summary');
  if (error) return <ErrorState title="Could not load the summary" error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;
  if (!data.streams.length) {
    return (
      <div className="adm-card adm-card-pad adm-muted">
        No country-level market models yet. Record the published figures you rely on under <strong>Datasets</strong>, then build a model per segment and
        revenue stream under <strong>Models</strong>. Nothing is shown until it rests on a recorded source or a written assumption.
      </div>
    );
  }
  return (
    <>
      <p className="adm-muted">{data.note}</p>
      <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
        <table className="adm-table">
          <thead><tr><th>Revenue stream</th><th style={{ textAlign: 'right' }}>TAM / year</th><th style={{ textAlign: 'right' }}>SAM / year</th><th style={{ textAlign: 'right' }}>SOM / year</th><th>Models</th><th>Caveats</th></tr></thead>
          <tbody>
            {data.streams.map((s) => (
              <tr key={s.stream}>
                <td><strong>{STREAM_LABEL[s.stream]}</strong></td>
                <td style={{ textAlign: 'right' }}>{bigNaira(s.tam)}</td>
                <td style={{ textAlign: 'right' }}>{bigNaira(s.sam)}</td>
                <td style={{ textAlign: 'right' }}>{bigNaira(s.som)}</td>
                <td>{s.models}</td>
                <td className="adm-td-sub">{[s.assumed && `${s.assumed} rest on assumptions`, s.unvalidated && `${s.unvalidated} not validated`].filter(Boolean).join(' · ') || 'All sourced and validated'}</td>
              </tr>
            ))}
            <tr>
              <td><strong>All streams</strong></td>
              <td style={{ textAlign: 'right' }}><strong>{bigNaira(data.total.tam)}</strong></td>
              <td style={{ textAlign: 'right' }}><strong>{bigNaira(data.total.sam)}</strong></td>
              <td style={{ textAlign: 'right' }}><strong>{bigNaira(data.total.som)}</strong></td>
              <td colSpan={2} />
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ModelsTab() {
  const canManage = usePermission('market.manage');
  const canExport = usePermission('data.export');
  const { data, error, load } = useLoad<{ models: Model[] }>('/market/models');
  const [editing, setEditing] = useState<Model | 'new' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function validate(id: string) {
    try {
      await postJson(`/market/models/${id}/validate`);
      load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not validate');
    }
  }
  async function remove(id: string) {
    try {
      await deleteJson(`/market/models/${id}`);
      load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not remove');
    }
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        <p className="adm-muted" style={{ maxWidth: 820 }}>
          TAM = addressable units × annual value per unit. SAM = TAM × the share we can serve; SOM = SAM × the share we can realistically win in the
          horizon. Every input cites a recorded figure or carries a written assumption, and each model shows how many of our customers it already
          reaches (penetration). Editing a model clears its validation.
        </p>
        <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
          {canExport && <button type="button" className="adm-btn adm-btn--sm" onClick={() => downloadCsv('/market/export/models.csv', 'market-models.csv').catch((e) => setMsg(e.message))}>Export CSV</button>}
          {canManage && <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={() => setEditing('new')}>New model</button>}
        </div>
      </div>
      {msg && <p className="adm-inline-error">{msg}</p>}
      {error && <ErrorState title="Could not load models" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
          <table className="adm-table">
            <thead><tr><th>Model</th><th>Units × value</th><th style={{ textAlign: 'right' }}>TAM</th><th style={{ textAlign: 'right' }}>SAM</th><th style={{ textAlign: 'right' }}>SOM</th><th>Penetration</th><th>Basis</th><th /></tr></thead>
            <tbody>
              {data.models.length === 0 && <tr><td colSpan={8} className="adm-muted">No models yet.</td></tr>}
              {data.models.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong>
                    <span className="adm-td-sub">{STREAM_LABEL[m.stream]} · {SEGMENT_LABEL[m.segment]} · {m.geography} {m.year} · confidence {m.confidence.toLowerCase()}</span>
                    <span className="adm-td-sub">{m.lastValidatedAt ? `Validated ${formatDate(m.lastValidatedAt)} by ${m.validatedByName}` : 'Not validated'}</span>
                  </td>
                  <td>
                    {num(m.units)} {m.unitLabel}
                    <span className="adm-td-sub">{m.unitsSource ? `${m.unitsSource.dataset.publisher}, ${m.unitsSource.period}` : `Assumed: ${m.unitsAssumption}`}</span>
                    × {bigNaira(m.valuePerUnit)}/yr
                    <span className="adm-td-sub">{m.valueSource ? `${m.valueSource.dataset.publisher}, ${m.valueSource.period}` : `Assumed: ${m.valueAssumption}`}</span>
                  </td>
                  <td style={{ textAlign: 'right' }}>{bigNaira(m.figures.tam)}</td>
                  <td style={{ textAlign: 'right' }}>{bigNaira(m.figures.sam)}<span className="adm-td-sub">{Math.round(m.serviceableShare * 100)}%: {m.serviceableReason}</span></td>
                  <td style={{ textAlign: 'right' }}>{bigNaira(m.figures.som)}<span className="adm-td-sub">{Math.round(m.obtainableShare * 1000) / 10}% in {m.horizonYears} yr: {m.obtainableReason}</span></td>
                  <td>
                    {m.penetration.penetration == null ? '—' : `${m.penetration.penetration}%`}
                    <span className="adm-td-sub">{num(m.penetration.ours)} {m.penetration.ourLabel}{m.penetration.note ? `. ${m.penetration.note}` : ''}</span>
                  </td>
                  <td><Badge tone={BASIS_LABEL[m.figures.basis].tone}>{BASIS_LABEL[m.figures.basis].text}</Badge></td>
                  <td>
                    {canManage && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <button type="button" className="adm-link" onClick={() => setEditing(m)}>Edit</button>
                        {!m.lastValidatedAt && <button type="button" className="adm-link" onClick={() => validate(m.id)}>Mark validated</button>}
                        <button type="button" className="adm-link" onClick={() => remove(m.id)}>Remove</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ModelForm existing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </>
  );
}

function ModelForm({ existing, onClose, onSaved }: { existing: Model | null; onClose: () => void; onSaved: () => void }) {
  const { data: pts } = useLoad<{ points: Point[] }>('/market/points');
  const [f, setF] = useState({
    name: existing?.name ?? '', geography: existing?.geography ?? 'Nigeria', year: String(existing?.year ?? new Date().getFullYear()),
    unitLabel: existing?.unitLabel ?? '', units: existing ? String(existing.units) : '', unitsPointId: existing?.unitsPointId ?? '', unitsAssumption: existing?.unitsAssumption ?? '',
    valuePerUnit: existing ? String(existing.valuePerUnit) : '', valuePointId: existing?.valuePointId ?? '', valueAssumption: existing?.valueAssumption ?? '',
    serviceablePct: existing ? String(Math.round(existing.serviceableShare * 1000) / 10) : '', serviceableReason: existing?.serviceableReason ?? '',
    obtainablePct: existing ? String(Math.round(existing.obtainableShare * 1000) / 10) : '', obtainableReason: existing?.obtainableReason ?? '',
    horizonYears: String(existing?.horizonYears ?? 3), methodology: existing?.methodology ?? ''
  });
  const [segment, setSegment] = useState<string>(existing?.segment ?? 'LPG_HOUSEHOLDS');
  const [stream, setStream] = useState<string>(existing?.stream ?? 'GAS_MARKETPLACE');
  const [geoLevel, setGeoLevel] = useState<string>(existing?.geoLevel ?? 'COUNTRY');
  const [confidence, setConfidence] = useState<string>(existing?.confidence ?? 'LOW');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const points = pts?.points ?? [];

  // Choosing a figure fills in its value; the source then travels with the model.
  const pickPoint = (k: 'unitsPointId' | 'valuePointId', valueKey: 'units' | 'valuePerUnit') => (id: string) => {
    const p = points.find((x) => x.id === id);
    setF((x) => ({ ...x, [k]: id, ...(p ? { [valueKey]: String(p.value) } : {}) }));
  };
  const tam = Number(f.units) * Number(f.valuePerUnit);
  const sam = tam * (Number(f.serviceablePct) / 100);
  const som = sam * (Number(f.obtainablePct) / 100);

  async function save() {
    setBusy(true);
    setErr(null);
    const body = {
      name: f.name, segment, stream, geoLevel, geography: f.geography, year: Number(f.year), unitLabel: f.unitLabel,
      units: Number(f.units), unitsPointId: f.unitsPointId || null, unitsAssumption: orNull(f.unitsAssumption),
      valuePerUnit: Number(f.valuePerUnit), valuePointId: f.valuePointId || null, valueAssumption: orNull(f.valueAssumption),
      serviceableShare: Number(f.serviceablePct) / 100, serviceableReason: f.serviceableReason, obtainableShare: Number(f.obtainablePct) / 100,
      obtainableReason: f.obtainableReason, horizonYears: Number(f.horizonYears), methodology: orNull(f.methodology), confidence
    };
    try {
      if (existing) await patchJson(`/market/models/${existing.id}`, body);
      else await postJson('/market/models', body);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  const pointSelect = (label: string, value: string, onChange: (v: string) => void) => (
    <label className="adm-field" style={{ display: 'block', marginBottom: 'var(--space-3)' }}>
      <span className="adm-field-label">{label}</span>
      <select className="adm-input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">No recorded figure: I will write the assumption</option>
        {points.map((p) => (
          <option key={p.id} value={p.id}>{p.metric} · {p.geography} · {p.period}: {p.value} {p.unit} ({p.dataset.publisher})</option>
        ))}
      </select>
    </label>
  );

  return (
    <Modal title={existing ? 'Edit market model' : 'New market model'} onClose={onClose} wide
      footer={<><button type="button" className="adm-btn" onClick={onClose}>Cancel</button><button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <TextField label="Name" value={f.name} onChange={set('name')} placeholder="e.g. Gas marketplace, LPG households, Nigeria" />
      <SelectField label="Revenue stream" value={stream} onChange={(v) => setStream(v || 'GAS_MARKETPLACE')} options={STREAMS} help="One stream per model, so the same spending is never counted twice." />
      <SelectField label="Segment" value={segment} onChange={(v) => setSegment(v || 'LPG_HOUSEHOLDS')} options={SEGMENTS} />
      <SelectField label="Level" value={geoLevel} onChange={(v) => setGeoLevel(v || 'COUNTRY')} options={GEO_LEVELS} />
      <TextField label="Place" value={f.geography} onChange={set('geography')} help="Nigeria, a state (Lagos), or state/LGA." />
      <TextField label="Year" type="number" value={f.year} onChange={set('year')} />
      <h3 className="adm-section-title">Addressable units</h3>
      <TextField label="What a unit is" value={f.unitLabel} onChange={set('unitLabel')} placeholder="e.g. LPG-using households" />
      {pointSelect('From a recorded figure', f.unitsPointId, pickPoint('unitsPointId', 'units'))}
      <TextField label="Number of units" type="number" value={f.units} onChange={set('units')} />
      {!f.unitsPointId && <TextArea label="Assumption (how this number was reached)" value={f.unitsAssumption} onChange={set('unitsAssumption')} rows={2} />}
      <h3 className="adm-section-title">Value per unit per year (₦)</h3>
      {pointSelect('From a recorded figure', f.valuePointId, pickPoint('valuePointId', 'valuePerUnit'))}
      <TextField label="₦ per unit per year" type="number" value={f.valuePerUnit} onChange={set('valuePerUnit')} help="For this stream only: e.g. gas bought a year (gas marketplace), price ÷ life (monitor)." />
      {!f.valuePointId && <TextArea label="Assumption (how this value was reached)" value={f.valueAssumption} onChange={set('valueAssumption')} rows={2} />}
      <h3 className="adm-section-title">Serviceable and obtainable</h3>
      <TextField label="Serviceable share (% of TAM)" type="number" value={f.serviceablePct} onChange={set('serviceablePct')} />
      <TextArea label="Why that share" value={f.serviceableReason} onChange={set('serviceableReason')} rows={2} help="Geography, product fit, suppliers, logistics, regulation, target segments." />
      <TextField label="Obtainable share (% of SAM)" type="number" value={f.obtainablePct} onChange={set('obtainablePct')} />
      <TextField label="Over how many years" type="number" value={f.horizonYears} onChange={set('horizonYears')} />
      <TextArea label="Why that share" value={f.obtainableReason} onChange={set('obtainableReason')} rows={2} help="Sales and marketing capacity, partners, inventory, installation capacity, capital." />
      <TextArea label="Methodology notes" value={f.methodology} onChange={set('methodology')} rows={2} />
      <SelectField label="Confidence" value={confidence} onChange={(v) => setConfidence(v || 'LOW')} options={['LOW', 'MEDIUM', 'HIGH']} />
      {Number.isFinite(tam) && tam > 0 && <p className="adm-muted">TAM {bigNaira(tam)} · SAM {bigNaira(sam)} · SOM {bigNaira(som)} a year</p>}
      {err && <p className="adm-inline-error">{err}</p>}
    </Modal>
  );
}
