'use client';

import { useState } from 'react';
import { Star, X } from 'lucide-react';
import { ordersApi, type OrderReview } from '@/lib/api';
import { Button } from '@/components/motion/button/base';

function Stars({ value, onChange, label }: { value: number; onChange?: (n: number) => void; label: string }) {
  return (
    <div className="flex gap-1" role={onChange ? 'radiogroup' : undefined} aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          disabled={!onChange}
          onClick={() => onChange?.(n)}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          aria-pressed={onChange ? n === value : undefined}
          className="disabled:cursor-default"
        >
          <Star className={`h-6 w-6 ${n <= value ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/40'}`} />
        </button>
      ))}
    </div>
  );
}

/** Small stars for a table cell. */
export function RatingStars({ value }: { value: number }) {
  return (
    <span className="text-amber-500" aria-label={`Rated ${value} of 5`}>
      {'★'.repeat(value)}
      <span className="text-muted-foreground/40">{'★'.repeat(5 - value)}</span>
    </span>
  );
}

/**
 * "Rate" for a delivered order: a dialog with the supplier (required), the rider
 * (when there was one) and an optional comment.
 */
export function RateOrderButton({
  orderId,
  hasRider,
  onRated
}: {
  orderId: string;
  hasRider: boolean;
  onRated: (r: OrderReview) => void;
}) {
  const [open, setOpen] = useState(false);
  const [vendor, setVendor] = useState(0);
  const [rider, setRider] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!vendor) return setError('Choose a rating for the supplier.');
    setBusy(true);
    setError(null);
    try {
      const review = await ordersApi.review(orderId, {
        vendorRating: vendor,
        ...(hasRider && rider ? { riderRating: rider } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {})
      });
      onRated(review);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send your rating.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="text-sm font-medium text-primary hover:text-primary/80">
        Rate
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="rate-title">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-card p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 id="rate-title" className="text-lg font-semibold text-foreground">
                Rate this order
              </h3>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="text-muted-foreground hover:text-foreground">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <p className="mb-1 text-sm text-muted-foreground">How was the supplier?</p>
              <Stars value={vendor} onChange={setVendor} label="Supplier rating" />
            </div>
            {hasRider && (
              <div>
                <p className="mb-1 text-sm text-muted-foreground">And the rider? (optional)</p>
                <Stars value={rider} onChange={setRider} label="Rider rating" />
              </div>
            )}
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Anything to add? (optional)"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">Your first name and rating may be shown on the supplier page.</p>
              <Button type="button" onClick={submit} disabled={busy}>
                {busy ? 'Sending…' : 'Send rating'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
