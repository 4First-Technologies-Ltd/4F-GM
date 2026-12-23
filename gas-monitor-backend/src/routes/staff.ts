import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import {
  RIDERS_CHOOSE_JOBS,
  acceptOrder,
  cancelPaidOrder,
  hidePin,
  legacyStatusSchema,
  rejectSchema,
  sendDispatchResult
} from '../lib/dispatch';
import {
  PERMISSION_DENIED,
  can,
  hideCustomer,
  inScope,
  requestedBranches,
  resolveVendorActor,
  type VendorActor,
  type VendorPermission
} from '../lib/vendorAccess';

/**
 * The branch-manager API at /api/staff, kept for app builds from before vendor staff
 * roles. Every request now goes through the same rules as /api/vendor: the caller's
 * role decides what they may do and their branches limit where. New clients use
 * /api/vendor/* with /api/vendor/access instead.
 */
const router = Router();

const STAFF_ONLY = { error: 'Branch manager access required' };

async function requireStaff(req: Request, res: Response, next: NextFunction) {
  const actor = await resolveVendorActor(req.user!.sub);
  if (actor && !actor.isOwner) {
    req.vendorActor = actor;
    return next();
  }
  // Someone who signed up through an invite but was since removed still gets empty
  // lists rather than an error screen, as before.
  const user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { role: true, isSuspended: true } });
  if (user && !user.isSuspended && user.role === 'BRANCH_MANAGER') {
    req.vendorActor = undefined;
    return next();
  }
  return res.status(403).json(STAFF_ONLY);
}

router.use(requireAuth, (req, res, next) => {
  requireStaff(req, res, next).catch(next);
});

/**
 * The caller as staff, or answer for them: someone removed from every team gets `empty`
 * on reads (404 on writes), and a missing permission is 403.
 */
function actorFor(req: Request, res: Response, need: VendorPermission[], empty?: () => unknown): VendorActor | null {
  const actor = req.vendorActor;
  if (!actor) {
    if (empty) res.json(empty());
    else res.status(404).json({ error: 'Not found' });
    return null;
  }
  if (!need.some((p) => can(actor, p))) {
    res.status(403).json(PERMISSION_DENIED);
    return null;
  }
  return actor;
}

const branchScope = (a: VendorActor) =>
  a.branchIds === null ? { vendorId: a.vendorId } : { vendorId: a.vendorId, branchId: { in: a.branchIds } };

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor;
    if (!actor) return res.json({ branches: [] });
    const branches = await prisma.branch.findMany({
      where: { vendorId: actor.vendorId, ...(actor.branchIds === null ? {} : { id: { in: actor.branchIds } }) },
      select: {
        id: true,
        name: true,
        address: true,
        city: true,
        state: true,
        phone: true,
        isActive: true,
        suspendedAt: true,
        acceptingOrders: true,
        openingHours: true,
        vendor: { select: { businessName: true } }
      },
      orderBy: { name: 'asc' }
    });
    return res.json({ branches });
  })
);

router.get(
  '/orders',
  asyncHandler(async (req, res) => {
    const actor = actorFor(req, res, ['orders.view'], () => ({ orders: [] }));
    if (!actor) return;
    const scope = requestedBranches(actor, req.query.branchId);
    if (!scope) return res.status(404).json({ error: 'Branch not found' });

    const orders = await prisma.order.findMany({
      where: { vendorId: actor.vendorId, ...scope },
      include: {
        listing: { select: { id: true, gasType: true, customName: true } },
        rider: { select: { id: true, phone: true, user: { select: { name: true } } } },
        branch: { select: { id: true, name: true } },
        items: { select: { id: true, listingId: true, kind: true, label: true, quantity: true, unitPrice: true, lineTotal: true, swap: true }, orderBy: { createdAt: 'asc' } }
      },
      orderBy: { createdAt: 'desc' },
      take: 200
    });
    // Staff never see the customer's name, phone or email; the delivery address stays.
    return res.json({ orders: orders.map((o) => hideCustomer(actor, hidePin(o))) });
  })
);

// Accept puts a paid order into the rider job pool. Managers no longer pick riders.
router.post(
  '/orders/:id/accept',
  asyncHandler(async (req, res) => {
    const actor = actorFor(req, res, ['orders.respond']);
    if (!actor) return;
    return sendDispatchResult(res, await acceptOrder(req.params.id, branchScope(actor)));
  })
);

// Reject cancels a paid order before pickup and opens a refund ticket for the admins.
router.post(
  '/orders/:id/reject',
  asyncHandler(async (req, res) => {
    const result = rejectSchema.safeParse(req.body ?? {});
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
    const actor = actorFor(req, res, ['orders.respond']);
    if (!actor) return;
    return sendDispatchResult(
      res,
      await cancelPaidOrder(req.params.id, branchScope(actor), { by: 'vendor staff', reason: result.data.reason })
    );
  })
);

// Old builds move orders with `{ status }`: only CANCELLED (as a reject) is still honoured.
router.patch(
  '/orders/:id',
  asyncHandler(async (req, res) => {
    const result = legacyStatusSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
    const actor = actorFor(req, res, ['orders.respond']);
    if (!actor) return;
    if (result.data.status === 'CANCELLED') {
      return sendDispatchResult(res, await cancelPaidOrder(req.params.id, branchScope(actor), { by: 'vendor staff' }));
    }
    return res.status(409).json(RIDERS_CHOOSE_JOBS);
  })
);

// Removed: riders now claim accepted orders from the job pool.
router.patch('/orders/:id/rider', (_req, res) => res.status(410).json(RIDERS_CHOOSE_JOBS));
router.get('/riders', (_req, res) => res.status(410).json(RIDERS_CHOOSE_JOBS));

router.get(
  '/listings',
  asyncHandler(async (req, res) => {
    const actor = actorFor(req, res, ['stock.update', 'products.edit', 'prices.edit'], () => ({ listings: [] }));
    if (!actor) return;
    const scope = requestedBranches(actor, req.query.branchId);
    if (!scope) return res.status(404).json({ error: 'Branch not found' });

    const listings = await prisma.gasListing.findMany({
      where: { vendorId: actor.vendorId, ...scope },
      orderBy: { createdAt: 'desc' }
    });
    return res.json({ listings });
  })
);

// Stock only, as old builds use it. Everything else goes through /api/vendor/listings.
const stockSchema = z.object({ inStock: z.boolean() });

router.patch(
  '/listings/:id',
  asyncHandler(async (req, res) => {
    const result = stockSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
    const actor = actorFor(req, res, ['stock.update']);
    if (!actor) return;

    const listing = await prisma.gasListing.findFirst({ where: { id: req.params.id, vendorId: actor.vendorId } });
    if (!listing || !inScope(actor, listing.branchId)) return res.status(404).json({ error: 'Listing not found' });

    const updated = await prisma.gasListing.update({
      where: { id: listing.id },
      data: { inStock: result.data.inStock }
    });
    return res.json({ listing: updated });
  })
);

// The "pause orders" switch for a branch this person works on.
const pauseSchema = z.object({ acceptingOrders: z.boolean() });

router.patch(
  '/branches/:id/accepting',
  asyncHandler(async (req, res) => {
    const result = pauseSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
    const actor = actorFor(req, res, ['branches.pause']);
    if (!actor) return;
    const branch = await prisma.branch.findFirst({ where: { id: req.params.id, vendorId: actor.vendorId } });
    if (!branch || !inScope(actor, branch.id)) return res.status(404).json({ error: 'Branch not found' });
    const updated = await prisma.branch.update({
      where: { id: branch.id },
      data: { acceptingOrders: result.data.acceptingOrders },
      select: { id: true, acceptingOrders: true }
    });
    return res.json({ branch: updated });
  })
);

export default router;
