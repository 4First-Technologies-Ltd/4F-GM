'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, Star } from 'lucide-react';
import { vendorApi, type PublicReview, type RatingSummary } from '@/lib/api';

import { useAuth } from '@/lib/auth-context';
import { useVendorAccess } from '@/lib/vendor-access';
import { NoAccess } from '@/components/staff/NoAccess';

/** A vendor's customer ratings: the average and every visible review, newest first. Staff need "See reviews". */
export default function VendorReviewsPage() {
  const { user } = useAuth();
  const staff = useVendorAccess();
  if (user?.role === 'BRANCH_MANAGER') {
    if (staff.loading) return null;
    if (!staff.can('reviews.view')) return <NoAccess what="reviews" />;
  }
  return <ReviewsContent />;
}

function ReviewsContent() {
  const [data, setData] = useState<{ rating: RatingSummary; reviews: (PublicReview & { orderId: string })[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    vendorApi
      .reviews()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load your reviews.'));
  }, []);

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="mb-1 text-2xl font-bold text-foreground">Reviews</h2>
        <p className="text-sm text-muted-foreground">What customers said after their delivery. Shown on your marketplace listings.</p>
      </div>
      {error && (
        <p className="flex items-start gap-2 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4" /> {error}
        </p>
      )}
      {data && (
        <>
          <div className="rounded-2xl border border-border bg-card p-6">
            {data.rating.count === 0 ? (
              <p className="text-sm text-muted-foreground">No ratings yet. Customers can rate an order after it is delivered.</p>
            ) : (
              <p className="flex items-center gap-2 text-3xl font-bold text-foreground">
                <Star className="h-7 w-7 fill-amber-400 text-amber-400" aria-hidden />
                {data.rating.average.toFixed(1)}
                <span className="text-sm font-normal text-muted-foreground">
                  from {data.rating.count} rating{data.rating.count === 1 ? '' : 's'}
                </span>
              </p>
            )}
          </div>
          <ul className="space-y-3">
            {data.reviews.map((r) => (
              <li key={r.id} className="rounded-2xl border border-border bg-card p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-amber-500" aria-label={`${r.vendorRating} of 5`}>
                    {'★'.repeat(r.vendorRating)}
                    <span className="text-muted-foreground/40">{'★'.repeat(5 - r.vendorRating)}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {r.reviewer} · {new Date(r.createdAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })} · order{' '}
                    {r.orderId.slice(0, 8).toUpperCase()}
                  </span>
                </div>
                {r.comment && <p className="mt-2 text-sm text-foreground">{r.comment}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
