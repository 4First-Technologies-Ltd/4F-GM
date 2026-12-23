'use client';

import Link from 'next/link';
import { useState } from 'react';
import { MapPin, Navigation, Phone, Store, User } from 'lucide-react';
import { riderApi, type RiderOrder } from '@/lib/api';
import { formatNaira } from '@/lib/format';
import {
  RIDER_STATUS_BADGE,
  RIDER_STATUS_LABEL,
  mapsUrl,
  nextRiderAction,
  orderRef,
  pickupAddress,
  supplierLabel
} from '@/lib/rider';
import { AdvanceOrderButton } from './AdvanceOrderButton';
import { orderLabel } from '@/lib/order-label';
import { clock, useSecondsLeft } from '@/lib/countdown';

export function RiderOrderCard({
  order,
  onChanged,
  showActions = false
}: {
  order: RiderOrder;
  onChanged?: () => void | Promise<void>;
  /** Show the next-step button and quick call/navigate links (active deliveries only). */
  showActions?: boolean;
}) {
  // Open bidding: the customer is still paying the rest of the agreed fare, so the rider cannot collect yet.
  const awaitingTopUp = order.fareStatus === 'AWAITING_TOPUP' && order.status === 'ACCEPTED';
  const topUpLeft = useSecondsLeft(awaitingTopUp ? order.topUpDueAt : null);
  const hasAction = showActions && nextRiderAction(order.status) !== null;
  const date = new Date(order.updatedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' });
  const pickup = pickupAddress(order);
  const goingToPickup = order.status === 'ACCEPTED';
  // Before pickup, navigation leads to the vendor; after, to the customer.
  const navTo = goingToPickup && pickup ? pickup : order.deliveryAddress;
  const pickupPhone = order.branch?.phone ?? order.vendor?.phone;
  const [releasing, setReleasing] = useState(false);
  const [releaseError, setReleaseError] = useState<string | null>(null);

  async function release() {
    if (!window.confirm('Give this job back? It goes back to other riders.')) return;
    setReleasing(true);
    setReleaseError(null);
    try {
      await riderApi.releaseJob(order.id);
      await onChanged?.();
    } catch (err) {
      setReleaseError(err instanceof Error ? err.message : 'Could not give the job back.');
    } finally {
      setReleasing(false);
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <Link
          href={`/dashboard/deliveries/${order.id}`}
          className="font-mono text-sm font-semibold tracking-wide text-foreground hover:text-primary transition-colors"
        >
          {orderRef(order)}
        </Link>
        <span
          className={`inline-flex px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap ${RIDER_STATUS_BADGE[order.status]}`}
        >
          {RIDER_STATUS_LABEL[order.status]}
        </span>
      </div>

      {awaitingTopUp && (
        <p className="mt-3 rounded-lg bg-amber-100/60 px-3 py-2 text-sm text-amber-800" role="status">
          The job is yours{order.agreedFare != null && <> at {formatNaira(order.agreedFare)}</>}. The customer is paying the
          difference{topUpLeft != null && topUpLeft > 0 && <> ({clock(topUpLeft)} left)</>}. Don&apos;t collect yet: if they don&apos;t
          pay in time, the job goes back to the pool.
        </p>
      )}

      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex items-start gap-2.5">
          <Store className="h-4 w-4 mt-0.5 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
          <dd className="text-foreground">
            <span className="text-muted-foreground">Pick up from </span>
            <span className="font-medium">{supplierLabel(order)}</span>
            {order.branch?.name && <span className="text-muted-foreground"> · {order.branch.name}</span>}
            {pickup && <span className="block text-xs text-muted-foreground">{pickup}</span>}
          </dd>
        </div>
        <div className="flex items-start gap-2.5">
          <MapPin className="h-4 w-4 mt-0.5 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
          <dd className="text-foreground">{order.deliveryAddress}</dd>
        </div>
        <div className="flex items-start gap-2.5">
          <User className="h-4 w-4 mt-0.5 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
          <dd className="text-foreground">{order.consumer.name}</dd>
        </div>
      </dl>

      <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs font-medium text-muted-foreground">
        <span>
          {orderLabel(order)}
          {order.hasSwap && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-primary">Swap: collect the empty</span>}
        </span>
        <span>
          {formatNaira(order.totalAmount)} · {date}
        </span>
      </div>

      {hasAction && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!awaitingTopUp && (
            <AdvanceOrderButton order={order} onDone={onChanged ?? (() => {})} className="flex-1 min-w-[10rem]" />
          )}
          <a
            href={mapsUrl(navTo)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-muted px-3 text-sm font-medium text-foreground hover:bg-muted/70 transition-colors"
          >
            <Navigation className="h-4 w-4" aria-hidden="true" />
            {goingToPickup ? 'To pickup' : 'To customer'}
          </a>
          {goingToPickup && pickupPhone && (
            <a
              href={`tel:${pickupPhone}`}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-muted px-3 text-sm font-medium text-foreground hover:bg-muted/70 transition-colors"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              Call vendor
            </a>
          )}
          {order.consumer.phone && (
            <a
              href={`tel:${order.consumer.phone}`}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-muted px-3 text-sm font-medium text-foreground hover:bg-muted/70 transition-colors"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              Call customer
            </a>
          )}
          {goingToPickup && (
            <button
              type="button"
              onClick={release}
              disabled={releasing}
              className="text-sm font-medium text-muted-foreground underline underline-offset-2 hover:text-destructive"
            >
              {releasing ? 'Giving back…' : 'Give job back'}
            </button>
          )}
        </div>
      )}
      {releaseError && (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {releaseError}
        </p>
      )}
    </div>
  );
}
