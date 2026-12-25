import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const db = vi.hoisted(() => ({
  vendorProfile: { findUnique: vi.fn(), update: vi.fn() }
}));
const audit = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/audit', () => ({ writeAuditLog: audit }));
vi.mock('../src/middleware/requireAdmin', () => {
  const pass = (req: any, _res: any, next: any) => {
    req.admin = { adminId: 'a1', name: 'Ops', username: 'ops@example.com', role: 'OPERATIONS' };
    next();
  };
  return { requireAdmin: pass, requireOperations: pass, requireSuperAdmin: pass };
});

let server: Server;
let base: string;

beforeAll(async () => {
  const { default: vendors } = await import('../src/routes/admin/vendors');
  const app = express();
  app.use(express.json());
  app.use('/vendors', vendors);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const patch = (body: unknown) =>
  fetch(`${base}/vendors/v1/commission`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });

const vendor = { id: 'v1', businessName: 'Acme Gas', plan: 'GROWTH', customCommissionPercent: null };

beforeEach(() => {
  vi.clearAllMocks();
  db.vendorProfile.findUnique.mockResolvedValue(vendor);
  db.vendorProfile.update.mockImplementation(async ({ data }: any) => ({ ...vendor, ...data }));
});

describe('commissionPercentFor', () => {
  it('uses the plan rate unless a custom rate is set, and keeps a custom 0', async () => {
    const { commissionPercentFor } = await import('../src/lib/plans');
    expect(commissionPercentFor({ plan: 'BASIC' })).toBe(5);
    expect(commissionPercentFor({ plan: 'PRO', customCommissionPercent: null })).toBe(10);
    expect(commissionPercentFor({ plan: 'PRO', customCommissionPercent: 3.5 })).toBe(3.5);
    expect(commissionPercentFor({ plan: 'PRO', customCommissionPercent: 0 })).toBe(0);
  });
});

describe('PATCH /vendors/:id/commission', () => {
  it('sets a custom rate and records it in the audit log', async () => {
    const res = await patch({ percent: 4.5 });
    expect(res.status).toBe(200);
    expect(db.vendorProfile.update).toHaveBeenCalledWith({ where: { id: 'v1' }, data: { customCommissionPercent: 4.5 } });
    expect(audit.mock.calls[0][1]).toMatchObject({
      resourceId: 'v1',
      metadata: { kind: 'custom-commission', from: 7, to: 4.5, custom: true }
    });
  });

  it('accepts 0', async () => {
    expect((await patch({ percent: 0 })).status).toBe(200);
    expect(db.vendorProfile.update.mock.calls[0][0].data).toEqual({ customCommissionPercent: 0 });
  });

  it('clears the custom rate with null, falling back to the plan rate', async () => {
    db.vendorProfile.findUnique.mockResolvedValue({ ...vendor, customCommissionPercent: 4.5 });
    const res = await patch({ percent: null });
    expect(res.status).toBe(200);
    expect(db.vendorProfile.update.mock.calls[0][0].data).toEqual({ customCommissionPercent: null });
    expect(audit.mock.calls[0][1].metadata).toMatchObject({ from: 4.5, to: 7, custom: false });
  });

  it.each([[-1], [51], ['5'], [undefined]])('rejects %s', async (percent) => {
    const res = await patch({ percent });
    expect(res.status).toBe(400);
    expect(db.vendorProfile.update).not.toHaveBeenCalled();
  });

  it('404s for an unknown vendor', async () => {
    db.vendorProfile.findUnique.mockResolvedValue(null);
    expect((await patch({ percent: 5 })).status).toBe(404);
  });
});
