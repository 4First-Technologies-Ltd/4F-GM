'use client';

import { useState } from 'react';
import type { DeliveryQuote } from '@/lib/api';
import { formatNaira } from '@/lib/format';

export type FareMode = 'OFFER' | 'OPEN';

export interface FareChoiceValue {
  mode: FareMode;
  /** OFFER: the fare offered to riders (whole naira); null = the minimum. */
  offer: number | null;
  /** OFFER: the first rider to accept takes the job. */
  autoAccept: boolean;
}

export const DEFAULT_FARE_CHOICE: FareChoiceValue = { mode: 'OFFER', offer: null, autoAccept: true };

/** What is paid for delivery at checkout for this choice. */
export function fareToPay(quote: DeliveryQuote, v: FareChoiceValue): number {
  if (v.mode === 'OPEN' || v.offer == null) return quote.minFare;
  return Math.min(quote.maxFare, Math.max(quote.minFare, Math.round(v.offer)));
}

/** The order fields for this choice (sent only while bidding is switched on). */
export function fareFields(quote: DeliveryQuote | null | undefined, v: FareChoiceValue, guest: boolean) {
  if (!quote?.bidding) return {};
  if (v.mode === 'OPEN') return { fareMode: 'OPEN' as const };
  return {
    fareMode: 'OFFER' as const,
    ...(v.offer != null ? { deliveryOffer: fareToPay(quote, v) } : {}),
    ...(guest ? {} : { autoAcceptRider: v.autoAccept })
  };
}

/**
 * Open bidding at checkout (shown only while it is switched on): offer a fare between the
 * trip's minimum and highest, or let riders name their price. The fare is paid now; if a
 * rider is agreed at more, the customer pays the difference then.
 */
export function FareChoice({
  quote,
  value,
  onChange,
  guest
}: {
  quote: DeliveryQuote;
  value: FareChoiceValue;
  onChange: (v: FareChoiceValue) => void;
  guest: boolean;
}) {
  const pay = fareToPay(quote, value);
  const [text, setText] = useState(String(pay));
  const chips = Array.from(new Set([quote.minFare, quote.recommendedFare])).filter((n) => n <= quote.maxFare);

  function setOffer(n: number) {
    const clamped = Math.min(quote.maxFare, Math.max(quote.minFare, Math.round(n)));
    setText(String(clamped));
    onChange({ ...value, mode: 'OFFER', offer: clamped });
  }

  return (
    <fieldset className="mt-4 space-y-3 rounded-xl border border-border p-4">
      <legend className="px-1 text-sm font-semibold text-foreground">Delivery fare</legend>

      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="radio"
          name="fare-mode"
          className="mt-1 accent-primary"
          checked={value.mode === 'OFFER'}
          onChange={() => onChange({ ...value, mode: 'OFFER' })}
        />
        <span className="text-sm">
          <span className="font-medium text-foreground">Offer your fare</span>
          <span className="block text-xs text-muted-foreground">
            Riders see your offer. A higher fare usually finds a rider faster.
          </span>
        </span>
      </label>

      {value.mode === 'OFFER' && (
        <div className="space-y-2 pl-7">
          <div className="flex flex-wrap items-center gap-2">
            {chips.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setOffer(n)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  pay === n ? 'border-primary bg-primary/10 text-primary' : 'border-border text-foreground hover:border-primary/50'
                }`}
              >
                {formatNaira(n)}
                {n === quote.minFare ? ' · minimum' : ' · recommended'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="fare-offer" className="text-xs text-muted-foreground">
              Or your own (₦)
            </label>
            <input
              id="fare-offer"
              type="number"
              inputMode="numeric"
              min={quote.minFare}
              max={quote.maxFare}
              step={50}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => setOffer(Number(text) || quote.minFare)}
              className="w-28 rounded-lg border border-border bg-background px-2 py-1 font-mono text-sm"
            />
            <span className="text-xs text-muted-foreground">
              {formatNaira(quote.minFare)}–{formatNaira(quote.maxFare)}
            </span>
          </div>
          {!guest && (
            <label className="flex cursor-pointer items-start gap-2 pt-1">
              <input
                type="checkbox"
                className="mt-0.5 accent-primary"
                checked={value.autoAccept}
                onChange={(e) => onChange({ ...value, autoAccept: e.target.checked })}
              />
              <span className="text-xs text-foreground">
                Give the job to the first rider who accepts my fare
                <span className="block text-muted-foreground">
                  Turn this off to see the riders who answer and choose one yourself.
                </span>
              </span>
            </label>
          )}
        </div>
      )}

      {!guest && (
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="radio"
            name="fare-mode"
            className="mt-1 accent-primary"
            checked={value.mode === 'OPEN'}
            onChange={() => onChange({ ...value, mode: 'OPEN' })}
          />
          <span className="text-sm">
            <span className="font-medium text-foreground">Let riders name their price</span>
            <span className="block text-xs text-muted-foreground">
              Pay the minimum ({formatNaira(quote.minFare)}) now. Riders send offers and you choose one; if it is more, you pay the
              difference then (at most {formatNaira(quote.maxFare)}).
            </span>
          </span>
        </label>
      )}

      <p className="text-xs text-muted-foreground">
        You pay {formatNaira(pay)} for delivery now. Nothing more is charged unless you agree a higher fare with a rider.
      </p>
    </fieldset>
  );
}
