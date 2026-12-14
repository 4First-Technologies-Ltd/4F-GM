import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

/**
 * Business support inbox (vendor staff roles, step 3): the owner and staff with "Contact 4FG
 * support" open and follow tickets with 4FG; 4FG's replies notify them.
 */

const db = vi.hoisted(() => {
  const m: any = {
    user: { findUnique: vi.fn() },
    vendorProfile: { findUnique: vi.fn() },
    vendorStaff: { updateMany: vi.fn(), findMany: vi.fn() },
    ticket: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    ticketMessage: { create: vi.fn() },
    order: { findFirst: vi.fn() },
    notification: { createMany: vi.fn() },
    pushToken: { findMany: vi.fn() }
  };
  m.$transaction = vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(m) : Promise.all(arg)));
  return m;
});
const push = vi.hoisted(() => vi.fn());
let authedUser = { sub: 'm1', email: 'sup@example.com' };

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/expoPush', () => ({ sendExpoPush: push }));
vi.mock('../src/lib/security', async (orig) => {
  const pass = (_req: any, _res: any, next: any) => next();
  return { ...(await orig<any>()), supportTicketLimiter: pass, chatLimiter: pass };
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
  const { default: router } = await import('../src/routes/vendorSupport');
  const app = express();
  app.use(express.json());
  app.use('/support', router);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/support`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const call = (path: string, method = 'GET', body?: unknown) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

const staffUser = { id: 'm1', email: 'sup@example.com', emailVerified: true, isSuspended: false, lastActiveRole: null, activeVendorStaffId: null, vendorProfile: null };
const asStaff = (permissions: string[], branches: string[] | null = ['b1']) => {
  db.user.findUnique.mockImplementation(async ({ select }: any) =>
    select?.vendorProfile ? staffUser : { name: 'Sola Support', email: 'sup@example.com' }
  );
  db.vendorStaff.findMany.mockResolvedValue([
    {
      id: 's1',
      vendorId: 'v1',
      allBranches: branches === null,
      vendor: { businessName: 'Gasco' },
      role: { id: 'r1', name: 'Support', permissions },
      branches: (branches ?? []).map((branchId) => ({ branchId }))
    }
  ]);
};

const T1 = '00000000-0000-4000-8000-0000000000c1';
const O1 = '00000000-0000-4000-8000-0000000000d1';
const thread = (over: object = {}) => ({
  id: T1,
  number: 42,
  subject: 'Payout missing',
  status: 'PENDING',
  messages: [
    { id: 'a', author: 'REQUESTER', authorName: 'Sola Support', body: 'Where is it?', createdAt: new Date() },
    { id: 'b', author: 'ADMIN', authorName: 'Tunde (4FG)', body: 'Looking now', createdAt: new Date() }
  ],
  ...over
});

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (arg: any) => (typeof arg === 'function' ? arg(db) : Promise.all(arg)));
  db.vendorStaff.updateMany.mockResolvedValue({ count: 0 });
  asStaff(['support.tickets', 'orders.view']);
});

describe('who may use it', () => {
  it('needs "Contact 4FG support"', async () => {
    asStaff(['orders.view']);
    const res = await call('');
    expect(res.status).toBe(403);
    expect(db.ticket.findMany).not.toHaveBeenCalled();
  });

  it('lists only this business\'s tickets', async () => {
    db.ticket.findMany.mockResolvedValue([]);
    await call('?status=open');
    expect(db.ticket.findMany.mock.calls[0][0].where).toEqual({ vendorId: 'v1', status: { in: ['OPEN', 'PENDING'] } });
  });
});

describe('opening a ticket', () => {
  beforeEach(() => {
    db.ticket.create.mockResolvedValue({ id: T1, number: 42 });
    db.ticket.findFirst.mockResolvedValue(thread({ messages: [] }));
  });

  it('records the business, the person and their role, on the BUSINESS channel', async () => {
    db.user.findUnique.mockImplementation(async ({ select, where }: any) =>
      select?.vendorProfile ? staffUser : where?.email ? { id: 'm1' } : { name: 'Sola Support', email: 'sup@example.com' }
    );
    const res = await call('', 'POST', { subject: 'Payout missing', category: 'PAYMENT', message: 'Our payout for last week has not arrived.' });
    expect(res.status).toBe(201);
    const data = db.ticket.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      channel: 'BUSINESS',
      category: 'PAYMENT',
      vendorId: 'v1',
      openedByRole: 'Support',
      requesterName: 'Sola Support',
      requesterEmail: 'sup@example.com'
    });
    expect(data.messages.create).toMatchObject({ author: 'REQUESTER', body: 'Our payout for last week has not arrived.' });
  });

  it("refuses an order from another business or branch", async () => {
    db.order.findFirst.mockResolvedValue(null);
    const res = await call('', 'POST', { subject: 'Order issue', message: 'This order never got a rider.', orderId: O1 });
    expect(res.status).toBe(400);
    expect(db.order.findFirst.mock.calls[0][0].where).toEqual({ id: O1, vendorId: 'v1', branchId: { in: ['b1'] } });
    expect(db.ticket.create).not.toHaveBeenCalled();
  });

  it('refuses an empty-ish message', async () => {
    expect((await call('', 'POST', { subject: 'Help', message: 'hi' })).status).toBe(400);
  });
});

describe('the thread', () => {
  it('never shows internal notes, and marks who wrote what', async () => {
    db.ticket.findFirst.mockResolvedValue(thread());
    const body = await (await call(`/${T1}`)).json();
    const q = db.ticket.findFirst.mock.calls[0][0];
    expect(q.where).toEqual({ id: T1, vendorId: 'v1' });
    expect(q.select.messages.where).toEqual({ internal: false });
    expect(body.ticket.messages.map((m: any) => m.fromBusiness)).toEqual([true, false]);
    // Agents are first names to a business; never the panel's internal labels or admin ids.
    expect(body.ticket.messages[1].authorName).toBe('Tunde');
    expect(JSON.stringify(body)).not.toContain('authorId');
  });

  it('names the shared env login and the system plainly', async () => {
    const { agentName } = await import('../src/lib/businessSupport');
    expect(agentName({ author: 'ADMIN', authorName: 'Root (shared env login)', authorId: 'root' })).toBe('4FG support');
    expect(agentName({ author: 'SYSTEM', authorName: '4FG system' })).toBe('4FG support');
    expect(agentName({ author: 'REQUESTER', authorName: 'Sola Support' })).toBe('Sola Support');
  });

  it("another business's ticket is not found", async () => {
    db.ticket.findFirst.mockResolvedValue(null);
    expect((await call(`/${T1}`)).status).toBe(404);
  });

  it('a reply reopens the ticket for 4FG', async () => {
    db.ticket.findFirst.mockResolvedValueOnce({ id: T1, status: 'RESOLVED' }).mockResolvedValueOnce(thread());
    expect((await call(`/${T1}/messages`, 'POST', { body: 'Still not paid' })).status).toBe(201);
    expect(db.ticketMessage.create.mock.calls[0][0].data).toMatchObject({ ticketId: T1, author: 'REQUESTER', authorId: 'm1', body: 'Still not paid' });
    expect(db.ticket.update.mock.calls[0][0].data).toMatchObject({ status: 'OPEN', resolvedAt: null });
  });

  it('a closed ticket takes no more replies', async () => {
    db.ticket.findFirst.mockResolvedValue({ id: T1, status: 'CLOSED' });
    expect((await call(`/${T1}/messages`, 'POST', { body: 'Hello?' })).status).toBe(409);
    expect(db.ticketMessage.create).not.toHaveBeenCalled();
  });
});

describe("4FG's reply", () => {
  it('notifies the person who opened it and the owner, once each', async () => {
    const { notifyBusinessOfReply } = await import('../src/lib/businessSupport');
    db.vendorProfile.findUnique.mockResolvedValue({ userId: 'owner' });
    db.pushToken.findMany.mockResolvedValue([{ token: 'ExponentPushToken[x]' }]);
    await notifyBusinessOfReply({ id: T1, number: 42, vendorId: 'v1', requesterId: 'm1' });
    const rows = db.notification.createMany.mock.calls[0][0].data;
    expect(rows.map((r: any) => r.userId)).toEqual(['m1', 'owner']);
    expect(rows[0]).toMatchObject({ kind: 'SUPPORT', refId: T1 });
    expect(push).toHaveBeenCalledWith([{ token: 'ExponentPushToken[x]' }], expect.stringContaining('#42'), expect.any(String), { kind: 'SUPPORT', ticketId: T1 }, 'support');

    vi.clearAllMocks();
    await notifyBusinessOfReply({ id: T1, number: 42, vendorId: 'v1', requesterId: 'owner' });
    expect(db.notification.createMany.mock.calls[0][0].data).toHaveLength(1);
  });

  it('does nothing for an ordinary customer ticket', async () => {
    const { notifyBusinessOfReply } = await import('../src/lib/businessSupport');
    await notifyBusinessOfReply({ id: T1, number: 7, vendorId: null, requesterId: 'c1' });
    expect(db.notification.createMany).not.toHaveBeenCalled();
  });
});
