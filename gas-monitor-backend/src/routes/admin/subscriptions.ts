import { Router, type Response } from 'express';
import { BillingModel, BusinessType, Prisma, SubscriptionInterval, SubscriptionStatus } from '@prisma/client';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { normaliseBusinessTypes } from '../../lib/billing';
import { SubscriptionError, adminCancelNow, adminExtend, planSelect } from '../../lib/subscriptions';

/**
 * Subscription billing for accessory and service businesses, mounted at
 * /api/admin/subscriptions. Reads are every admin; plan edits, free time, cancelling and
 * moving a business between billing models are OPERATIONS and audited.
 */
const router = Router();

function fail(res: Response, err: unknown) {
  if (err instanceof SubscriptionError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

// ── Plans ──────────────────────────────────────────────────────────────────────

router.get(
  '/plans',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const plans = await prisma.subscriptionPlan.findMany({
      orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }, { price: 'asc' }],
      select: { ...planSelect, createdAt: true, _count: { select: { subscriptions: true } } }
    });
    return res.json({ plans });
  })
);

const planSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(300).default(''),
  price: z.number().int('Whole naira').min(100, 'At least ₦100').max(10_000_000),
  interval: z.nativeEnum(SubscriptionInterval),
  maxListings: z.number().int().min(1).max(100_000).nullable(),
  maxBranches: z.number().int().min(1).max(200),
  featured: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000).default(0)
});

router.post(
  '/plans',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = planSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const plan = await prisma.subscriptionPlan.create({ data: parsed.data, select: planSelect });
    await writeAuditLog(req, {
      action: 'SUBSCRIPTION_PLAN_CHANGED',
      resource: 'subscriptionPlan',
      resourceId: plan.id,
      summary: `Subscription plan created: ${plan.name} (₦${plan.price.toLocaleString('en-NG')} ${plan.interval.toLowerCase()})`,
      metadata: parsed.data
    });
    return res.status(201).json({ plan });
  })
);

/**
 * Edits apply to future charges only: a business already paid for its current period keeps it.
 * Archiving (isActive false) stops new sign-ups; existing businesses keep renewing on it.
 */
router.patch(
  '/plans/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = planSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const before = await prisma.subscriptionPlan.findUnique({ where: { id: req.params.id } });
    if (!before) return res.status(404).json({ error: 'Plan not found' });
    const plan = await prisma.subscriptionPlan.update({ where: { id: before.id }, data: parsed.data, select: planSelect });
    const changed = Object.entries(parsed.data)
      .filter(([k, v]) => v !== (before as Record<string, unknown>)[k])
      .map(([k, v]) => `${k}: ${String((before as Record<string, unknown>)[k])} → ${String(v)}`);
    if (changed.length) {
      await writeAuditLog(req, {
        action: 'SUBSCRIPTION_PLAN_CHANGED',
        resource: 'subscriptionPlan',
        resourceId: plan.id,
        summary: `Subscription plan ${before.name} changed — ${changed.join('; ')}`,
        metadata: parsed.data
      });
    }
    return res.json({ plan });
  })
);

// ── Subscriptions ──────────────────────────────────────────────────────────────

const monthly = (price: number, interval: SubscriptionInterval) => (interval === 'YEARLY' ? price / 12 : price);

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const now = new Date();
    const status = typeof req.query.status === 'string' && req.query.status in SubscriptionStatus ? (req.query.status as SubscriptionStatus) : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const where: Prisma.VendorProfileWhereInput = {
      billingModel: 'SUBSCRIPTION',
      ...(status ? { subscription: { status } } : req.query.status === 'NONE' ? { subscription: null } : {}),
      ...(q ? { OR: [{ businessName: { contains: q, mode: 'insensitive' } }, { user: { email: { contains: q, mode: 'insensitive' } } }] } : {})
    };
    const [rows, live] = await Promise.all([
      prisma.vendorProfile.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          businessName: true,
          businessTypes: true,
          status: true,
          createdAt: true,
          user: { select: { email: true, isSuspended: true } },
          subscription: {
            select: {
              status: true,
              currentPeriodEnd: true,
              accessUntil: true,
              cancelAtPeriodEnd: true,
              pastDueSince: true,
              cardLast4: true,
              trialUsed: true,
              plan: { select: { id: true, name: true, price: true, interval: true } },
              pendingPlan: { select: { id: true, name: true } }
            }
          }
        }
      }),
      prisma.vendorSubscription.findMany({
        where: { status: 'ACTIVE', accessUntil: { gt: now }, vendor: { billingModel: 'SUBSCRIPTION' } },
        select: { plan: { select: { price: true, interval: true } } }
      })
    ]);
    const counts = await prisma.vendorSubscription.groupBy({ by: ['status'], where: { vendor: { billingModel: 'SUBSCRIPTION' } }, _count: true });
    const withoutAny = await prisma.vendorProfile.count({ where: { billingModel: 'SUBSCRIPTION', subscription: null } });
    const paidThisMonth = await prisma.subscriptionInvoice.aggregate({
      where: { status: 'PAID', paidAt: { gte: new Date(now.getFullYear(), now.getMonth(), 1) } },
      _sum: { amount: true }
    });
    return res.json({
      summary: {
        mrr: Math.round(live.reduce((t, s) => t + monthly(s.plan.price, s.plan.interval), 0)),
        collectedThisMonth: paidThisMonth._sum.amount ?? 0,
        byStatus: Object.fromEntries(counts.map((c) => [c.status, c._count])),
        noSubscription: withoutAny
      },
      subscriptions: rows.map((r) => ({ ...r, live: !!r.subscription && r.subscription.accessUntil > now }))
    });
  })
);

router.get(
  '/vendors/:vendorId',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const vendor = await prisma.vendorProfile.findUnique({
      where: { id: req.params.vendorId },
      select: {
        id: true,
        businessName: true,
        businessTypes: true,
        billingModel: true,
        subscription: { include: { plan: { select: planSelect }, pendingPlan: { select: planSelect } } },
        subscriptionInvoices: { orderBy: { createdAt: 'desc' }, take: 50, include: { plan: { select: { name: true } } } }
      }
    });
    if (!vendor) return res.status(404).json({ error: 'Business not found' });
    const { subscription, ...rest } = vendor;
    // The saved card's authorization never leaves the server.
    const safe = subscription ? (({ authorizationCode: _a, ...s }) => ({ ...s, hasCard: !!_a }))(subscription) : null;
    return res.json({ vendor: { ...rest, subscription: safe } });
  })
);

const reasonSchema = z.string().trim().min(3, 'Give a reason').max(300);

router.post(
  '/vendors/:vendorId/extend',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({ days: z.number().int().min(1).max(366), planId: z.string().uuid().optional(), reason: reasonSchema })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      const sub = await adminExtend(req.params.vendorId, parsed.data.days, parsed.data.planId);
      await writeAuditLog(req, {
        action: 'SUBSCRIPTION_CHANGED',
        resource: 'vendor',
        resourceId: req.params.vendorId,
        summary: `Added ${parsed.data.days} free day(s) to subscription: ${parsed.data.reason}`,
        metadata: { days: parsed.data.days, planId: sub.planId, until: sub.currentPeriodEnd.toISOString() }
      });
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/vendors/:vendorId/cancel',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = z.object({ reason: reasonSchema }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      await adminCancelNow(req.params.vendorId);
      await writeAuditLog(req, {
        action: 'SUBSCRIPTION_CHANGED',
        resource: 'vendor',
        resourceId: req.params.vendorId,
        summary: `Subscription ended by admin: ${parsed.data.reason}`
      });
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

/** What a business sells and how it is billed. Moving a business between models is audited. */
router.patch(
  '/vendors/:vendorId/billing',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({
        businessTypes: z.array(z.nativeEnum(BusinessType)).min(1).optional(),
        billingModel: z.nativeEnum(BillingModel).optional(),
        reason: reasonSchema
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const before = await prisma.vendorProfile.findUnique({
      where: { id: req.params.vendorId },
      select: { id: true, businessName: true, businessTypes: true, billingModel: true }
    });
    if (!before) return res.status(404).json({ error: 'Business not found' });
    const data = {
      ...(parsed.data.businessTypes ? { businessTypes: normaliseBusinessTypes(parsed.data.businessTypes) } : {}),
      ...(parsed.data.billingModel ? { billingModel: parsed.data.billingModel } : {})
    };
    const after = await prisma.vendorProfile.update({ where: { id: before.id }, data, select: { businessTypes: true, billingModel: true } });
    await writeAuditLog(req, {
      action: 'VENDOR_BILLING_CHANGED',
      resource: 'vendor',
      resourceId: before.id,
      summary: `${before.businessName}: sells ${before.businessTypes.join('+')} → ${after.businessTypes.join('+')}, billed by ${before.billingModel} → ${after.billingModel}. ${parsed.data.reason}`,
      metadata: { before: { businessTypes: before.businessTypes, billingModel: before.billingModel }, after }
    });
    return res.json({ vendor: after });
  })
);

export default router;
