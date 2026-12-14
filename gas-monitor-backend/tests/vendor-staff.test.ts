import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { inviteTokenHash } from '../src/lib/staff';
import { hideCustomer, normalisePermissions, PRESETS, type VendorActor } from '../src/lib/vendorAccess';

/**
 * Vendor staff roles (migration 20261213000000): who may do what for a business, and on
 * which branches. Covers the access resolver, the permission checks on /api/vendor, the
 * customer details staff never see, the old /api/staff routes and the owner's team API.
 */

const db = vi.hoisted(() => {
  const m: any = {
    user: { findUnique: vi.fn(), update: vi.fn() },
    vendorProfile: { findUnique: vi.fn(), update: vi.fn() },
    branch: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    vendorStaff: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      count: vi.fn()
    },
    vendorStaffBranch: { deleteMany: vi.fn(), createMany: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    vendorRole: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    order: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    gasListing: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn(), count: vi.fn(), create: vi.fn() },
    serviceRequest: { findMany: vi.fn(), findFirst: vi.fn() },
    serviceListing: { findMany: vi.fn(), findFirst: vi.fn() },
    earning: { groupBy: vi.fn(), findMany: vi.fn() },
    review: { findMany: vi.fn() },
    riderProfile: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    notification: { createMany: vi.fn() },
    pushToken: { findMany: vi.fn().mockResolvedValue([]) },
    ticket: { create: vi.fn() }
  };
  m.$transaction = vi.fn(async (fn: any) => (typeof fn === 'function' ? fn(m) : Promise.all(fn)));
  return m;
});
const mail = vi.hoisted(() => ({ sendStaffInviteEmail: vi.fn() }));
let authedUser = { sub: 'm1', email: 'mgr@example.com' };

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/earnings', () => ({ recordEarningSafe: vi.fn() }));
vi.mock('../src/lib/email', async (orig) => ({ ...(await orig<any>()), sendStaffInviteEmail: mail.sendStaffInviteEmail }));
vi.mock('../src/lib/security', async (orig) => {
  const real = await orig<any>();
  const pass = (_req: any, _res: any, next: any) => next();
  return { ...real, inviteSendLimiter: pass, documentUploadLimiter: pass };
});
vi.mock('../src/middleware/requireAuth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = authedUser;
    next();
  }
}));

let server: Server;
let base: string;

beforeAll(async () => {
  const { default: vendor } = await import('../src/routes/vendor');
  const { default: branches } = await import('../src/routes/vendorBranches');
  const { default: services } = await import('../src/routes/vendorServices');
  const { default: team, accessRouter } = await import('../src/routes/vendorTeam');
  const { default: staff } = await import('../src/routes/staff');
  const app = express();
  app.use(express.json());
  app.use('/vendor/branches', branches);
  app.use('/vendor/services', services);
  app.use('/vendor/team', team);
  app.use('/vendor/access', accessRouter);
  app.use('/vendor', vendor);
  app.use('/staff', staff);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const call = (path: string, method = 'GET', body?: unknown) =>
  fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const staffUser = {
  id: 'm1',
  email: 'mgr@example.com',
  role: 'BRANCH_MANAGER',
  emailVerified: true,
  isSuspended: false,
  lastActiveRole: null,
  activeVendorStaffId: null,
  vendorProfile: null
};
const ownerUser = {
  id: 'owner',
  email: 'owner@example.com',
  role: 'VENDOR',
  emailVerified: true,
  isSuspended: false,
  lastActiveRole: 'VENDOR',
  activeVendorStaffId: null,
  vendorProfile: { id: 'v1', businessName: 'Gasco' }
};

/** A membership as STAFF_SELECT returns it. `branches` null = every branch. */
const membership = (permissions: string[], branches: string[] | null = ['b1'], over: object = {}) => ({
  id: 's1',
  vendorId: 'v1',
  allBranches: branches === null,
  vendor: { businessName: 'Gasco' },
  role: { id: 'r1', name: 'Some role', permissions },
  branches: (branches ?? []).map((branchId) => ({ branchId })),
  ...over
});

const asStaff = (permissions: string[], branches: string[] | null = ['b1']) => {
  authedUser = { sub: 'm1', email: 'mgr@example.com' };
  db.user.findUnique.mockResolvedValue(staffUser);
  db.vendorStaff.findMany.mockResolvedValue([membership(permissions, branches)]);
};
const asOwner = () => {
  authedUser = { sub: 'owner', email: 'owner@example.com' };
  db.user.findUnique.mockResolvedValue(ownerUser);
  db.vendorProfile.findUnique.mockResolvedValue({ id: 'v1', userId: 'owner', businessName: 'Gasco', status: 'APPROVED', billingModel: 'COMMISSION', businessTypes: ['GAS'] });
};

const order = {
  id: 'o1',
  consumerId: 'c1',
  consumer: { id: 'c1', name: 'Ada Obi', email: 'ada@example.com' },
  deliveryAddress: '12 Allen Avenue, Ikeja',
  deliveryPin: '1234',
  branchId: 'b1'
};

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (fn: any) => (typeof fn === 'function' ? fn(db) : Promise.all(fn)));
  db.pushToken.findMany.mockResolvedValue([]);
  db.riderProfile.findMany.mockResolvedValue([]);
  db.vendorStaff.updateMany.mockResolvedValue({ count: 0 });
  asStaff(['orders.view']);
});

// ── Pure helpers ──────────────────────────────────────────────────────────────

describe('permissions', () => {
  it('adds implied permissions, drops unknown ones, keeps catalogue order', () => {
    expect(normalisePermissions(['orders.respond', 'nope', 'stock.update', 'services.handle'])).toEqual([
      'orders.view',
      'orders.respond',
      'stock.update',
      'services.view',
      'services.handle'
    ]);
  });

  it('the Branch manager preset matches what managers could do before roles (and the migration SQL)', () => {
    expect(PRESETS.find((p) => p.key === 'BRANCH_MANAGER')!.permissions).toEqual(['orders.view', 'orders.respond', 'stock.update', 'branches.pause']);
  });

  it('every preset uses known permissions only', () => {
    for (const p of PRESETS) expect(normalisePermissions(p.permissions)).toEqual(expect.arrayContaining(p.permissions));
  });

  it('hides the customer from staff but not from the owner; the address stays', () => {
    const staff = { isOwner: false } as VendorActor;
    const owner = { isOwner: true } as VendorActor;
    const seen = hideCustomer(staff, order) as any;
    expect(seen.consumer).toEqual({ id: null, name: 'Customer', email: null, phone: null });
    expect(seen.consumerId).toBeUndefined();
    expect(seen.deliveryAddress).toBe(order.deliveryAddress);
    expect(JSON.stringify(seen)).not.toContain('Ada');
    expect(JSON.stringify(seen)).not.toContain('ada@example.com');
    expect(hideCustomer(owner, order)).toBe(order);
  });
});

// ── Who is calling ────────────────────────────────────────────────────────────

describe('access resolver', () => {
  it('claims pending invites for the verified email, only unexpired ones', async () => {
    db.order.findMany.mockResolvedValue([]);
    await call('/vendor/orders');
    const where = db.vendorStaff.updateMany.mock.calls[0][0].where;
    expect(where.email).toEqual({ equals: 'mgr@example.com', mode: 'insensitive' });
    expect(where.status).toBe('INVITED');
    expect(where.expiresAt.gt).toBeInstanceOf(Date);
  });

  it('does not claim by email for an unverified account', async () => {
    db.user.findUnique.mockResolvedValue({ ...staffUser, emailVerified: false });
    db.order.findMany.mockResolvedValue([]);
    await call('/vendor/orders');
    expect(db.vendorStaff.updateMany).not.toHaveBeenCalled();
  });

  it('only counts active staff of a business whose owner is not suspended', async () => {
    db.order.findMany.mockResolvedValue([]);
    await call('/vendor/orders');
    expect(db.vendorStaff.findMany.mock.calls[0][0].where).toEqual({
      userId: 'm1',
      status: 'ACTIVE',
      vendor: { user: { isSuspended: false } }
    });
  });

  it.each([
    ['a suspended account', { ...staffUser, isSuspended: true }],
    ['a missing account', null]
  ])('turns away %s', async (_n, user) => {
    db.user.findUnique.mockResolvedValue(user);
    expect((await call('/vendor/orders')).status).toBe(404);
    expect(db.order.findMany).not.toHaveBeenCalled();
  });

  it('someone on no team has no business', async () => {
    db.vendorStaff.findMany.mockResolvedValue([]);
    expect((await call('/vendor/orders')).status).toBe(404);
  });

  it('an owner acts as the owner, even if they are staff somewhere else', async () => {
    asOwner();
    db.order.findMany.mockResolvedValue([order]);
    const body = await (await call('/vendor/orders')).json();
    expect(db.vendorStaff.findMany).not.toHaveBeenCalled();
    expect(db.order.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1' });
    expect(body.orders[0].consumer.name).toBe('Ada Obi');
  });

  it('an owner who switched into staff works in the business they chose', async () => {
    authedUser = { sub: 'owner', email: 'owner@example.com' };
    db.user.findUnique.mockResolvedValue({ ...ownerUser, lastActiveRole: 'BRANCH_MANAGER', activeVendorStaffId: 's2' });
    db.vendorStaff.findMany.mockResolvedValue([
      membership(['orders.view'], ['b1']),
      membership(['orders.view'], ['b7'], { id: 's2', vendorId: 'v2', vendor: { businessName: 'Other Gas' } })
    ]);
    db.order.findMany.mockResolvedValue([]);
    await call('/vendor/orders');
    expect(db.order.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v2', branchId: { in: ['b7'] } });
  });

  it('describes the caller for the dashboard', async () => {
    asStaff(['orders.respond', 'stock.update'], ['b1']);
    db.vendorProfile.findUnique.mockResolvedValue({ id: 'v1', businessName: 'Gasco', logoUrl: null, status: 'APPROVED', businessTypes: ['GAS'], billingModel: 'COMMISSION' });
    db.branch.findMany.mockResolvedValue([{ id: 'b1', name: 'Ikeja' }]);
    const body = await (await call('/vendor/access')).json();
    expect(body).toMatchObject({
      isOwner: false,
      role: { id: 'r1', name: 'Some role' },
      permissions: ['orders.view', 'orders.respond', 'stock.update'],
      allBranches: false,
      memberships: [{ staffId: 's1', businessName: 'Gasco', roleName: 'Some role' }]
    });
    expect(db.branch.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1', id: { in: ['b1'] } });
  });

  it('switching business only accepts a team the person is on', async () => {
    expect((await call('/vendor/access/switch', 'POST', { staffId: '00000000-0000-4000-8000-000000000009' })).status).toBe(404);
    db.vendorStaff.findMany.mockResolvedValue([membership(['orders.view'], ['b1'], { id: '00000000-0000-4000-8000-000000000001' })]);
    expect((await call('/vendor/access/switch', 'POST', { staffId: '00000000-0000-4000-8000-000000000001' })).status).toBe(200);
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'm1' },
      data: { activeVendorStaffId: '00000000-0000-4000-8000-000000000001', lastActiveRole: 'BRANCH_MANAGER' }
    });
  });
});

// ── Orders ────────────────────────────────────────────────────────────────────

describe('orders', () => {
  it('staff see only their branches, and never the customer', async () => {
    db.order.findMany.mockResolvedValue([order]);
    const body = await (await call('/vendor/orders')).json();
    expect(db.order.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1', branchId: { in: ['b1'] } });
    const seen = body.orders[0];
    expect(seen.consumer.name).toBe('Customer');
    expect(seen.deliveryAddress).toBe('12 Allen Avenue, Ikeja');
    expect(seen.deliveryPin).toBeUndefined();
    expect(JSON.stringify(body)).not.toMatch(/Ada|ada@example\.com|"c1"/);
  });

  it('staff on every branch see every branch', async () => {
    asStaff(['orders.view'], null);
    db.order.findMany.mockResolvedValue([]);
    await call('/vendor/orders');
    expect(db.order.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1' });
  });

  it("404s asking for a branch they don't work on", async () => {
    expect((await call('/vendor/orders?branchId=b9')).status).toBe(404);
    expect(db.order.findMany).not.toHaveBeenCalled();
  });

  it('a role without "See orders" cannot list them', async () => {
    asStaff(['stock.update']);
    const res = await call('/vendor/orders');
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('PERMISSION_DENIED');
    expect(db.order.findMany).not.toHaveBeenCalled();
  });

  it('a store keeper (see only) cannot accept or reject', async () => {
    expect((await call('/vendor/orders/o1/accept', 'POST')).status).toBe(403);
    expect((await call('/vendor/orders/o1/reject', 'POST', {})).status).toBe(403);
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it('accepting is a compare-and-set scoped to the business and the branches', async () => {
    asStaff(['orders.respond']);
    db.order.updateMany.mockResolvedValue({ count: 1 });
    db.order.findUnique.mockResolvedValue({ id: 'o1', consumerId: 'c1', status: 'ACCEPTED', deliveryPin: '1234' });
    const res = await call('/vendor/orders/o1/accept', 'POST');
    expect(res.status).toBe(200);
    expect(db.order.updateMany.mock.calls[0][0].where).toEqual({ id: 'o1', vendorId: 'v1', branchId: { in: ['b1'] }, status: 'CONFIRMED' });
  });
});

// ── Products ──────────────────────────────────────────────────────────────────

describe('products', () => {
  it('stock-only staff may switch stock on their branch', async () => {
    asStaff(['stock.update']);
    db.gasListing.findFirst.mockResolvedValue({ id: 'l1', vendorId: 'v1', branchId: 'b1', kind: 'GAS', cylinderSizes: ['12.5kg'], sellsLoose: false, imageKey: null });
    db.vendorProfile.findUnique.mockResolvedValue({ id: 'v1' });
    db.gasListing.update.mockResolvedValue({ id: 'l1', imageKey: null });
    expect((await call('/vendor/listings/l1', 'PATCH', { inStock: false })).status).toBe(200);
    expect(db.gasListing.update).toHaveBeenCalledWith({ where: { id: 'l1' }, data: { inStock: false } });
  });

  it.each([
    ['a price', ['stock.update'], { pricePerKg: 900 }],
    ['details', ['stock.update', 'prices.edit'], { customName: 'Premium' }],
    ['a price with details rights only', ['products.edit'], { price: 4000 }]
  ])('refuses %s without the permission for it', async (_n, perms, body) => {
    asStaff(perms);
    db.gasListing.findFirst.mockResolvedValue({ id: 'l1', vendorId: 'v1', branchId: 'b1', kind: 'GAS' });
    expect((await call('/vendor/listings/l1', 'PATCH', body)).status).toBe(403);
    expect(db.gasListing.update).not.toHaveBeenCalled();
  });

  it("another branch's product is not found, and cannot be moved to a branch they don't work on", async () => {
    asStaff(['products.edit']);
    db.gasListing.findFirst.mockResolvedValue({ id: 'l1', vendorId: 'v1', branchId: 'b9', kind: 'GAS' });
    expect((await call('/vendor/listings/l1', 'PATCH', { customName: 'x' })).status).toBe(404);
    db.gasListing.findFirst.mockResolvedValue({ id: 'l1', vendorId: 'v1', branchId: 'b1', kind: 'GAS' });
    expect((await call('/vendor/listings/l1', 'PATCH', { branchId: 'b9' })).status).toBe(400);
    expect(db.gasListing.update).not.toHaveBeenCalled();
  });

  it('adding a product needs both product and price rights', async () => {
    asStaff(['products.edit']);
    expect((await call('/vendor/listings', 'POST', { gasType: 'COOKING', pricePerKg: 900, cylinderSizes: ['12.5kg'] })).status).toBe(403);
    expect(db.gasListing.create).not.toHaveBeenCalled();
  });

  it('deleting a product is the owner\'s alone', async () => {
    asStaff(['products.edit', 'prices.edit', 'stock.update'], null);
    const res = await call('/vendor/listings/l1', 'DELETE');
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('OWNER_ONLY');
    expect(db.gasListing.delete).not.toHaveBeenCalled();
  });

  it('only the owner uploads the logo', async () => {
    asStaff(['products.edit']);
    const res = await call('/vendor/images/upload-url', 'POST', { kind: 'logo', contentType: 'image/png', size: 1000 });
    expect([403, 503]).toContain(res.status); // 503 when the test env has no storage configured
    if (res.status === 403) expect((await res.json()).code).toBe('OWNER_ONLY');
  });
});

// ── Money ─────────────────────────────────────────────────────────────────────

describe('earnings', () => {
  beforeEach(() => {
    db.vendorProfile.findUnique.mockResolvedValue({ id: 'v1', bankAccount: { bankName: 'GTB', accountName: 'Gasco', accountNumber: '0123456789' } });
    db.earning.groupBy.mockResolvedValue([]);
    db.earning.findMany.mockResolvedValue([]);
  });

  it('needs "See earnings"', async () => {
    expect((await call('/vendor/earnings')).status).toBe(403);
    expect(db.earning.findMany).not.toHaveBeenCalled();
  });

  it('a branch accountant sees their branches only, and never the bank account', async () => {
    asStaff(['earnings.view'], ['b1']);
    const body = await (await call('/vendor/earnings')).json();
    expect(db.earning.findMany.mock.calls[0][0].where).toEqual({
      vendorId: 'v1',
      OR: [{ order: { branchId: { in: ['b1'] } } }, { serviceRequest: { branchId: { in: ['b1'] } } }]
    });
    expect(db.earning.groupBy.mock.calls[0][0].where).toEqual(db.earning.findMany.mock.calls[0][0].where);
    expect(body.payoutAccount).toBeNull();
  });

  it('the owner sees everything and the last 4 digits', async () => {
    asOwner();
    db.vendorProfile.findUnique.mockResolvedValue({ id: 'v1', bankAccount: { bankName: 'GTB', accountName: 'Gasco', accountNumber: '0123456789' } });
    const body = await (await call('/vendor/earnings')).json();
    expect(db.earning.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1' });
    expect(body.payoutAccount.last4).toBe('6789');
  });
});

// ── Services ──────────────────────────────────────────────────────────────────

describe('service bookings', () => {
  const booking = (status: string) => ({
    id: 'q1',
    status,
    address: '5 Awolowo Road',
    calloutFee: 5000,
    commissionPercent: 7,
    customer: { name: 'Ada Obi', phone: '08030000000' },
    service: { id: 'sv1', title: 'Leak check', category: 'LEAK_CHECK' }
  });

  it('staff see the address, never the name, and the phone only once accepted', async () => {
    asStaff(['services.view'], ['b1']);
    db.serviceRequest.findMany.mockResolvedValue([booking('REQUESTED'), booking('ACCEPTED')]);
    const body = await (await call('/vendor/services/requests')).json();
    expect(db.serviceRequest.findMany.mock.calls[0][0].where.branchId).toEqual({ in: ['b1'] });
    const [requested, accepted] = body.requests;
    expect(requested.address).toBe('5 Awolowo Road');
    expect(requested.customer).toEqual({ name: 'Customer', phone: null });
    expect(accepted.customer).toEqual({ name: 'Customer', phone: '08030000000' });
    expect(JSON.stringify(body)).not.toContain('Ada');
  });

  it('handling a booking on another branch is not found', async () => {
    asStaff(['services.handle'], ['b1']);
    db.serviceRequest.findFirst.mockResolvedValue({ branchId: 'b9' });
    expect((await call('/vendor/services/requests/q1/accept', 'POST')).status).toBe(404);
  });

  it('seeing bookings does not allow handling them', async () => {
    asStaff(['services.view'], null);
    expect((await call('/vendor/services/requests/q1/complete', 'POST', { pin: '1234' })).status).toBe(403);
  });
});

// ── Branches ──────────────────────────────────────────────────────────────────

describe('branches', () => {
  beforeEach(() => {
    db.branch.findFirst.mockResolvedValue({ id: 'b1', vendorId: 'v1', name: 'Ikeja' });
    db.branch.update.mockResolvedValue({ id: 'b1' });
  });

  it('staff list only their branches', async () => {
    db.branch.findMany.mockResolvedValue([]);
    db.vendorProfile.findUnique.mockResolvedValue({ id: 'v1', plan: 'GROWTH', billingModel: 'COMMISSION' });
    await call('/vendor/branches');
    expect(db.branch.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1', id: { in: ['b1'] } });
  });

  it('may pause orders with "Pause orders", but not rename the branch', async () => {
    asStaff(['branches.pause']);
    expect((await call('/vendor/branches/b1', 'PATCH', { acceptingOrders: false })).status).toBe(200);
    expect((await call('/vendor/branches/b1', 'PATCH', { name: 'New name' })).status).toBe(403);
    expect((await call('/vendor/branches/b1', 'PATCH', { openingHours: null })).status).toBe(403);
    expect(db.branch.update).toHaveBeenCalledTimes(1);
  });

  it("another branch is not found", async () => {
    asStaff(['branches.pause', 'branches.hours']);
    db.branch.findFirst.mockResolvedValue({ id: 'b9', vendorId: 'v1' });
    expect((await call('/vendor/branches/b9', 'PATCH', { acceptingOrders: false })).status).toBe(404);
  });
});

// ── Old app builds (/api/staff) ───────────────────────────────────────────────

describe('/api/staff for older app builds', () => {
  beforeEach(() => asStaff(PRESETS[0].permissions, ['b1']));

  it('lists scoped orders with the customer hidden', async () => {
    db.order.findMany.mockResolvedValue([order]);
    const body = await (await call('/staff/orders')).json();
    expect(db.order.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1', branchId: { in: ['b1'] } });
    expect(db.order.findMany.mock.calls[0][0].include.consumer).toBeUndefined();
    expect(body.orders[0].consumer.name).toBe('Customer');
  });

  it('stock toggle writes inStock only, ignoring price and branch', async () => {
    db.gasListing.findFirst.mockResolvedValue({ id: 'l1', branchId: 'b1' });
    db.gasListing.update.mockResolvedValue({ id: 'l1' });
    await call('/staff/listings/l1', 'PATCH', { inStock: false, pricePerKg: 1, branchId: 'b9' });
    expect(db.gasListing.update).toHaveBeenCalledWith({ where: { id: 'l1' }, data: { inStock: false } });
  });

  it('follows the role: no "Accept or reject" means no accepting', async () => {
    asStaff(['orders.view']);
    expect((await call('/staff/orders/o1/accept', 'POST')).status).toBe(403);
  });

  it('someone removed from every team sees empty lists, not an error', async () => {
    db.vendorStaff.findMany.mockResolvedValue([]);
    expect(await (await call('/staff/orders')).json()).toEqual({ orders: [] });
    expect((await call('/staff/orders/o1/accept', 'POST')).status).toBe(404);
  });

  it('a consumer on no team is refused', async () => {
    db.user.findUnique.mockResolvedValue({ ...staffUser, role: 'CONSUMER' });
    db.vendorStaff.findMany.mockResolvedValue([]);
    expect((await call('/staff/orders')).status).toBe(403);
  });
});

// ── The owner's team ──────────────────────────────────────────────────────────

const ROLE = '00000000-0000-4000-8000-0000000000a1';
const B1 = '00000000-0000-4000-8000-0000000000b1';
const B2 = '00000000-0000-4000-8000-0000000000b2';

describe('team (owner only)', () => {
  it('staff can never manage the team', async () => {
    asStaff(['orders.view', 'orders.respond', 'stock.update', 'products.edit', 'prices.edit'], null);
    for (const [path, method] of [
      ['/vendor/team/staff', 'GET'],
      ['/vendor/team/staff', 'POST'],
      ['/vendor/team/roles', 'GET'],
      ['/vendor/team/roles', 'POST']
    ] as const) {
      const res = await call(path, method, method === 'POST' ? {} : undefined);
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe('OWNER_ONLY');
    }
    expect(db.vendorStaff.upsert).not.toHaveBeenCalled();
  });

  describe('invites', () => {
    beforeEach(() => {
      asOwner();
      db.vendorRole.findFirst.mockResolvedValue({ id: ROLE, vendorId: 'v1', name: 'Store keeper' });
      db.branch.findMany.mockResolvedValue([{ id: B1 }, { id: B2 }]);
      db.vendorStaff.findUnique.mockResolvedValue(null);
      db.vendorStaff.upsert.mockResolvedValue({ id: 's9' });
      db.vendorStaff.findUniqueOrThrow.mockResolvedValue({
        id: 's9',
        email: 'new@example.com',
        status: 'INVITED',
        allBranches: false,
        expiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: null,
        createdAt: new Date(),
        user: null,
        role: { id: ROLE, name: 'Store keeper' },
        branches: [{ branch: { id: B2, name: 'Lekki' } }, { branch: { id: B1, name: 'Ikeja' } }],
        vendor: { businessName: 'Gasco' }
      });
      mail.sendStaffInviteEmail.mockResolvedValue(true);
    });

    const invite = (body: object = {}) =>
      call('/vendor/team/staff', 'POST', { email: '  New@Example.COM ', roleId: ROLE, branchIds: [B1, B2, B1], ...body });

    it('stores only the token hash, lower-cases the email and emails the role and branches', async () => {
      const res = await invite();
      expect(res.status).toBe(201);
      const out = await res.json();
      expect(out.emailSent).toBe(true);
      expect(out.staff.scope).toBe('Ikeja, Lekki');

      const arg = db.vendorStaff.upsert.mock.calls[0][0];
      expect(arg.where).toEqual({ vendorId_email: { vendorId: 'v1', email: 'new@example.com' } });
      expect(arg.create).toMatchObject({ vendorId: 'v1', email: 'new@example.com', roleId: ROLE, allBranches: false, status: 'INVITED', invitedById: 'owner' });
      const mailArg = mail.sendStaffInviteEmail.mock.calls[0][0];
      const token = new URL(mailArg.link).searchParams.get('token')!;
      expect(new URL(mailArg.link).pathname).toBe('/accept-invite');
      expect(arg.create.tokenHash).toBe(inviteTokenHash(token));
      expect(JSON.stringify(arg)).not.toContain(token);
      expect(mailArg).toMatchObject({ to: 'new@example.com', businessName: 'Gasco', roleName: 'Store keeper', scope: 'Ikeja, Lekki' });
      // Branches de-duplicated and checked against the business.
      expect(db.branch.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1', id: { in: [B1, B2] } });
      expect(db.vendorStaffBranch.createMany.mock.calls[0][0].data).toEqual([
        { staffId: 's9', branchId: B1 },
        { staffId: 's9', branchId: B2 }
      ]);
    });

    it('re-inviting rotates the token so the old link dies', async () => {
      await invite();
      await invite();
      const [a, b] = db.vendorStaff.upsert.mock.calls.map((c: any) => c[0].update.tokenHash);
      expect(a).not.toBe(b);
    });

    it('still saves the invite and says so when the email could not be sent', async () => {
      mail.sendStaffInviteEmail.mockResolvedValue(false);
      const res = await invite();
      expect(res.status).toBe(201);
      expect((await res.json()).emailSent).toBe(false);
    });

    it("refuses the owner's own email, a bad email, someone already active, and no branches", async () => {
      expect((await invite({ email: 'OWNER@example.com' })).status).toBe(400);
      expect((await invite({ email: 'nope' })).status).toBe(400);
      const none = await invite({ branchIds: [] });
      expect(none.status).toBe(400);
      expect((await none.json()).code).toBe('NO_BRANCHES');
      db.vendorStaff.findUnique.mockResolvedValue({ status: 'ACTIVE' });
      expect((await invite()).status).toBe(409);
      expect(db.vendorStaff.upsert).not.toHaveBeenCalled();
    });

    it("refuses another business's branch or role", async () => {
      db.branch.findMany.mockResolvedValue([{ id: B1 }]);
      const res = await invite();
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('BAD_BRANCH');
      db.vendorRole.findFirst.mockResolvedValue(null);
      expect((await invite()).status).toBe(404);
      expect(db.vendorRole.findFirst).toHaveBeenLastCalledWith({ where: { id: ROLE, vendorId: 'v1', archivedAt: null } });
      expect(db.vendorStaff.upsert).not.toHaveBeenCalled();
    });

    it('"all branches" needs no branch list', async () => {
      expect((await invite({ allBranches: true, branchIds: undefined })).status).toBe(201);
      expect(db.vendorStaff.upsert.mock.calls[0][0].create.allBranches).toBe(true);
      expect(db.vendorStaffBranch.createMany).not.toHaveBeenCalled();
    });

    it('the old per-branch invite makes a Branch manager for that branch', async () => {
      db.branch.findFirst.mockResolvedValue({ id: B1, vendorId: 'v1', name: 'Ikeja' });
      db.vendorRole.findMany.mockResolvedValue(PRESETS.map((p) => ({ presetKey: p.key })));
      db.vendorRole.findFirst.mockImplementation(async ({ where }: any) =>
        where.presetKey === 'BRANCH_MANAGER' || where.id === ROLE ? { id: ROLE, vendorId: 'v1', name: 'Branch manager' } : null
      );
      db.branch.findMany.mockResolvedValue([{ id: B1 }]);
      const res = await call(`/vendor/branches/${B1}/staff`, 'POST', { email: 'mgr2@example.com' });
      expect(res.status).toBe(201);
      expect(db.vendorStaff.upsert.mock.calls[0][0].create).toMatchObject({ roleId: ROLE, allBranches: false });
      expect(db.vendorStaffBranch.createMany.mock.calls[0][0].data).toEqual([{ staffId: 's9', branchId: B1 }]);
    });
  });

  describe('roles', () => {
    beforeEach(() => asOwner());

    it('seeds the presets once, then lists live roles', async () => {
      db.vendorRole.findMany.mockResolvedValueOnce([{ presetKey: 'BRANCH_MANAGER' }]).mockResolvedValueOnce([]);
      db.vendorRole.create.mockResolvedValue({});
      await call('/vendor/team/roles');
      const created = db.vendorRole.create.mock.calls.map((c: any) => c[0].data.presetKey);
      expect(created).toEqual(PRESETS.filter((p) => p.key !== 'BRANCH_MANAGER').map((p) => p.key));
      expect(db.vendorRole.findMany.mock.calls[1][0].where).toEqual({ vendorId: 'v1', archivedAt: null });
    });

    it('cleans permissions and needs at least one', async () => {
      db.vendorRole.create.mockImplementation(async ({ data }: any) => ({ id: 'r9', ...data, _count: { staff: 0 } }));
      const res = await call('/vendor/team/roles', 'POST', { name: 'Cashier', permissions: ['orders.respond', 'delete.everything'] });
      expect(res.status).toBe(201);
      expect(db.vendorRole.create.mock.calls[0][0].data.permissions).toEqual(['orders.view', 'orders.respond']);
      expect((await call('/vendor/team/roles', 'POST', { name: 'Nothing', permissions: ['delete.everything'] })).status).toBe(400);
    });

    it('a duplicate name is a clear 409', async () => {
      const { Prisma } = await import('@prisma/client');
      db.vendorRole.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
      const res = await call('/vendor/team/roles', 'POST', { name: 'Sales', permissions: ['orders.view'] });
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('ROLE_NAME_TAKEN');
    });

    it('a role someone holds cannot be removed', async () => {
      db.vendorRole.findFirst.mockResolvedValue({ id: 'r1', vendorId: 'v1' });
      db.vendorStaff.count.mockResolvedValue(2);
      const res = await call('/vendor/team/roles/r1', 'DELETE');
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('ROLE_IN_USE');
      expect(db.vendorRole.update).not.toHaveBeenCalled();
    });
  });

  it('revoking keeps the row and ends access', async () => {
    asOwner();
    db.vendorStaff.findFirst.mockResolvedValue({ id: 's1', vendorId: 'v1', status: 'ACTIVE' });
    expect((await call('/vendor/team/staff/s1', 'DELETE')).status).toBe(200);
    expect(db.vendorStaff.findFirst).toHaveBeenCalledWith({ where: { id: 's1', vendorId: 'v1' } });
    const arg = db.vendorStaff.update.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 's1' });
    expect(arg.data).toMatchObject({ status: 'REVOKED', tokenHash: null });
    expect(arg.data.revokedAt).toBeInstanceOf(Date);
  });
});

// ── Who hears about a new order ───────────────────────────────────────────────

describe('order notifications', () => {
  it('go to the owner and to staff who handle orders on that branch', async () => {
    const { vendorPeople } = await import('../src/lib/dispatch');
    db.vendorProfile.findUnique.mockResolvedValue({ userId: 'owner' });
    db.vendorStaff.findMany.mockResolvedValue([{ userId: 'm1' }]);
    expect(await vendorPeople({ vendorId: 'v1', branchId: 'b1' })).toEqual(['owner', 'm1']);
    expect(db.vendorStaff.findMany.mock.calls[0][0].where).toEqual({
      vendorId: 'v1',
      status: 'ACTIVE',
      userId: { not: null },
      role: { permissions: { hasSome: ['orders.view', 'orders.respond'] } },
      OR: [{ allBranches: true }, { branches: { some: { branchId: 'b1' } } }]
    });
  });
});
