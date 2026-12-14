import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { claimStaffInvites } from './staff';

/**
 * Who may do what for a business (vendor staff roles, migration 20261213000000).
 *
 * The owner (the account holding the VendorProfile) can do everything. Staff are
 * invited by the owner; each has a role (a set of the permissions below) and a scope
 * (every branch, or chosen branches). Every /api/vendor route resolves the caller
 * through `resolveVendorActor` and states the permission it needs; queries are then
 * narrowed to the caller's branches. Nothing the client sends widens either.
 *
 * Permissions are read from the database on every request (never put in a token),
 * so an owner's edit or a revoke applies on the caller's next request.
 *
 * Never grantable, the owner's alone: staff and roles, the bank account, billing and
 * plan, the business profile and RC number, adding/closing/promoting branches,
 * deleting products, and deleting the account. Those routes stay keyed to the owner's
 * own profile, so a staff member simply has no business there.
 *
 * Staff never see the customer's name or email (`hideCustomer`). They do see the
 * delivery or visit address, and on service bookings the customer's phone once the
 * booking is accepted, as the owner does (business decision 2026-12-13).
 */

interface PermissionInfo {
  group: string;
  label: string;
  description: string;
  /** Granting this also grants these (you cannot accept an order you cannot see). */
  implies?: readonly string[];
}

export const VENDOR_PERMISSIONS = {
  'orders.view': {
    group: 'Orders',
    label: 'See orders',
    description: "What was ordered, its status, branch and delivery address. Never the customer's name, phone or email."
  },
  'orders.respond': {
    group: 'Orders',
    label: 'Accept or reject orders',
    description: 'Accepting sends the order to riders. Rejecting a paid order cancels it and starts a refund.',
    implies: ['orders.view']
  },
  'stock.update': {
    group: 'Products',
    label: 'Update stock',
    description: 'Switch products in or out of stock and set how many are left.'
  },
  'products.edit': {
    group: 'Products',
    label: 'Add and edit products',
    description: 'Names, sizes, photos, details and which branch sells them. Deleting a product stays with the owner.'
  },
  'prices.edit': {
    group: 'Products',
    label: 'Change prices',
    description: 'Price per kg for gas and the price of accessories.'
  },
  'branches.pause': {
    group: 'Branches',
    label: 'Pause orders',
    description: 'Stop and restart new orders at a branch (busy day, no gas left).'
  },
  'branches.hours': {
    group: 'Branches',
    label: 'Edit opening hours',
    description: 'Set the days and times a branch takes orders.'
  },
  'services.view': {
    group: 'Services',
    label: 'See service bookings',
    description: "The visit address, time and notes, and the customer's phone once the booking is accepted."
  },
  'services.handle': {
    group: 'Services',
    label: 'Handle service bookings',
    description: 'Accept, decline, start, cancel and complete visits.',
    implies: ['services.view']
  },
  'services.edit': {
    group: 'Services',
    label: 'Add and edit services',
    description: 'Service details, call-out fee, areas and photos.'
  },
  'earnings.view': {
    group: 'Money',
    label: 'See earnings',
    description: 'What each delivered order and completed visit earned after commission.'
  },
  'reviews.view': {
    group: 'Customers',
    label: 'See reviews',
    description: 'Ratings and comments customers left for the business.'
  },
  'support.tickets': {
    group: '4FG support',
    label: 'Contact 4FG support',
    description: "Open and reply to the business's tickets with the 4FG Monitor team."
  }
} as const satisfies Record<string, PermissionInfo>;

export type VendorPermission = keyof typeof VENDOR_PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(VENDOR_PERMISSIONS) as VendorPermission[];

export const isPermission = (p: unknown): p is VendorPermission =>
  typeof p === 'string' && Object.prototype.hasOwnProperty.call(VENDOR_PERMISSIONS, p);

/** Known keys only, implied ones added, in catalogue order. Unknown keys are dropped. */
export function normalisePermissions(input: readonly string[]): VendorPermission[] {
  const set = new Set<VendorPermission>();
  for (const p of input) {
    if (!isPermission(p)) continue;
    set.add(p);
    for (const q of (VENDOR_PERMISSIONS[p] as PermissionInfo).implies ?? []) if (isPermission(q)) set.add(q);
  }
  return ALL_PERMISSIONS.filter((p) => set.has(p));
}

/** The catalogue as clients show it. */
export const permissionCatalogue = () =>
  ALL_PERMISSIONS.map((key) => {
    const p = VENDOR_PERMISSIONS[key] as PermissionInfo;
    return { key, group: p.group, label: p.label, description: p.description, implies: p.implies ?? [] };
  });

export interface Preset {
  key: string;
  name: string;
  description: string;
  permissions: VendorPermission[];
}

/**
 * Ready-made roles. Each business gets its own copy on first use (`ensurePresetRoles`),
 * which the owner may edit or copy. BRANCH_MANAGER must match the migration SQL.
 */
export const PRESETS: Preset[] = [
  {
    key: 'BRANCH_MANAGER',
    name: 'Branch manager',
    description: 'Runs the orders and stock of their branches.',
    permissions: ['orders.view', 'orders.respond', 'stock.update', 'branches.pause']
  },
  {
    key: 'STORE_KEEPER',
    name: 'Store keeper',
    description: 'Keeps stock up to date and sees what is being ordered.',
    permissions: ['orders.view', 'stock.update']
  },
  {
    key: 'SALES',
    name: 'Sales',
    description: 'Takes orders, keeps products available and follows reviews.',
    permissions: ['orders.view', 'orders.respond', 'stock.update', 'reviews.view']
  },
  {
    key: 'ACCOUNTANT',
    name: 'Accountant',
    description: 'Follows the money: earnings and the orders behind them.',
    permissions: ['earnings.view', 'orders.view']
  },
  {
    key: 'SUPPORT',
    name: 'Support',
    description: 'Works with the 4FG Monitor support team on behalf of the business.',
    permissions: ['support.tickets', 'orders.view']
  }
];

/**
 * Give the business its copy of every preset it has never had (an archived copy counts,
 * so a preset the owner removed is not brought back). Safe to run concurrently: a name
 * clash with a role the owner already made is skipped.
 */
export async function ensurePresetRoles(vendorId: string): Promise<void> {
  const have = await prisma.vendorRole.findMany({ where: { vendorId, presetKey: { not: null } }, select: { presetKey: true } });
  const seen = new Set(have.map((r) => r.presetKey));
  for (const p of PRESETS) {
    if (seen.has(p.key)) continue;
    try {
      await prisma.vendorRole.create({
        data: { vendorId, name: p.name, description: p.description, permissions: p.permissions, presetKey: p.key }
      });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
  }
}

// ── Who is calling ────────────────────────────────────────────────────────────

export interface VendorActor {
  userId: string;
  vendorId: string;
  businessName: string;
  isOwner: boolean;
  /** The VendorStaff row; null for the owner. */
  staffId: string | null;
  role: { id: string; name: string } | null;
  permissions: ReadonlySet<VendorPermission>;
  /** The branches this person works on; null = every branch (the owner, or "all branches" staff). */
  branchIds: string[] | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      vendorActor?: VendorActor;
    }
  }
}

export const STAFF_SELECT = {
  id: true,
  vendorId: true,
  allBranches: true,
  vendor: { select: { businessName: true } },
  role: { select: { id: true, name: true, permissions: true } },
  branches: { select: { branchId: true } }
} satisfies Prisma.VendorStaffSelect;

type StaffRow = Prisma.VendorStaffGetPayload<{ select: typeof STAFF_SELECT }>;

/**
 * Staff rows that give access right now: active, and the business owner not suspended
 * (a suspended business is off for its staff too).
 */
export const LIVE_STAFF = { status: 'ACTIVE', vendor: { user: { isSuspended: false } } } satisfies Prisma.VendorStaffWhereInput;

export function staffActor(userId: string, row: StaffRow): VendorActor {
  return {
    userId,
    vendorId: row.vendorId,
    businessName: row.vendor.businessName,
    isOwner: false,
    staffId: row.id,
    role: { id: row.role.id, name: row.role.name },
    permissions: new Set(normalisePermissions(row.role.permissions)),
    branchIds: row.allBranches ? null : row.branches.map((b) => b.branchId)
  };
}

/** Every business this person is active staff at, oldest first. */
export async function staffMemberships(userId: string) {
  return prisma.vendorStaff.findMany({ where: { userId, ...LIVE_STAFF }, select: STAFF_SELECT, orderBy: { createdAt: 'asc' } });
}

/**
 * The business this request acts for, and as whom. Someone who owns a business and is
 * also staff elsewhere acts as the owner unless they last switched into staff
 * (`lastActiveRole = BRANCH_MANAGER`, the role that stands for "staff"). Someone who is
 * staff at several businesses works in `activeVendorStaffId`, else the oldest.
 */
export async function resolveVendorActor(userId: string): Promise<VendorActor | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      emailVerified: true,
      isSuspended: true,
      lastActiveRole: true,
      activeVendorStaffId: true,
      vendorProfile: { select: { id: true, businessName: true } }
    }
  });
  if (!user || user.isSuspended) return null;

  const owner: VendorActor | null = user.vendorProfile
    ? {
        userId,
        vendorId: user.vendorProfile.id,
        businessName: user.vendorProfile.businessName,
        isOwner: true,
        staffId: null,
        role: null,
        permissions: new Set(ALL_PERMISSIONS),
        branchIds: null
      }
    : null;
  if (owner && user.lastActiveRole !== 'BRANCH_MANAGER') return owner;

  // Anyone invited by their verified email gets access on their next request.
  await claimStaffInvites(user);
  const rows = await staffMemberships(userId);
  const row = rows.find((r) => r.id === user.activeVendorStaffId) ?? rows[0];
  if (row) return staffActor(userId, row);
  return owner;
}

export const can = (actor: VendorActor, p: VendorPermission) => actor.isOwner || actor.permissions.has(p);
export const canAny = (actor: VendorActor, ps: readonly VendorPermission[]) => ps.some((p) => can(actor, p));

export const NO_BUSINESS = { error: 'Vendor profile not found' };
export const PERMISSION_DENIED = {
  error: 'Your role does not allow this. Ask the business owner for access.',
  code: 'PERMISSION_DENIED'
};
export const OWNER_ONLY = { error: 'Only the business owner can do this.', code: 'OWNER_ONLY' };

/**
 * Route guard. With no options any owner or staff member passes (the handler narrows
 * further); `any` needs at least one of the permissions; `owner` needs the owner.
 * Sets `req.vendorActor`.
 */
export function vendorAccess(opts: { any?: VendorPermission[]; owner?: boolean } = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    resolveVendorActor(req.user!.sub)
      .then((actor) => {
        if (!actor) return res.status(404).json(NO_BUSINESS);
        if (opts.owner && !actor.isOwner) return res.status(403).json(OWNER_ONLY);
        if (opts.any && !canAny(actor, opts.any)) return res.status(403).json(PERMISSION_DENIED);
        req.vendorActor = actor;
        next();
      })
      .catch(next);
  };
}

// ── Scope ─────────────────────────────────────────────────────────────────────

/** True when the actor works on this branch. A record with no branch belongs to "every branch" people only. */
export const inScope = (actor: VendorActor, branchId: string | null | undefined) =>
  actor.branchIds === null || (!!branchId && actor.branchIds.includes(branchId));

/** A `where` fragment narrowing branch-owned rows (orders, listings) to the actor's branches. */
export const branchWhere = (actor: VendorActor) => (actor.branchIds === null ? {} : { branchId: { in: actor.branchIds } });

/**
 * The branches a list should show: all of the actor's, or the one asked for if it is
 * theirs. `undefined` = asked for a branch they do not work on (answer 404).
 */
export function requestedBranches(actor: VendorActor, asked: unknown): { branchId?: string | { in: string[] } } | undefined {
  if (typeof asked !== 'string' || !asked) return branchWhere(actor);
  return inScope(actor, asked) ? { branchId: asked } : undefined;
}

// ── What staff may see of a customer ──────────────────────────────────────────

/** Stands in for the customer on records shown to staff. */
export const HIDDEN_CUSTOMER = { id: null, name: 'Customer', email: null, phone: null } as const;

/**
 * Orders as staff see them: the customer's name, email, phone and account id are
 * replaced. The delivery address stays. The owner sees what they always saw.
 */
export function hideCustomer<T extends Record<string, unknown>>(actor: VendorActor, order: T): T & { customerHidden?: boolean } {
  if (actor.isOwner) return order;
  const { consumerId: _id, ...rest } = order as Record<string, unknown>;
  return { ...(rest as T), consumer: HIDDEN_CUSTOMER, customerHidden: true };
}
