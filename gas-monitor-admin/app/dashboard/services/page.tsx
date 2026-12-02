'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { formatDateTime, formatNaira, formatNumber } from '@/admin/primitives/format';
import { EmptyState, ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { ConfirmDialog } from '@/admin/primitives/dialog';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Service bookings (backend routes/admin/services.ts, lib/services.ts). Customers pay only the
 * call-out fee in the app; 4FG keeps the commission set in Settings and the provider is credited
 * the rest when the visit is completed with the customer's PIN. Declined or cancelled paid
 * bookings open a refund ticket in the Support inbox.
 */

type Status = 'PENDING_PAYMENT' | 'REQUESTED' | 'ACCEPTED' | 'IN_PROGRESS' | 'COMPLETED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';

interface Row {
  id: string;
  status: Status;
  address: string;
  preferredTime: string;
  calloutFee: number;
  paymentProvider: string;
  paymentRef: string | null;
  paidAt: string | null;
  completedAt: string | null;
  closeReason: string | null;
  createdAt: string;
  categoryLabel: string;
  service: { title: string };
  vendor: { id: string; businessName: string };
  customer: { id: string; name: string; email: string };
  split: { gross: number; commission: number; net: number; commissionPercent: number };
}

const BADGE: Record<Status, { text: string; tone: string }> = {
  PENDING_PAYMENT: { text: 'Unpaid', tone: 'neutral' },
  REQUESTED: { text: 'New', tone: 'warning' },
  ACCEPTED: { text: 'Accepted', tone: 'info' },
  IN_PROGRESS: { text: 'On site', tone: 'info' },
  COMPLETED: { text: 'Completed', tone: 'success' },
  DECLINED: { text: 'Declined', tone: 'error' },
  CANCELLED: { text: 'Cancelled', tone: 'error' },
  EXPIRED: { text: 'Never paid', tone: 'neutral' }
};

export default function ServicesAdminPage() {
  const canRead = usePermission('services.read');
  const canManage = usePermission('services.manage');
  const [status, setStatus] = useState('');
  const [data, setData] = useState<{ summary: { byStatus: Partial<Record<Status, number>>; activeProviders: number }; requests: Row[] } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [cancelling, setCancelling] = useState<Row | null>(null);

  const load = useCallback(() => {
    if (!canRead) return;
    getJson<NonNullable<typeof data>>(`/services/requests${status ? `?status=${status}` : ''}`)
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [canRead, status]);
  useEffect(load, [load]);

  if (!canRead) return <ForbiddenState permission="services.read" />;
  const s = data?.summary;

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Services</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Bookings of service visits. Only the call-out fee is paid in the app; the work is agreed and paid on site. Declined or
        cancelled paid bookings open a refund ticket in the Support inbox. The commission is set in Settings.
      </p>

      {s && (
        <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', marginTop: 'var(--space-4)' }}>
          {[
            ['Providers with services', s.activeProviders],
            ['New (waiting)', s.byStatus.REQUESTED ?? 0],
            ['Accepted / on site', (s.byStatus.ACCEPTED ?? 0) + (s.byStatus.IN_PROGRESS ?? 0)],
            ['Completed', s.byStatus.COMPLETED ?? 0],
            ['Declined / cancelled', (s.byStatus.DECLINED ?? 0) + (s.byStatus.CANCELLED ?? 0)]
          ].map(([label, n]) => (
            <div key={label as string} className="adm-card adm-card-pad">
              <p className="adm-muted" style={{ fontSize: 12 }}>
                {label}
              </p>
              <p style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{formatNumber(n as number)}</p>
            </div>
          ))}
        </div>
      )}

      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
        <label className="adm-field" style={{ maxWidth: 220 }}>
          <span className="adm-field-label">Status</span>
          <select className="adm-input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All paid bookings</option>
            {(Object.keys(BADGE) as Status[]).map((k) => (
              <option key={k} value={k}>
                {BADGE[k].text}
              </option>
            ))}
          </select>
        </label>
        {error && <ErrorState error={error} onRetry={load} />}
        {!data && !error && <LoadingBlock />}
        {data && data.requests.length === 0 && <EmptyState title="No bookings here" />}
        {data && data.requests.length > 0 && (
          <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Customer</th>
                  <th>Call-out fee</th>
                  <th>Status</th>
                  <th>Booked</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.requests.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.service.title}</strong>
                      <span className="adm-td-sub">
                        {r.vendor.businessName} · {r.categoryLabel}
                      </span>
                    </td>
                    <td>
                      {r.customer.name}
                      <span className="adm-td-sub">
                        {r.preferredTime} · {r.address}
                      </span>
                    </td>
                    <td>
                      {formatNaira(r.calloutFee)}
                      <span className="adm-td-sub">
                        provider {formatNaira(r.split.net)} · 4FG {formatNaira(r.split.commission)} ({r.split.commissionPercent}%)
                      </span>
                    </td>
                    <td>
                      <span className={`adm-badge adm-badge--${BADGE[r.status].tone}`}>{BADGE[r.status].text}</span>
                      {r.closeReason && <span className="adm-td-sub">{r.closeReason}</span>}
                    </td>
                    <td>{formatDateTime(r.createdAt)}</td>
                    <td>
                      {canManage && ['PENDING_PAYMENT', 'REQUESTED', 'ACCEPTED', 'IN_PROGRESS'].includes(r.status) && (
                        <button type="button" className="adm-btn adm-btn--sm adm-btn--danger" onClick={() => setCancelling(r)}>
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {cancelling && (
        <ConfirmDialog
          title="Cancel this booking?"
          body={
            ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'].includes(cancelling.status)
              ? 'The call-out fee was paid, so a refund ticket is opened in the Support inbox. The customer and provider are not messaged automatically.'
              : 'It was never paid, so nothing needs refunding.'
          }
          confirmLabel="Cancel booking"
          reasonLabel="Why (kept in the audit log)"
          onCancel={() => setCancelling(null)}
          onConfirm={async (reason) => {
            try {
              await sendJson('POST', `/services/requests/${cancelling.id}/cancel`, { reason });
              setCancelling(null);
              load();
            } catch (e) {
              setError(e instanceof Error ? e : new Error(String(e)));
              setCancelling(null);
            }
          }}
        />
      )}
    </div>
  );
}
