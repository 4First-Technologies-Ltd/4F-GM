'use client';

import { useState } from 'react';
import { humaniseEnum } from '@/admin/primitives/format';
import { ErrorState, LoadingBlock } from '@/admin/primitives/states';
import { Badge, useLoad } from '@/admin/primitives/simple-form';
import { bigNaira, num, pct } from './shared';

/** Market intelligence from our own records: by state, prices, affordability, consumption. */

function Periods({ value, options, onChange, label }: { value: number; options: number[]; onChange: (n: number) => void; label: (n: number) => string }) {
  return (
    <div className="adm-segmented" role="tablist">
      {options.map((d) => (
        <button key={d} type="button" role="tab" className="adm-segment" aria-pressed={value === d} aria-selected={value === d} onClick={() => onChange(d)}>{label(d)}</button>
      ))}
    </div>
  );
}

interface StateRow {
  state: string; customers: number; businesses: number; branches: number; gasListings: number; inStockShare: number | null; avgPricePerKg: number | null;
  paidOrders: number; buyers: number; suppliersSelling: number; topSupplierShare: number | null; hhi: number | null; services: number; monitors: number; openSafety: number;
}

export function GeographyTab() {
  const [days, setDays] = useState(90);
  const { data, error, load } = useLoad<{ days: number; states: StateRow[] }>(`/market/geography?days=${days}`);
  return (
    <>
      <p className="adm-muted">
        Each state from our own records: customers (by the state they gave), supply (open branches and gas listings), demand (paid orders from branches
        there in the period) and how concentrated supply is. HHI above 2,500 means one or two suppliers take most orders.
      </p>
      <div style={{ marginTop: 'var(--space-3)' }}><Periods value={days} options={[30, 90, 365]} onChange={setDays} label={(d) => (d === 365 ? 'Last year' : `Last ${d} days`)} /></div>
      {error && <ErrorState title="Could not load" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
          <table className="adm-table">
            <thead><tr><th>State</th><th>Customers</th><th>Suppliers</th><th>Gas listings</th><th>Avg ₦/kg</th><th>Paid orders</th><th>Buyers</th><th>Top supplier</th><th>HHI</th><th>Services</th><th>Monitors</th><th>Open safety</th></tr></thead>
            <tbody>
              {data.states.length === 0 && <tr><td colSpan={12} className="adm-muted">No data yet.</td></tr>}
              {data.states.map((s) => (
                <tr key={s.state}>
                  <td><strong>{s.state}</strong></td>
                  <td>{num(s.customers)}</td>
                  <td>{num(s.businesses)}<span className="adm-td-sub">{s.branches} branches</span></td>
                  <td>{num(s.gasListings)}<span className="adm-td-sub">{s.inStockShare == null ? '' : `${s.inStockShare}% in stock`}</span></td>
                  <td>{s.avgPricePerKg == null ? '—' : bigNaira(s.avgPricePerKg)}</td>
                  <td>{num(s.paidOrders)}</td>
                  <td>{num(s.buyers)}</td>
                  <td>{pct(s.topSupplierShare)}<span className="adm-td-sub">{s.suppliersSelling} selling</span></td>
                  <td>{s.hhi == null ? '—' : <Badge tone={s.hhi > 2500 ? 'warning' : 'neutral'}>{num(s.hhi)}</Badge>}</td>
                  <td>{num(s.services)}</td>
                  <td>{num(s.monitors)}</td>
                  <td>{s.openSafety ? <Badge tone="warning">{s.openSafety}</Badge> : 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

interface Prices {
  weeks: string[];
  national: { listings: number; avg: number | null; median: number | null };
  states: { state: string; listings: number; min: number | null; median: number | null; avg: number | null; max: number | null; vsNational: number | null; series: (number | null)[] }[];
}

function Spark({ values }: { values: (number | null)[] }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (pts.length < 2) return <span className="adm-muted">—</span>;
  const ys = pts.map((p) => p[1]);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const w = 120;
  const h = 28;
  const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${((i / (values.length - 1)) * w).toFixed(1)},${(hi === lo ? h / 2 : h - ((v - lo) / (hi - lo)) * h).toFixed(1)}`).join(' ');
  return (
    <svg width={w} height={h} role="img" aria-label={`From ₦${pts[0][1]} to ₦${pts[pts.length - 1][1]} per kg`}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} />
    </svg>
  );
}

export function PricesTab() {
  const [gasType, setGasType] = useState('COOKING');
  const [weeks, setWeeks] = useState(12);
  const { data, error, load } = useLoad<Prices>(`/market/prices?weeks=${weeks}&gasType=${gasType}`);
  return (
    <>
      <p className="adm-muted">Listed prices per kg as vendors set them (in-stock listings now; weekly averages rebuilt from the price history). Not what customers paid: see Affordability for that.</p>
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', marginTop: 'var(--space-3)' }}>
        <select className="adm-input" style={{ width: 'auto' }} value={gasType} onChange={(e) => setGasType(e.target.value)} aria-label="Gas type">
          {['COOKING', 'MEDICAL', 'INDUSTRIAL', 'BULK', 'OTHER'].map((g) => <option key={g} value={g}>{humaniseEnum(g)}</option>)}
        </select>
        <Periods value={weeks} options={[12, 26, 52]} onChange={setWeeks} label={(w) => `${w} weeks`} />
      </div>
      {error && <ErrorState title="Could not load prices" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <>
          <p style={{ marginTop: 'var(--space-3)' }}><strong>National:</strong> {data.national.avg == null ? 'no in-stock listings' : `average ${bigNaira(data.national.avg)}/kg, median ${bigNaira(data.national.median)}/kg over ${data.national.listings} listings`}</p>
          <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
            <table className="adm-table">
              <thead><tr><th>State</th><th>Listings</th><th>Min</th><th>Median</th><th>Average</th><th>Max</th><th>vs national</th><th>Trend ({data.weeks[0]} → now)</th></tr></thead>
              <tbody>
                {data.states.map((s) => (
                  <tr key={s.state}>
                    <td><strong>{s.state}</strong></td>
                    <td>{s.listings}</td>
                    <td>{s.min == null ? '—' : bigNaira(s.min)}</td>
                    <td>{s.median == null ? '—' : bigNaira(s.median)}</td>
                    <td>{s.avg == null ? '—' : bigNaira(s.avg)}</td>
                    <td>{s.max == null ? '—' : bigNaira(s.max)}</td>
                    <td>{s.vsNational == null ? '—' : <Badge tone={s.vsNational >= 15 ? 'warning' : s.vsNational <= -15 ? 'info' : 'neutral'}>{s.vsNational > 0 ? '+' : ''}{s.vsNational}%</Badge>}</td>
                    <td><Spark values={s.series} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

interface Afford {
  monthly: { month: string; refills: number; avgKg: number; avgSpend: number; paidPerKg: number | null; looseShare: number; smallShare: number; medianDaysBetween: number | null; switchShare: number | null }[];
  priceResponse: { increases: { changes: number; ordersBefore: number; ordersAfter: number; volumeChange: number | null }; decreases: { changes: number; ordersBefore: number; ordersAfter: number; volumeChange: number | null }; note: string };
}

export function AffordabilityTab() {
  const [months, setMonths] = useState(6);
  const { data, error, load } = useLoad<Afford>(`/market/affordability?months=${months}`);
  return (
    <>
      <p className="adm-muted">
        What people buy and pay, month by month, from delivered gas orders: refill size, spend, the price they actually paid per kg, how many buy small
        or loose amounts, how often they come back and how often they change supplier. Behaviour only: nobody&rsquo;s income is inferred.
      </p>
      <div style={{ marginTop: 'var(--space-3)' }}><Periods value={months} options={[3, 6, 12]} onChange={setMonths} label={(m) => `${m} months`} /></div>
      {error && <ErrorState title="Could not load" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <>
          <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
            <table className="adm-table">
              <thead><tr><th>Month</th><th>Refills</th><th>Avg kg</th><th>Avg spend</th><th>Paid per kg</th><th>Loose</th><th>Under 6 kg</th><th>Days between</th><th>Changed supplier</th></tr></thead>
              <tbody>
                {data.monthly.length === 0 && <tr><td colSpan={9} className="adm-muted">No delivered gas orders in this period.</td></tr>}
                {data.monthly.map((m) => (
                  <tr key={m.month}>
                    <td><strong>{m.month}</strong></td><td>{m.refills}</td><td>{m.avgKg}</td><td>{bigNaira(m.avgSpend)}</td><td>{m.paidPerKg == null ? '—' : bigNaira(m.paidPerKg)}</td>
                    <td>{pct(m.looseShare)}</td><td>{pct(m.smallShare)}</td><td>{m.medianDaysBetween ?? '—'}</td><td>{pct(m.switchShare)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
            <h2 className="adm-section-title">Price sensitivity</h2>
            <p>
              After <strong>{data.priceResponse.increases.changes}</strong> price increases, orders on those listings went from {data.priceResponse.increases.ordersBefore} to {data.priceResponse.increases.ordersAfter}
              {data.priceResponse.increases.volumeChange != null ? ` (${data.priceResponse.increases.volumeChange > 0 ? '+' : ''}${data.priceResponse.increases.volumeChange}%)` : ''}.
              After <strong>{data.priceResponse.decreases.changes}</strong> decreases, from {data.priceResponse.decreases.ordersBefore} to {data.priceResponse.decreases.ordersAfter}
              {data.priceResponse.decreases.volumeChange != null ? ` (${data.priceResponse.decreases.volumeChange > 0 ? '+' : ''}${data.priceResponse.decreases.volumeChange}%)` : ''}.
            </p>
            <p className="adm-muted">{data.priceResponse.note}</p>
          </section>
        </>
      )}
    </>
  );
}

export function ConsumptionTab() {
  const [days, setDays] = useState(30);
  const { data, error, load } = useLoad<{ days: number; byCategory: { group: string; monitors: number; kg: number; perMonitorDay: number }[]; byState: { group: string; monitors: number; kg: number; perMonitorDay: number }[] }>(`/market/consumption?days=${days}`);
  const table = (title: string, rows: { group: string; monitors: number; kg: number; perMonitorDay: number }[], fmt: (g: string) => string) => (
    <section style={{ marginTop: 'var(--space-4)' }}>
      <h2 className="adm-section-title">{title}</h2>
      <div className="adm-table-scroll">
        <table className="adm-table">
          <thead><tr><th>Group</th><th>Monitors</th><th>Gas used (kg)</th><th>Per monitor per day (kg)</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={4} className="adm-muted">No monitor readings in this period.</td></tr>}
            {rows.map((r) => <tr key={r.group}><td>{fmt(r.group)}</td><td>{r.monitors}</td><td>{num(r.kg)}</td><td>{r.perMonitorDay}</td></tr>)}
          </tbody>
        </table>
      </div>
    </section>
  );
  return (
    <>
      <p className="adm-muted">Gas used as measured by monitors only (never inferred from purchases), by the customer type and state their owner told us.</p>
      <div style={{ marginTop: 'var(--space-3)' }}><Periods value={days} options={[7, 30, 90]} onChange={setDays} label={(d) => `Last ${d} days`} /></div>
      {error && <ErrorState title="Could not load" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <>
          {table('By customer type', data.byCategory, (g) => (g === 'NOT_GIVEN' ? 'Not given' : humaniseEnum(g)))}
          {table('By state', data.byState, (g) => g)}
        </>
      )}
    </>
  );
}
