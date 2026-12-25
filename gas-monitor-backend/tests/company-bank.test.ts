import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const state = vi.hoisted(() => ({ role: 'RIDER' as string }));
const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  riderProfile: { findUnique: vi.fn() },
  logisticsCompany: { findUnique: vi.fn() },
  companyBankAccount: { findUnique: vi.fn(), upsert: vi.fn() },
  riderBankAccount: { findUnique: vi.fn(), upsert: vi.fn() },
  vendorBankAccount: { findUnique: vi.fn(), upsert: vi.fn() },
  vendorProfile: { findUnique: vi.fn() },
  payout: { count: vi.fn() }
}));

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/roles', () => ({ resolveActiveRole: async () => state.role }));
vi.mock('../src/middleware/requireAuth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { sub: 'u1', email: 'a@example.com' };
    next();
  }
}));
vi.mock('../src/lib/security', () => ({ bankAccountLimiter: (_q: any, _s: any, n: any) => n() }));
vi.mock('../src/lib/reauth', () => ({
  confirmIdentity: async () => true,
  hasProof: () => true,
  proofHint: () => '',
  reauthFields: {}
}));
vi.mock('../src/lib/paystack', () => ({
  PaystackError: class extends Error {},
  listBanks: async () => [{ code: '058', name: 'GTBank' }],
  resolveAccount: async () => ({ accountName: 'SWIFT LOGISTICS' })
}));
vi.mock('../src/lib/riderPayouts', () => ({
  dispatchWaitingForRider: vi.fn(async () => 0),
  dispatchWaitingForCompany: vi.fn(async () => 0),
  riderAutoPayoutEnabled: () => false
}));

import router from '../src/routes/bankAccount';

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/bank', router);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/bank`;
});
afterAll(() => server.close());
beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', role: 'RIDER', lastActiveRole: null, password: 'x', passwordSet: true });
});

const put = () =>
  fetch(`${base}/account`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bankCode: '058', accountNumber: '0123456789', password: 'pw' })
  });

const acct = { bankName: 'GTBank', accountName: 'SWIFT LOGISTICS', accountNumber: '0123456789', updatedAt: new Date() };

describe('payout accounts of a logistics fleet', () => {
  it('refuses a fleet rider adding their own account', async () => {
    state.role = 'RIDER';
    db.riderProfile.findUnique.mockResolvedValue({ id: 'r1', companyId: 'co1', company: { companyName: 'Swift' } });
    const res = await put();
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('FLEET_RIDER');
    expect(db.riderBankAccount.upsert).not.toHaveBeenCalled();
  });

  it('shows a fleet rider their company account, read only', async () => {
    state.role = 'RIDER';
    db.riderProfile.findUnique.mockResolvedValue({ id: 'r1', companyId: 'co1', company: { companyName: 'Swift' } });
    db.companyBankAccount.findUnique.mockResolvedValue(acct);
    const body = await (await fetch(`${base}/account`)).json();
    expect(body.managedByCompany).toBe(true);
    expect(body.companyName).toBe('Swift');
    expect(body.account.last4).toBe('6789');
    expect(db.riderBankAccount.findUnique).not.toHaveBeenCalled();
  });

  it('lets an independent rider set their own account', async () => {
    state.role = 'RIDER';
    db.riderProfile.findUnique.mockResolvedValue({ id: 'r1', companyId: null, company: null });
    db.riderBankAccount.upsert.mockResolvedValue(acct);
    expect((await put()).status).toBe(200);
    expect(db.riderBankAccount.upsert).toHaveBeenCalled();
  });

  it('lets a company set its account', async () => {
    state.role = 'LOGISTICS_COMPANY';
    db.logisticsCompany.findUnique.mockResolvedValue({ id: 'co1' });
    db.companyBankAccount.upsert.mockResolvedValue(acct);
    const res = await put();
    expect(res.status).toBe(200);
    expect(db.companyBankAccount.upsert.mock.calls[0][0].create.companyId).toBe('co1');
  });
});
