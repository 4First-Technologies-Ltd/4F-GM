import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { normaliseCode } from '../../lib/promos';
import { clearRatingCache, shortName } from '../../lib/reviews';
import { clearProductRatingCache } from '../../lib/productReviews';

/**
 * Growth tools in the admin panel (GoBuyMe's promotion/offer/referral admin, adapted):
 * promo codes, review moderation and the referral ledger.
 *  - Reads: every admin (`requireAdmin`).
 *  - Promo create/edit/switch off, hiding and restoring reviews: OPERATIONS, audited.
 * Promo codes are never deleted once used (orders point at their uses); switch them off.
 */
const router = Router();

// ── Promo codes ──────────────────────────────────────────────────────────────

const promoBase = z.object({
  code: z.string().trim().min(3, 'Codes are at least 3 characters').max(20),
  description: z.string().trim().max(200).default(''),
  kind: z.enum(['PERCENT', 'FIXED']),
  value: z.number().positive('Enter the discount'),
  maxDiscount: z.number().positive().nullable().optional(),
  minOrderAmount: z.number().min(0).default(0),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  maxRedemptions: z.number().int().positive().nullable().optional(),
  perUserLimit: z.number().int().min(1).max(100).default(1),
  firstOrderOnly: z.boolean().default(false),
  isActive: z.boolean().default(true)
});

const checkPromo = (v: { kind?: string; value?: number; startsAt?: Date | null; endsAt?: Date | null }, ctx: z.RefinementCtx) => {
  if (v.kind === 'PERCENT' && v.value != null && v.value > 100) ctx.addIssue({ code: 'custom', message: 'A percentage cannot be over 100' });
  if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) ctx.addIssue({ code: 'custom', message: 'The end must be after the start' });
};

router.get(
  '/promos',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const promos = await prisma.promoCode.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
    const uses = await prisma.promoRedemption.groupBy({
      by: ['promoId'],
      where: { order: { status: { not: 'CANCELLED' } } },
      _count: { _all: true },
      _sum: { discount: true }
    });
    const byId = new Map(uses.map((u) => [u.promoId, u]));
    return res.json({
      promos: promos.map((p) => ({ ...p, uses: byId.get(p.id)?._count._all ?? 0, discountGiven: byId.get(p.id)?._sum.discount ?? 0 }))
    });
  })
);

router.post(
  '/promos',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = promoBase.superRefine(checkPromo).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const code = normaliseCode(parsed.data.code);
    if (code.length < 3) return res.status(400).json({ error: 'Use letters and numbers only' });
    try {
      const promo = await prisma.promoCode.create({
        data: { ...parsed.data, code, createdById: req.admin!.adminId, createdByName: req.admin!.name }
      });
      await writeAuditLog(req, { action: 'PROMO_CHANGED', resource: 'promo', resourceId: promo.id, summary: `Created promo code ${code}`, metadata: { ...parsed.data, code } as object });
      return res.status(201).json({ promo });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') return res.status(409).json({ error: 'That code already exists', code: 'CODE_TAKEN' });
      throw err;
    }
  })
);

router.patch(
  '/promos/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    // The code itself never changes: customers may already have it.
    const parsed = promoBase.omit({ code: true }).partial().superRefine(checkPromo).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const existing = await prisma.promoCode.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'Promo code not found' });
    const promo = await prisma.promoCode.update({ where: { id: existing.id }, data: parsed.data });
    await writeAuditLog(req, {
      action: 'PROMO_CHANGED',
      resource: 'promo',
      resourceId: promo.id,
      summary: `Updated promo code ${promo.code}${parsed.data.isActive === false ? ' (switched off)' : ''}`,
      metadata: parsed.data as object
    });
    return res.json({ promo });
  })
);

// ── Reviews ──────────────────────────────────────────────────────────────────

router.get(
  '/reviews',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const filter = String(req.query.filter ?? 'all');
    const reviews = await prisma.review.findMany({
      where: filter === 'hidden' ? { hiddenAt: { not: null } } : filter === 'low' ? { vendorRating: { lte: 2 } } : {},
      select: {
        id: true,
        orderId: true,
        vendorRating: true,
        riderRating: true,
        comment: true,
        createdAt: true,
        hiddenAt: true,
        hiddenReason: true,
        hiddenByName: true,
        consumer: { select: { id: true, name: true } },
        vendor: { select: { id: true, businessName: true } },
        rider: { select: { id: true, user: { select: { name: true } } } }
      },
      orderBy: { createdAt: 'desc' },
      take: 300
    });
    return res.json({ reviews: reviews.map((r) => ({ ...r, reviewer: shortName(r.consumer.name) })) });
  })
);

const hideSchema = z.object({ reason: z.string().trim().min(3, 'Say why it is hidden').max(300) });

router.post(
  '/reviews/:id/hide',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = hideSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { count } = await prisma.review.updateMany({
      where: { id: req.params.id, hiddenAt: null },
      data: { hiddenAt: new Date(), hiddenReason: parsed.data.reason, hiddenByName: req.admin!.name }
    });
    if (count === 0) return res.status(404).json({ error: 'Review not found or already hidden' });
    clearRatingCache();
    await writeAuditLog(req, { action: 'REVIEW_HIDDEN', resource: 'review', resourceId: req.params.id, summary: `Hid a review: ${parsed.data.reason}` });
    return res.json({ ok: true });
  })
);

router.post(
  '/reviews/:id/restore',
  requireOperations,
  asyncHandler(async (req, res) => {
    const { count } = await prisma.review.updateMany({
      where: { id: req.params.id, hiddenAt: { not: null } },
      data: { hiddenAt: null, hiddenReason: null, hiddenByName: null }
    });
    if (count === 0) return res.status(404).json({ error: 'Review not found or not hidden' });
    clearRatingCache();
    await writeAuditLog(req, { action: 'REVIEW_RESTORED', resource: 'review', resourceId: req.params.id, summary: 'Restored a hidden review' });
    return res.json({ ok: true });
  })
);

// ── Product reviews (accessories, lib/productReviews.ts) ─────────────────────

router.get(
  '/product-reviews',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const filter = String(req.query.filter ?? 'all');
    const reviews = await prisma.productReview.findMany({
      where: filter === 'hidden' ? { hiddenAt: { not: null } } : filter === 'low' ? { rating: { lte: 2 } } : {},
      select: {
        id: true,
        orderId: true,
        rating: true,
        comment: true,
        createdAt: true,
        hiddenAt: true,
        hiddenReason: true,
        hiddenByName: true,
        consumer: { select: { id: true, name: true } },
        listing: { select: { id: true, title: true, vendor: { select: { id: true, businessName: true } } } }
      },
      orderBy: { createdAt: 'desc' },
      take: 300
    });
    return res.json({ reviews: reviews.map((r) => ({ ...r, reviewer: shortName(r.consumer.name) })) });
  })
);

router.post(
  '/product-reviews/:id/hide',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = hideSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { count } = await prisma.productReview.updateMany({
      where: { id: req.params.id, hiddenAt: null },
      data: { hiddenAt: new Date(), hiddenReason: parsed.data.reason, hiddenByName: req.admin!.name }
    });
    if (count === 0) return res.status(404).json({ error: 'Review not found or already hidden' });
    clearProductRatingCache();
    await writeAuditLog(req, { action: 'REVIEW_HIDDEN', resource: 'productReview', resourceId: req.params.id, summary: `Hid a product review: ${parsed.data.reason}` });
    return res.json({ ok: true });
  })
);

router.post(
  '/product-reviews/:id/restore',
  requireOperations,
  asyncHandler(async (req, res) => {
    const { count } = await prisma.productReview.updateMany({
      where: { id: req.params.id, hiddenAt: { not: null } },
      data: { hiddenAt: null, hiddenReason: null, hiddenByName: null }
    });
    if (count === 0) return res.status(404).json({ error: 'Review not found or not hidden' });
    clearProductRatingCache();
    await writeAuditLog(req, { action: 'REVIEW_RESTORED', resource: 'productReview', resourceId: req.params.id, summary: 'Restored a hidden product review' });
    return res.json({ ok: true });
  })
);

// ── Referrals ────────────────────────────────────────────────────────────────

router.get(
  '/referrals',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const referrals = await prisma.referral.findMany({
      select: {
        id: true,
        status: true,
        createdAt: true,
        rewardedAt: true,
        referrer: { select: { id: true, name: true, email: true } },
        referee: { select: { id: true, name: true, email: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 500
    });
    const [total, rewarded] = await Promise.all([prisma.referral.count(), prisma.referral.count({ where: { status: 'REWARDED' } })]);
    return res.json({ referrals, total, rewarded });
  })
);

export default router;
