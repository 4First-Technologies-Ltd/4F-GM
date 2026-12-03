'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { formatDateTime, shortId } from '@/admin/primitives/format';
import { EmptyState, ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { ConfirmDialog } from '@/admin/primitives/dialog';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Customer reviews of delivered orders (backend routes/admin/growth.ts). Hiding one
 * removes it from the supplier's page and average; it can be restored. Audited.
 */

interface Review {
  id: string;
  orderId: string;
  vendorRating: number;
  riderRating: number | null;
  comment: string | null;
  createdAt: string;
  hiddenAt: string | null;
  hiddenReason: string | null;
  hiddenByName: string | null;
  reviewer: string;
  vendor: { id: string; businessName: string } | null;
  rider: { id: string; user: { name: string } } | null;
  /** Product reviews only: the accessory rated. */
  product?: string | null;
}

/** A product review (accessories), shaped like a supplier review for the table. */
interface ProductReviewRow {
  id: string;
  orderId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  hiddenAt: string | null;
  hiddenReason: string | null;
  hiddenByName: string | null;
  reviewer: string;
  listing: { id: string; title: string | null; vendor: { id: string; businessName: string } };
}

const fromProduct = (r: ProductReviewRow): Review => ({
  id: r.id,
  orderId: r.orderId,
  vendorRating: r.rating,
  riderRating: null,
  comment: r.comment,
  createdAt: r.createdAt,
  hiddenAt: r.hiddenAt,
  hiddenReason: r.hiddenReason,
  hiddenByName: r.hiddenByName,
  reviewer: r.reviewer,
  vendor: r.listing.vendor,
  rider: null,
  product: r.listing.title
});

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'low', label: '1–2 stars' },
  { value: 'hidden', label: 'Hidden' }
];

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

export default function ReviewsPage() {
  const canRead = usePermission('growth.read');
  const canManage = usePermission('growth.manage');
  const [filter, setFilter] = useState('all');
  // Supplier ratings (Review) or product ratings of accessories (ProductReview).
  const [scope, setScope] = useState<'suppliers' | 'products'>('suppliers');
  const base = scope === 'products' ? '/growth/product-reviews' : '/growth/reviews';
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [hiding, setHiding] = useState<Review | null>(null);

  const load = useCallback(() => {
    if (!canRead) return;
    getJson<{ reviews: (Review | ProductReviewRow)[] }>(`${base}?filter=${filter}`)
      .then((r) => {
        setReviews(scope === 'products' ? (r.reviews as ProductReviewRow[]).map(fromProduct) : (r.reviews as Review[]));
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [canRead, filter, scope, base]);

  useEffect(load, [load]);

  async function restore(r: Review) {
    try {
      await sendJson('POST', `${base}/${r.id}/restore`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    }
  }

  if (!canRead) return <ForbiddenState permission="growth.read" />;

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Reviews</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Ratings customers left after delivery. Hide abusive, fake or personal ones: they leave the supplier page and the average.
      </p>
      <div className="adm-segmented" role="tablist" aria-label="Kind of review" style={{ marginTop: 'var(--space-4)' }}>
        {(
          [
            ['suppliers', 'Suppliers'],
            ['products', 'Products']
          ] as const
        ).map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={scope === v} className={scope === v ? 'is-active' : ''} onClick={() => setScope(v)}>
            {label}
          </button>
        ))}
      </div>
      <div className="adm-segmented" role="tablist" aria-label="Filter" style={{ marginTop: 'var(--space-2)' }}>
        {FILTERS.map((f) => (
          <button key={f.value} type="button" role="tab" aria-selected={filter === f.value} className={filter === f.value ? 'is-active' : ''} onClick={() => setFilter(f.value)}>
            {f.label}
          </button>
        ))}
      </div>
      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
        {error && <ErrorState error={error} onRetry={load} />}
        {!reviews && !error && <LoadingBlock />}
        {reviews && reviews.length === 0 && <EmptyState title="No reviews here" />}
        {reviews && reviews.length > 0 && (
          <div className="adm-table-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>{scope === 'products' ? 'Product' : 'Supplier'}</th>
                  <th>Rating</th>
                  <th>Comment</th>
                  <th>From</th>
                  <th>Order</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {reviews.map((r) => (
                  <tr key={r.id} style={r.hiddenAt ? { opacity: 0.6 } : undefined}>
                    <td>
                      {r.product ? <strong>{r.product}</strong> : r.vendor?.businessName ?? '—'}
                      {r.product && <span className="adm-td-sub">{r.vendor?.businessName}</span>}
                      {r.rider && <span className="adm-td-sub">Rider {r.rider.user.name}{r.riderRating ? ` · ${stars(r.riderRating)}` : ''}</span>}
                    </td>
                    <td style={{ color: '#d4a017', whiteSpace: 'nowrap' }}>{stars(r.vendorRating)}</td>
                    <td>
                      {r.comment ?? <span className="adm-muted">—</span>}
                      {r.hiddenAt && (
                        <span className="adm-td-sub">
                          Hidden {formatDateTime(r.hiddenAt)} by {r.hiddenByName}: {r.hiddenReason}
                        </span>
                      )}
                    </td>
                    <td>
                      {r.reviewer}
                      <span className="adm-td-sub">{formatDateTime(r.createdAt)}</span>
                    </td>
                    <td>{shortId(r.orderId)}</td>
                    <td>
                      {canManage &&
                        (r.hiddenAt ? (
                          <button type="button" className="adm-btn adm-btn--sm" onClick={() => restore(r)}>
                            Restore
                          </button>
                        ) : (
                          <button type="button" className="adm-btn adm-btn--sm" onClick={() => setHiding(r)}>
                            Hide
                          </button>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {hiding && (
        <ConfirmDialog
          title="Hide this review?"
          body="It disappears from the supplier page and their average. You can restore it later."
          confirmLabel="Hide review"
          reasonLabel="Why (kept in the audit log)"
          onCancel={() => setHiding(null)}
          onConfirm={async (reason) => {
            try {
              await sendJson('POST', `${base}/${hiding.id}/hide`, { reason });
              setHiding(null);
              load();
            } catch (e) {
              setError(e instanceof Error ? e : new Error(String(e)));
              setHiding(null);
            }
          }}
        />
      )}
    </div>
  );
}
