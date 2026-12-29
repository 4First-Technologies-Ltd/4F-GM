import { useEffect, useState } from 'react';
import type { ResourceConfig } from '@/admin/resource/types';
import { createDataSource } from '@/admin/data/source';
import { adminFetch } from '@/lib/api';
import { formatDateTime, formatNaira, formatRelative, shortId } from '@/admin/primitives/format';
import { StatusBadge } from '@/admin/primitives/status-badge';
import { can } from '@/admin/permissions/can';
import { useAdminSession } from '@/lib/admin-session-context';
import type { OrderRow, RiderRow } from './types';

/**
 * Orders — READ-ONLY, with one exception.
 *
 * No status-transition endpoint exists: order state is driven by the consumer
 * and vendor flows and by the Paystack webhook, so `readOnly: true` suppresses
 * the generic row actions (which would go through `data.update`, i.e. PATCH
 * /orders/:id and touch `status`).
 *
 * Riders choose their own jobs from the pool (accepted orders with no rider).
 * Rider assignment here is the admin fallback: it's a dedicated endpoint
 * (PATCH /orders/:id/rider) that only ever writes `riderId`/`assignedAt`,
 * never `status` or payment fields, so it's wired up separately below via
 * `detail.extra` rather than through the generic data source.
 *
 * Payment state is surfaced here because there is no Payment entity — Paystack
 * fields live on Order.
 */

const data = createDataSource<OrderRow>({
  path: '/orders',
  singleKey: 'order',
  supports: { get: true }
});

const GATEWAY_NAMES: Record<string, string> = { PAYSTACK: 'Paystack', MYIMO: 'MyIMO Pay' };

/** The gateway the order's payment was started with. Null until a payment exists: the column defaults to PAYSTACK. */
function gatewayName(o: OrderRow) {
  return o.paystackRef ? (GATEWAY_NAMES[o.paymentProvider] ?? o.paymentProvider) : null;
}

/** What was bought and what each line cost. Orders from before carts have no lines: the total less delivery. */
function itemLines(o: OrderRow) {
  if (o.items?.length) {
    return o.items.map((i) => ({ key: i.id, label: `${i.label} × ${i.quantity}`, amount: i.lineTotal }));
  }
  const label = o.quantity > 1 ? `${o.cylinderSize} × ${o.quantity}` : o.cylinderSize;
  return [{ key: o.id, label, amount: o.totalAmount + o.discountAmount - (o.deliveryFee ?? 0) }];
}

export const ordersModule: ResourceConfig<OrderRow> = {
  resource: 'orders',
  label: 'Orders',
  labelSingular: 'Order',
  readOnly: true,

  primaryKey: 'id',
  displayField: 'id',

  columns: [
    {
      key: 'id',
      header: 'Order',
      accessor: (o) => o.id,
      priority: 1,
      render: (o) => (
        <>
          <span style={{ fontFamily: 'var(--font-mono)' }}>{shortId(o.id)}</span>
          <span className="adm-td-sub">{o.consumer.name}</span>
        </>
      )
    },
    { key: 'status', header: 'Status', accessor: (o) => o.status, type: 'status', sortable: true, priority: 1 },
    {
      key: 'vendor',
      header: 'Vendor',
      accessor: (o) => o.vendor?.businessName ?? o.supplierName,
      priority: 2
    },
    {
      key: 'cylinderSize',
      header: 'Items',
      accessor: (o) => itemLines(o).map((l) => `${l.label}: ${formatNaira(l.amount)}`).join(', '),
      priority: 2,
      render: (o) =>
        itemLines(o).map((l) => (
          <span key={l.key} style={{ display: 'block', whiteSpace: 'nowrap' }}>
            {l.label} <span className="adm-muted">{formatNaira(l.amount)}</span>
          </span>
        ))
    },
    { key: 'quantity', header: 'Qty', accessor: (o) => o.quantity, type: 'number', priority: 3 },
    { key: 'deliveryFee', header: 'Delivery fee', accessor: (o) => o.deliveryFee, type: 'currency', priority: 1 },
    {
      key: 'totalAmount',
      header: 'Total',
      accessor: (o) => o.totalAmount,
      type: 'currency',
      sortable: true,
      priority: 1,
      render: (o) => (
        <>
          {formatNaira(o.totalAmount)}
          {o.discountAmount > 0 && <span className="adm-td-sub">after {formatNaira(o.discountAmount)} discount</span>}
        </>
      )
    },
    {
      key: 'rider',
      header: 'Rider',
      accessor: (o) => o.rider?.user.name ?? null,
      priority: 2,
      render: (o) =>
        o.rider ? (
          o.rider.user.name
        ) : o.status === 'ACCEPTED' && o.fareStatus === 'NEGOTIATING' ? (
          <span className="adm-muted">Riders bidding{o.poolEnteredAt ? ` · ${formatRelative(o.poolEnteredAt)}` : ''}</span>
        ) : o.status === 'ACCEPTED' ? (
          <span className="adm-muted">In job pool{o.poolEnteredAt ? ` · ${formatRelative(o.poolEnteredAt)}` : ''}</span>
        ) : (
          <span className="adm-muted">—</span>
        )
    },
    {
      key: 'payment',
      header: 'Payment',
      accessor: (o) => [gatewayName(o), o.paystackStatus].filter(Boolean).join(' ') || null,
      priority: 2,
      render: (o) => (
        <>
          {o.paystackStatus ? <StatusBadge value={o.paystackStatus.toUpperCase()} /> : <span className="adm-muted">—</span>}
          {gatewayName(o) && <span className="adm-td-sub">{gatewayName(o)}</span>}
        </>
      )
    },
    {
      key: 'createdAt',
      header: 'Placed',
      accessor: (o) => o.createdAt,
      type: 'relative-date',
      sortable: true,
      priority: 2,
      render: (o) => <span title={formatDateTime(o.createdAt)}>{formatRelative(o.createdAt)}</span>
    }
  ],

  filters: [
    {
      key: 'swap',
      label: 'Cylinder swap',
      type: 'select',
      secondary: true,
      options: [
        { value: 'ANY', label: 'Any swap order' },
        { value: 'COLLECTED', label: 'Empty collected' },
        { value: 'NOT_RETURNED', label: 'No empty returned' }
      ]
    },
    {
      key: 'status',
      label: 'Status',
      type: 'segmented',
      options: [
        { value: 'PENDING', label: 'Pending' },
        { value: 'CONFIRMED', label: 'Awaiting vendor' },
        { value: 'ACCEPTED', label: 'Accepted' },
        { value: 'OUT_FOR_DELIVERY', label: 'Out for delivery' },
        { value: 'DELIVERED', label: 'Delivered' },
        { value: 'CANCELLED', label: 'Cancelled' }
      ]
    }
  ],

  search: { placeholder: 'Search by ref, customer, vendor or address…' },
  defaultSort: { field: 'createdAt', direction: 'desc' },

  detail: {
    title: (o) => `Order ${shortId(o.id)}`,
    subtitle: (o) => `${o.consumer.name} · ${formatNaira(o.totalAmount)}`,
    statusField: 'status',
    sections: [
      {
        title: 'Order',
        fields: [
          { key: 'id', label: 'Full ID', accessor: (o) => o.id, full: true },
          { key: 'size', label: 'Size', accessor: (o) => (o.items && o.items.length > 1 ? null : o.cylinderSize) },
          {
            key: 'items',
            label: 'Items',
            full: true,
            accessor: (o) =>
              o.items && o.items.length
                ? o.items.map((i) => `${i.label} × ${i.quantity} = ₦${i.lineTotal.toLocaleString('en-NG')}`).join(' · ')
                : null
          },
          {
            key: 'swap',
            label: 'Cylinder swap',
            full: true,
            accessor: (o) =>
              !o.hasSwap
                ? null
                : o.swapOutcome === 'COLLECTED'
                  ? `Empty collected at the door${o.emptiesCollectedAt ? ` · ${formatDateTime(o.emptiesCollectedAt)}` : ''}`
                  : o.swapOutcome === 'NOT_RETURNED'
                    ? 'No empty returned: not delivered, cancelled, gas to be refunded (delivery fee kept)'
                    : 'Rider must collect the empty at the door'
          },
          { key: 'qty', label: 'Quantity', accessor: (o) => o.quantity, type: 'number' },
          { key: 'total', label: 'Total', accessor: (o) => o.totalAmount, type: 'currency' },
          { key: 'placed', label: 'Placed', accessor: (o) => o.createdAt, type: 'date' },
          { key: 'address', label: 'Delivery address', accessor: (o) => o.deliveryAddress, full: true }
        ]
      },
      {
        title: 'Parties',
        fields: [
          { key: 'customer', label: 'Customer', accessor: (o) => o.consumer.name },
          { key: 'customerEmail', label: 'Customer email', accessor: (o) => o.consumer.email },
          {
            key: 'vendorName',
            label: 'Vendor',
            accessor: (o) => o.vendor?.businessName ?? o.supplierName
          }
        ]
      },
      {
        title: 'Payment',
        fields: [
          { key: 'gateway', label: 'Gateway', accessor: gatewayName },
          { key: 'paystackRef', label: 'Payment reference', accessor: (o) => o.paystackRef, full: true },
          {
            key: 'paystackStatus',
            label: 'Payment status',
            accessor: (o) => (o.paystackStatus ? o.paystackStatus.toUpperCase() : null),
            type: 'status'
          }
        ]
      }
    ],
    extra: (o) => (
      <>
        <OrderRiderAssign order={o} />
        {o.fareMode && o.fareMode !== 'FIXED' && <OrderNegotiation order={o} />}
      </>
    )
  },

  permissions: { read: 'orders.read', assignRider: 'orders.assignRider' },

  data,

  emptyState: {
    title: 'No orders yet',
    description: 'Orders appear here as customers place them in the consumer app.'
  }
};

/**
 * Rider assignment widget for the order detail drawer. Keeps its own copy of
 * the assignment so the drawer reflects a change immediately — the generic
 * engine has no refresh hook available to `detail.extra`.
 */
function OrderRiderAssign({ order }: { order: OrderRow }) {
  const session = useAdminSession();
  const canAssign = can(session.role, 'orders.assignRider');
  // Only orders the vendor has accepted can go to a rider; after pickup only a hand-over is possible.
  const assignable = order.status === 'ACCEPTED' || order.status === 'OUT_FOR_DELIVERY';

  const [riders, setRiders] = useState<RiderRow[] | null>(null);
  const [current, setCurrent] = useState(order.rider);
  const [selected, setSelected] = useState(order.rider?.id ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canAssign) return;
    let cancelled = false;
    adminFetch('/riders?status=APPROVED&limit=100')
      .then((res) => res.json())
      .then((body: { data?: RiderRow[] }) => {
        if (!cancelled) setRiders(body.data ?? []);
      })
      .catch(() => {
        if (!cancelled) setRiders([]);
      });
    return () => {
      cancelled = true;
    };
  }, [canAssign]);

  async function assign(riderId: string | null) {
    setSaving(true);
    setError(null);
    try {
      const res = await adminFetch(`/orders/${order.id}/rider`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ riderId })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
      setCurrent(body.order?.rider ?? null);
      setSelected(riderId ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update rider');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="adm-detail-section">
      <h3 className="adm-micro-label">Delivery</h3>
      {current ? (
        <p>
          Assigned to <strong>{current.user.name}</strong>
          <span className="adm-td-sub">{current.phone}</span>
        </p>
      ) : order.status === 'ACCEPTED' ? (
        <p className="adm-muted">In the rider job pool. Riders choose their own jobs; assign one here only as a fallback.</p>
      ) : order.status === 'CONFIRMED' ? (
        <p className="adm-muted">Paid, waiting for the vendor to accept. It goes to riders once accepted.</p>
      ) : (
        <p className="adm-muted">No rider.</p>
      )}

      {canAssign && assignable && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
          <select
            className="adm-input"
            style={{ width: 'auto' }}
            value={selected}
            disabled={saving || riders === null}
            onChange={(e) => setSelected(e.target.value)}
            aria-label="Choose a rider"
          >
            <option value="">Select a rider…</option>
            {(riders ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.user.name} · {r.phone}
              </option>
            ))}
          </select>
          <button
            className="adm-btn adm-btn--sm adm-btn--primary"
            disabled={saving || !selected || selected === current?.id}
            onClick={() => assign(selected)}
          >
            {current ? 'Reassign' : 'Assign'}
          </button>
          {current && order.status === 'ACCEPTED' && (
            <button className="adm-btn adm-btn--sm" disabled={saving} onClick={() => assign(null)}>
              Put back in pool
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" style={{ color: 'var(--error)', marginTop: 4 }}>
          {error}
        </p>
      )}
    </section>
  );
}

type Outcome = 'OPEN' | 'CUSTOMER_CHOSE' | 'RIDER_TOOK' | 'WINDOW_CLOSED' | 'ADMIN' | 'CANCELLED' | 'OTHER';

interface NegotiationDetail {
  fare: {
    fareMode: 'OFFER' | 'OPEN';
    fareStatus: string | null;
    autoAcceptFare: boolean;
    paidFare: number | null;
    customerFare: number | null;
    agreedFare: number | null;
    deliveryFee: number;
    deliveryMinFare: number | null;
    deliveryDistanceKm: number | null;
    freeDeliveryUsed: boolean;
    negotiationExpiresAt: string | null;
    topUpDueAt: string | null;
    fareLockedAt: string | null;
    outcome: Outcome | null;
  };
  events: { id: string; actor: string; type: string; riderName: string | null; amount: number | null; note: string | null; createdAt: string }[];
  offers: { id: string; riderName: string | null; kind: string; amount: number; round: number; status: string; createdAt: string }[];
  topUps: { id: string; amount: number; status: string; paymentProvider: string; reference: string; paidAt: string | null; createdAt: string }[];
}

const OUTCOME_TEXT: Record<Outcome, string> = {
  OPEN: 'Still open',
  CUSTOMER_CHOSE: 'The customer chose a rider',
  RIDER_TOOK: 'A rider took the fare',
  WINDOW_CLOSED: 'Nobody agreed in time; taken at the fare paid',
  ADMIN: 'Assigned by an admin at the fare paid',
  CANCELLED: 'Cancelled before a fare was agreed',
  OTHER: 'Settled'
};

/** Plain words for each negotiation event (backend lib/deliveryNegotiation.ts). */
function eventText(e: NegotiationDetail['events'][number]): string {
  const who = e.riderName ?? 'A rider';
  const amt = e.amount != null ? formatNaira(e.amount) : '';
  switch (e.type) {
    case 'OFFERED': return `${who} asked for ${amt}`;
    case 'COUNTERED': return e.actor === 'CUSTOMER' ? `Customer countered ${who} with ${amt}` : `${who} countered with ${amt}`;
    case 'ACCEPTED_FARE': return `${who} accepted the customer's fare (${amt})`;
    case 'ACCEPTED': return `${e.actor === 'CUSTOMER' ? 'Customer' : who} agreed ${amt} with ${e.actor === 'CUSTOMER' ? who : 'the customer'}; waiting for the difference`;
    case 'LOCKED': return e.actor === 'ADMIN' ? `Assigned ${who} at ${amt}` : e.actor === 'CUSTOMER' ? `Customer chose ${who} at ${amt}` : `${who} took the job at ${amt}`;
    case 'DECLINED': return e.actor === 'CUSTOMER' ? `Customer declined ${who}'s ${amt}` : `${who} declined the customer's ${amt}`;
    case 'WITHDRAWN': return `${who} withdrew their offer`;
    case 'FARE_RAISED': return `Customer raised the fare to ${amt}`;
    case 'TOPUP_STARTED': return `Customer started paying ${amt}`;
    case 'TOPUP_PAID': return `Customer paid the difference (${amt})`;
    case 'TOPUP_LAPSED': return `Difference not paid in time; ${who} released`;
    case 'REOPENED': return 'Offers reopened';
    case 'WINDOW_CLOSED': return 'Negotiation window closed: any rider can take it at the fare paid';
    default: return `${e.type.toLowerCase().replace(/_/g, ' ')}${amt ? ` ${amt}` : ''}`;
  }
}

/** The order's fare negotiation: fares, how it was settled, offers, timeline and top-up payments. */
function OrderNegotiation({ order }: { order: OrderRow }) {
  const [view, setView] = useState<NegotiationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    adminFetch(`/orders/${order.id}/negotiation`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
        if (!cancelled) setView(body as NegotiationDetail);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [order.id]);

  if (error) return <section className="adm-detail-section"><p role="alert" style={{ color: 'var(--error)' }}>{error}</p></section>;
  if (!view) return <section className="adm-detail-section"><p className="adm-muted">Loading the negotiation…</p></section>;
  const f = view.fare;
  const paid = f.paidFare ?? f.deliveryFee;

  return (
    <section className="adm-detail-section">
      <h3 className="adm-micro-label">Delivery fare negotiation</h3>
      <p>
        {f.fareMode === 'OPEN' ? 'Riders named their price' : `Customer offered ${formatNaira(f.customerFare ?? paid)}`}
        {f.fareMode === 'OFFER' && (f.autoAcceptFare ? ' · first rider gets the job' : ' · customer chooses')}
        <span className="adm-td-sub">
          Paid {formatNaira(paid)}
          {f.deliveryMinFare != null && ` · minimum ${formatNaira(f.deliveryMinFare)}`}
          {f.deliveryDistanceKm != null && ` · ${f.deliveryDistanceKm} km`}
          {f.freeDeliveryUsed && ' · free delivery'}
        </span>
      </p>
      <p style={{ marginTop: 6 }}>
        <strong>{f.outcome ? OUTCOME_TEXT[f.outcome] : '—'}</strong>
        {f.agreedFare != null && ` · agreed ${formatNaira(f.agreedFare)}`}
        {f.fareLockedAt && <span className="adm-td-sub">{formatDateTime(f.fareLockedAt)}</span>}
        {f.fareStatus === 'AWAITING_TOPUP' && f.topUpDueAt && (
          <span className="adm-td-sub">Waiting for the customer to pay the difference, due {formatDateTime(f.topUpDueAt)}</span>
        )}
        {f.fareStatus === 'NEGOTIATING' && f.negotiationExpiresAt && (
          <span className="adm-td-sub">Offers close {formatDateTime(f.negotiationExpiresAt)}</span>
        )}
      </p>

      {view.offers.length > 0 && (
        <>
          <h4 className="adm-micro-label" style={{ marginTop: 12 }}>Offers ({view.offers.length})</h4>
          <table className="adm-table">
            <tbody>
              {view.offers.map((o) => (
                <tr key={o.id}>
                  <td>{o.riderName ?? '—'}</td>
                  <td className="adm-muted">
                    {o.kind === 'CUSTOMER_COUNTER' ? 'Customer counter' : o.kind === 'RIDER_COUNTER' ? 'Rider price' : 'Accepted fare'}
                  </td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatNaira(o.amount)}</td>
                  <td><StatusBadge value={o.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {view.events.length > 0 && (
        <>
          <h4 className="adm-micro-label" style={{ marginTop: 12 }}>Timeline</h4>
          <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {view.events.map((e) => (
              <li key={e.id} style={{ padding: '4px 0', borderBottom: '1px solid var(--border)' }}>
                {eventText(e)}
                {e.note && <span className="adm-td-sub">{e.note}</span>}
                <span className="adm-td-sub">{formatDateTime(e.createdAt)}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      {view.topUps.length > 0 && (
        <>
          <h4 className="adm-micro-label" style={{ marginTop: 12 }}>Fare difference payments</h4>
          <table className="adm-table">
            <tbody>
              {view.topUps.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>{t.reference}</td>
                  <td className="adm-muted">{t.paymentProvider}</td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{formatNaira(t.amount)}</td>
                  <td><StatusBadge value={t.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
