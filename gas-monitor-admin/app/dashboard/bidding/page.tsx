'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { getJson } from '@/admin/data/source';
import { formatNaira, formatNumber } from '@/admin/primitives/format';
import { StatCard, StatGrid } from '@/admin/primitives/stat-card';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Rider bidding: how open bidding is doing (backend lib/biddingAdmin.ts, GET /orders/bidding-stats).
 * Negotiated orders placed in the chosen period. Bidding itself is switched on under
 * Settings → Delivery pricing → Open bidding; each order's timeline is in its Orders drawer.
 */

type Outcome = 'OPEN' | 'CUSTOMER_CHOSE' | 'RIDER_TOOK' | 'WINDOW_CLOSED' | 'ADMIN' | 'CANCELLED' | 'OTHER';

interface BiddingStats {
  days: number;
  orders: number;
  capped: boolean;
  modes: { OFFER: number; OPEN: number };
  firstComeShare: number | null;
  outcomes: Record<Outcome, number>;
  settled: number;
  avgPaidFare: number | null;
  avgAgreedFare: number | null;
  aboveAskedShare: number | null;
  avgUpliftPercent: number | null;
  medianMinutesToRider: number | null;
  offersPerOrder: number | null;
  ridersBidding: number;
  riderCounters: number;
  customerCounters: number;
  topUps: { started: number; paid: number; failed: number; lapsed: number; paidAmount: number };
  freeDeliveryAbsorbed: number;
}

const OUTCOME_LABEL: Record<Outcome, string> = {
  CUSTOMER_CHOSE: 'Customer chose a rider',
  RIDER_TOOK: 'Rider took the fare (first come, or accepted the counter)',
  WINDOW_CLOSED: 'Nobody agreed in time; taken at the fare paid',
  ADMIN: 'Assigned by an admin',
  OPEN: 'Still negotiating or waiting for payment',
  CANCELLED: 'Cancelled before a fare was agreed',
  OTHER: 'Other'
};

const PERIODS = [7, 30, 90] as const;
const money = (n: number | null) => (n == null ? '—' : formatNaira(n));
const pct = (n: number | null) => (n == null ? '—' : `${n}%`);

export default function BiddingPage() {
  const canRead = usePermission('orders.read');
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<BiddingStats | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const load = useCallback(() => {
    if (!canRead) return;
    setData(null);
    getJson<BiddingStats>(`/orders/bidding-stats?days=${days}`)
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [canRead, days]);

  useEffect(() => {
    load();
  }, [load]);

  if (!canRead) return <ForbiddenState permission="orders.read" />;

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Rider bidding</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Orders whose delivery fare was negotiated with riders. Switch bidding on or off and set its timings under{' '}
        <Link href="/dashboard/settings">Settings → Delivery pricing</Link>. Open any order in{' '}
        <Link href="/dashboard/orders">Orders</Link> to see its offers and timeline.
      </p>

      <div className="adm-segmented" role="tablist" aria-label="Period" style={{ marginTop: 'var(--space-4)' }}>
        {PERIODS.map((d) => (
          <button
            key={d}
            type="button"
            role="tab"
            className="adm-segment"
            aria-pressed={days === d}
            aria-selected={days === d}
            onClick={() => setDays(d)}
          >
            Last {d} days
          </button>
        ))}
      </div>

      {error && <ErrorState title="Could not load the bidding figures" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}

      {data && data.orders === 0 && (
        <p className="adm-card adm-card-pad adm-muted" style={{ marginTop: 'var(--space-5)' }}>
          No negotiated orders in the last {data.days} days. Orders are negotiated only while open bidding is switched on.
        </p>
      )}

      {data && data.orders > 0 && (
        <>
          <div style={{ marginTop: 'var(--space-5)' }}>
            <StatGrid>
              <StatCard
                label="Negotiated orders"
                value={formatNumber(data.orders)}
                caption={`${formatNumber(data.modes.OFFER)} offered a fare · ${formatNumber(data.modes.OPEN)} let riders name it`}
              />
              <StatCard label="Time to agree a rider" value={data.medianMinutesToRider == null ? '—' : `${data.medianMinutesToRider} min`} caption="Median, from the vendor accepting" />
              <StatCard label="Average fare paid at checkout" value={money(data.avgPaidFare)} caption={`Agreed: ${money(data.avgAgreedFare)}`} />
              <StatCard
                label="Agreed above what was paid"
                value={pct(data.aboveAskedShare)}
                caption={data.avgUpliftPercent == null ? 'None so far' : `By ${data.avgUpliftPercent}% on average`}
              />
            </StatGrid>
          </div>

          <div style={{ marginTop: 'var(--space-4)' }}>
            <StatGrid>
              <StatCard label="Rider offers per order" value={data.offersPerOrder == null ? '—' : String(data.offersPerOrder)} caption={`${formatNumber(data.ridersBidding)} riders made offers`} />
              <StatCard label="Counteroffers" value={formatNumber(data.riderCounters + data.customerCounters)} caption={`${formatNumber(data.riderCounters)} by riders · ${formatNumber(data.customerCounters)} by customers`} />
              <StatCard label="First rider gets the job" value={pct(data.firstComeShare)} caption="Share of orders with first-come switched on" />
              <StatCard
                label="Free delivery: extra covered by 4FG"
                value={formatNaira(data.freeDeliveryAbsorbed)}
                caption="Agreed fares above the credit, paid by 4FG"
                actionable={data.freeDeliveryAbsorbed > 0}
              />
            </StatGrid>
          </div>

          <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
            <h2 className="adm-section-title">How the fare was settled</h2>
            <table className="adm-table" style={{ marginTop: 'var(--space-3)' }}>
              <tbody>
                {(Object.keys(OUTCOME_LABEL) as Outcome[])
                  .filter((k) => data.outcomes[k] > 0)
                  .map((k) => (
                    <tr key={k}>
                      <td>{OUTCOME_LABEL[k]}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatNumber(data.outcomes[k])}</td>
                      <td style={{ textAlign: 'right', width: 80 }} className="adm-muted">
                        {Math.round((data.outcomes[k] / data.orders) * 100)}%
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>

          <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
            <h2 className="adm-section-title">Fare difference payments</h2>
            <p className="adm-muted">
              {formatNumber(data.topUps.started)} started · {formatNumber(data.topUps.paid)} paid ({formatNaira(data.topUps.paidAmount)}) ·{' '}
              {formatNumber(data.topUps.failed)} failed · {formatNumber(data.topUps.lapsed)} not paid in time (the rider was released and offers reopened)
            </p>
          </section>

          {data.capped && (
            <p className="adm-muted" style={{ marginTop: 'var(--space-3)' }}>
              Only the latest 5,000 orders in this period are counted.
            </p>
          )}
        </>
      )}
    </div>
  );
}
