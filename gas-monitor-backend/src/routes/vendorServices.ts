import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { isSellable } from '../lib/branches';
import { checkOwnImageKey } from '../lib/images';
import { deleteImage, publicImageUrl } from '../lib/storage';
import { normaliseBusinessTypes } from '../lib/billing';
import { planLimitsFor } from '../lib/subscriptions';
import { HIDDEN_CUSTOMER, inScope, vendorAccess, type VendorActor } from '../lib/vendorAccess';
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
 * scoped to the business the caller works for (lib/vendorAccess.ts): the owner sees all of it.
 *
 * A service is offered from one or several branches (ServiceListingBranch; none = the whole
 * business). Staff see the services offered from any of their branches, and may edit one only
 * when every branch it covers is theirs (an edit reaches all of them); a whole-business service
 * is for "every branch" staff. Each booking has the branch that serves it, which decides the
 * staff who see and handle it. Staff never see the customer's name; they see the visit address,
 * and the phone once the booking is accepted, as the owner does.
 */
const router = Router();
router.use(requireAuth);

const vendorById = (id: string) => prisma.vendorProfile.findUnique({ where: { id } });

/** Services this actor sees: offered from at least one of their branches. */
const serviceScope = (a: VendorActor) =>
  a.branchIds === null ? { vendorId: a.vendorId } : { vendorId: a.vendorId, branches: { some: { branchId: { in: a.branchIds } } } };

/** May this actor change the service? Only when every branch it covers is theirs. */
const canEditService = (a: VendorActor, branchIds: string[]) =>
  a.branchIds === null || (branchIds.length > 0 && branchIds.every((id) => inScope(a, id)));

/** The booking, only if the branch serving it is one this actor works on. */
async function requestInScope(a: VendorActor, id: string): Promise<boolean> {
  const r = await prisma.serviceRequest.findFirst({ where: { id, vendorId: a.vendorId }, select: { branchId: true } });
  return !!r && inScope(a, r.branchId);
}

/**
 * The branches asked for, checked: the business's own, open, and the caller's. `branchIds` wins;
 * older clients send one `branchId` (null = whole business). Undefined = not being changed.
 */
async function branchesAsked(a: VendorActor, vendorId: string, body: { branchIds?: string[]; branchId?: string | null }): Promise<string[] | undefined | { error: string }> {
  const ids = body.branchIds !== undefined ? [...new Set(body.branchIds)] : body.branchId !== undefined ? (body.branchId ? [body.branchId] : []) : undefined;
  if (ids === undefined) return undefined;
  if (!canEditService(a, ids)) return { error: 'Choose one or more of your branches' };
  if (ids.length) {
    const found = await prisma.branch.findMany({ where: { vendorId, id: { in: ids } } });
    if (found.length !== ids.length || !found.every(isSellable)) return { error: 'Choose your open branches' };
  }
  return ids;
}

const withBranches = { branches: { select: { branchId: true } } } as const;
/** The service as the dashboard reads it: `branchIds` (empty = whole business) next to the legacy `branchId`. */
const view = <T extends { imageKey: string | null; branches: { branchId: string }[] }>({ branches, ...s }: T) => ({
  ...s,
  branchIds: branches.map((b) => b.branchId),
  imageUrl: publicImageUrl(s.imageKey)
});

function fail(res: Response, err: unknown) {
  if (err instanceof ServiceError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}


router.get(
  '/',
  vendorAccess({ any: ['services.edit', 'services.view'] }),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    const services = await prisma.serviceListing.findMany({ where: serviceScope(actor), include: withBranches, orderBy: { createdAt: 'desc' } });
    return res.json({
      services: services.map((sv) => ({ ...view(sv), canEdit: canEditService(actor, sv.branches.map((b) => b.branchId)) }))
    });
  })
);

router.post(
  '/',
  vendorAccess({ any: ['services.edit'] }),
  asyncHandler(async (req, res) => {
    const parsed = serviceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const actor = req.vendorActor!;
    // Staff add services only to their own branches (none = the whole business, "every branch" staff only).
    const asked = await branchesAsked(actor, actor.vendorId, parsed.data);
    if (asked && 'error' in asked) return res.status(400).json({ error: asked.error });
    const branchIds = asked ?? [];
    const vendor = await vendorById(actor.vendorId);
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
    const { branchId: _one, branchIds: _many, imageKey, ...data } = parsed.data;
    if (imageKey) {
      const problem = await checkOwnImageKey('listing', vendor.id, imageKey);
      if (problem) return res.status(400).json({ error: problem });
    }
    const service = await prisma.serviceListing.create({
      data: {
        ...data,
        areas: data.areas ?? [],
        // Legacy single branch: the first (older readers), null for the whole business.
        branchId: branchIds[0] ?? null,
        imageKey: imageKey ?? null,
        vendorId: vendor.id,
        branches: { create: branchIds.map((branchId) => ({ branchId })) }
      },
      include: withBranches
    });
    // A business offering its first service now also "sells" services. Billing is unchanged.
    if (!vendor.businessTypes.includes('SERVICES')) {
      await prisma.vendorProfile.update({ where: { id: vendor.id }, data: { businessTypes: normaliseBusinessTypes([...vendor.businessTypes, 'SERVICES']) } });
    }
    return res.status(201).json({ service: view(service) });
  })
);

router.patch(
  '/:id',
  vendorAccess({ any: ['services.edit'] }),
  asyncHandler(async (req, res) => {
    const parsed = servicePatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const actor = req.vendorActor!;
    const vendor = await vendorById(actor.vendorId);
    if (!vendor) return res.status(404).json({ error: 'Business profile not found' });
    const existing = await prisma.serviceListing.findFirst({ where: { id: req.params.id, vendorId: vendor.id }, include: withBranches });
    const current = existing?.branches.map((b) => b.branchId) ?? [];
    // Seen from any of their branches, but changed only when every branch it covers is theirs.
    if (!existing || (actor.branchIds !== null && !current.some((id) => inScope(actor, id)))) {
      return res.status(404).json({ error: 'Service not found' });
    }
    if (!canEditService(actor, current)) {
      return res.status(403).json({ error: 'This service is also offered from branches you do not work on. Ask the owner.', code: 'PERMISSION_DENIED' });
    }
    const asked = await branchesAsked(actor, vendor.id, parsed.data);
    if (asked && 'error' in asked) return res.status(400).json({ error: asked.error });
    const { branchId: _one, branchIds: _many, imageKey, ...data } = parsed.data;
    if (imageKey && imageKey !== existing.imageKey) {
      const problem = await checkOwnImageKey('listing', vendor.id, imageKey);
      if (problem) return res.status(400).json({ error: problem });
    }
    const service = await prisma.$transaction(async (tx) => {
      if (asked) {
        await tx.serviceListingBranch.deleteMany({ where: { serviceId: existing.id } });
        if (asked.length) await tx.serviceListingBranch.createMany({ data: asked.map((branchId) => ({ serviceId: existing.id, branchId })) });
      }
      return tx.serviceListing.update({
        where: { id: existing.id },
        data: { ...data, ...(asked ? { branchId: asked[0] ?? null } : {}), ...(imageKey !== undefined ? { imageKey } : {}) },
        include: withBranches
      });
    });
    if (imageKey !== undefined && existing.imageKey && existing.imageKey !== imageKey) await deleteImage(existing.imageKey);
    return res.json({ service: view(service) });
  })
);

// ── Bookings ───────────────────────────────────────────────────────────────────

router.get(
  '/requests',
  vendorAccess({ any: ['services.view'] }),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    const rows = await prisma.serviceRequest.findMany({
      // Unpaid bookings are not the provider's business yet.
      where: {
        vendorId: actor.vendorId,
        status: { notIn: ['PENDING_PAYMENT', 'EXPIRED'] },
        // The branch serving the booking decides which staff handle it.
        ...(actor.branchIds === null ? {} : { branchId: { in: actor.branchIds } })
      },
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
        branch: { select: { id: true, name: true } },
        service: { select: { id: true, title: true, category: true } },
        // Name always; the phone once accepted. Email stays private.
        customer: { select: { name: true, phone: true } }
      }
    });
    return res.json({
      requests: rows.map((r) => ({
        ...r,
        payout: splitCallout(r.calloutFee, r.commissionPercent),
        customer: {
          // Staff never see the customer's name (business decision 2026-12-13).
          name: actor.isOwner ? r.customer.name : HIDDEN_CUSTOMER.name,
          phone: ['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'].includes(r.status) ? r.customer.phone : null
        },
        ...(actor.isOwner ? {} : { customerHidden: true })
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
    vendorAccess({ any: ['services.handle'] }),
    asyncHandler(async (req, res) => {
      const actor = req.vendorActor!;
      if (!(await requestInScope(actor, req.params.id))) return res.status(404).json({ error: 'Booking not found' });
      try {
        await action(actor.vendorId, req.params.id);
        return res.json({ ok: true });
      } catch (err) {
        return fail(res, err);
      }
    })
  );
}

router.post(
  '/requests/:id/decline',
  vendorAccess({ any: ['services.handle'] }),
  asyncHandler(async (req, res) => {
    const parsed = reasonSchema.safeParse(req.body ?? {});
    const actor = req.vendorActor!;
    if (!(await requestInScope(actor, req.params.id))) return res.status(404).json({ error: 'Booking not found' });
    try {
      await declineRequest(actor.vendorId, req.params.id, parsed.success ? parsed.data.reason : undefined);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/requests/:id/cancel',
  vendorAccess({ any: ['services.handle'] }),
  asyncHandler(async (req, res) => {
    const parsed = z.object({ reason: z.string().trim().min(3, 'Say why you are cancelling').max(300) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const actor = req.vendorActor!;
    if (!(await requestInScope(actor, req.params.id))) return res.status(404).json({ error: 'Booking not found' });
    try {
      await providerCancel(actor.vendorId, req.params.id, parsed.data.reason);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/requests/:id/complete',
  vendorAccess({ any: ['services.handle'] }),
  asyncHandler(async (req, res) => {
    const parsed = z.object({ pin: z.string().trim().regex(/^\d{4}$/, 'Enter the 4-digit PIN') }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const actor = req.vendorActor!;
    if (!(await requestInScope(actor, req.params.id))) return res.status(404).json({ error: 'Booking not found' });
    try {
      await completeVisit(actor.vendorId, req.params.id, parsed.data.pin);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

export default router;
