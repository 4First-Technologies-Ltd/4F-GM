'use client';

import { useEffect, useState } from 'react';
import { Tag } from 'lucide-react';
import { ordersApi, type InitializeOrderPayload, type OrderQuote } from '@/lib/api';

type Item = Omit<InitializeOrderPayload, 'deliveryAddress' | 'promoCode' | 'useFreeDelivery' | 'paymentProvider'> & {
  /** Lets the server locate the address to price delivery by distance. */
  deliveryAddress?: string;
};

/**
 * Promo code and referral free delivery at checkout (signed-in customers). Asks the
 * server for a quote whenever the item or the offers change, and hands it to the
 * page, which shows the discounted total and sends the same offers to /initialize.
 */
export function OffersBox({
  item,
  ready,
  promoCode,
  onPromoCode,
  useFree,
  onUseFree,
  onQuote
}: {
  item: Item | null;
  ready: boolean;
  promoCode: string;
  onPromoCode: (code: string) => void;
  useFree: boolean;
  onUseFree: (v: boolean) => void;
  onQuote: (q: OrderQuote | null) => void;
}) {
  const [input, setInput] = useState(promoCode);
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const key = ready && item ? JSON.stringify([item, promoCode, useFree]) : '';

  useEffect(() => {
    if (!key || !item) {
      setQuote(null);
      onQuote(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      ordersApi
        .quote({ ...item, ...(promoCode ? { promoCode } : {}), ...(useFree ? { useFreeDelivery: true } : {}) })
        .then((q) => {
          if (cancelled) return;
          setQuote(q);
          onQuote(q);
        })
        .catch(() => {
          if (cancelled) return;
          setQuote(null);
          onQuote(null);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // `key` captures item, promoCode and useFree.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="space-y-3 border-b border-border py-4">
      <div className="flex gap-2">
        <label htmlFor="promo" className="sr-only">
          Promo code
        </label>
        <input
          id="promo"
          value={input}
          onChange={(e) => setInput(e.target.value.toUpperCase())}
          placeholder="Promo code"
          maxLength={20}
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm uppercase tracking-wider"
        />
        {promoCode ? (
          <button
            type="button"
            className="rounded-lg border border-border px-3 text-sm font-medium text-foreground hover:bg-muted"
            onClick={() => {
              onPromoCode('');
              setInput('');
            }}
          >
            Remove
          </button>
        ) : (
          <button
            type="button"
            disabled={!input.trim()}
            className="rounded-lg border border-primary px-3 text-sm font-medium text-primary hover:bg-primary/5 disabled:opacity-50"
            onClick={() => onPromoCode(input.trim())}
          >
            Apply
          </button>
        )}
      </div>
      {promoCode && quote?.promoError && (
        <p className="text-sm text-destructive" role="alert">
          {quote.promoError}
        </p>
      )}
      {promoCode && quote && !quote.promoError && quote.promoDiscount > 0 && (
        <p className="flex items-center gap-1 text-sm text-primary">
          <Tag className="h-4 w-4" aria-hidden /> {promoCode} applied
        </p>
      )}
      {(quote?.freeDeliveryCredits ?? 0) > 0 && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={useFree} onChange={(e) => onUseFree(e.target.checked)} />
          Use a free delivery ({quote?.freeDeliveryCredits} left from invites)
        </label>
      )}
    </div>
  );
}
