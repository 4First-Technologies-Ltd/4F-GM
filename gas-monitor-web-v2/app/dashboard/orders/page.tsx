'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { ordersApi, Order } from '@/lib/api';
import { STATUS_LABEL, customerStatusLabel, formatNaira, isOpenOrder } from '@/lib/format';
import { AlertCircle } from 'lucide-react';
import { VendorOrders } from '@/components/vendor/VendorOrders';
import { useVendorAccess } from '@/lib/vendor-access';
import { NoAccess } from '@/components/staff/NoAccess';
import { RateOrderButton, RatingStars } from '@/components/orders/RateOrder';
import { OrderChat, RiderTracking } from '@/components/orders/OrderChat';
import { orderLabel } from '@/lib/order-label';
import { BuyAgainButton, RateProductsButton } from '@/components/orders/OrderAgain';
import { FareNegotiation, isNegotiating } from '@/components/orders/FareNegotiation';

type StatusFilter = 'ALL' | Order['status'];

const FILTERS: StatusFilter[] = ['ALL', 'PENDING', 'CONFIRMED', 'ACCEPTED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'];

const STATUS_BADGE_COLORS: Record<Order['status'], string> = {
  PENDING: 'bg-amber-100/50 text-amber-700',
  CONFIRMED: 'bg-blue-100/50 text-blue-700',
  ACCEPTED: 'bg-sky-100/50 text-sky-700',
  OUT_FOR_DELIVERY: 'bg-orange-100/50 text-orange-700',
  DELIVERED: 'bg-green-100/50 text-green-700',
  CANCELLED: 'bg-red-100/50 text-red-700'
};

export default function OrdersPage() {
  const { user } = useAuth();
  const staff = useVendorAccess();
  if (user?.role === 'BRANCH_MANAGER') {
    if (staff.loading) return null;
    return staff.can('orders.view') ? <VendorOrders /> : <NoAccess what="orders" />;
  }
  return <OrdersForRole />;
}

function OrdersForRole() {
  const { user } = useAuth();
  if (user?.role === 'VENDOR') return <VendorOrders />;
  return <OrdersPageContent />;
}

function OrdersPageContent() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  // Back from paying the fare difference: /dashboard/orders?order=<id>&topup=<id>[&reference=…] (backend startTopUp).
  const [topUpReturn, setTopUpReturn] = useState<{ orderId: string; reference: string | null } | null>(null);

  const reload = useCallback(async () => {
    try {
      setOrders(await ordersApi.list());
      setOrdersError(null);
    } catch (err) {
      setOrdersError(err instanceof Error ? err.message : 'Could not load orders.');
    } finally {
      setOrdersLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    const q = new URLSearchParams(window.location.search);
    const orderId = q.get('order');
    if (orderId && q.get('topup')) setTopUpReturn({ orderId, reference: q.get('reference') ?? q.get('trxref') });
  }, [reload]);

  const filteredOrders = useMemo(
    () => (filter === 'ALL' ? orders : orders.filter((o) => o.status === filter)),
    [orders, filter]
  );

  return (
    <div className="rounded-2xl bg-card border border-border p-6">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-foreground">Your orders</h2>
        <Link
          href="/marketplace"
          className="px-3 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
        >
          Order a refill
        </Link>
      </div>

      {/* Delivery PINs for orders on their way: the rider can only complete the delivery with it. */}
      {orders.filter((o) => isOpenOrder(o) && o.deliveryPin).length > 0 && (
        <div className="mb-6 space-y-2">
          {orders
            .filter((o) => isOpenOrder(o) && o.deliveryPin)
            .map((o) => (
              <div
                key={o.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3"
              >
                <div className="text-sm">
                  <p className="font-medium text-foreground">
                    {o.supplierName ?? 'Your order'} · {orderLabel(o)}
                  </p>
                  <p className="text-muted-foreground">
                    {customerStatusLabel(o)}. Give the rider this PIN only once you have your gas.
                  </p>
                  {o.hasSwap && (
                    <p className="mt-1 text-xs font-medium text-primary">
                      Cylinder swap: have your empty cylinder ready to hand to the rider. No empty, no swap.
                    </p>
                  )}
                </div>
                <p className="font-mono text-2xl font-bold tracking-[0.3em] text-primary" aria-label={`Delivery PIN ${o.deliveryPin}`}>
                  {o.deliveryPin}
                </p>
                {isNegotiating(o) && (
                  <div className="w-full">
                    <FareNegotiation
                      orderId={o.id}
                      returning={topUpReturn?.orderId === o.id ? { reference: topUpReturn.reference } : null}
                      onSettled={reload}
                    />
                  </div>
                )}
                {o.riderId && (
                  <div className="w-full space-y-3">
                    {o.status === 'OUT_FOR_DELIVERY' && <RiderTracking orderId={o.id} />}
                    <OrderChat orderId={o.id} side="CUSTOMER" />
                  </div>
                )}
              </div>
            ))}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex gap-2 mb-6 overflow-x-auto pb-2 -mx-2 px-2" role="tablist" aria-label="Filter orders by status">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={`whitespace-nowrap px-3 py-2 rounded-lg font-medium text-sm transition-all duration-200 ${
              filter === f
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'bg-muted text-muted-foreground hover:bg-muted/80'
            }`}
          >
            {f === 'ALL' ? 'All' : STATUS_LABEL[f]}
          </button>
        ))}
      </div>

      {/* Error State */}
      {ordersError && (
        <div
          className="p-4 rounded-lg bg-destructive/10 border border-destructive/30 text-sm text-destructive flex items-start gap-3 mb-6"
          role="alert"
        >
          <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />
          <div>{ordersError}</div>
        </div>
      )}

      {/* Loading State */}
      {ordersLoading && (
        <p className="text-sm text-muted-foreground py-8 text-center">Loading orders…</p>
      )}

      {/* Empty State */}
      {!ordersLoading && !ordersError && filteredOrders.length === 0 && (
        <p className="text-sm text-muted-foreground py-8 text-center">No orders match this filter.</p>
      )}

      {/* Orders Table */}
      {filteredOrders.length > 0 && (
        <div className="overflow-x-auto -mx-6 -mb-6">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Supplier
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Size × Qty
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Amount
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Status
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Placed
                </th>
                <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Rating
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredOrders.map((order) => (
                <tr key={order.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-6 py-4 text-sm text-foreground">
                    {order.supplierName ?? '—'}
                  </td>
                  <td className="px-6 py-4 text-sm text-foreground">
                    {orderLabel(order)}
                  </td>
                  <td className="px-6 py-4 text-sm font-medium text-foreground">
                    {formatNaira(order.totalAmount)}
                    {(order.discountAmount ?? 0) > 0 && (
                      <span className="block text-xs font-normal text-primary">saved {formatNaira(order.discountAmount ?? 0)}</span>
                    )}
                  </td>
                  <td className="px-6 py-4 text-sm">
                    <span className={`inline-flex px-2.5 py-1 rounded-full text-xs font-medium ${STATUS_BADGE_COLORS[order.status]}`}>
                      {customerStatusLabel(order)}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm text-muted-foreground">
                    {new Date(order.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-6 py-4 text-sm">
                    {order.review ? (
                      <RatingStars value={order.review.vendorRating} />
                    ) : order.status === 'DELIVERED' && order.vendorId ? (
                      <RateOrderButton
                        orderId={order.id}
                        hasRider={!!order.riderId}
                        onRated={(review) => setOrders((list) => list.map((o) => (o.id === order.id ? { ...o, review } : o)))}
                      />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                    <div className="mt-1 flex flex-col items-start gap-1">
                      <RateProductsButton
                        order={order}
                        onRated={(ids) =>
                          setOrders((list) =>
                            list.map((o) =>
                              o.id === order.id
                                ? { ...o, productReviews: [...(o.productReviews ?? []), ...ids.map((listingId) => ({ listingId, rating: 0, comment: null, createdAt: new Date().toISOString() }))] }
                                : o
                            )
                          )
                        }
                      />
                      <BuyAgainButton order={order} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
