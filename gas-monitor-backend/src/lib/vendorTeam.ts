import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './prisma';
import { inviteExpiry, inviteLink, newInviteToken, scopeLabel } from './staff';
import { sendStaffInviteEmail } from './email';
import { normalisePermissions } from './vendorAccess';

/**
 * The owner's side of vendor staff roles: invite, change and revoke staff, and keep the
 * business's roles. Every function takes the owner's vendor id and checks each role and
 * branch id against it. There is no limit on staff (business decision 2026-12-13).
 */

export class TeamError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

// ── Roles ─────────────────────────────────────────────────────────────────────

export const roleSchema = z.object({
  name: z.string().trim().min(2, 'Give the role a name').max(60),
  description: z.string().trim().max(300).nullable().optional(),
  permissions: z.array(z.string()).min(1, 'Choose at least one thing this role can do').max(50)
});
export const rolePatchSchema = roleSchema.partial();

const ROLE_SELECT = {
  id: true,
  name: true,
  description: true,
  permissions: true,
  presetKey: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { staff: { where: { status: { not: 'REVOKED' } } } } }
} satisfies Prisma.VendorRoleSelect;

type RoleRow = Prisma.VendorRoleGetPayload<{ select: typeof ROLE_SELECT }>;

const roleView = ({ _count, permissions, ...r }: RoleRow) => ({
  ...r,
  permissions: normalisePermissions(permissions),
  staffCount: _count.staff
});

const NAME_TAKEN = () => new TeamError('You already have a role with that name', 409, 'ROLE_NAME_TAKEN');

/** Turns the live-name unique index clash into a clear answer. */
async function uniqueName<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw NAME_TAKEN();
    throw err;
  }
}

export async function listRoles(vendorId: string) {
  const rows = await prisma.vendorRole.findMany({
    where: { vendorId, archivedAt: null },
    select: ROLE_SELECT,
    orderBy: { createdAt: 'asc' }
  });
  return rows.map(roleView);
}

async function ownRole(vendorId: string, id: string) {
  const role = await prisma.vendorRole.findFirst({ where: { id, vendorId, archivedAt: null } });
  if (!role) throw new TeamError('Role not found', 404, 'NOT_FOUND');
  return role;
}

function cleanPermissions(input: string[]) {
  const permissions = normalisePermissions(input);
  if (permissions.length === 0) throw new TeamError('Choose at least one thing this role can do', 400, 'NO_PERMISSIONS');
  return permissions;
}

export async function createRole(vendorId: string, input: z.infer<typeof roleSchema>) {
  const permissions = cleanPermissions(input.permissions);
  const row = await uniqueName(() =>
    prisma.vendorRole.create({
      data: { vendorId, name: input.name, description: input.description ?? null, permissions },
      select: ROLE_SELECT
    })
  );
  return roleView(row);
}

/** A new role with the same permissions, which the owner then adjusts. */
export async function copyRole(vendorId: string, id: string, name?: string) {
  const source = await ownRole(vendorId, id);
  const row = await uniqueName(() =>
    prisma.vendorRole.create({
      data: {
        vendorId,
        name: (name?.trim() || `Copy of ${source.name}`).slice(0, 60),
        description: source.description,
        permissions: normalisePermissions(source.permissions)
      },
      select: ROLE_SELECT
    })
  );
  return roleView(row);
}

/** Changes apply to everyone holding the role on their next request. */
export async function updateRole(vendorId: string, id: string, input: z.infer<typeof rolePatchSchema>) {
  await ownRole(vendorId, id);
  const row = await uniqueName(() =>
    prisma.vendorRole.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.permissions !== undefined ? { permissions: cleanPermissions(input.permissions) } : {})
      },
      select: ROLE_SELECT
    })
  );
  return roleView(row);
}

/** Archive a role nobody holds. Revoked people keep pointing at it as history. */
export async function archiveRole(vendorId: string, id: string) {
  await ownRole(vendorId, id);
  const holders = await prisma.vendorStaff.count({ where: { roleId: id, status: { not: 'REVOKED' } } });
  if (holders > 0) {
    throw new TeamError(
      `${holders} ${holders === 1 ? 'person has' : 'people have'} this role. Give them another role first.`,
      409,
      'ROLE_IN_USE'
    );
  }
  await prisma.vendorRole.update({ where: { id }, data: { archivedAt: new Date() } });
}

// ── Staff ─────────────────────────────────────────────────────────────────────

const scopeShape = {
  allBranches: z.boolean().optional(),
  branchIds: z.array(z.string().uuid()).max(500).optional()
};

export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  roleId: z.string().uuid('Choose a role'),
  ...scopeShape
});
export const staffPatchSchema = z.object({ roleId: z.string().uuid().optional(), ...scopeShape });

const STAFF_VIEW_SELECT = {
  id: true,
  email: true,
  userId: true,
  status: true,
  allBranches: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
  user: { select: { name: true, lastActiveAt: true } },
  role: { select: { id: true, name: true } },
  branches: { select: { branch: { select: { id: true, name: true } } } }
} satisfies Prisma.VendorStaffSelect;

type StaffViewRow = Prisma.VendorStaffGetPayload<{ select: typeof STAFF_VIEW_SELECT }>;

/** An unclaimed invite past its expiry shows as EXPIRED, so nobody waits on a dead link. */
export function staffView(r: StaffViewRow, now = new Date()) {
  const branches = r.branches.map((b) => b.branch).sort((a, b) => a.name.localeCompare(b.name));
  return {
    id: r.id,
    email: r.email,
    /** Their account, once they joined (Team → Activity filters by it). */
    userId: r.userId,
    name: r.user?.name ?? null,
    lastActiveAt: r.user?.lastActiveAt ?? null,
    status: r.status === 'INVITED' && r.expiresAt <= now ? 'EXPIRED' : r.status,
    role: r.role,
    allBranches: r.allBranches,
    branches,
    scope: scopeLabel(r.allBranches, branches.map((b) => b.name)),
    invitedAt: r.createdAt,
    expiresAt: r.expiresAt,
    revokedAt: r.revokedAt
  };
}

export async function listStaff(vendorId: string, opts: { includeRevoked?: boolean; branchId?: string } = {}) {
  const rows = await prisma.vendorStaff.findMany({
    where: {
      vendorId,
      ...(opts.includeRevoked ? {} : { status: { not: 'REVOKED' } }),
      ...(opts.branchId ? { OR: [{ allBranches: true }, { branches: { some: { branchId: opts.branchId } } }] } : {})
    },
    select: STAFF_VIEW_SELECT,
    orderBy: { createdAt: 'asc' }
  });
  return rows.map((r) => staffView(r));
}

async function ownStaff(vendorId: string, id: string) {
  const row = await prisma.vendorStaff.findFirst({ where: { id, vendorId } });
  if (!row) throw new TeamError('Staff member not found', 404, 'NOT_FOUND');
  return row;
}

/** Branch ids that are this business's own, de-duplicated. Anything else is refused. */
async function ownBranchIds(vendorId: string, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const found = await prisma.branch.findMany({ where: { vendorId, id: { in: unique } }, select: { id: true } });
  if (found.length !== unique.length) throw new TeamError('Choose branches of your own business', 400, 'BAD_BRANCH');
  return unique;
}

function needScope(allBranches: boolean, branchIds: string[]) {
  if (!allBranches && branchIds.length === 0) {
    throw new TeamError('Choose at least one branch, or all branches', 400, 'NO_BRANCHES');
  }
}

async function sendInvite(vendorId: string, staffId: string, token: string) {
  const row = await prisma.vendorStaff.findUniqueOrThrow({
    where: { id: staffId },
    select: { ...STAFF_VIEW_SELECT, vendor: { select: { businessName: true } } }
  });
  const view = staffView(row);
  const emailSent = await sendStaffInviteEmail({
    to: row.email,
    businessName: row.vendor.businessName,
    roleName: row.role.name,
    scope: view.scope,
    link: inviteLink(token),
    expiresAt: row.expiresAt
  });
  return { staff: view, emailSent };
}

/**
 * Invite someone (or re-invite a revoked or expired one) with a fresh one-time link.
 * Someone already active is changed with `updateStaff` instead. Whether the email
 * already has an account is never revealed to the owner.
 */
export async function inviteStaff(
  owner: { vendorId: string; userId: string; email: string },
  input: z.infer<typeof inviteSchema>
) {
  const { email } = input;
  if (email === owner.email.toLowerCase()) {
    throw new TeamError('You already have full access as the owner', 400, 'IS_OWNER');
  }
  await ownRole(owner.vendorId, input.roleId);
  const allBranches = input.allBranches ?? false;
  const branchIds = allBranches ? [] : await ownBranchIds(owner.vendorId, input.branchIds ?? []);
  needScope(allBranches, branchIds);

  const existing = await prisma.vendorStaff.findUnique({ where: { vendorId_email: { vendorId: owner.vendorId, email } } });
  if (existing?.status === 'ACTIVE') {
    throw new TeamError('That person is already on your team. Change their role or branches instead.', 409, 'ALREADY_STAFF');
  }

  const { token, tokenHash } = newInviteToken();
  const fields = {
    roleId: input.roleId,
    allBranches,
    status: 'INVITED' as const,
    userId: null,
    tokenHash,
    expiresAt: inviteExpiry(),
    invitedById: owner.userId,
    revokedAt: null
  };
  const staff = await prisma.$transaction(async (tx) => {
    const row = await tx.vendorStaff.upsert({
      where: { vendorId_email: { vendorId: owner.vendorId, email } },
      create: { vendorId: owner.vendorId, email, ...fields },
      update: fields
    });
    await tx.vendorStaffBranch.deleteMany({ where: { staffId: row.id } });
    if (branchIds.length) {
      await tx.vendorStaffBranch.createMany({ data: branchIds.map((branchId) => ({ staffId: row.id, branchId })) });
    }
    return row;
  });
  return sendInvite(owner.vendorId, staff.id, token);
}

/** A fresh link for an invite that has not been accepted (the old link stops working). */
export async function resendInvite(vendorId: string, id: string) {
  const row = await ownStaff(vendorId, id);
  if (row.status !== 'INVITED') {
    throw new TeamError(row.status === 'ACTIVE' ? 'They have already joined' : 'Invite them again instead', 409, 'NOT_INVITED');
  }
  const { token, tokenHash } = newInviteToken();
  await prisma.vendorStaff.update({ where: { id }, data: { tokenHash, expiresAt: inviteExpiry() } });
  return sendInvite(vendorId, id, token);
}

/** Change someone's role or branches. Applies on their next request. */
export async function updateStaff(vendorId: string, id: string, input: z.infer<typeof staffPatchSchema>) {
  const row = await ownStaff(vendorId, id);
  if (row.status === 'REVOKED') throw new TeamError('This person was removed. Invite them again instead.', 409, 'REVOKED');
  if (input.roleId) await ownRole(vendorId, input.roleId);

  const allBranches = input.allBranches ?? row.allBranches;
  let branchIds: string[] | undefined;
  if (allBranches) branchIds = [];
  else if (input.branchIds) branchIds = await ownBranchIds(vendorId, input.branchIds);
  else {
    const current = await prisma.vendorStaffBranch.findMany({ where: { staffId: id }, select: { branchId: true } });
    branchIds = current.map((b) => b.branchId);
  }
  needScope(allBranches, branchIds);

  await prisma.$transaction(async (tx) => {
    await tx.vendorStaff.update({ where: { id }, data: { allBranches, ...(input.roleId ? { roleId: input.roleId } : {}) } });
    await tx.vendorStaffBranch.deleteMany({ where: { staffId: id } });
    if (branchIds!.length) await tx.vendorStaffBranch.createMany({ data: branchIds!.map((branchId) => ({ staffId: id, branchId })) });
  });
  const updated = await prisma.vendorStaff.findUniqueOrThrow({ where: { id }, select: STAFF_VIEW_SELECT });
  return staffView(updated);
}

/** Remove access at once. The row stays as history and can be invited again. */
export async function revokeStaff(vendorId: string, id: string) {
  const row = await ownStaff(vendorId, id);
  if (row.status === 'REVOKED') return;
  await prisma.vendorStaff.update({ where: { id }, data: { status: 'REVOKED', tokenHash: null, revokedAt: new Date() } });
}

/**
 * Take one branch away from someone (the old per-branch "remove manager" button). A
 * person left with no branch loses access; someone on every branch is changed from Team.
 */
export async function removeFromBranch(vendorId: string, id: string, branchId: string) {
  const row = await ownStaff(vendorId, id);
  if (row.allBranches) {
    throw new TeamError('This person works on every branch. Change their branches from Team.', 409, 'ALL_BRANCHES');
  }
  const removed = await prisma.vendorStaffBranch.deleteMany({ where: { staffId: id, branchId } });
  if (removed.count === 0) throw new TeamError('Staff member not found', 404, 'NOT_FOUND');
  const left = await prisma.vendorStaffBranch.count({ where: { staffId: id } });
  if (left === 0) await revokeStaff(vendorId, id);
}

// ── Activity (step 5) ─────────────────────────────────────────────────────────

/**
 * Who on the team did what for the business, newest first (from user_activity_logs rows
 * with this vendorId, written by lib/userActivity.ts). The owner's own actions on shared
 * routes are included. No IP addresses or emails: the owner sees names and actions only.
 * `before` pages back by time; `userId` narrows to one person.
 */
export async function teamActivity(vendorId: string, opts: { before?: Date; userId?: string; limit?: number } = {}) {
  const take = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const rows = await prisma.userActivityLog.findMany({
    where: {
      vendorId,
      ...(opts.userId ? { userId: opts.userId } : {}),
      ...(opts.before ? { createdAt: { lt: opts.before } } : {})
    },
    select: { id: true, userId: true, actorName: true, actorRole: true, action: true, summary: true, client: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: take + 1
  });
  const more = rows.length > take;
  const entries = rows.slice(0, take).map(({ actorRole, ...r }) => ({ ...r, asOwner: actorRole === 'VENDOR' }));
  return { entries, nextBefore: more ? entries[entries.length - 1].createdAt : null };
}
