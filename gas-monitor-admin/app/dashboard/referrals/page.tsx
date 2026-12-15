'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { formatDateTime, formatNumber } from '@/admin/primitives/format';
import { StatCard, StatGrid } from '@/admin/primitives/stat-card';
import { EmptyState, ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Referrals (backend lib/referrals.ts): who invited whom. The new customer gets a free
 * delivery on their first paid order; the inviter earns one per 10 who have paid. Read-only.
 */

interface Row {
  id: string;
  status: 'PENDING' | 'REWARDED';
  createdAt: string;
  rewardedAt: string | null;
  referrer: { id: string; name: string; email: string };
  referee: { id: string; name: string; email: string };
}

export default function ReferralsPage() {
  const canRead = usePermission('growth.read');
  const [data, setData] = useState<{ referrals: Row[]; total: number; rewarded: number } | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const load = useCallback(() => {
    if (!canRead) return;
    getJson<{ referrals: Row[]; total: number; rewarded: number }>('/growth/referrals')
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [canRead]);

  useEffect(load, [load]);

  if (!canRead) return <ForbiddenState permission="growth.read" />;

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Referrals</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        When someone signs up with a friend&apos;s code and pays for their first order, the new customer gets one free delivery, and the inviter earns one for every 10 invited people who have paid (paid by 4FG).
      </p>
      {data && (
        <StatGrid columns={3}>
          <StatCard label="Sign-ups from invites" value={formatNumber(data.total)} />
          <StatCard label="Rewarded (first order paid)" value={formatNumber(data.rewarded)} />
          <StatCard label="Free deliveries given" value={formatNumber(data.rewarded * 2)} />
        </StatGrid>
      )}
      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
        {error && <ErrorState error={error} onRetry={load} />}
        {!data && !error && <LoadingBlock />}
        {data && data.referrals.length === 0 && <EmptyState title="No referrals yet" />}
        {data && data.referrals.length > 0 && (
          <div className="adm-table-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Invited by</th>
                  <th>New customer</th>
                  <th>Joined</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.referrals.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {r.referrer.name}
                      <span className="adm-td-sub">{r.referrer.email}</span>
                    </td>
                    <td>
                      {r.referee.name}
                      <span className="adm-td-sub">{r.referee.email}</span>
                    </td>
                    <td>{formatDateTime(r.createdAt)}</td>
                    <td>
                      <span className={`adm-badge adm-badge--${r.status === 'REWARDED' ? 'success' : 'neutral'}`}>
                        {r.status === 'REWARDED' ? `Rewarded ${r.rewardedAt ? formatDateTime(r.rewardedAt) : ''}` : 'Waiting for first order'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
