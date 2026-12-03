import { z } from 'zod';
import { prisma } from './prisma';

/**
 * Order reviews (GoBuyMe ratings, adapted). After a delivery the customer rates the
 * supplier (required) and the rider (optional), once per order, within REVIEW_WINDOW_DAYS.
 * Averages count visible reviews only: an admin can hide abusive or fake ones.
 * Public review lists show the reviewer's first name only.
 */

export const REVIEW_WINDOW_DAYS = 30;

export const reviewSchema = z.object({
  vendorRating: z.number().int().min(1, 'Rate the supplier from 1 to 5').max(5),
  riderRating: z.number().int().min(1).max(5).optional(),
  comment: z.string().trim().max(500, 'Keep the comment under 500 characters').optional()
});

export class ReviewError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code?: string
  ) {
    super(message);
  }
}

export async function submitReview(consumerId: string, orderId: string, input: z.infer<typeof reviewSchema>, now = new Date()) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, consumerId },
    select: { id: true, status: true, vendorId: true, riderId: true, deliveredAt: true, review: { select: { id: true } } }
  });
  if (!order) throw new ReviewError('Order not found', 404);
  if (order.status !== 'DELIVERED') throw new ReviewError('You can rate an order once it has been delivered', 409, 'NOT_DELIVERED');
  if (order.review) throw new ReviewError('You have already rated this order', 409, 'ALREADY_REVIEWED');
  if (order.deliveredAt && now.getTime() - order.deliveredAt.getTime() > REVIEW_WINDOW_DAYS * 86_400_000) {
    throw new ReviewError(`Orders can be rated for ${REVIEW_WINDOW_DAYS} days after delivery`, 409, 'REVIEW_WINDOW_CLOSED');
  }
  try {
    const review = await prisma.review.create({
      data: {
        orderId: order.id,
        consumerId,
        vendorId: order.vendorId,
        riderId: order.riderId,
        vendorRating: input.vendorRating,
        riderRating: order.riderId ? (input.riderRating ?? null) : null,
        comment: input.comment || null
      }
    });
    ratingCache.clear();
    return review;
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') throw new ReviewError('You have already rated this order', 409, 'ALREADY_REVIEWED');
    throw err;
  }
}

export interface RatingSummary {
  average: number;
  count: number;
}

const CACHE_MS = 5 * 60_000;
const ratingCache = new Map<string, { value: Map<string, RatingSummary>; at: number }>();

/** Average supplier rating (one decimal) and count per vendor, visible reviews only. Cached 5 minutes. */
export async function vendorRatings(vendorIds: string[]): Promise<Map<string, RatingSummary>> {
  const ids = [...new Set(vendorIds)].sort();
  if (ids.length === 0) return new Map();
  const key = ids.join(',');
  const hit = ratingCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const rows = await prisma.review.groupBy({
    by: ['vendorId'],
    where: { vendorId: { in: ids }, hiddenAt: null },
    _avg: { vendorRating: true },
    _count: { _all: true }
  });
  const value = new Map<string, RatingSummary>();
  for (const r of rows) {
    if (r.vendorId) value.set(r.vendorId, { average: Math.round((r._avg.vendorRating ?? 0) * 10) / 10, count: r._count._all });
  }
  if (ratingCache.size > 200) ratingCache.clear();
  ratingCache.set(key, { value, at: Date.now() });
  return value;
}

export async function riderRating(riderId: string): Promise<RatingSummary> {
  const agg = await prisma.review.aggregate({
    where: { riderId, hiddenAt: null, riderRating: { not: null } },
    _avg: { riderRating: true },
    _count: { riderRating: true }
  });
  return { average: Math.round((agg._avg.riderRating ?? 0) * 10) / 10, count: agg._count.riderRating };
}

/** "Ada O." style: the first name and the first letter of the last. */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || name === 'Deleted user') return 'A customer';
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

export const clearRatingCache = () => ratingCache.clear();
