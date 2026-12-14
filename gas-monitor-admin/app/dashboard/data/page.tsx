'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getJson, postJson } from '@/admin/data/source';
import { adminFetch } from '@/lib/api';
import { formatDateTime, formatNaira, formatNumber, formatRelative, humaniseEnum } from '@/admin/primitives/format';
import { StatCard, StatGrid } from '@/admin/primitives/stat-card';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { PriceHistoryTab, RefillChecksTab } from './refills-prices';

/**
 * Data intelligence (4FG Data Collation Framework). Backend: routes/admin/dataIntel.ts.
 *  Overview   – event log and collector, coverage and quality at a glance
 *  Coverage   – the data collection matrix: what we collect per domain, where, and the gaps
 *  Events     – the event catalogue with counts, and the log itself
 *  KPIs       – master KPIs with formula, denominator, source and classification
 *  Quality    – completeness, consistency, validity, uniqueness, timeliness
 *  Dictionary – every table and column, generated from the schema
 */

type Tab = 'overview' | 'coverage' | 'events' | 'kpis' | 'quality' | 'refills' | 'prices' | 'dictionary';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'coverage', label: 'Coverage' },
  { id: 'events', label: 'Events' },
  { id: 'kpis', label: 'KPIs' },
  { id: 'quality', label: 'Data quality' },
  { id: 'refills', label: 'Refill checks' },
  { id: 'prices', label: 'Price history' },
  { id: 'dictionary', label: 'Dictionary' }
];
const PERIODS = [7, 30, 90, 365] as const;

const CLASS_TONE: Record<string, string> = {
  ACTUAL: 'neutral', MEASURED: 'info', VERIFIED: 'success', REPORTED: 'warning', ESTIMATED: 'warning', PREDICTED: 'info', EXTERNAL: 'neutral', UNVERIFIED: 'error'
};
const COVER_TONE: Record<string, string> = { COLLECTED: 'success', PARTIAL: 'warning', MISSING: 'error' };
const COVER_LABEL: Record<string, string> = { COLLECTED: 'Collected', PARTIAL: 'Partly', MISSING: 'Not yet' };

function Badge({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={`adm-badge adm-badge--${tone}`}>{children}</span>;
}

function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = useCallback(() => {
    if (!path) return;
    setData(null);
    setError(null);
    getJson<T>(path)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [path]);
  useEffect(() => load(), [load]);
  return { data, error, load, setData };
}

async function downloadCsv(path: string, fallbackName: string) {
  const res = await adminFetch(path);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Export failed');
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function PeriodPicker({ days, onChange }: { days: number; onChange: (d: number) => void }) {
  return (
    <div className="adm-segmented" role="tablist" aria-label="Period">
      {PERIODS.map((d) => (
        <button key={d} type="button" role="tab" className="adm-segment" aria-pressed={days === d} aria-selected={days === d} onClick={() => onChange(d)}>
          {d === 365 ? 'Last year' : `Last ${d} days`}
        </button>
      ))}
    </div>
  );
}

export default function DataIntelligencePage() {
  const canRead = usePermission('data.read');
  const [tab, setTab] = useState<Tab>('overview');
  if (!canRead) return <ForbiddenState permission="data.read" />;
  return (
    <div className="adm-page adm-data">
      <h1 className="adm-page-title">Data intelligence</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        The 4FG Data Collation Framework: what we collect, how complete and reliable it is, and the KPIs it produces. Every figure says
        where it comes from and how sure it is; anything we do not collect yet says so instead of showing a number.
      </p>
      <div className="adm-segmented" role="tablist" aria-label="Section" style={{ marginTop: 'var(--space-4)' }}>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" className="adm-segment" aria-pressed={tab === t.id} aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div style={{ marginTop: 'var(--space-5)' }}>
        {tab === 'overview' && <OverviewTab goTo={setTab} />}
        {tab === 'coverage' && <CoverageTab />}
        {tab === 'events' && <EventsTab />}
        {tab === 'kpis' && <KpisTab />}
        {tab === 'quality' && <QualityTab />}
        {tab === 'refills' && <RefillChecksTab />}
        {tab === 'prices' && <PriceHistoryTab />}
        {tab === 'dictionary' && <DictionaryTab />}
      </div>
    </div>
  );
}

// ── Overview ───────────────────────────────────────────────────────────────────
interface CollectResult { scanned: number; inserted: number; bySource: Record<string, { scanned: number; inserted: number }> }
interface Overview {
  collector: { running: boolean; mode: 'live' | 'full' | null; lastStartedAt: string | null; lastFinishedAt: string | null; lastResult: CollectResult | null; lastError: string | null; enabled: boolean };
  events: { total: number; lastDay: number; backfilled: number; catalogue: number; collected: number };
  coverage: { domains: number; collected: number; partial: number; missing: number };
  quality: { checks: number; average: number | null };
}

function OverviewTab({ goTo }: { goTo: (t: Tab) => void }) {
  const canManage = usePermission('data.manage');
  const { data, error, load, setData } = useLoad<Overview>('/data/overview');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // While a collection runs, refresh every few seconds.
  useEffect(() => {
    if (!data?.collector.running) return;
    const t = setTimeout(() => getJson<Overview>('/data/overview').then(setData).catch(() => {}), 4000);
    return () => clearTimeout(t);
  }, [data, setData]);

  async function collect(mode: 'live' | 'full') {
    setBusy(true);
    setMsg(null);
    try {
      await postJson('/data/collect', { mode });
      load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not start the collection');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <ErrorState title="Could not load the overview" error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;
  const c = data.collector;
  const items = data.coverage.collected + data.coverage.partial + data.coverage.missing;

  return (
    <>
      <StatGrid>
        <StatCard label="Events recorded" value={formatNumber(data.events.total)} caption={`${formatNumber(data.events.lastDay)} in the last 24 h · ${formatNumber(data.events.backfilled)} copied from history`} />
        <StatCard label="Event types collected" value={`${data.events.collected} of ${data.events.catalogue}`} caption="The rest are named in the framework but not recorded yet" />
        <StatCard label="Data items collected" value={`${data.coverage.collected} of ${items}`} caption={`${data.coverage.partial} partly · ${data.coverage.missing} not yet, across ${data.coverage.domains} domains`} />
        <StatCard label="Data quality" value={data.quality.average == null ? '—' : `${data.quality.average}%`} caption={`Average pass rate over ${data.quality.checks} checks`} />
      </StatGrid>

      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
        <h2 className="adm-section-title">Event collector</h2>
        <p className="adm-muted">
          Builds the event log from each record&rsquo;s own timestamps (orders, bookings, payouts, accounts, devices, tickets, reviews), so nothing
          depends on a screen remembering to log. It runs every 10 minutes over recent changes. A full collection reads all history once and
          marks what it adds as copied from history; running it again never duplicates.
        </p>
        <p style={{ marginTop: 'var(--space-3)' }}>
          {!c.enabled ? (
            <Badge tone="error">Switched off on the server (DATA_EVENTS_ENABLED=false)</Badge>
          ) : c.running ? (
            <Badge tone="info">{c.mode === 'full' ? 'Full collection running…' : 'Collecting…'}</Badge>
          ) : c.lastError ? (
            <Badge tone="error">Last pass failed: {c.lastError}</Badge>
          ) : c.lastFinishedAt ? (
            <Badge tone="success">Last pass {formatRelative(c.lastFinishedAt)}</Badge>
          ) : (
            <Badge tone="neutral">No pass since the server started</Badge>
          )}
          {c.lastResult && !c.running && (
            <span className="adm-muted" style={{ marginLeft: 'var(--space-3)' }}>
              {formatNumber(c.lastResult.scanned)} records read, {formatNumber(c.lastResult.inserted)} new events
            </span>
          )}
        </p>
        {canManage && (
          <div className="adm-page-actions" style={{ marginTop: 'var(--space-4)', display: 'flex', gap: 'var(--space-2)' }}>
            <button type="button" className="adm-btn adm-btn--sm" disabled={busy || c.running || !c.enabled} onClick={() => collect('live')}>
              Collect recent changes now
            </button>
            <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy || c.running || !c.enabled} onClick={() => collect('full')}>
              Run a full collection
            </button>
          </div>
        )}
        {msg && <p className="adm-inline-error">{msg}</p>}
      </section>

      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
        <h2 className="adm-section-title">How to read this</h2>
        <ul className="adm-muted" style={{ paddingLeft: '1.2em', lineHeight: 1.7 }}>
          <li><strong>Coverage</strong> lists every data area in the framework with what we collect, where it lives and which phase adds what is missing. <button type="button" className="adm-link" onClick={() => goTo('coverage')}>Open</button></li>
          <li><strong>KPIs</strong> each show their formula, denominator and source. A KPI without a value says why. <button type="button" className="adm-link" onClick={() => goTo('kpis')}>Open</button></li>
          <li>Every figure carries a classification: <Badge tone="neutral">Actual</Badge> a recorded fact, <Badge tone="info">Measured</Badge> by a monitor, <Badge tone="success">Verified</Badge> confirmed (for example by the customer&rsquo;s PIN), <Badge tone="warning">Reported</Badge> as someone told us, <Badge tone="warning">Estimated</Badge> calculated or approximate.</li>
          <li>Only ids are kept in the event log, never names, emails or phone numbers.</li>
        </ul>
      </section>
    </>
  );
}

// ── Coverage ───────────────────────────────────────────────────────────────────
interface Domain {
  id: string; domain: string; section: string; source: string; owner: string; records: number | null; countLabel: string;
  tally: { COLLECTED: number; PARTIAL: number; MISSING: number };
  items: { item: string; status: 'COLLECTED' | 'PARTIAL' | 'MISSING'; where: string; note?: string; phase?: number }[];
}

function CoverageTab() {
  const { data, error, load } = useLoad<{ domains: Domain[] }>('/data/coverage');
  const [open, setOpen] = useState<string | null>(null);
  if (error) return <ErrorState title="Could not load coverage" error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;
  return (
    <div className="adm-table-scroll">
      <table className="adm-table">
        <thead>
          <tr>
            <th>Domain</th>
            <th>Source</th>
            <th>Records</th>
            <th>Collected</th>
            <th>Partly</th>
            <th>Not yet</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data.domains.map((d) => (
            <FragmentRow key={d.id} d={d} open={open === d.id} onToggle={() => setOpen(open === d.id ? null : d.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FragmentRow({ d, open, onToggle }: { d: Domain; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr>
        <td>
          <strong>{d.domain}</strong>
          <div className="adm-td-sub">Framework {d.section} · owner {d.owner}</div>
        </td>
        <td className="adm-td-sub">{d.source}</td>
        <td>{d.records == null ? '—' : `${formatNumber(d.records)} ${d.countLabel}`}</td>
        <td>{d.tally.COLLECTED}</td>
        <td>{d.tally.PARTIAL}</td>
        <td>{d.tally.MISSING}</td>
        <td>
          <button type="button" className="adm-link" aria-expanded={open} onClick={onToggle}>
            {open ? 'Hide' : 'Details'}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={7} style={{ background: 'var(--surface-2, transparent)' }}>
            <table className="adm-table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>What</th>
                  <th>Status</th>
                  <th>Where it lives</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {d.items.map((i) => (
                  <tr key={i.item}>
                    <td>{i.item}</td>
                    <td>
                      <Badge tone={COVER_TONE[i.status]}>{COVER_LABEL[i.status]}</Badge>
                      {i.phase && <div className="adm-td-sub">Phase {i.phase}</div>}
                    </td>
                    <td className="adm-td-sub" style={{ fontFamily: 'var(--font-mono, monospace)' }}>{i.where}</td>
                    <td className="adm-td-sub">{i.note ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

// ── Events ─────────────────────────────────────────────────────────────────────
interface CatalogEvent {
  name: string; domain: string; description: string; version: number; source: 'collector' | 'device_readings' | 'not_collected';
  classification: string; note: string; mandatory: boolean; total: number; inPeriod: number; lastAt: string | null;
}
interface EventRow {
  id: string; name: string; schemaVersion: number; occurredAt: string; actorType: string; actorId: string | null; customerId: string | null;
  deviceId: string | null; entityType: string | null; entityId: string | null; sourceModule: string; status: string | null;
  state: string | null; city: string | null; classification: string; properties: unknown; backfilled: boolean;
}

function EventsTab() {
  const [days, setDays] = useState(30);
  const { data, error, load } = useLoad<{ days: number; events: CatalogEvent[] }>(`/data/events/catalog?days=${days}`);
  const [domain, setDomain] = useState('all');
  const [viewing, setViewing] = useState<string | null>(null);
  const domains = useMemo(() => Array.from(new Set(data?.events.map((e) => e.domain) ?? [])), [data]);

  if (error) return <ErrorState title="Could not load the event catalogue" error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;
  const shown = data.events.filter((e) => domain === 'all' || e.domain === domain);

  return (
    <>
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center' }}>
        <PeriodPicker days={days} onChange={setDays} />
        <select className="adm-input" style={{ width: 'auto' }} value={domain} onChange={(e) => setDomain(e.target.value)} aria-label="Domain">
          <option value="all">All domains</option>
          {domains.map((d) => (
            <option key={d} value={d}>{humaniseEnum(d)}</option>
          ))}
        </select>
      </div>
      <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
        <table className="adm-table">
          <thead>
            <tr>
              <th>Event</th>
              <th>Collected</th>
              <th>Classification</th>
              <th>In period</th>
              <th>All time</th>
              <th>Last</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => (
              <tr key={e.name}>
                <td>
                  <code>{e.name}</code> <span className="adm-td-sub">v{e.version}</span>
                  <div className="adm-td-sub">{e.description}</div>
                </td>
                <td>
                  {e.source === 'not_collected' ? <Badge tone="error">Not yet</Badge> : <Badge tone="success">Yes</Badge>}
                  <div className="adm-td-sub">{e.note}</div>
                </td>
                <td><Badge tone={CLASS_TONE[e.classification] ?? 'neutral'}>{humaniseEnum(e.classification)}</Badge></td>
                <td>{e.source === 'not_collected' ? '—' : formatNumber(e.inPeriod)}</td>
                <td>{e.source === 'not_collected' ? '—' : formatNumber(e.total)}</td>
                <td className="adm-td-sub">{e.lastAt ? formatRelative(e.lastAt) : '—'}</td>
                <td>
                  {e.source === 'collector' && e.total > 0 && (
                    <button type="button" className="adm-link" onClick={() => setViewing(viewing === e.name ? null : e.name)}>
                      {viewing === e.name ? 'Hide' : 'View'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {viewing && <EventLog name={viewing} />}
    </>
  );
}

function EventLog({ name }: { name: string }) {
  const [rows, setRows] = useState<EventRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchPage = useCallback(
    (before?: string) => {
      setLoading(true);
      getJson<{ events: EventRow[]; next: string | null }>(`/data/events?name=${encodeURIComponent(name)}&limit=50${before ? `&before=${encodeURIComponent(before)}` : ''}`)
        .then((r) => {
          setRows((prev) => (before ? [...prev, ...r.events] : r.events));
          setNext(r.next);
        })
        .catch((e) => setError(e instanceof Error ? e.message : String(e)))
        .finally(() => setLoading(false));
    },
    [name]
  );
  useEffect(() => fetchPage(), [fetchPage]);

  return (
    <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
      <h2 className="adm-section-title">
        Latest <code>{name}</code>
      </h2>
      {error && <p className="adm-inline-error">{error}</p>}
      <div className="adm-table-scroll">
        <table className="adm-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Actor</th>
              <th>Record</th>
              <th>Place</th>
              <th>Status</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  {formatDateTime(r.occurredAt)}
                  {r.backfilled && <div className="adm-td-sub">copied from history</div>}
                </td>
                <td className="adm-td-sub">{humaniseEnum(r.actorType)}{r.actorId ? ` · ${r.actorId.slice(0, 8)}` : ''}</td>
                <td className="adm-td-sub">{r.entityType ? `${r.entityType} ${r.entityId?.slice(0, 8) ?? ''}` : '—'}</td>
                <td className="adm-td-sub">{[r.city, r.state].filter(Boolean).join(', ') || '—'}</td>
                <td className="adm-td-sub">{r.status ?? '—'}</td>
                <td className="adm-td-sub" style={{ maxWidth: 380, fontFamily: 'var(--font-mono, monospace)', wordBreak: 'break-word' }}>
                  {r.properties ? JSON.stringify(r.properties).slice(0, 300) : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {loading && <LoadingBlock height={60} />}
      {next && !loading && (
        <button type="button" className="adm-btn adm-btn--sm" style={{ marginTop: 'var(--space-3)' }} onClick={() => fetchPage(next)}>
          Show older
        </button>
      )}
    </section>
  );
}

// ── KPIs ───────────────────────────────────────────────────────────────────────
interface Kpi {
  id: string; group: string; label: string; value: number | null; unit: string; formula: string; denominator: string | null;
  source: string; classification: string; note?: string;
}

function formatKpi(k: Kpi): string {
  if (k.value == null) return '—';
  switch (k.unit) {
    case 'naira': return formatNaira(k.value);
    case 'naira_per_kg': return `${formatNaira(k.value)}/kg`;
    case 'percent': return `${k.value}%`;
    case 'kg': return `${formatNumber(k.value)} kg`;
    case 'minutes': return `${formatNumber(k.value)} min`;
    case 'hours': return `${formatNumber(k.value)} h`;
    case 'days': return `${formatNumber(k.value)} days`;
    default: return formatNumber(k.value);
  }
}

function KpisTab() {
  const canExport = usePermission('data.export');
  const [days, setDays] = useState(30);
  const { data, error, load } = useLoad<{ days: number; kpis: Kpi[] }>(`/data/kpis?days=${days}`);
  const [msg, setMsg] = useState<string | null>(null);
  const groups = useMemo(() => Array.from(new Set(data?.kpis.map((k) => k.group) ?? [])), [data]);

  return (
    <>
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <PeriodPicker days={days} onChange={setDays} />
        {canExport && (
          <button
            type="button"
            className="adm-btn adm-btn--sm"
            onClick={() => downloadCsv(`/data/export/kpis.csv?days=${days}`, 'kpis.csv').catch((e) => setMsg(e.message))}
          >
            Export CSV
          </button>
        )}
      </div>
      {msg && <p className="adm-inline-error">{msg}</p>}
      {error && <ErrorState title="Could not compute the KPIs" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data &&
        groups.map((g) => (
          <section key={g} style={{ marginTop: 'var(--space-5)' }}>
            <h2 className="adm-section-title">{g}</h2>
            <div className="adm-table-scroll">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>KPI</th>
                    <th style={{ textAlign: 'right' }}>Value</th>
                    <th>Formula</th>
                    <th>Denominator</th>
                    <th>Source</th>
                    <th>Class</th>
                  </tr>
                </thead>
                <tbody>
                  {data.kpis
                    .filter((k) => k.group === g)
                    .map((k) => (
                      <tr key={k.id}>
                        <td>
                          <strong>{k.label}</strong>
                          {k.note && <div className="adm-td-sub">{k.note}</div>}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatKpi(k)}</td>
                        <td className="adm-td-sub">{k.formula}</td>
                        <td className="adm-td-sub">{k.denominator ?? '—'}</td>
                        <td className="adm-td-sub" style={{ fontFamily: 'var(--font-mono, monospace)' }}>{k.source}</td>
                        <td><Badge tone={CLASS_TONE[k.classification] ?? 'neutral'}>{humaniseEnum(k.classification)}</Badge></td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
    </>
  );
}

// ── Quality ────────────────────────────────────────────────────────────────────
interface Check { id: string; dimension: string; area: string; label: string; problems: number; total: number; score: number | null; hint: string }

function QualityTab() {
  const { data, error, load } = useLoad<{ checks: Check[] }>('/data/quality');
  if (error) return <ErrorState title="Could not run the checks" error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;
  return (
    <div className="adm-table-scroll">
      <table className="adm-table">
        <thead>
          <tr>
            <th>Check</th>
            <th>Dimension</th>
            <th style={{ textAlign: 'right' }}>Problems</th>
            <th style={{ textAlign: 'right' }}>Pass rate</th>
            <th>What to do</th>
          </tr>
        </thead>
        <tbody>
          {data.checks.map((c) => (
            <tr key={c.id}>
              <td>
                <strong>{c.label}</strong>
                <div className="adm-td-sub">{c.area}</div>
              </td>
              <td className="adm-td-sub">{c.dimension}</td>
              <td style={{ textAlign: 'right' }}>
                {formatNumber(c.problems)} <span className="adm-td-sub">of {formatNumber(c.total)}</span>
              </td>
              <td style={{ textAlign: 'right' }}>
                {c.score == null ? '—' : <Badge tone={c.score >= 95 ? 'success' : c.score >= 80 ? 'warning' : 'error'}>{c.score}%</Badge>}
              </td>
              <td className="adm-td-sub">{c.hint}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Dictionary ─────────────────────────────────────────────────────────────────
interface DictModel {
  model: string; table: string; description: string | null;
  fields: { name: string; type: string; required: boolean; unique: boolean; description: string | null; sensitivity: 'restricted' | 'personal' | 'internal' }[];
}
const SENS_TONE = { restricted: 'error', personal: 'warning', internal: 'neutral' } as const;

function DictionaryTab() {
  const canExport = usePermission('data.export');
  const { data, error, load } = useLoad<{ models: DictModel[] }>('/data/dictionary');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <ErrorState title="Could not load the dictionary" error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;
  const needle = q.trim().toLowerCase();
  const models = data.models.filter(
    (m) => !needle || m.table.toLowerCase().includes(needle) || m.model.toLowerCase().includes(needle) || m.fields.some((f) => f.name.toLowerCase().includes(needle))
  );
  return (
    <>
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <input className="adm-input" style={{ maxWidth: 320 }} placeholder="Search tables and fields" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the dictionary" />
        <span className="adm-muted">{data.models.length} tables · generated from the database schema</span>
        {canExport && (
          <button type="button" className="adm-btn adm-btn--sm" onClick={() => downloadCsv('/data/export/dictionary.csv', 'data-dictionary.csv').catch((e) => setMsg(e.message))}>
            Export CSV
          </button>
        )}
      </div>
      {msg && <p className="adm-inline-error">{msg}</p>}
      <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
        <table className="adm-table">
          <thead>
            <tr>
              <th>Table</th>
              <th>Description</th>
              <th>Columns</th>
              <th>Personal / restricted</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {models.map((m) => (
              <DictRow key={m.model} m={m} open={open === m.model || (!!needle && models.length <= 3)} onToggle={() => setOpen(open === m.model ? null : m.model)} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DictRow({ m, open, onToggle }: { m: DictModel; open: boolean; onToggle: () => void }) {
  const personal = m.fields.filter((f) => f.sensitivity === 'personal').length;
  const restricted = m.fields.filter((f) => f.sensitivity === 'restricted').length;
  return (
    <>
      <tr>
        <td>
          <code>{m.table}</code>
          <div className="adm-td-sub">{m.model}</div>
        </td>
        <td className="adm-td-sub" style={{ maxWidth: 420 }}>{m.description ?? '—'}</td>
        <td>{m.fields.length}</td>
        <td className="adm-td-sub">{personal} / {restricted}</td>
        <td>
          <button type="button" className="adm-link" aria-expanded={open} onClick={onToggle}>
            {open ? 'Hide' : 'Columns'}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5}>
            <table className="adm-table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Type</th>
                  <th>Required</th>
                  <th>Sensitivity</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {m.fields.map((f) => (
                  <tr key={f.name}>
                    <td><code>{f.name}</code>{f.unique && <span className="adm-td-sub"> · unique</span>}</td>
                    <td className="adm-td-sub">{f.type}</td>
                    <td className="adm-td-sub">{f.required ? 'Yes' : 'No'}</td>
                    <td><Badge tone={SENS_TONE[f.sensitivity]}>{f.sensitivity}</Badge></td>
                    <td className="adm-td-sub">{f.description ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}
