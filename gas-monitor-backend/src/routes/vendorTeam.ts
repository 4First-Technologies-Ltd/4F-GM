import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { inviteSendLimiter } from '../lib/security';
import { publicImageUrl } from '../lib/storage';
import {
  ALL_PERMISSIONS,
  ensurePresetRoles,
  permissionCatalogue,
  PRESETS,
  staffMemberships,
  vendorAccess
} from '../lib/vendorAccess';
import {
  archiveRole,
  copyRole,
  createRole,
  inviteSchema,
  inviteStaff,
  listRoles,
  listStaff,
  resendInvite,
  revokeStaff,
  roleSchema,
  rolePatchSchema,
  staffPatchSchema,
  TeamError,
  teamActivity,
  updateRole,
  updateStaff
} from '../lib/vendorTeam';

function fail(res: Response, err: unknown) {
  if (err instanceof TeamError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

const parseOr400 = <T>(schema: z.ZodType<T>, body: unknown, res: Response): T | null => {
  const r = schema.safeParse(body ?? {});
  if (r.success) return r.data;
  res.status(400).json({ error: r.error.issues[0].message });
  return null;
};

/**
 * The owner's team, mounted at /api/vendor/team: roles and staff. Owner only: staff
 * never manage other staff (business decision 2026-12-13).
 */
const team = Router();
team.use(requireAuth, vendorAccess({ owner: true }));

team.get('/permissions', (_req, res) => res.json({ permissions: permissionCatalogue(), presets: PRESETS }));

team.get(
  '/roles',
  asyncHandler(async (req, res) => {
    await ensurePresetRoles(req.vendorActor!.vendorId);
    return res.json({ roles: await listRoles(req.vendorActor!.vendorId) });
  })
);

team.post(
  '/roles',
  asyncHandler(async (req, res) => {
    const input = parseOr400(roleSchema, req.body, res);
    if (!input) return;
    try {
      return res.status(201).json({ role: await createRole(req.vendorActor!.vendorId, input) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

team.post(
  '/roles/:id/copy',
  asyncHandler(async (req, res) => {
    const input = parseOr400(z.object({ name: z.string().trim().max(60).optional() }), req.body, res);
    if (!input) return;
    try {
      return res.status(201).json({ role: await copyRole(req.vendorActor!.vendorId, req.params.id, input.name) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

team.patch(
  '/roles/:id',
  asyncHandler(async (req, res) => {
    const input = parseOr400(rolePatchSchema, req.body, res);
    if (!input) return;
    try {
      return res.json({ role: await updateRole(req.vendorActor!.vendorId, req.params.id, input) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

team.delete(
  '/roles/:id',
  asyncHandler(async (req, res) => {
    try {
      await archiveRole(req.vendorActor!.vendorId, req.params.id);
      return res.json({ message: 'Role removed' });
    } catch (err) {
      return fail(res, err);
    }
  })
);

team.get(
  '/staff',
  asyncHandler(async (req, res) => {
    const includeRevoked = req.query.include === 'revoked';
    return res.json({ staff: await listStaff(req.vendorActor!.vendorId, { includeRevoked }) });
  })
);

team.post(
  '/staff',
  inviteSendLimiter,
  asyncHandler(async (req, res) => {
    const input = parseOr400(inviteSchema, req.body, res);
    if (!input) return;
    try {
      const out = await inviteStaff(
        { vendorId: req.vendorActor!.vendorId, userId: req.user!.sub, email: req.user!.email ?? '' },
        input
      );
      return res.status(201).json(out);
    } catch (err) {
      return fail(res, err);
    }
  })
);

team.post(
  '/staff/:id/resend',
  inviteSendLimiter,
  asyncHandler(async (req, res) => {
    try {
      return res.json(await resendInvite(req.vendorActor!.vendorId, req.params.id));
    } catch (err) {
      return fail(res, err);
    }
  })
);

team.patch(
  '/staff/:id',
  asyncHandler(async (req, res) => {
    const input = parseOr400(staffPatchSchema, req.body, res);
    if (!input) return;
    try {
      return res.json({ staff: await updateStaff(req.vendorActor!.vendorId, req.params.id, input) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

team.delete(
  '/staff/:id',
  asyncHandler(async (req, res) => {
    try {
      await revokeStaff(req.vendorActor!.vendorId, req.params.id);
      return res.json({ message: 'Access removed' });
    } catch (err) {
      return fail(res, err);
    }
  })
);

/** Team → Activity: who did what for the business (owner only, like the rest of Team). */
team.get(
  '/activity',
  asyncHandler(async (req, res) => {
    const before = typeof req.query.before === 'string' ? new Date(req.query.before) : undefined;
    const userId = typeof req.query.userId === 'string' && req.query.userId ? req.query.userId : undefined;
    const limit = Number(req.query.limit) || undefined;
    return res.json(
      await teamActivity(req.vendorActor!.vendorId, { before: before && !Number.isNaN(before.getTime()) ? before : undefined, userId, limit })
    );
  })
);

export default team;

/**
 * What the caller may do in the business they are working in, mounted at
 * /api/vendor/access. Clients build the dashboard from this: which menu items and
 * buttons to show. The server still checks every request on its own.
 */
export const accessRouter = Router();
accessRouter.use(requireAuth);

accessRouter.get(
  '/',
  vendorAccess(),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    const [vendor, branches, memberships] = await Promise.all([
      prisma.vendorProfile.findUnique({
        where: { id: actor.vendorId },
        select: { id: true, businessName: true, logoUrl: true, status: true, businessTypes: true, billingModel: true }
      }),
      prisma.branch.findMany({
        where: { vendorId: actor.vendorId, ...(actor.branchIds === null ? {} : { id: { in: actor.branchIds } }) },
        select: {
          id: true,
          name: true,
          isMain: true,
          address: true,
          city: true,
          state: true,
          phone: true,
          isActive: true,
          suspendedAt: true,
          acceptingOrders: true,
          openingHours: true
        },
        orderBy: [{ isMain: 'desc' }, { name: 'asc' }]
      }),
      staffMemberships(actor.userId)
    ]);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found' });
    const { logoUrl, ...business } = vendor;
    return res.json({
      business: { ...business, logoUrl: publicImageUrl(logoUrl) },
      isOwner: actor.isOwner,
      staffId: actor.staffId,
      role: actor.role,
      permissions: actor.isOwner ? ALL_PERMISSIONS : ALL_PERMISSIONS.filter((p) => actor.permissions.has(p)),
      allBranches: actor.branchIds === null,
      branches,
      // Every business this person is staff at, for a "switch business" picker.
      memberships: memberships.map((m) => ({ staffId: m.id, businessName: m.vendor.businessName, roleName: m.role.name }))
    });
  })
);

/** Work in another business this person is staff at. Grants nothing: the next request is checked as usual. */
accessRouter.post(
  '/switch',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ staffId: z.string().uuid() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose a business' });
    const rows = await staffMemberships(req.user!.sub);
    const row = rows.find((r) => r.id === parsed.data.staffId);
    if (!row) return res.status(404).json({ error: 'You are not on that team', code: 'NOT_STAFF' });
    await prisma.user.update({
      where: { id: req.user!.sub },
      data: { activeVendorStaffId: row.id, lastActiveRole: 'BRANCH_MANAGER' }
    });
    return res.json({ ok: true, businessName: row.vendor.businessName });
  })
);
