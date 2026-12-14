'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bike, Loader2, Star } from 'lucide-react';
import { fareApi, type FareOffer, type Negotiation, type Order } from '@/lib/api';
import { formatNaira } from '@/lib/format';
import { clock, useSecondsLeft } from '@/lib/countdown';
import { Button } from '@/components/motion/button/base';

const POLL_MS = 5_000;

/** Orders that are choosing a rider or waiting for the fare difference. */
export const isNegotiating = (o: Pick<Order, 'status' | 'fareStatus'>) =>
  o.status === 'ACCEPTED' && (o.fareStatus === 'NEGOTIATING' || o.fareStatus === 'AWAITING_TOPUP');

/**
 * The customer's side of open bidding (backend lib/deliveryNegotiation.ts): rider offers
 * to choose from, counter or decline; raise the fare; switch first-come; then pay the
 * difference when the agreed fare is above what was paid. Polls while open.
 * `returning` = the gateway sent the browser back here after a top-up payment (with its
 * reference when the gateway adds one; otherwise the pending top-up's own reference is checked).
 */
export function FareNegotiation({
  orderId,
  returning,
  onSettled
}: {
  orderId: string;
  returning?: { reference: string | null } | null;
  /** The fare was agreed and paid (or the order moved on): reload the order list. */
  onSettled: () => void | Promise<void>;
}) {
  const [view, setView] = useState<Negotiation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [raise, setRaise] = useState('');
  const settled = useRef(false);
  const verified = useRef(false);

  const load = useCallback(async () => {
    try {
      const v = await fareApi.view(orderId);
      setView(v);
      setError(null);
      if (v.fare.status !== 'NEGOTIATING' && v.fare.status !== 'AWAITING_TOPUP' && !settled.current) {
        settled.current = true;
        await onSettled();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the offers.');
    }
  }, [orderId, onSettled]);

  // Back from the payment page: confirm the top-up once, then carry on as normal.
  const returnReference = returning ? (returning.reference ?? view?.pendingTopUp?.reference ?? null) : null;
  useEffect(() => {
    if (!returnReference || verified.current) return;
    verified.current = true;
    setNotice('Checking your payment…');
    fareApi
      .verifyTopUp(orderId, returnReference)
      .then((v) => {
        setView(v);
        setNotice(
          v.state === 'paid'
            ? 'Payment received. Your rider is on the way to collect your order.'
            : v.state === 'failed'
              ? 'That payment did not go through. You can try again.'
              : 'Your payment is still being confirmed. This page updates by itself.'
        );
        if (v.state === 'paid' && !settled.current) {
          settled.current = true;
          void onSettled();
        }
      })
      .catch((err) => setNotice(err instanceof Error ? err.message : 'Could not check the payment.'));
  }, [orderId, returnReference, onSettled]);

  useEffect(() => {
    load();
    const id = window.setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS);
    return () => window.clearInterval(id);
  }, [load]);

  async function act(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (done) setNotice(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
      await load();
    }
  }

  async function pay() {
    setBusy('pay');
    setError(null);
    try {
      const r = await fareApi.startTopUp(orderId, { platform: 'web' });
      if (r.paid) {
        setNotice('Already paid. Your rider is on the way to collect your order.');
        await load();
      } else {
        window.location.href = r.authorizationUrl;
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the payment.');
    }
    setBusy(null);
  }

  const windowLeft = useSecondsLeft(view?.fare.status === 'NEGOTIATING' ? view.fare.negotiationExpiresAt : null);
  const payLeft = useSecondsLeft(view?.fare.status === 'AWAITING_TOPUP' ? view.fare.topUpDueAt : null);

  if (!view) {
    return error ? <p className="text-sm text-destructive">{error}</p> : <p className="text-sm text-muted-foreground">Loading offers…</p>;
  }
  const f = view.fare;
  const messages = (
    <>
      {notice && (
        <p className="rounded-lg bg-primary/10 px-3 py-2 text-sm text-primary" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </>
  );

  if (f.status === 'AWAITING_TOPUP') {
    return (
      <section className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/60 p-4" aria-label="Pay the fare difference">
        <p className="text-sm text-foreground">
          You agreed {formatNaira(f.agreedFare ?? 0)} for delivery and paid {formatNaira(f.paidFare)}.{' '}
          <strong>Pay {formatNaira(f.topUpDue)} more</strong> so your rider can collect the order
          {payLeft != null && payLeft > 0 ? ` (${clock(payLeft)} left)` : ''}. If it isn&apos;t paid in time, we look for a rider again.
        </p>
        {messages}
        <Button type="button" variant="primary" size="sm" disabled={busy !== null || payLeft === 0} onClick={pay}>
          {busy === 'pay' ? 'Opening payment…' : `Pay ${formatNaira(f.topUpDue)}`}
        </Button>
      </section>
    );
  }
  if (f.status !== 'NEGOTIATING') return messages;

  const riderOffers = view.offers.filter((o) => !o.fromCustomer);
  const myCounters = view.offers.filter((o) => o.fromCustomer);

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="Choose a rider">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-foreground">Choose your rider</h3>
        {windowLeft != null && windowLeft > 0 && (
          <span className="text-xs text-muted-foreground">Offers close in {clock(windowLeft)}</span>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {f.mode === 'OPEN'
          ? `Riders are naming their price. You paid ${formatNaira(f.paidFare)}; agreeing more means paying the difference.`
          : `Your fare: ${formatNaira(f.customerFare)}${f.customerFare > f.paidFare ? ` (you paid ${formatNaira(f.paidFare)})` : ''}.`}
        {f.freeDelivery && ' Your free delivery covers whichever fare you agree.'}
      </p>
      {messages}

      {riderOffers.length === 0 && myCounters.length === 0 && (
        <p className="rounded-lg bg-muted/50 px-3 py-4 text-center text-sm text-muted-foreground">
          No offers yet. Riders near the supplier have been told about your order.
        </p>
      )}

      <ul className="space-y-2">
        {riderOffers.map((o) => (
          <OfferRow key={o.id} offer={o} fare={f} busy={busy} act={act} orderId={orderId} />
        ))}
        {myCounters.map((o) => (
          <li key={o.id} className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
            You offered {o.rider.name} {formatNaira(o.amount)}. Waiting for their answer.
          </li>
        ))}
      </ul>

      <div className="space-y-2 border-t border-border pt-3">
        {f.mode === 'OFFER' && (
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 accent-primary"
              checked={f.autoAccept}
              disabled={busy !== null}
              onChange={(e) => act('auto', () => fareApi.update(orderId, { autoAccept: e.target.checked }))}
            />
            <span>
              Give the job to the first rider who accepts my fare
              <span className="block text-xs text-muted-foreground">Off: you choose from the riders who answer.</span>
            </span>
          </label>
        )}
        {f.customerFare < f.maxFare && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`raise-${orderId}`} className="text-xs text-muted-foreground">
              Raise your fare (₦, up to {formatNaira(f.maxFare)})
            </label>
            <input
              id={`raise-${orderId}`}
              type="number"
              inputMode="numeric"
              min={f.customerFare + 1}
              max={f.maxFare}
              step={50}
              value={raise}
              placeholder={String(Math.min(f.maxFare, f.customerFare + 200))}
              onChange={(e) => setRaise(e.target.value)}
              className="w-28 rounded-lg border border-border bg-background px-2 py-1 font-mono text-sm"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null || !raise}
              onClick={() =>
                act('raise', () => fareApi.update(orderId, { amount: Math.round(Number(raise)) }), 'Fare raised. Nearby riders have been told.').then(() =>
                  setRaise('')
                )
              }
            >
              {busy === 'raise' ? 'Raising…' : 'Raise fare'}
            </Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Raising the fare charges nothing now: you pay any difference once a rider is agreed.</p>
      </div>
    </section>
  );
}

function OfferRow({
  offer,
  fare,
  busy,
  act,
  orderId
}: {
  offer: FareOffer;
  fare: Negotiation['fare'];
  busy: string | null;
  act: (key: string, fn: () => Promise<unknown>, done?: string) => Promise<void>;
  orderId: string;
}) {
  const left = useSecondsLeft(offer.expiresAt);
  const [countering, setCountering] = useState(false);
  const [amount, setAmount] = useState('');
  const extra = fare.freeDelivery ? 0 : Math.max(0, offer.amount - fare.paidFare);
  const r = offer.rider;
  const canCounter = offer.kind === 'RIDER_COUNTER' && offer.amount - 1 >= fare.paidFare;

  return (
    <li className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="text-sm">
          <p className="flex items-center gap-1.5 font-medium text-foreground">
            <Bike className="h-4 w-4 text-primary" aria-hidden />
            {r.name}
            {r.vehicleType && <span className="font-normal text-muted-foreground">· {r.vehicleType}</span>}
          </p>
          <p className="text-xs text-muted-foreground">
            {r.rating?.count ? (
              <span className="inline-flex items-center gap-0.5">
                <Star className="h-3 w-3 fill-current text-amber-500" aria-hidden />
                {r.rating.average} ({r.rating.count}) ·{' '}
              </span>
            ) : null}
            {r.deliveries} {r.deliveries === 1 ? 'delivery' : 'deliveries'}
            {r.distanceKm != null && ` · ${r.distanceKm} km from the supplier`}
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono text-lg font-semibold text-foreground">{formatNaira(offer.amount)}</p>
          <p className="text-xs text-muted-foreground">
            {offer.kind === 'ACCEPT_CUSTOMER_FARE' ? 'accepts your fare' : 'their price'}
            {left != null && ` · ${clock(left)}`}
          </p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={busy !== null}
          onClick={() => act(`accept-${offer.id}`, () => fareApi.accept(orderId, offer.id))}
        >
          {busy === `accept-${offer.id}` ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-label="Choosing" />
          ) : (
            `Choose ${r.name}${extra > 0 ? ` (pay ${formatNaira(extra)} more)` : ''}`
          )}
        </Button>
        {canCounter && !countering && (
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => setCountering(true)}>
            Counter
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy !== null}
          onClick={() => act(`decline-${offer.id}`, () => fareApi.decline(orderId, offer.id))}
        >
          Decline
        </Button>
      </div>
      {countering && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label htmlFor={`counter-${offer.id}`} className="text-xs text-muted-foreground">
            Your price ({formatNaira(fare.paidFare)}–{formatNaira(offer.amount - 1)})
          </label>
          <input
            id={`counter-${offer.id}`}
            type="number"
            inputMode="numeric"
            min={fare.paidFare}
            max={offer.amount - 1}
            step={50}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-28 rounded-lg border border-border bg-background px-2 py-1 font-mono text-sm"
          />
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busy !== null || !amount}
            onClick={() =>
              act(`counter-${offer.id}`, () => fareApi.counter(orderId, offer.id, Math.round(Number(amount))), `Sent to ${r.name}.`).then(() =>
                setCountering(false)
              )
            }
          >
            Send
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setCountering(false)}>
            Cancel
          </Button>
        </div>
      )}
    </li>
  );
}
