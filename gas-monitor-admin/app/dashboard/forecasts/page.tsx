'use client';

import { useState } from 'react';
import { postJson } from '@/admin/data/source';
import { formatDate, formatDateTime, formatRelative, humaniseEnum } from '@/admin/primitives/format';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { Badge, downloadCsv, useLoad } from '@/admin/primitives/simple-form';

/**
 * Forecasts (data framework phase 4; backend routes/admin/forecasts.ts, lib/forecasts.ts).
 * Rule-based, run daily; every forecast is kept with its inputs and range and later checked
 * against what happened, so each model version has a measured accuracy. Predictions, not facts.
 */
type Kind = 'DEPLETION' | 'REFILL' | 'CHURN' | 'STOCKOUT' | 'DEMAND_ORDERS' | 'DEMAND_SERVICES' | 'DEMAND_DELIVERIES';
interface Prediction {
  id: string; kind: Kind; modelVersion: string; subjectType: string; subjectId: string; subjectName: string | null; forecastAt: string; periodStart: string; periodEnd: string;
  predictedValue: number; predictedDate: string | null; lowValue: number | null; highValue: number | null; confidence: string; inputs: Record<string, unknown>;
  status: string; actualValue: number | null; actualDate: string | null; error: number | null;
}
interface Perf { kind: Kind; modelVersion: string; open: number; resolved: number; expired: number; maeDays: number | null; biasDays: number | null; inRange: number | null; brier: number | null; hitRate: number | null; mape: number | null }
interface Summary { status: { lastRunAt: string | null; lastMade: number; lastResolved: number; lastExpired: number; lastError: string | null; enabled: boolean }; versions: Record<Kind, string>; open: Partial<Record<Kind, number>>; performance: Perf[] }
interface Anomaly { key: string; type: string; title: string; evidence: string; action: string; subjectType: string; subjectId: string }

const KIND_LABEL: Record<Kind, string> = {
  DEPLETION: 'Gas running out', REFILL: 'Next refill', CHURN: 'Churn risk', STOCKOUT: 'Stock running out',
  DEMAND_ORDERS: 'Orders next 7 days', DEMAND_SERVICES: 'Service bookings next 7 days', DEMAND_DELIVERIES: 'Deliveries next 7 days'
};
const CONF_TONE: Record<string, string> = { LOW: 'neutral', MEDIUM: 'info', HIGH: 'success' };
const TABS = [
  { id: 'overview', label: 'Accuracy' },
  { id: 'depletion', label: 'Running low' },
  { id: 'customers', label: 'Refills and churn' },
  { id: 'stock', label: 'Stock' },
  { id: 'demand', label: 'Demand' },
  { id: 'anomalies', label: 'Anomalies' },
  { id: 'history', label: 'Checked forecasts' }
] as const;
type Tab = (typeof TABS)[number]['id'];

const range = (p: Prediction, unit: string) => (p.lowValue != null && p.highValue != null ? `${p.lowValue}–${p.highValue} ${unit}` : '—');

export default function ForecastsPage() {
  const canRead = usePermission('forecasts.read');
  const [tab, setTab] = useState<Tab>('overview');
  if (!canRead) return <ForbiddenState permission="forecasts.read" />;
  return (
    <div className="adm-page adm-data">
      <h1 className="adm-page-title">Forecasts</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Simple, explainable rules run every morning: when gas runs out, when customers refill, who may stop ordering, when stock runs out and next
        week&rsquo;s demand. Each forecast keeps its inputs and range, and is checked against what really happened. These are predictions, not facts.
      </p>
      <div className="adm-segmented" role="tablist" aria-label="Section" style={{ marginTop: 'var(--space-4)', flexWrap: 'wrap' }}>
        {TABS.map((t) => <button key={t.id} type="button" role="tab" className="adm-segment" aria-pressed={tab === t.id} aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      <div style={{ marginTop: 'var(--space-5)' }}>
        {tab === 'overview' && <Overview />}
        {tab === 'depletion' && <Latest kind="DEPLETION" sort={(a, b) => a.predictedValue - b.predictedValue} />}
        {tab === 'customers' && (<><Latest kind="CHURN" sort={(a, b) => b.predictedValue - a.predictedValue} /><div style={{ height: 24 }} /><Latest kind="REFILL" sort={(a, b) => a.predictedValue - b.predictedValue} /></>)}
        {tab === 'stock' && <Latest kind="STOCKOUT" sort={(a, b) => a.predictedValue - b.predictedValue} />}
        {tab === 'demand' && (<><Latest kind="DEMAND_ORDERS" sort={(a, b) => b.predictedValue - a.predictedValue} /><div style={{ height: 24 }} /><Latest kind="DEMAND_DELIVERIES" sort={(a, b) => b.predictedValue - a.predictedValue} /><div style={{ height: 24 }} /><Latest kind="DEMAND_SERVICES" sort={(a, b) => b.predictedValue - a.predictedValue} /></>)}
        {tab === 'anomalies' && <Anomalies />}
        {tab === 'history' && <History />}
      </div>
    </div>
  );
}

function Overview() {
  const canRun = usePermission('forecasts.run');
  const canExport = usePermission('data.export');
  const { data, error, load } = useLoad<Summary>('/forecasts/summary');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setMsg(null);
    try {
      await postJson('/forecasts/run');
      load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not run');
    } finally {
      setBusy(false);
    }
  }
  if (error) return <ErrorState title="Could not load forecasts" error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;
  const s = data.status;
  const kinds = Object.keys(data.versions) as Kind[];
  return (
    <>
      <section className="adm-card adm-card-pad">
        <p>
          {!s.enabled ? <Badge tone="error">Switched off on the server (FORECASTS_ENABLED=false)</Badge>
            : s.lastError ? <Badge tone="error">Last run failed: {s.lastError}</Badge>
            : s.lastRunAt ? <Badge tone="success">Last run {formatRelative(s.lastRunAt)}</Badge>
            : <Badge tone="neutral">Runs each morning from 04:00 (not yet since the server started)</Badge>}
          {s.lastRunAt && <span className="adm-muted" style={{ marginLeft: 12 }}>{s.lastMade} forecasts made · {s.lastResolved} checked against the outcome · {s.lastExpired} expired without one</span>}
        </p>
        <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
          {canRun && <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy} onClick={run}>{busy ? 'Running…' : 'Run now'}</button>}
          {canExport && <button type="button" className="adm-btn adm-btn--sm" onClick={() => downloadCsv('/forecasts/export/predictions.csv', 'forecasts.csv').catch((e) => setMsg(e.message))}>Export checked forecasts</button>}
        </div>
        {msg && <p className="adm-inline-error">{msg}</p>}
      </section>
      <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
        <table className="adm-table">
          <thead><tr><th>Forecast</th><th>Model version</th><th>Open</th><th>Checked</th><th>Expired</th><th>Accuracy</th><th>Outcome in range</th></tr></thead>
          <tbody>
            {kinds.map((k) => {
              const rows = data.performance.filter((p) => p.kind === k);
              if (!rows.length) return (
                <tr key={k}><td><strong>{KIND_LABEL[k]}</strong></td><td><code>{data.versions[k]}</code></td><td>{data.open[k] ?? 0}</td><td>0</td><td>0</td><td className="adm-muted">No outcomes yet</td><td>—</td></tr>
              );
              return rows.map((p) => (
                <tr key={`${k}${p.modelVersion}`}>
                  <td><strong>{KIND_LABEL[k]}</strong></td>
                  <td><code>{p.modelVersion}</code></td>
                  <td>{p.open}</td><td>{p.resolved}</td><td>{p.expired}</td>
                  <td>
                    {p.resolved === 0 ? <span className="adm-muted">No outcomes yet</span>
                      : k === 'CHURN' ? <>Brier {p.brier} · right {p.hitRate}% of the time</>
                      : k.startsWith('DEMAND') ? <>Off by {p.mape ?? '—'}% on average</>
                      : <>Off by {p.maeDays} days on average<span className="adm-td-sub">{p.biasDays! > 0 ? `happens ${p.biasDays} days later than forecast` : p.biasDays! < 0 ? `happens ${Math.abs(p.biasDays!)} days earlier than forecast` : 'no lean either way'}</span></>}
                  </td>
                  <td>{p.inRange == null ? '—' : `${p.inRange}%`}</td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>
      <p className="adm-muted" style={{ marginTop: 'var(--space-3)' }}>
        A new rule or model gets a new version and is kept side by side; switch only when its recorded accuracy is better. Brier: 0 is perfect,
        0.25 is no better than a coin toss.
      </p>
    </>
  );
}

function Latest({ kind, sort }: { kind: Kind; sort: (a: Prediction, b: Prediction) => number }) {
  const { data, error, load } = useLoad<{ predictions: Prediction[] }>(`/forecasts/predictions?kind=${kind}&status=OPEN&latest=1`);
  const rows = data ? [...data.predictions].sort(sort) : [];
  const unit = kind.startsWith('DEMAND') ? '' : 'days';
  return (
    <section>
      <h2 className="adm-section-title">{KIND_LABEL[kind]}</h2>
      {error && <ErrorState title="Could not load" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll">
          <table className="adm-table">
            <thead><tr><th>For</th><th>Forecast</th><th>Range</th><th>Confidence</th><th>Based on</th><th>Made</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="adm-muted">No open forecasts. They need enough history (for example, a few days of monitor readings or two refills).</td></tr>}
              {rows.slice(0, 100).map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.subjectName ?? p.subjectId}</strong><span className="adm-td-sub">{p.subjectType}</span></td>
                  <td>
                    {kind === 'CHURN' ? `${Math.round(p.predictedValue * 100)}% chance of no order in 60 days`
                      : kind.startsWith('DEMAND') ? `${p.predictedValue}`
                      : <>{p.predictedValue} days{p.predictedDate && <span className="adm-td-sub">around {formatDate(p.predictedDate)}</span>}</>}
                  </td>
                  <td>{kind === 'CHURN' ? '—' : range(p, unit)}</td>
                  <td><Badge tone={CONF_TONE[p.confidence]}>{p.confidence.toLowerCase()}</Badge></td>
                  <td className="adm-td-sub" style={{ maxWidth: 360 }}>{Object.entries(p.inputs).filter(([k]) => k !== 'ownerId' && k !== 'vendorId').map(([k, v]) => `${humaniseEnum(k.replace(/([A-Z])/g, '_$1'))}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? formatDate(v) : String(v)}`).join(' · ')}</td>
                  <td>{formatRelative(p.forecastAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Anomalies() {
  const { data, error, load } = useLoad<{ anomalies: Anomaly[] }>('/forecasts/anomalies');
  if (error) return <ErrorState title="Could not load anomalies" error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;
  return (
    <>
      <p className="adm-muted">Unusual things worth a look, worked out live. A flag, not a finding: unusual gas use is never recorded as a leak unless someone has inspected it.</p>
      <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
        <table className="adm-table">
          <thead><tr><th>What</th><th>Evidence</th><th>What to do</th></tr></thead>
          <tbody>
            {data.anomalies.length === 0 && <tr><td colSpan={3} className="adm-muted">Nothing unusual right now.</td></tr>}
            {data.anomalies.map((a) => <tr key={a.key}><td><strong>{a.title}</strong><span className="adm-td-sub">{humaniseEnum(a.type)}</span></td><td>{a.evidence}</td><td>{a.action}</td></tr>)}
          </tbody>
        </table>
      </div>
    </>
  );
}

function History() {
  const [kind, setKind] = useState<Kind | ''>('');
  const { data, error, load } = useLoad<{ predictions: Prediction[] }>(`/forecasts/predictions?status=RESOLVED${kind ? `&kind=${kind}` : ''}`);
  return (
    <>
      <select className="adm-input" style={{ width: 'auto' }} value={kind} onChange={(e) => setKind(e.target.value as Kind | '')} aria-label="Forecast">
        <option value="">All forecasts</option>
        {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
      </select>
      {error && <ErrorState title="Could not load" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
          <table className="adm-table">
            <thead><tr><th>Forecast</th><th>For</th><th>Made</th><th>Said</th><th>Happened</th><th>Off by</th></tr></thead>
            <tbody>
              {data.predictions.length === 0 && <tr><td colSpan={6} className="adm-muted">No forecast has been checked yet.</td></tr>}
              {data.predictions.map((p) => (
                <tr key={p.id}>
                  <td>{KIND_LABEL[p.kind]}<span className="adm-td-sub">{p.modelVersion}</span></td>
                  <td>{p.subjectName ?? p.subjectId}</td>
                  <td>{formatDateTime(p.forecastAt)}</td>
                  <td>{p.kind === 'CHURN' ? `${Math.round(p.predictedValue * 100)}% churn` : p.predictedValue}</td>
                  <td>{p.kind === 'CHURN' ? (p.actualValue ? 'Did not order' : 'Ordered') : p.actualValue}{p.actualDate && <span className="adm-td-sub">{formatDate(p.actualDate)}</span>}</td>
                  <td>{p.error == null ? '—' : p.kind === 'CHURN' ? Math.abs(p.error) : `${p.error > 0 ? '+' : ''}${p.error}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
