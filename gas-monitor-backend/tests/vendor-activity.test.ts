import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

/** The owner's Team → Activity (vendor staff roles, step 5). */

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  vendorStaff: { updateMany: vi.fn(), findMany: vi.fn() },
  userActivityLog: { findMany: vi.fn(), create: vi.fn() }
}));
let authedUser = { sub: 'owner', email: 'owner@example.com' };

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/middleware/requireAuth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = authedUser;
    next();
  }
}));

let server: Server;
let base: string;
beforeAll(async () => {
  const { default: team } = await import('../src/routes/vendorTeam');
  const { userActivityMiddleware } = await import('../src/lib/userActivity');
  const app = express();
  app.use(express.json());
  app.use(userActivityMiddleware);
  app.use('/api/vendor/team', team);
  // A stand-in for a staff action on a shared vendor route: the real routes set req.vendorActor the same way.
  app.post('/api/vendor/orders/:id/accept', (req: any, res) => {
    req.user = { sub: 'm1', email: 'mgr@example.com' };
    req.vendorActor = { vendorId: 'v1', isOwner: false };
    res.json({ ok: true });
  });
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const owner = {
  id: 'owner',
  email: 'owner@example.com',
  emailVerified: true,
  isSuspended: false,
  lastActiveRole: 'VENDOR',
  activeVendorStaffId: null,
  vendorProfile: { id: 'v1', businessName: 'Gasco' }
};

beforeEach(() => {
  vi.resetAllMocks();
  authedUser = { sub: 'owner', email: 'owner@example.com' };
  db.user.findUnique.mockResolvedValue(owner);
  db.vendorStaff.updateMany.mockResolvedValue({ count: 0 });
  db.userActivityLog.findMany.mockResolvedValue([]);
});

const row = (i: number, over: object = {}) => ({
  id: `a${i}`,
  userId: 'm1',
  actorName: 'Kemi Keeper',
  actorRole: 'BRANCH_MANAGER',
  action: 'ORDER_ACCEPTED',
  summary: 'Accepted order #0f3a9c2e',
  client: 'web',
  createdAt: new Date(Date.UTC(2026, 11, 13, 12, 0, 60 - i)),
  ...over
});

describe('GET /api/vendor/team/activity', () => {
  it('is the owner\'s only', async () => {
    authedUser = { sub: 'm1', email: 'mgr@example.com' };
    db.user.findUnique.mockResolvedValue({ ...owner, id: 'm1', vendorProfile: null, lastActiveRole: null });
    db.vendorStaff.findMany.mockResolvedValue([
      { id: 's1', vendorId: 'v1', allBranches: true, vendor: { businessName: 'Gasco' }, role: { id: 'r', name: 'Sales', permissions: ['orders.view'] }, branches: [] }
    ]);
    const res = await fetch(`${base}/api/vendor/team/activity`);
    expect(res.status).toBe(403);
    expect(db.userActivityLog.findMany).not.toHaveBeenCalled();
  });

  it('reads this business only, newest first, without IPs or emails', async () => {
    db.userActivityLog.findMany.mockResolvedValue([row(1), row(2, { actorRole: 'VENDOR', actorName: 'Olu Owner' })]);
    const body = await (await fetch(`${base}/api/vendor/team/activity?userId=m1`)).json();
    const q = db.userActivityLog.findMany.mock.calls[0][0];
    expect(q.where).toEqual({ vendorId: 'v1', userId: 'm1' });
    expect(q.orderBy).toEqual({ createdAt: 'desc' });
    expect(Object.keys(q.select)).not.toContain('ipAddress');
    expect(Object.keys(q.select)).not.toContain('actorEmail');
    expect(body.entries.map((e: any) => e.asOwner)).toEqual([false, true]);
    expect(body.nextBefore).toBeNull();
  });

  it('pages back by time', async () => {
    db.userActivityLog.findMany.mockResolvedValue([row(1), row(2), row(3)]);
    const body = await (await fetch(`${base}/api/vendor/team/activity?limit=2&before=2026-12-13T13:00:00.000Z`)).json();
    const q = db.userActivityLog.findMany.mock.calls[0][0];
    expect(q.take).toBe(3);
    expect(q.where.createdAt.lt).toEqual(new Date('2026-12-13T13:00:00.000Z'));
    expect(body.entries).toHaveLength(2);
    expect(body.nextBefore).toBe(body.entries[1].createdAt);
  });
});

describe('recording', () => {
  it('stamps the business on staff actions, so the owner sees them', async () => {
    db.user.findUnique.mockResolvedValue({ name: 'Kemi Keeper', email: 'mgr@example.com', role: 'BRANCH_MANAGER', lastActiveRole: null });
    db.userActivityLog.create.mockResolvedValue({});
    authedUser = { sub: 'm1', email: 'mgr@example.com' };
    await fetch(`${base}/api/vendor/orders/o1/accept`, { method: 'POST' });
    await vi.waitFor(() => expect(db.userActivityLog.create).toHaveBeenCalled());
    expect(db.userActivityLog.create.mock.calls[0][0].data).toMatchObject({ vendorId: 'v1', actorRole: 'BRANCH_MANAGER', action: 'ORDER_ACCEPTED' });
  });
});
