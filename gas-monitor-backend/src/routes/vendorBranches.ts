import { Router, type Response } from 'express';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { planLimitsFor } from '../lib/subscriptions';
import { z } from 'zod';
import { inviteSendLimiter } from '../lib/security';
import { PERMISSION_DENIED, can, ensurePresetRoles, inScope, vendorAccess } from '../lib/vendorAccess';
import { TeamError, inviteStaff, listStaff, removeFromBranch, updateStaff } from '../lib/vendorTeam';
import {
  branchPatchSchema,
  branchSchema,
  findOwnBranch,
  isSellable,
  OPEN_ORDER_STATUSES
} from '../lib/branches';

/**
 * A vendor's own branches, mounted at /api/vendor/branches. Branches can be
 * created while the vendor is still PENDING (sign-up collects them); selling
 * from them still needs approval, which listing creation enforces.
 *
 * Adding, closing, reopening and promoting branches, and every edit beyond pausing
 * orders and opening hours, are the owner's alone. Staff see the branches they work on
 * and may pause or set hours there if their role allows it (lib/vendorAccess.ts).
 */
const router = Router();

router.use(requireAuth);

const vendorOf = (userId: string) => prisma.vendorProfile.findUnique({ where: { userId } });

router.get(
  '/',
  vendorAccess(),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    const branches = await prisma.branch.findMany({
      where: { vendorId: actor.vendorId, ...(actor.branchIds === null ? {} : { id: { in: actor.branchIds } }) },
      orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }]
    });
    return res.json({ branches, maxBranches: (await planLimitsFor(actor.vendorId)).maxBranches });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const result = branchSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });

    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found' });

    const { openingHours, ...data } = result.data;
    const max = (await planLimitsFor(vendor.id)).maxBranches;

    // Count and create in one serializable transaction so two parallel requests
    // cannot both slip under the plan cap. The first branch becomes the main one.
    try {
      const branch = await prisma.$transaction(
        async (tx) => {
          const active = await tx.branch.count({ where: { vendorId: vendor.id, isActive: true } });
          if (active >= max) return null;
          const hasMain = await tx.branch.count({ where: { vendorId: vendor.id, isMain: true } });
          return tx.branch.create({
            data: {
              ...data,
              ...(openingHours ? { openingHours: openingHours as object } : {}),
              vendorId: vendor.id,
              isMain: hasMain === 0
            }
          });
        },
        { isolationLevel: 'Serializable' }
      );

      if (!branch) {
        return res.status(409).json({
          error: `Your plan allows up to ${max} branch${max === 1 ? '' : 'es'}`,
          code: 'BRANCH_LIMIT'
        });
      }
      return res.status(201).json({ branch });
    } catch (err: any) {
      // Serialization conflict or the one-main unique index: the caller can retry.
      if (err?.code === 'P2034' || err?.code === 'P2002') {
        return res.status(409).json({ error: 'Please try again', code: 'CONFLICT' });
      }
      throw err;
    }
  })
);

/** What staff may change on a branch, and the permission each needs. Anything else is the owner's. */
const STAFF_BRANCH_FIELDS: Record<string, 'branches.pause' | 'branches.hours'> = {
  acceptingOrders: 'branches.pause',
  openingHours: 'branches.hours'
};

router.patch(
  '/:id',
  vendorAccess(),
  asyncHandler(async (req, res) => {
    const result = branchPatchSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });

    const actor = req.vendorActor!;
    const existing = await findOwnBranch(actor.vendorId, req.params.id);
    if (!existing || !inScope(actor, existing.id)) return res.status(404).json({ error: 'Branch not found' });
    if (!actor.isOwner) {
      for (const [key, value] of Object.entries(result.data)) {
        if (value === undefined) continue;
        const need = STAFF_BRANCH_FIELDS[key];
        if (!need || !can(actor, need)) return res.status(403).json(PERMISSION_DENIED);
      }
    }

    const { openingHours, ...data } = result.data;
    const branch = await prisma.branch.update({
      where: { id: existing.id },
      data: {
        ...data,
        // Clearing the hours stores {} (no days = open all day), which avoids importing Prisma's DbNull here.
        ...(openingHours === null ? { openingHours: {} } : openingHours ? { openingHours: openingHours as object } : {})
      }
    });
    return res.json({ branch });
  })
);

/** Make this branch the main one. Atomic swap keeps exactly one main. */
router.post(
  '/:id/make-main',
  asyncHandler(async (req, res) => {
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found' });

    const existing = await findOwnBranch(vendor.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Branch not found' });
    if (!isSellable(existing)) {
      return res.status(400).json({ error: 'A closed or suspended branch cannot be the main branch' });
    }

    await prisma.$transaction([
      prisma.branch.updateMany({ where: { vendorId: vendor.id, isMain: true }, data: { isMain: false } }),
      prisma.branch.update({ where: { id: existing.id }, data: { isMain: true } })
    ]);
    return res.json({ branch: await prisma.branch.findUnique({ where: { id: existing.id } }) });
  })
);

/**
 * Close a branch. Never deletes (orders reference it). Refused for the main
 * branch (promote another first) and while the branch has orders in flight.
 * Its listings drop off the marketplace because closed branches are filtered
 * from public reads.
 */
/**
 * Read before closing a branch (owner only, like closing): what stops showing, who is
 * left with no open branch, and whether something stops the close now. Changes nothing.
 */
router.get(
  '/:id/close-check',
  asyncHandler(async (req, res) => {
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found' });
    const branch = await findOwnBranch(vendor.id, req.params.id);
    if (!branch) return res.status(404).json({ error: 'Branch not found' });

    const [openOrders, listings, inStock, services, staff] = await Promise.all([
      prisma.order.count({ where: { branchId: branch.id, status: { in: [...OPEN_ORDER_STATUSES] } } }),
      prisma.gasListing.count({ where: { branchId: branch.id } }),
      prisma.gasListing.count({ where: { branchId: branch.id, inStock: true } }),
      prisma.serviceListing.findMany({
        where: { vendorId: vendor.id, isActive: true, branches: { some: { branchId: branch.id } } },
        select: { branches: { select: { branchId: true, branch: { select: { isActive: true } } } } }
      }),
      prisma.vendorStaff.findMany({
        where: { vendorId: vendor.id, status: { in: ['INVITED', 'ACTIVE'] }, allBranches: false, branches: { some: { branchId: branch.id } } },
        select: { branches: { select: { branchId: true, branch: { select: { isActive: true } } } } }
      })
    ]);
    // Left with no other open branch once this one closes.
    const stranded = (rows: { branches: { branchId: string; branch: { isActive: boolean } }[] }[]) =>
      rows.filter((r) => !r.branches.some((x) => x.branchId !== branch.id && x.branch.isActive)).length;
    const servicesOnlyHere = stranded(services);
    const staffOnlyHere = stranded(staff);

    let reason: { message: string; code: string } | null = null;
    if (!branch.isActive) reason = { message: 'This branch is already closed.', code: 'ALREADY_CLOSED' };
    else if (branch.isMain) reason = { message: 'Make another branch the main branch before closing this one.', code: 'IS_MAIN' };
    else if (openOrders > 0)
      reason = { message: `This branch has ${openOrders} open order${openOrders === 1 ? '' : 's'}. Complete or cancel them first.`, code: 'OPEN_ORDERS' };

    return res.json({
      branch: { id: branch.id, name: branch.name },
      canClose: !reason,
      reason,
      openOrders,
      listings,
      inStockListings: inStock,
      servicesOnlyHere,
      servicesAlsoElsewhere: services.length - servicesOnlyHere,
      staffOnlyHere,
      staffAlsoElsewhere: staff.length - staffOnlyHere
    });
  })
);

router.post(
  '/:id/deactivate',
  asyncHandler(async (req, res) => {
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found' });

    const existing = await findOwnBranch(vendor.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Branch not found' });
    if (!existing.isActive) return res.json({ branch: existing });
    if (existing.isMain) {
      return res
        .status(409)
        .json({ error: 'Make another branch the main branch before closing this one', code: 'IS_MAIN' });
    }

    const open = await prisma.order.count({
      where: { branchId: existing.id, status: { in: [...OPEN_ORDER_STATUSES] } }
    });
    if (open > 0) {
      return res.status(409).json({
        error: `This branch has ${open} open order${open === 1 ? '' : 's'}. Complete or cancel them first`,
        code: 'OPEN_ORDERS'
      });
    }

    const branch = await prisma.branch.update({ where: { id: existing.id }, data: { isActive: false } });
    return res.json({ branch });
  })
);

router.post(
  '/:id/reactivate',
  asyncHandler(async (req, res) => {
    const vendor = await vendorOf(req.user!.sub);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found' });

    const existing = await findOwnBranch(vendor.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Branch not found' });
    if (existing.suspendedAt) {
      return res.status(403).json({
        error: 'This branch was suspended by 4FG. Contact support to have it restored',
        code: 'BRANCH_SUSPENDED'
      });
    }
    if (existing.isActive) return res.json({ branch: existing });

    const max = (await planLimitsFor(vendor.id)).maxBranches;
    const active = await prisma.branch.count({ where: { vendorId: vendor.id, isActive: true } });
    if (active >= max) {
      return res.status(409).json({ error: `Your plan allows up to ${max} active branches`, code: 'BRANCH_LIMIT' });
    }
    const branch = await prisma.branch.update({ where: { id: existing.id }, data: { isActive: true } });
    return res.json({ branch });
  })
);

// ── Branch staff (before vendor staff roles) ──────────────────────────────────
// The Branches screen of older app and web builds invites "managers" per branch. These
// now work on the team (lib/vendorTeam.ts): an invite here makes a Branch manager for
// this branch, and removing takes this branch away. New clients use /api/vendor/team.

const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email address') });

function teamFail(res: Response, err: unknown) {
  if (err instanceof TeamError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

router.get(
  '/:id/staff',
  vendorAccess({ owner: true }),
  asyncHandler(async (req, res) => {
    const vendorId = req.vendorActor!.vendorId;
    const branch = await findOwnBranch(vendorId, req.params.id);
    if (!branch) return res.status(404).json({ error: 'Branch not found' });

    const staff = await listStaff(vendorId, { branchId: branch.id });
    // `user.name` is the shape older clients read.
    return res.json({ staff: staff.map((s) => ({ ...s, user: s.name ? { name: s.name } : null })) });
  })
);

router.post(
  '/:id/staff',
  inviteSendLimiter,
  vendorAccess({ owner: true }),
  asyncHandler(async (req, res) => {
    const result = inviteSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });

    const vendorId = req.vendorActor!.vendorId;
    const branch = await findOwnBranch(vendorId, req.params.id);
    if (!branch) return res.status(404).json({ error: 'Branch not found' });

    const { email } = result.data;
    try {
      // Already on the team: give them this branch too (no new email).
      const existing = await prisma.vendorStaff.findUnique({
        where: { vendorId_email: { vendorId, email } },
        include: { branches: { select: { branchId: true } } }
      });
      if (existing?.status === 'ACTIVE') {
        const ids = existing.branches.map((b) => b.branchId);
        if (existing.allBranches || ids.includes(branch.id)) {
          return res.status(409).json({ error: 'That person already works on this branch' });
        }
        const staff = await updateStaff(vendorId, existing.id, { branchIds: [...ids, branch.id] });
        return res.status(201).json({ staff, emailSent: false, added: true });
      }

      await ensurePresetRoles(vendorId);
      const role = await prisma.vendorRole.findFirst({ where: { vendorId, presetKey: 'BRANCH_MANAGER', archivedAt: null } });
      if (!role) {
        return res.status(409).json({ error: 'Invite people from Team, where you choose their role.', code: 'USE_TEAM' });
      }
      const out = await inviteStaff(
        { vendorId, userId: req.user!.sub, email: req.user!.email ?? '' },
        { email, roleId: role.id, allBranches: false, branchIds: [branch.id] }
      );
      return res.status(201).json(out);
    } catch (err) {
      return teamFail(res, err);
    }
  })
);

/** Take this branch away from someone; with no branch left they lose access. */
router.delete(
  '/:id/staff/:staffId',
  vendorAccess({ owner: true }),
  asyncHandler(async (req, res) => {
    const vendorId = req.vendorActor!.vendorId;
    const branch = await findOwnBranch(vendorId, req.params.id);
    if (!branch) return res.status(404).json({ error: 'Branch not found' });
    try {
      await removeFromBranch(vendorId, req.params.staffId, branch.id);
      return res.json({ message: 'Access revoked' });
    } catch (err) {
      return teamFail(res, err);
    }
  })
);

export default router;
