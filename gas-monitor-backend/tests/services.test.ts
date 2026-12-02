import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  serviceRequest: { findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  earning: { create: vi.fn() },
  notification: { createMany: vi.fn() },
  pushToken: { findMany: vi.fn().mockResolvedValue([]) },
  $transaction: vi.fn()
}));
const ticket = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/tickets', () => ({ createTicket: ticket }));
vi.mock('../src/lib/expoPush', () => ({ sendExpoPush: vi.fn() }));
vi.mock('../src/lib/settings', () => ({ getOrCreateSettings: vi.fn() }));
vi.mock('../src/lib/dispatch', () => ({ newDeliveryPin: () => '1234' }));
vi.mock('../src/lib/gateways', () => ({ getGateway: vi.fn(), resolveGateway: vi.fn(), GatewayError: class extends Error {} }));
vi.setConfig({ testTimeout: 30_000 });

import { acceptRequest, completeVisit, customerCancel, declineRequest, splitCallout } from '../src/lib/services';

const base = {
  id: 'r1',
  status: 'IN_PROGRESS',
  calloutFee: 5000,
  commissionPercent: 7,
  paymentProvider: 'PAYSTACK',
  paymentRef: 'SVC-r1',
  vendorId: 'v1',
  completionPin: '4821',
  pinAttempts: 0,
  pinLockedUntil: null as Date | null,
  customer: { id: 'c1', name: 'Ada', email: 'ada@example.com' },
  vendor: { userId: 'u-v1', businessName: 'Fixit' },
  service: { title: 'Leak check' }
};

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.serviceRequest.updateMany.mockResolvedValue({ count: 1 });
});

describe('call-out fee split', () => {
  it('keeps the commission and credits the provider the rest', () => {
    expect(splitCallout(5000, 7)).toEqual({ gross: 5000, commissionPercent: 7, commission: 350, net: 4650 });
    expect(splitCallout(1500, 0)).toEqual({ gross: 1500, commissionPercent: 0, commission: 0, net: 1500 });
  });
});

describe('completing a visit', () => {
  const now = new Date('2026-12-02T12:00:00Z');

  it('needs the customer PIN, then credits the provider once', async () => {
    db.serviceRequest.findFirst.mockResolvedValue(base);
    await completeVisit('v1', 'r1', '4821', now);
    expect(db.serviceRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', status: 'IN_PROGRESS' }, data: { status: 'COMPLETED', completedAt: now, pinAttempts: 0 } });
    expect(db.earning.create).toHaveBeenCalledWith({
      data: { serviceRequestId: 'r1', vendorId: 'v1', grossAmount: 5000, commissionPercent: 7, commissionAmount: 350, netAmount: 4650 }
    });
  });

  it('refuses a wrong PIN and counts the try', async () => {
    db.serviceRequest.findFirst.mockResolvedValue(base);
    await expect(completeVisit('v1', 'r1', '0000', now)).rejects.toThrow('PIN is not right');
    expect(db.serviceRequest.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { pinAttempts: 1 } });
    expect(db.earning.create).not.toHaveBeenCalled();
  });

  it('locks after five wrong tries', async () => {
    db.serviceRequest.findFirst.mockResolvedValue({ ...base, pinAttempts: 4 });
    await expect(completeVisit('v1', 'r1', '0000', now)).rejects.toThrow();
    expect(db.serviceRequest.update.mock.calls[0][0].data.pinLockedUntil).toEqual(new Date(now.getTime() + 15 * 60_000));
    db.serviceRequest.findFirst.mockResolvedValue({ ...base, pinLockedUntil: new Date(now.getTime() + 60_000) });
    await expect(completeVisit('v1', 'r1', '4821', now)).rejects.toThrow('Too many wrong PINs');
  });

  it('cannot complete a visit that has not started', async () => {
    db.serviceRequest.findFirst.mockResolvedValue({ ...base, status: 'ACCEPTED' });
    await expect(completeVisit('v1', 'r1', '4821', now)).rejects.toThrow('Start the visit');
  });

  it("only the provider's own booking", async () => {
    db.serviceRequest.findFirst.mockResolvedValue(null);
    await expect(completeVisit('other', 'r1', '4821', now)).rejects.toThrow('Booking not found');
    expect(db.serviceRequest.findFirst.mock.calls[0][0].where).toEqual({ id: 'r1', vendorId: 'other' });
  });
});

describe('accepting, declining, cancelling', () => {
  it('accepts only a paid new request (compare-and-set)', async () => {
    db.serviceRequest.findFirst.mockResolvedValue({ ...base, status: 'REQUESTED' });
    db.serviceRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(acceptRequest('v1', 'r1')).rejects.toThrow('Only a paid, new request');
  });

  it('declining a paid request opens a refund ticket', async () => {
    db.serviceRequest.findFirst.mockResolvedValue({ ...base, status: 'REQUESTED' });
    await declineRequest('v1', 'r1', 'Fully booked');
    expect(ticket).toHaveBeenCalledWith(expect.objectContaining({ category: 'PAYMENT', priority: 'HIGH', requesterEmail: 'ada@example.com' }));
  });

  it('a customer cancelling before payment needs no refund', async () => {
    db.serviceRequest.findFirst.mockResolvedValue({ ...base, status: 'PENDING_PAYMENT' });
    await customerCancel('c1', 'r1');
    expect(ticket).not.toHaveBeenCalled();
  });

  it('a customer cancelling a paid request before acceptance gets a refund ticket', async () => {
    db.serviceRequest.findFirst.mockResolvedValue({ ...base, status: 'REQUESTED' });
    await customerCancel('c1', 'r1');
    expect(ticket).toHaveBeenCalledTimes(1);
  });
});
