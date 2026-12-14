'use client';

import { useState } from 'react';
import { deleteJson, patchJson, postJson } from '@/admin/data/source';
import { formatDate, humaniseEnum } from '@/admin/primitives/format';
import { Modal } from '@/admin/primitives/dialog';
import { ErrorState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { Badge, SelectField, TextArea, TextField, numOrNull, orNull, useLoad } from '@/admin/primitives/simple-form';
import { SEGMENTS, SEGMENT_LABEL, bigNaira } from './shared';

interface Signal { key: string; type: string; state: string | null; title: string; evidence: string; action: string; strength: number; opportunity: { id: string; status: string } | null }
interface Opp {
  id: string; type: string; title: string; state: string | null; location: string | null; segment: string | null; supportingData: string; estimatedDemand: string | null;
  estimatedValueNaira: number | null; confidence: string; recommendedAction: string; responsibleTeam: string | null; status: string; outcome: string | null;
  signalKey: string | null; createdByName: string; createdAt: string;
}
const STATUS_TONE: Record<string, string> = { IDENTIFIED: 'info', EVALUATING: 'info', PURSUING: 'warning', WON: 'success', DROPPED: 'neutral' };

/** Opportunities (§21): live signals from our data, and the records the team works. */
export function OpportunitiesTab() {
  const canManage = usePermission('market.manage');
  const sig = useLoad<{ signals: Signal[] }>('/market/signals');
  const opps = useLoad<{ opportunities: Opp[] }>('/market/opportunities');
  const [editing, setEditing] = useState<Opp | Partial<Opp> | null>(null);

  return (
    <>
      <section>
        <h2 className="adm-section-title">Signals from our data</h2>
        <p className="adm-muted">Worked out live from customers, supply, prices, concentration and searches that found nothing. A signal is a lead to check, not a conclusion.</p>
        {sig.error && <ErrorState title="Could not load signals" error={sig.error} onRetry={sig.load} />}
        {!sig.data && !sig.error && <LoadingBlock />}
        {sig.data && (
          <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
            <table className="adm-table">
              <thead><tr><th>Signal</th><th>Evidence</th><th>Suggested action</th><th /></tr></thead>
              <tbody>
                {sig.data.signals.length === 0 && <tr><td colSpan={4} className="adm-muted">Nothing stands out right now.</td></tr>}
                {sig.data.signals.map((s) => (
                  <tr key={s.key}>
                    <td><strong>{s.title}</strong><span className="adm-td-sub">{humaniseEnum(s.type)}</span></td>
                    <td>{s.evidence}</td>
                    <td>{s.action}</td>
                    <td>
                      {s.opportunity ? <Badge tone={STATUS_TONE[s.opportunity.status]}>{humaniseEnum(s.opportunity.status)}</Badge> : canManage && (
                        <button type="button" className="adm-link" onClick={() => setEditing({ type: s.type, title: s.title, state: s.state, supportingData: s.evidence, recommendedAction: s.action, signalKey: s.key })}>Record</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={{ marginTop: 'var(--space-6, 32px)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 className="adm-section-title">Opportunity records</h2>
          {canManage && <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={() => setEditing({})}>New opportunity</button>}
        </div>
        {opps.error && <ErrorState title="Could not load opportunities" error={opps.error} onRetry={opps.load} />}
        {!opps.data && !opps.error && <LoadingBlock />}
        {opps.data && (
          <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
            <table className="adm-table">
              <thead><tr><th>Opportunity</th><th>Where / who</th><th>Estimate</th><th>Action and owner</th><th>Status</th><th /></tr></thead>
              <tbody>
                {opps.data.opportunities.length === 0 && <tr><td colSpan={6} className="adm-muted">None recorded.</td></tr>}
                {opps.data.opportunities.map((o) => (
                  <tr key={o.id}>
                    <td><strong>{o.title}</strong><span className="adm-td-sub">{o.supportingData}</span><span className="adm-td-sub">{humaniseEnum(o.type)} · {formatDate(o.createdAt)} · {o.createdByName}</span></td>
                    <td>{[o.location, o.state].filter(Boolean).join(', ') || '—'}<span className="adm-td-sub">{o.segment ? SEGMENT_LABEL[o.segment] : ''}</span></td>
                    <td>{o.estimatedValueNaira != null ? bigNaira(o.estimatedValueNaira) : '—'}<span className="adm-td-sub">{o.estimatedDemand ?? ''} · confidence {o.confidence.toLowerCase()}</span></td>
                    <td>{o.recommendedAction}<span className="adm-td-sub">{o.responsibleTeam ?? 'No owner yet'}</span></td>
                    <td><Badge tone={STATUS_TONE[o.status]}>{humaniseEnum(o.status)}</Badge>{o.outcome && <span className="adm-td-sub">{o.outcome}</span>}</td>
                    <td>{canManage && <button type="button" className="adm-link" onClick={() => setEditing(o)}>Edit</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {editing && <OppForm existing={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); opps.load(); sig.load(); }} />}
    </>
  );
}

function OppForm({ existing, onClose, onSaved }: { existing: Partial<Opp>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    type: existing.type ?? 'EXPANSION', title: existing.title ?? '', state: existing.state ?? '', location: existing.location ?? '', supportingData: existing.supportingData ?? '',
    estimatedDemand: existing.estimatedDemand ?? '', estimatedValueNaira: existing.estimatedValueNaira?.toString() ?? '', recommendedAction: existing.recommendedAction ?? '',
    responsibleTeam: existing.responsibleTeam ?? '', outcome: existing.outcome ?? ''
  });
  const [segment, setSegment] = useState<string>(existing.segment ?? '');
  const [confidence, setConfidence] = useState<string>(existing.confidence ?? 'LOW');
  const [status, setStatus] = useState<string>(existing.status ?? 'IDENTIFIED');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    setBusy(true);
    setErr(null);
    const body = {
      type: f.type, title: f.title, state: orNull(f.state), location: orNull(f.location), segment: segment || null, supportingData: f.supportingData,
      estimatedDemand: orNull(f.estimatedDemand), estimatedValueNaira: numOrNull(f.estimatedValueNaira), confidence, recommendedAction: f.recommendedAction,
      responsibleTeam: orNull(f.responsibleTeam), status, outcome: orNull(f.outcome), ...(existing.signalKey ? { signalKey: existing.signalKey } : {})
    };
    try {
      if (existing.id) await patchJson(`/market/opportunities/${existing.id}`, body);
      else await postJson('/market/opportunities', body);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={existing.id ? 'Edit opportunity' : 'Record an opportunity'} onClose={onClose} wide
      footer={<><button type="button" className="adm-btn" onClick={onClose}>Cancel</button><button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <TextField label="Title" value={f.title} onChange={set('title')} />
      <TextField label="Type" value={f.type} onChange={set('type')} help="e.g. SUPPLY_GAP, SERVICE_GAP, PRICE, EXPANSION, PARTNERSHIP" />
      <TextField label="State" value={f.state} onChange={set('state')} />
      <TextField label="Location" value={f.location} onChange={set('location')} />
      <SelectField label="Target segment" value={segment} onChange={(v) => setSegment(v)} options={SEGMENTS} empty="Any" />
      <TextArea label="Supporting data" value={f.supportingData} onChange={set('supportingData')} help="The figures that point to it, and where they came from." />
      <TextField label="Estimated demand" value={f.estimatedDemand} onChange={set('estimatedDemand')} placeholder="e.g. ~400 refills a month" />
      <TextField label="Estimated value (₦ a year)" type="number" value={f.estimatedValueNaira} onChange={set('estimatedValueNaira')} />
      <SelectField label="Confidence" value={confidence} onChange={(v) => setConfidence(v || 'LOW')} options={['LOW', 'MEDIUM', 'HIGH']} />
      <TextArea label="Recommended action" value={f.recommendedAction} onChange={set('recommendedAction')} rows={2} />
      <TextField label="Responsible team" value={f.responsibleTeam} onChange={set('responsibleTeam')} />
      <SelectField label="Status" value={status} onChange={(v) => setStatus(v || 'IDENTIFIED')} options={['IDENTIFIED', 'EVALUATING', 'PURSUING', 'WON', 'DROPPED']} />
      <TextArea label="Outcome" value={f.outcome} onChange={set('outcome')} rows={2} help="Needed to close it as won or dropped." />
      {err && <p className="adm-inline-error">{err}</p>}
    </Modal>
  );
}

interface Spend { id: string; channel: string; campaignName: string; sourceKey: string | null; campaignKey: string | null; state: string | null; periodStart: string; periodEnd: string; amountNaira: number; leads: number | null; notes: string | null; createdByName: string }
interface Acq { days: number; spend: number; newPayingCustomers: number; cac: number | null; bySource: { source: string; spend: number; newPayingCustomers: number; cac: number | null }[]; unattributed: number }

/** Marketing spend (§17) and the acquisition cost it gives. */
export function SpendTab() {
  const canManage = usePermission('market.manage');
  const [days, setDays] = useState(90);
  const acq = useLoad<Acq>(`/market/acquisition?days=${days}`);
  const list = useLoad<{ spend: Spend[] }>('/market/spend');
  const [f, setF] = useState({ channel: '', campaignName: '', sourceKey: '', campaignKey: '', state: '', periodStart: '', periodEnd: '', amountNaira: '', leads: '', notes: '' });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function add() {
    setErr(null);
    try {
      await postJson('/market/spend', {
        channel: f.channel, campaignName: f.campaignName, sourceKey: orNull(f.sourceKey), campaignKey: orNull(f.campaignKey), state: orNull(f.state),
        periodStart: f.periodStart, periodEnd: f.periodEnd, amountNaira: Number(f.amountNaira), leads: f.leads ? Number(f.leads) : null, notes: orNull(f.notes)
      });
      setF({ channel: '', campaignName: '', sourceKey: '', campaignKey: '', state: '', periodStart: '', periodEnd: '', amountNaira: '', leads: '', notes: '' });
      list.load();
      acq.load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    }
  }
  async function remove(id: string) {
    await deleteJson(`/market/spend/${id}`).catch(() => {});
    list.load();
    acq.load();
  }

  return (
    <>
      <p className="adm-muted">
        Money spent on marketing, so acquisition cost rests on real spend. New paying customers are those whose first paid order falls in the period;
        they are matched to a channel by the source on their sign-up link (website utm_source), which is the &ldquo;source key&rdquo; here.
      </p>
      <div className="adm-segmented" role="tablist" style={{ marginTop: 'var(--space-3)' }}>
        {[30, 90, 365].map((d) => <button key={d} type="button" role="tab" className="adm-segment" aria-pressed={days === d} aria-selected={days === d} onClick={() => setDays(d)}>{d === 365 ? 'Last year' : `Last ${d} days`}</button>)}
      </div>
      {acq.data && (
        <div className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-3)' }}>
          <p><strong>{bigNaira(acq.data.spend)}</strong> spent · <strong>{acq.data.newPayingCustomers}</strong> new paying customers · acquisition cost <strong>{acq.data.cac == null ? '—' : bigNaira(acq.data.cac)}</strong></p>
          {acq.data.bySource.length > 0 && (
            <table className="adm-table" style={{ marginTop: 'var(--space-2)' }}>
              <thead><tr><th>Source</th><th>Spend</th><th>New paying customers</th><th>Cost each</th></tr></thead>
              <tbody>{acq.data.bySource.map((s) => <tr key={s.source}><td>{s.source}</td><td>{bigNaira(s.spend)}</td><td>{s.newPayingCustomers}</td><td>{s.cac == null ? '—' : bigNaira(s.cac)}</td></tr>)}</tbody>
            </table>
          )}
          <p className="adm-muted">{acq.data.unattributed} new paying customers have no known source (app sign-ups, direct visits).</p>
        </div>
      )}
      {canManage && (
        <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
          <h2 className="adm-section-title">Record spend</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 'var(--space-2)' }}>
            <TextField label="Channel" value={f.channel} onChange={set('channel')} placeholder="Instagram ads, radio, flyers" />
            <TextField label="Campaign" value={f.campaignName} onChange={set('campaignName')} />
            <TextField label="Source key" value={f.sourceKey} onChange={set('sourceKey')} help="The utm_source on its links" />
            <TextField label="Campaign key" value={f.campaignKey} onChange={set('campaignKey')} help="utm_campaign" />
            <TextField label="State (if local)" value={f.state} onChange={set('state')} />
            <TextField label="From" type="date" value={f.periodStart} onChange={set('periodStart')} />
            <TextField label="To" type="date" value={f.periodEnd} onChange={set('periodEnd')} />
            <TextField label="Amount (₦)" type="number" value={f.amountNaira} onChange={set('amountNaira')} />
            <TextField label="Leads (if known)" type="number" value={f.leads} onChange={set('leads')} />
            <TextField label="Notes" value={f.notes} onChange={set('notes')} />
          </div>
          <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={add}>Add</button>
          {err && <p className="adm-inline-error">{err}</p>}
        </section>
      )}
      {list.error && <ErrorState title="Could not load spend" error={list.error} onRetry={list.load} />}
      {list.data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
          <table className="adm-table">
            <thead><tr><th>Campaign</th><th>Period</th><th>Amount</th><th>Source key</th><th>Leads</th><th /></tr></thead>
            <tbody>
              {list.data.spend.length === 0 && <tr><td colSpan={6} className="adm-muted">No spend recorded.</td></tr>}
              {list.data.spend.map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.campaignName}</strong><span className="adm-td-sub">{s.channel}{s.state ? ` · ${s.state}` : ''} · {s.createdByName}</span></td>
                  <td>{formatDate(s.periodStart)} – {formatDate(s.periodEnd)}</td>
                  <td>{bigNaira(s.amountNaira)}</td>
                  <td>{s.sourceKey ?? '—'}</td>
                  <td>{s.leads ?? '—'}</td>
                  <td>{canManage && <button type="button" className="adm-link" onClick={() => remove(s.id)}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
