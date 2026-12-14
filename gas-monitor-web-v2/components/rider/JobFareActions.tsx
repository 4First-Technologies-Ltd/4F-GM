'use client';

import { useState } from 'react';
import { riderApi, type RiderJob } from '@/lib/api';
import { formatNaira } from '@/lib/format';
import { Button } from '@/components/motion/button/base';
import { clock, useSecondsLeft } from '@/lib/countdown';

/** Same rounding as the server's riderPayFor (lib/dispatch.ts). */
export const riderShare = (fare: number, percent: number) => Math.round(((fare * percent) / 100) * 100) / 100;


/**
 * Open bidding on one pool job: accept the customer's fare, ask for more, or
 * answer the customer's counter. `onTaken` runs when the job became the rider's.
 */
export function JobFareActions({
  job,
  disabled,
  onChanged,
  onTaken,
  onError
}: {
  job: RiderJob;
  disabled: boolean;
  onChanged: () => void | Promise<void>;
  onTaken: () => void | Promise<void>;
  onError: (message: string | null) => void;
}) {
  const fare = job.fare ?? 0;
  const pct = job.riderSharePercent ?? 0;
  const max = job.maxFare ?? fare;
  const mine = job.myOffer ?? null;
  const offerLeft = useSecondsLeft(mine?.expiresAt);
  const windowLeft = useSecondsLeft(job.negotiationEndsAt);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState('');

  const canCounter = (job.countersLeft ?? 0) > 0 && max > fare;
  const suggested = Math.min(max, fare + Math.max(100, Math.round(fare * 0.1 / 50) * 50));

  async function run(key: string, fn: () => Promise<{ locked?: unknown | null } | void>) {
    setBusy(key);
    onError(null);
    try {
      const out = await fn();
      if (out && out.locked) await onTaken();
      else await onChanged();
      setAsking(false);
      setAmount('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
      await onChanged();
    } finally {
      setBusy(null);
    }
  }

  function sendCounter() {
    const value = Math.round(Number(amount));
    if (!Number.isFinite(value) || value <= fare) return onError(`Ask for more than ${formatNaira(fare)}, or accept the fare.`);
    if (value > max) return onError(`The most this trip can cost is ${formatNaira(max)}.`);
    run('counter', () => riderApi.makeOffer(job.id, value));
  }

  const block = disabled || busy !== null;

  // The customer answered with their own figure.
  if (mine?.fromCustomer) {
    return (
      <div className="mt-3 space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3">
        <p className="text-sm text-foreground">
          The customer offers <strong className="font-mono">{formatNaira(mine.amount)}</strong>
          <span className="text-muted-foreground"> · you earn {formatNaira(riderShare(mine.amount, pct))}</span>
        </p>
        {offerLeft != null && <p className="text-xs text-muted-foreground">Answer within {clock(offerLeft)}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="primary" size="sm" disabled={block} onClick={() => run('accept', () => riderApi.respondToOffer(mine.id, 'accept'))}>
            {busy === 'accept' ? 'Accepting…' : `Accept ${formatNaira(mine.amount)}`}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={block} onClick={() => run('decline', () => riderApi.respondToOffer(mine.id, 'decline'))}>
            {busy === 'decline' ? 'Declining…' : 'Decline'}
          </Button>
        </div>
      </div>
    );
  }

  // The rider's own offer is with the customer.
  if (mine) {
    const accepting = mine.kind === 'ACCEPT_CUSTOMER_FARE';
    return (
      <div className="mt-3 space-y-2 rounded-xl border border-border bg-muted/40 p-3">
        <p className="text-sm text-foreground">
          {accepting ? 'You accepted ' : 'You asked for '}
          <strong className="font-mono">{formatNaira(mine.amount)}</strong>. Waiting for the customer to choose
          {offerLeft != null && <span className="text-muted-foreground"> ({clock(offerLeft)} left)</span>}.
        </p>
        <Button type="button" variant="outline" size="sm" disabled={block} onClick={() => run('withdraw', () => riderApi.withdrawOffer(mine.id))}>
          {busy === 'withdraw' ? 'Withdrawing…' : 'Withdraw offer'}
        </Button>
      </div>
    );
  }

  const takesIt = job.takeMode === 'AUTO_LOCK';
  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs text-muted-foreground">
        {takesIt ? 'First rider to accept the fare gets the job.' : 'The customer chooses their rider.'}
        {windowLeft != null && windowLeft > 0 && ` Offers close in ${clock(windowLeft)}.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="primary" size="sm" disabled={block} onClick={() => run('fare', () => riderApi.makeOffer(job.id))}>
          {busy === 'fare' ? 'Sending…' : takesIt ? `Take job for ${formatNaira(fare)}` : `Accept ${formatNaira(fare)}`}
        </Button>
        {canCounter && !asking && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={block}
            onClick={() => {
              setAsking(true);
              setAmount(String(suggested));
            }}
          >
            Ask for more
          </Button>
        )}
      </div>
      {asking && (
        <div className="space-y-2 rounded-xl border border-border p-3">
          <label htmlFor={`counter-${job.id}`} className="block text-xs font-medium text-muted-foreground">
            Your fare (up to {formatNaira(max)}) · {job.countersLeft} {job.countersLeft === 1 ? 'offer' : 'offers'} left
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id={`counter-${job.id}`}
              type="number"
              inputMode="numeric"
              min={fare + 1}
              max={max}
              step={50}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-32 rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm"
            />
            <Button type="button" variant="primary" size="sm" disabled={block || !amount} onClick={sendCounter}>
              {busy === 'counter' ? 'Sending…' : 'Send offer'}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
          {Number(amount) > 0 && pct > 0 && (
            <p className="text-xs text-muted-foreground">You would earn {formatNaira(riderShare(Math.round(Number(amount)), pct))}.</p>
          )}
        </div>
      )}
    </div>
  );
}
