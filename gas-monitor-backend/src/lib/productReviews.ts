import { z } from 'zod';
import { prisma } from './prisma';
import { shortName, type RatingSummary } from './reviews';

/**
 * Product ratings for accessories: after delivery, the customer rates each accessory they bought
 * (1–5, optional comment), once per order and product, within the same 30 days as supplier reviews.
 * Supplier and rider ratings stay on Review (lib/reviews.ts). Hidden reviews never count.
 */

export const REVIEW_WINDOW_DAYS = 30;

export const productReviewSchema = z.object({
  ratings: z
    .array(
      z.object({
        listingId: z.string().uuid(),
        rating: z.number().int().min(1, 'Rate from 1 to 5').max(5),
        comment: z.string().trim().max(500, 'Keep the comment under 500 characters').optional()
      })
    )
    .min(1, 'Rate at least one product')
    .max(20)
});

export class ProductReviewError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'PRODUCT_REVIEW_ERROR') {
    super(message);
  }
}

/** Saves the ratings of an order's accessories. Products already rated are left as they are. */
export async function submitProductReviews(consumerId: string, orderId: string, input: z.infer<typeof productReviewSchema>, now = new Date()) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, consumerId },
    select: {
      id: true,
      status: true,
      deliveredAt: true,
      listingId: true,
      listing: { select: { kind: true } },
      items: { select: { listingId: true, kind: true } },
      productReviews: { select: { listingId: true } }
    }
  });
  if (!order) throw new ProductReviewError('Order not found', 404, 'NOT_FOUND');
  if (order.status !== 'DELIVERED') throw new ProductReviewError('You can rate products once the order has been delivered', 409, 'NOT_DELIVERED');
  if (order.deliveredAt && now.getTime() - order.deliveredAt.getTime() > REVIEW_WINDOW_DAYS * 86_400_000) {
    throw new ProductReviewError(`Products can be rated for ${REVIEW_WINDOW_DAYS} days after delivery`, 409, 'REVIEW_WINDOW_CLOSED');
  }
  // Accessories this order actually contained (cart lines, or the single listing of an older order).
  const bought = new Set(
    order.items.length
      ? order.items.filter((i) => i.kind === 'ACCESSORY' && i.listingId).map((i) => i.listingId!)
      : order.listing?.kind === 'ACCESSORY' && order.listingId
        ? [order.listingId]
        : []
  );
  const done = new Set(order.productReviews.map((r) => r.listingId));
  const fresh = input.ratings.filter((r) => bought.has(r.listingId) && !done.has(r.listingId));
  if (input.ratings.some((r) => !bought.has(r.listingId))) throw new ProductReviewError('You can only rate products from this order', 400, 'NOT_IN_ORDER');
  if (fresh.length === 0) throw new ProductReviewError('You have already rated these products', 409, 'ALREADY_REVIEWED');
  await prisma.productReview.createMany({
    data: fresh.map((r) => ({ orderId, listingId: r.listingId, consumerId, rating: r.rating, comment: r.comment || null })),
    skipDuplicates: true
  });
  cache.clear();
  return fresh.length;
}

const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { value: Map<string, RatingSummary>; at: number }>();

/** Average product rating (one decimal) and count per listing, visible reviews only. Cached 5 minutes. */
export async function productRatings(listingIds: string[]): Promise<Map<string, RatingSummary>> {
  const ids = [...new Set(listingIds)].sort();
  if (ids.length === 0) return new Map();
  const key = ids.join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const rows = await prisma.productReview.groupBy({
    by: ['listingId'],
    where: { listingId: { in: ids }, hiddenAt: null },
    _avg: { rating: true },
    _count: { _all: true }
  });
  const value = new Map<string, RatingSummary>();
  for (const r of rows) value.set(r.listingId, { average: Math.round((r._avg.rating ?? 0) * 10) / 10, count: r._count._all });
  if (cache.size > 200) cache.clear();
  cache.set(key, { value, at: Date.now() });
  return value;
}

/** Newest visible reviews of a product, first names only. */
export async function listProductReviews(listingId: string, take = 20) {
  const rows = await prisma.productReview.findMany({
    where: { listingId, hiddenAt: null },
    orderBy: { createdAt: 'desc' },
    take,
    select: { id: true, rating: true, comment: true, createdAt: true, consumer: { select: { name: true } } }
  });
  return rows.map(({ consumer, ...r }) => ({ ...r, reviewer: shortName(consumer.name) }));
}

export function clearProductRatingCache() {
  cache.clear();
}
