import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const db = vi.hoisted(() => ({
  vendorStaff: { findMany: vi.fn(), count: vi.fn() }
}));

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/middleware/requireAdmin', () => ({
  requireAdmin: (req: any, _res: any, next: any) => {
    req.admin = { adminId: 'a1', name: 'Support', username: 's@example.com', role: 'SUPPORT' };
    next();
  }
}));

let server: Server;
let base: string;

beforeAll(async () => {
  const { default: router } = await import('../src/routes/admin/branchStaff');
  const app = express();
  app.use('/staff', router);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/staff`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const row = (over: object) => ({
  id: 's1',
  email: 'm@example.com',
  status: 'ACTIVE',
  expiresAt: new Date(Date.now() + 86_400_000),
  createdAt: new Date(),
  updatedAt: new Date(),
  user: { id: 'u1', name: 'Mgr', isSuspended: false, emailVerified: true },
  allBranches: false,
  revokedAt: null,
  vendor: { id: 'v1', businessName: 'Acme' },
  role: { id: 'r1', name: 'Branch manager', permissions: ['orders.respond', 'made.up'] },
  branches: [{ branch: { id: 'b2', name: 'Lekki' } }, { branch: { id: 'b1', name: 'Ikeja' } }],
  ...over
});

beforeEach(() => {
  vi.clearAllMocks();
  db.vendorStaff.count.mockResolvedValue(0);
  db.vendorStaff.findMany.mockResolvedValue([]);
});

const where = () => db.vendorStaff.findMany.mock.calls[0][0].where;

describe('GET /admin/branch-staff', () => {
  it('lists with pagination and no filters by default', async () => {
    db.vendorStaff.findMany.mockResolvedValue([row({})]);
    db.vendorStaff.count.mockResolvedValue(1);
    const body = await (await fetch(base)).json();
    expect(body.pagination.total).toBe(1);
    expect(where()).toEqual({});
  });

  it('shows an invite past its expiry as EXPIRED, but not an active row', async () => {
    const past = new Date(Date.now() - 1000);
    db.vendorStaff.findMany.mockResolvedValue([
      row({ id: 'a', status: 'INVITED', expiresAt: past, user: null }),
      row({ id: 'b', status: 'INVITED' }),
      row({ id: 'c', status: 'ACTIVE', expiresAt: past })
    ]);
    const { data } = await (await fetch(base)).json();
    expect(data.map((r: any) => r.displayStatus)).toEqual(['EXPIRED', 'INVITED', 'ACTIVE']);
  });

  it('filters EXPIRED and INVITED by expiry, not just status', async () => {
    await fetch(`${base}?status=EXPIRED`);
    expect(where().AND[0]).toMatchObject({ status: 'INVITED', expiresAt: { lte: expect.any(Date) } });
    db.vendorStaff.findMany.mockClear();
    await fetch(`${base}?status=INVITED`);
    expect(where().AND[0]).toMatchObject({ status: 'INVITED', expiresAt: { gt: expect.any(Date) } });
  });

  it('ignores an unknown status instead of passing it to Prisma', async () => {
    await fetch(`${base}?status=DROP`);
    expect(where()).toEqual({});
  });

  it('searches person, role, branch and business', async () => {
    await fetch(`${base}?q=acme`);
    const or = where().AND[0].OR;
    expect(or).toHaveLength(5);
    expect(JSON.stringify(or)).toContain('businessName');
    expect(JSON.stringify(or)).toContain('role');
  });

  it('shows the role with known permissions only, and the branches by name', async () => {
    db.vendorStaff.findMany.mockResolvedValue([row({}), row({ id: 's2', allBranches: true, branches: [] })]);
    const { data } = await (await fetch(base)).json();
    // orders.respond implies orders.view; an unknown key is dropped.
    expect(data[0].role.permissions).toEqual(['orders.view', 'orders.respond']);
    expect(data[0].branches.map((b: any) => b.name)).toEqual(['Ikeja', 'Lekki']);
    expect(data[0].scope).toBe('Ikeja, Lekki');
    expect(data[1].scope).toBe('All branches');
  });

  it('whitelists the sort field', async () => {
    await fetch(`${base}?sort=password&dir=asc`);
    expect(db.vendorStaff.findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: 'asc' });
  });

  it('never selects the password hash or tokens from the user', async () => {
    await fetch(base);
    const userSelect = db.vendorStaff.findMany.mock.calls[0][0].select.user.select;
    expect(Object.keys(userSelect).sort()).toEqual(['emailVerified', 'id', 'isSuspended', 'name']);
  });
});
