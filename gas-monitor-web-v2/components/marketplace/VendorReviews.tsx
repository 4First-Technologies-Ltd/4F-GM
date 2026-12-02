'use client';

import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:9000';

interface Review {
  id: string;
  vendorRating: number;
  comment: string | null;
  createdAt: string;
  reviewer: string;
}

/** What customers said about this supplier (newest first, first names only). Hidden while there are none. */
export function VendorReviews({ vendorId }: { vendorId: string }) {
  const [data, setData] = useState<{ rating: { average: number; count: number }; reviews: Review[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE_URL}/api/marketplace/vendors/${encodeURIComponent(vendorId)}/reviews`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d) setData(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [vendorId]);

  if (!data || data.rating.count === 0) return null;
  return (
    <section className="mt-12" aria-labelledby="reviews-title">
      <h2 id="reviews-title" className="mb-4 flex items-center gap-2 text-xl font-semibold text-foreground">
        <Star className="h-5 w-5 fill-amber-400 text-amber-400" aria-hidden />
        {data.rating.average.toFixed(1)} · {data.rating.count} rating{data.rating.count === 1 ? '' : 's'}
      </h2>
      <ul className="grid gap-3 md:grid-cols-2">
        {data.reviews
          .filter((r) => r.comment)
          .map((r) => (
            <li key={r.id} className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between text-sm">
                <span className="text-amber-500" aria-label={`${r.vendorRating} of 5`}>
                  {'★'.repeat(r.vendorRating)}
                  <span className="text-muted-foreground/40">{'★'.repeat(5 - r.vendorRating)}</span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {r.reviewer} · {new Date(r.createdAt).toLocaleDateString('en-NG', { month: 'short', year: 'numeric' })}
                </span>
              </div>
              <p className="mt-2 text-sm text-foreground">{r.comment}</p>
            </li>
          ))}
      </ul>
    </section>
  );
}
