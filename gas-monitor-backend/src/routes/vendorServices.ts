import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { findOwnBranch, isSellable } from '../lib/branches';
import { checkOwnImageKey } from '../lib/images';
import { deleteImage, publicImageUrl } from '../lib/storage';
import { normaliseBusinessTypes } from '../lib/billing';
import { planLimitsFor } from '../lib/subscriptions';
import {
  ServiceError,
  acceptRequest,
  completeVisit,
  declineRequest,
  providerCancel,
  serviceSchema,
  servicePatchSchema,
  splitCallout,
  startVisit
} from '../lib/services';

/**
 * A business's own services and its booking queue, mounted at /api/vendor/services. Everything is
 * scoped to the signed-in owner's vendor profile.
 */
const router = Router();
router.use(requireAuth);

const vendorOf = (userId: string) => prisma.vendorProfile.findUnique({ where: { userId } });

function fail(res: Response, err: unknown) {
  if (err instanceof ServiceError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

const withImage = <T extends { imageKey: string | null }>(s: T) => ({ ...s, imageUrl: publicImageUrl(s.imageKey) });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
    const services = await prisma.serviceListing.findMany({ where: { vendorId: vendor.id }, orderBy: { createdAt: 'desc' } });
    return res.json({ services: services.map(withImage) });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = serviceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
    if (vendor.status === 'REJECTED') return res.status(403).json({ error: 'Your application was rejected. Contact support.' });
    // Subscription plans cap listings: products and services together.
    const { maxListings } = await planLimitsFor(vendor.id);
    if (maxListings != null) {
      const [products, services] = await Promise.all([
        prisma.gasListing.count({ where: { vendorId: vendor.id } }),
        prisma.serviceListing.count({ where: { vendorId: vendor.id, isActive: true } })
      ]);
      if (products + services >= maxListings) {
        return res.status(409).json({ error: `Your plan allows up to ${maxListings} listings. Choose a bigger plan from Billing.`, code: 'LISTING_LIMIT' });
      }
    }
    const { branchId, imageKey, ...data } = parsed.data;
    if (branchId) {
      const branch = await findOwnBranch(vendor.id, branchId);
      if (!branch || !isSellable(branch)) return res.status(400).json({ error: 'Choose one of your open branches' });
    }
    if (imageKey) {
      const problem = await checkOwnImageKey('listing', vendor.id, imageKey);
      if (problem) return res.status(400).json({ error: problem });
    }
    const service = await prisma.serviceListing.create({
      data: { ...data, areas: data.areas ?? [], branchId: branchId ?? null, imageKey: imageKey ?? null, vendorId: vendor.id }
    });
    // A business offering its first service now also "sells" services. Billing is unchanged.
    if (!vendor.businessTypes.includes('SERVICES')) {
      await prisma.vendorProfile.update({ where: { id: vendor.id }, data: { businessTypes: normaliseBusinessTypes([...vendor.businessTypes, 'SERVICES']) } });
    }
    return res.status(201).json({ service: withImage(service) });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const parsed = servicePatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
    const existing = await prisma.serviceListing.findFirst({ where: { id: req.params.id, vendorId: vendor.id } });
    if (!existing) return res.status(404).json({ error: 'Service not found' });
    const { branchId, imageKey, ...data } = parsed.data;
    if (branchId) {
      const branch = await findOwnBranch(vendor.id, branchId);
      if (!branch || !isSellable(branch)) return res.status(400).json({ error: 'Choose one of your open branches' });
    }
    if (imageKey && imageKey !== existing.imageKey) {
      const problem = await checkOwnImageKey('listing', vendor.id, imageKey);
      if (problem) return res.status(400).json({ error: problem });
    }
    const service = await prisma.serviceListing.update({
      where: { id: existing.id },
      data: { ...data, ...(branchId !== undefined ? { branchId } : {}), ...(imageKey !== undefined ? { imageKey } : {}) }
    });
    if (imageKey !== undefined && existing.imageKey && existing.imageKey !== imageKey) await deleteImage(existing.imageKey);
    return res.json({ service: withImage(service) });
  })
);

// ── Bookings ───────────────────────────────────────────────────────────────────

router.get(
  '/requests',
  asyncHandler(async (req, res) => {
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
    const rows = await prisma.serviceRequest.findMany({
      // Unpaid bookings are not the provider's business yet.
      where: { vendorId: vendor.id, status: { notIn: ['PENDING_PAYMENT', 'EXPIRED'] } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        status: true,
        address: true,
        preferredTime: true,
        notes: true,
        calloutFee: true,
        commissionPercent: true,
        paidAt: true,
        acceptedAt: true,
        startedAt: true,
        completedAt: true,
        closedAt: true,
        closeReason: true,
        createdAt: true,
        service: { select: { id: true, title: true, category: true } },
        // Name always; the phone once accepted. Email stays private.
        customer: { select: { name: true, phone: true } }
      }
    });
    return res.json({
      requests: rows.map((r) => ({
        ...r,
        payout: splitCallout(r.calloutFee, r.commissionPercent),
        customer: { name: r.customer.name, phone: ['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'].includes(r.status) ? r.customer.phone : null }
      }))
    });
  })
);

const reasonSchema = z.object({ reason: z.string().trim().max(300).optional() });

for (const [path, action] of [
  ['accept', acceptRequest],
  ['start', startVisit]
] as const) {
  router.post(
    `/requests/:id/${path}`,
    asyncHandler(async (req, res) => {
      const vendor = await vendorOf(req.user!.sub);
      if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
      try {
        await action(vendor.id, req.params.id);
        return res.json({ ok: true });
      } catch (err) {
        return fail(res, err);
      }
    })
  );
}

router.post(
  '/requests/:id/decline',
  asyncHandler(async (req, res) => {
    const parsed = reasonSchema.safeParse(req.body ?? {});
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
    try {
      await declineRequest(vendor.id, req.params.id, parsed.success ? parsed.data.reason : undefined);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/requests/:id/cancel',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ reason: z.string().trim().min(3, 'Say why you are cancelling').max(300) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
    try {
      await providerCancel(vendor.id, req.params.id, parsed.data.reason);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/requests/:id/complete',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ pin: z.string().trim().regex(/^\d{4}$/, 'Enter the 4-digit PIN') }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
    try {
      await completeVisit(vendor.id, req.params.id, parsed.data.pin);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

export default router;
