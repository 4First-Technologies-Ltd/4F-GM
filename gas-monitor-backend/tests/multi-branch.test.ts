import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { nearestBranch } from '../src/lib/services';

/**
 * Several branches at once (2026-12-13): products are copied per branch (each copy its own stock
 * and price, linked by copyGroupId); a service lists its branches and each booking records the
 * branch that serves it.
 */

const db = vi.hoisted(() => {
  const m: any = {
    user: { findUnique: vi.fn() },
    vendorProfile: { findUnique: vi.fn(), update: vi.fn() },
    vendorStaff: { updateMany: vi.fn(), findMany: vi.fn() },
    branch: { findFirst: vi.fn(), findMany: vi.fn() },
    gasListing: { create: vi.fn(), count: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
    serviceListing: { create: vi.fn(), count: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    serviceListingBranch: { deleteMany: vi.fn(), createMany: vi.fn() }
  };
  m.$transaction = vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(m) : Promise.all(arg)));
  return m;
});
const storage = vi.hoisted(() => ({ deleteImage: vi.fn() }));
const limits = vi.hoisted(() => ({ planLimitsFor: vi.fn() }));
let authedUser = { sub: 'owner', email: 'owner@example.com' };

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/subscriptions', async (orig) => ({ ...(await orig<any>()), planLimitsFor: limits.planLimitsFor }));
vi.mock('../src/lib/storage', async (orig) => ({ ...(await orig<any>()), deleteImage: storage.deleteImage }));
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
  const { default: services } = await import('../src/routes/vendorServices');
  const app = express();
  app.use(express.json());
  app.use('/vendor/services', services);
  app.use('/vendor', vendor);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const call = (path: string, method = 'GET', body?: unknown) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

const B1 = '00000000-0000-4000-8000-0000000000b1';
const B2 = '00000000-0000-4000-8000-0000000000b2';
const B3 = '00000000-0000-4000-8000-0000000000b3';
const branch = (id: string, over: object = {}) => ({ id, vendorId: 'v1', name: id.slice(-2), isActive: true, suspendedAt: null, isMain: id === B1, ...over });

const owner = { id: 'owner', email: 'owner@example.com', emailVerified: true, isSuspended: false, lastActiveRole: 'VENDOR', activeVendorStaffId: null, vendorProfile: { id: 'v1', businessName: 'Gasco' } };
const asOwner = () => {
  authedUser = { sub: 'owner', email: 'owner@example.com' };
  db.user.findUnique.mockResolvedValue(owner);
};
const asStaff = (permissions: string[], branches: string[]) => {
  authedUser = { sub: 'm1', email: 'mgr@example.com' };
  db.user.findUnique.mockResolvedValue({ ...owner, id: 'm1', lastActiveRole: null, vendorProfile: null });
  db.vendorStaff.findMany.mockResolvedValue([
    { id: 's1', vendorId: 'v1', allBranches: false, vendor: { businessName: 'Gasco' }, role: { id: 'r', name: 'Sales', permissions }, branches: branches.map((branchId) => ({ branchId })) }
  ]);
};

const gasBody = { gasType: 'COOKING', pricePerKg: 950, cylinderSizes: ['12.5kg'] };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (arg: any) => (typeof arg === 'function' ? arg(db) : Promise.all(arg)));
  db.vendorStaff.updateMany.mockResolvedValue({ count: 0 });
  db.vendorProfile.findUnique.mockResolvedValue({ id: 'v1', status: 'APPROVED', billingModel: 'COMMISSION', businessTypes: ['GAS'] });
  limits.planLimitsFor.mockResolvedValue({ maxBranches: 5, maxListings: null });
  db.gasListing.count.mockResolvedValue(0);
  db.gasListing.create.mockImplementation(async ({ data }: any) => ({ id: `l-${data.branchId.slice(-2)}`, imageKey: null, ...data }));
  db.branch.findMany.mockImplementation(async ({ where }: any) => where.id.in.map((id: string) => branch(id)));
  asOwner();
});

describe('a product at several branches', () => {
  it('creates one linked copy per branch, in the order chosen', async () => {
    const res = await call('/vendor/listings', 'POST', { ...gasBody, branchIds: [B2, B1, B2] });
    expect(res.status).toBe(201);
    const made = db.gasListing.create.mock.calls.map((c: any) => c[0].data);
    expect(made.map((d: any) => d.branchId)).toEqual([B2, B1]);
    expect(made[0].copyGroupId).toBeTruthy();
    expect(made[1].copyGroupId).toBe(made[0].copyGroupId);
    expect(made[0]).not.toHaveProperty('branchIds');
    const body = await res.json();
    expect(body.listing.branchId).toBe(B2);
    expect(body.listings).toHaveLength(2);
  });

  it('stores the vendor\'s own sizes tidied, and refuses one out of range', async () => {
    await call('/vendor/listings', 'POST', { ...gasBody, cylinderSizes: ['45', 3, '12.5kg'], otherSizes: 'Bulk tank', branchIds: [B1] });
    expect(db.gasListing.create.mock.calls[0][0].data).toMatchObject({ cylinderSizes: ['3 kg', '12.5 kg', '45 kg'], otherSizes: 'Bulk tank' });
    const res = await call('/vendor/listings', 'POST', { ...gasBody, cylinderSizes: ['1500'], branchIds: [B1] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/0.5 and 1,000 kg/);
  });

  it('a single branch is not a group', async () => {
    await call('/vendor/listings', 'POST', { ...gasBody, branchIds: [B1] });
    expect(db.gasListing.create.mock.calls[0][0].data.copyGroupId).toBeNull();
  });

  it('refuses a closed branch or another business\'s', async () => {
    db.branch.findMany.mockResolvedValue([branch(B1), branch(B2, { isActive: false })]);
    expect((await call('/vendor/listings', 'POST', { ...gasBody, branchIds: [B1, B2] })).status).toBe(400);
    db.branch.findMany.mockResolvedValue([branch(B1)]);
    expect((await call('/vendor/listings', 'POST', { ...gasBody, branchIds: [B1, B3] })).status).toBe(400);
    expect(db.gasListing.create).not.toHaveBeenCalled();
  });

  it('staff can only add to their own branches', async () => {
    asStaff(['products.edit', 'prices.edit'], [B1]);
    expect((await call('/vendor/listings', 'POST', { ...gasBody, branchIds: [B1, B2] })).status).toBe(400);
    expect((await call('/vendor/listings', 'POST', { ...gasBody, branchIds: [B1] })).status).toBe(201);
  });

  it('every copy counts against a plan\'s listing limit', async () => {
    limits.planLimitsFor.mockResolvedValue({ maxBranches: 5, maxListings: 10 });
    db.gasListing.count.mockResolvedValue(9);
    const res = await call('/vendor/listings', 'POST', { ...gasBody, branchIds: [B1, B2] });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('LISTING_LIMIT');
  });

  it('accessories are copied the same way', async () => {
    await call('/vendor/listings', 'POST', { kind: 'ACCESSORY', title: 'Regulator', accessoryCategory: 'REGULATOR', price: 4500, branchIds: [B1, B2] });
    const made = db.gasListing.create.mock.calls.map((c: any) => c[0].data);
    expect(made.map((d: any) => [d.kind, d.branchId])).toEqual([['ACCESSORY', B1], ['ACCESSORY', B2]]);
    expect(made[1].copyGroupId).toBe(made[0].copyGroupId);
  });
});

describe('"Apply to all branches"', () => {
  const listing = { id: 'l1', vendorId: 'v1', branchId: B1, kind: 'GAS', copyGroupId: 'g1', cylinderSizes: ['12.5kg'], sellsLoose: false, imageKey: 'listing-images/v1/a.jpg', imageKeys: [] };

  beforeEach(() => {
    db.gasListing.findFirst.mockResolvedValue(listing);
    db.gasListing.update.mockImplementation(async ({ data }: any) => ({ ...listing, ...data }));
    db.gasListing.findMany.mockResolvedValue([
      { id: 'l2', branchId: B2, imageKey: 'listing-images/v1/a.jpg', imageKeys: [] },
      { id: 'l3', branchId: B3, imageKey: 'listing-images/v1/a.jpg', imageKeys: [] }
    ]);
    db.gasListing.updateMany.mockResolvedValue({ count: 2 });
  });

  it('copies the price and details but never stock or branch', async () => {
    const res = await call('/vendor/listings/l1', 'PATCH', { pricePerKg: 1000, customName: 'Premium', inStock: false, applyToCopies: true });
    expect((await res.json()).copiesUpdated).toBe(2);
    expect(db.gasListing.findMany.mock.calls[0][0].where).toEqual({ copyGroupId: 'g1', vendorId: 'v1', id: { not: 'l1' } });
    const arg = db.gasListing.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: { in: ['l2', 'l3'] } });
    expect(arg.data).toEqual({ pricePerKg: 1000, customName: 'Premium' });
  });

  it('is off unless asked', async () => {
    await call('/vendor/listings/l1', 'PATCH', { pricePerKg: 1000 });
    expect(db.gasListing.updateMany).not.toHaveBeenCalled();
  });

  it('staff reach only the copies on their branches, and need no extra permission to ask', async () => {
    asStaff(['prices.edit'], [B1, B2]);
    await call('/vendor/listings/l1', 'PATCH', { pricePerKg: 1000, applyToCopies: true });
    expect(db.gasListing.updateMany.mock.calls[0][0].where).toEqual({ id: { in: ['l2'] } });
  });
});

describe('shared photos', () => {
  it('deleting one copy keeps a photo the others still use', async () => {
    db.gasListing.findFirst.mockResolvedValue({ id: 'l1', vendorId: 'v1', imageKey: 'k.jpg', imageKeys: ['g.jpg'] });
    db.gasListing.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    expect((await call('/vendor/listings/l1', 'DELETE')).status).toBe(200);
    expect(storage.deleteImage).toHaveBeenCalledTimes(1);
    expect(storage.deleteImage).toHaveBeenCalledWith('g.jpg');
  });
});

describe('a service at several branches', () => {
  const svc = { category: 'LEAK_CHECK', title: 'Leak check', calloutFee: 2000 };

  beforeEach(() => {
    db.serviceListing.count.mockResolvedValue(0);
    db.serviceListing.create.mockImplementation(async ({ data }: any) => ({
      id: 's1',
      imageKey: null,
      ...data,
      branches: (data.branches?.create ?? []).map((b: any) => ({ branchId: b.branchId }))
    }));
  });

  it('records each branch, and the first as the legacy branch', async () => {
    const res = await call('/vendor/services', 'POST', { ...svc, branchIds: [B2, B1] });
    expect(res.status).toBe(201);
    const data = db.serviceListing.create.mock.calls[0][0].data;
    expect(data.branches).toEqual({ create: [{ branchId: B2 }, { branchId: B1 }] });
    expect(data.branchId).toBe(B2);
    expect((await res.json()).service.branchIds).toEqual([B2, B1]);
  });

  it('no branches = the whole business, which branch staff cannot choose', async () => {
    expect((await call('/vendor/services', 'POST', { ...svc, branchIds: [] })).status).toBe(201);
    expect(db.serviceListing.create.mock.calls[0][0].data.branchId).toBeNull();
    asStaff(['services.edit'], [B1]);
    expect((await call('/vendor/services', 'POST', { ...svc, branchIds: [] })).status).toBe(400);
    expect((await call('/vendor/services', 'POST', { ...svc, branchIds: [B1, B2] })).status).toBe(400);
  });

  it('staff see a shared service but may change it only if all its branches are theirs', async () => {
    asStaff(['services.edit'], [B1]);
    db.serviceListing.findFirst.mockResolvedValue({ id: 's1', vendorId: 'v1', imageKey: null, branches: [{ branchId: B1 }, { branchId: B2 }] });
    const res = await call('/vendor/services/s1', 'PATCH', { calloutFee: 2500 });
    expect(res.status).toBe(403);
    expect(db.serviceListing.update).not.toHaveBeenCalled();

    db.serviceListing.findFirst.mockResolvedValue({ id: 's1', vendorId: 'v1', imageKey: null, branches: [{ branchId: B2 }] });
    expect((await call('/vendor/services/s1', 'PATCH', { calloutFee: 2500 })).status).toBe(404);
  });

  it('changing the branches replaces the list', async () => {
    db.serviceListing.findFirst.mockResolvedValue({ id: 's1', vendorId: 'v1', imageKey: null, branches: [{ branchId: B1 }] });
    db.serviceListing.update.mockImplementation(async ({ data }: any) => ({ id: 's1', imageKey: null, ...data, branches: [{ branchId: B1 }, { branchId: B3 }] }));
    db.branch.findMany.mockResolvedValue([branch(B1), branch(B3)]);
    expect((await call('/vendor/services/s1', 'PATCH', { branchIds: [B1, B3] })).status).toBe(200);
    expect(db.serviceListingBranch.deleteMany).toHaveBeenCalledWith({ where: { serviceId: 's1' } });
    expect(db.serviceListingBranch.createMany.mock.calls[0][0].data).toEqual([
      { serviceId: 's1', branchId: B1 },
      { serviceId: 's1', branchId: B3 }
    ]);
    expect(db.serviceListing.update.mock.calls[0][0].data.branchId).toBe(B1);
  });

  it('staff list the services offered from their branches', async () => {
    asStaff(['services.view'], [B1]);
    db.serviceListing.findMany.mockResolvedValue([]);
    await call('/vendor/services');
    expect(db.serviceListing.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1', branches: { some: { branchId: { in: [B1] } } } });
  });
});

describe('which branch serves a visit', () => {
  const b = (id: string, lat: number | null, lng: number | null) => ({ id, lat, lng });

  it('is the nearest branch with a known position', () => {
    const branches = [b('ikeja', 6.6018, 3.3515), b('lekki', 6.4474, 3.4703), b('unknown', null, null)];
    expect(nearestBranch(branches, { lat: 6.44, lng: 3.47 })?.id).toBe('lekki');
    expect(nearestBranch(branches, { lat: 6.6, lng: 3.35 })?.id).toBe('ikeja');
  });

  it('falls back to the first without a position, and to none without branches', () => {
    expect(nearestBranch([b('a', 1, 1), b('c', 2, 2)], null)?.id).toBe('a');
    expect(nearestBranch([b('x', null, null)], { lat: 6, lng: 3 })?.id).toBe('x');
    expect(nearestBranch([], { lat: 6, lng: 3 })).toBeNull();
  });
});
