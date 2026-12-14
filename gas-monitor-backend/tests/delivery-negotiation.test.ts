import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const d: any = {
    order: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    deliveryOffer: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    deliveryTopUp: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    deliveryNegotiationEvent: { create: vi.fn() },
    riderProfile: { findUnique: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    notification: { createMany: vi.fn() },
    pushToken: { findMany: vi.fn() },
    $queryRaw: vi.fn()
  };
  d.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(d));
  return d;
});
const ticket = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/tickets', () => ({ createTicket: ticket }));
vi.mock('../src/lib/settings', () => ({
  getOrCreateSettings: async () => ({
    deliveryBiddingEnabled: true,
    deliveryOfferTtlSec: 120,
    deliveryNegotiationWindowMin: 10,
    deliveryMaxCounterRounds: 2,
    deliveryTopUpWindowSec: 300,
    riderSharePercent: 70,
    dispatchRadiusKm: 10
  })
}));

import {
  applyTopUp,
  checkCustomerCounter,
  checkRaise,
  checkRiderCounter,
  claimableDirectly,
  fareColumns,
  lockOffer,
  maxFareOf,
  riderOffer,
  topUpFor
} from '../src/lib/deliveryNegotiation';

beforeEach(() => {
  vi.clearAllMocks();
  db.pushToken.findMany.mockResolvedValue([]);
  db.riderProfile.findUnique.mockResolvedValue({ userId: 'ru1', user: { name: 'Tunde Bello' } });
  db.riderProfile.findMany.mockResolvedValue([]);
  db.deliveryOffer.findMany.mockResolvedValue([]);
  db.user.findUnique.mockResolvedValue({ name: 'Tunde Bello' });
});

describe('fare rules', () => {
  const f = { customerFare: 2000, maxFare: 6000 };
  it('a rider counter is above the customer fare and within the maximum', () => {
    expect(() => checkRiderCounter(2500, f)).not.toThrow();
    expect(() => checkRiderCounter(2000, f)).toThrow(/Offer more/);
    expect(() => checkRiderCounter(6050, f)).toThrow(/most/);
    expect(() => checkRiderCounter(2500.5, f)).toThrow(/whole/);
  });

  it('a customer counter is never below what they paid, and below the rider', () => {
    expect(() => checkCustomerCounter(2200, { paidFare: 2000, riderAmount: 2500 })).not.toThrow();
    expect(() => checkCustomerCounter(1900, { paidFare: 2000, riderAmount: 2500 })).toThrow(/already paid/);
    expect(() => checkCustomerCounter(2500, { paidFare: 2000, riderAmount: 2500 })).toThrow(/less than/);
  });

  it('raising the fare must go up and stay within the maximum', () => {
    expect(() => checkRaise(2500, f)).not.toThrow();
    expect(() => checkRaise(2000, f)).toThrow(/already/);
    expect(() => checkRaise(7000, f)).toThrow(/most/);
  });

  it('a top-up is the difference, and nothing with a free delivery', () => {
    expect(topUpFor(2600, 2000, false)).toBe(600);
    expect(topUpFor(2000, 2000, false)).toBe(0);
    expect(topUpFor(2600, 2000, true)).toBe(0);
  });

  it('the maximum comes from the quote frozen at checkout', () => {
    expect(maxFareOf({ deliveryPricing: { maxFare: 6000 }, paidFare: 2000, deliveryFee: 2000 })).toBe(6000);
    expect(maxFareOf({ deliveryPricing: null, paidFare: 2000, deliveryFee: 2000 })).toBe(6000);
  });

  it('how a rider takes a job', () => {
    expect(claimableDirectly({ fareMode: 'FIXED', fareStatus: null, autoAcceptFare: true })).toBe('CLAIM');
    expect(claimableDirectly({ fareMode: 'OFFER', fareStatus: 'EXPIRED', autoAcceptFare: false })).toBe('CLAIM');
    expect(claimableDirectly({ fareMode: 'OFFER', fareStatus: 'NEGOTIATING', autoAcceptFare: true })).toBe('AUTO_LOCK');
    expect(claimableDirectly({ fareMode: 'OFFER', fareStatus: 'NEGOTIATING', autoAcceptFare: false })).toBe('OFFER_REQUIRED');
    expect(claimableDirectly({ fareMode: 'OPEN', fareStatus: 'NEGOTIATING', autoAcceptFare: true })).toBe('OFFER_REQUIRED');
  });

  it('new orders: FIXED when bidding is off; guests always auto-accept and never OPEN', () => {
    expect(fareColumns({ bidding: false, fee: 2000, guest: false })).toEqual({ fareMode: 'FIXED', customerFare: 2000, paidFare: 2000 });
    expect(fareColumns({ bidding: true, fee: 2000, guest: false })).toMatchObject({ fareMode: 'OFFER', autoAcceptFare: true });
    expect(fareColumns({ bidding: true, fee: 2000, guest: false, autoAccept: false })).toMatchObject({ autoAcceptFare: false });
    expect(fareColumns({ bidding: true, fee: 2000, guest: false, fareMode: 'OPEN', autoAccept: true })).toMatchObject({ fareMode: 'OPEN', autoAcceptFare: false });
    expect(fareColumns({ bidding: true, fee: 2000, guest: true, fareMode: 'OPEN', autoAccept: false })).toMatchObject({ fareMode: 'OFFER', autoAcceptFare: true });
  });
});

describe('locking an offer', () => {
  const offer = { id: 'of1', orderId: 'o1', riderId: 'r1', amount: 2600 };
  beforeEach(() => {
    db.deliveryOffer.findUnique.mockResolvedValue(offer);
    db.order.count.mockResolvedValue(0);
    db.deliveryOffer.updateMany.mockResolvedValue({ count: 1 });
    db.order.updateMany.mockResolvedValue({ count: 1 });
  });

  it('a fare above what was paid waits for a top-up, with the rider held', async () => {
    db.order.findUnique.mockResolvedValueOnce({ paidFare: 2000, deliveryFee: 2000, freeDeliveryUsed: false }).mockResolvedValue({ id: 'o1', consumerId: 'c1' });
    const out = await lockOffer('of1', 'CUSTOMER');
    expect(out).toMatchObject({ topUpDue: 600, agreedFare: 2600 });
    expect(db.$queryRaw).toHaveBeenCalled(); // rider row locked
    const arg = db.order.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 'o1', status: 'ACCEPTED', riderId: null, fareStatus: 'NEGOTIATING' });
    expect(arg.data).toMatchObject({ riderId: 'r1', agreedFare: 2600, fareStatus: 'AWAITING_TOPUP' });
    expect(arg.data.topUpDueAt).toBeInstanceOf(Date);
  });

  it('a free delivery covers the difference: locked, fee raised inside the discount', async () => {
    db.order.findUnique.mockResolvedValueOnce({ paidFare: 2000, deliveryFee: 2000, freeDeliveryUsed: true }).mockResolvedValue({ id: 'o1', consumerId: 'c1' });
    const out = await lockOffer('of1', 'CUSTOMER');
    expect(out.topUpDue).toBe(0);
    expect(db.order.updateMany.mock.calls[0][0].data).toMatchObject({
      fareStatus: 'LOCKED',
      paidFare: 2600,
      deliveryFee: 2600,
      discountAmount: { increment: 600 }
    });
  });

  it('a busy rider cannot be locked, and nothing changes', async () => {
    db.order.count.mockResolvedValue(1);
    await expect(lockOffer('of1', 'CUSTOMER')).rejects.toMatchObject({ code: 'RIDER_BUSY' });
    expect(db.deliveryOffer.updateMany).not.toHaveBeenCalled();
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it('an order someone else just took is refused', async () => {
    db.order.findUnique.mockResolvedValue({ paidFare: 2000, deliveryFee: 2000, freeDeliveryUsed: false });
    db.order.updateMany.mockResolvedValue({ count: 0 });
    await expect(lockOffer('of1', 'CUSTOMER')).rejects.toMatchObject({ code: 'JOB_TAKEN' });
  });

  it('an expired offer is refused', async () => {
    db.deliveryOffer.updateMany.mockResolvedValue({ count: 0 });
    await expect(lockOffer('of1', 'RIDER')).rejects.toMatchObject({ code: 'OFFER_GONE' });
  });
});

describe('top-ups', () => {
  beforeEach(() => {
    db.deliveryTopUp.updateMany.mockResolvedValue({ count: 1 });
    db.deliveryTopUp.findUnique.mockResolvedValue({ orderId: 'o1', amount: 600, reference: 'DLV-1' });
  });

  it('a paid top-up raises the fee and total and locks the order', async () => {
    db.order.findUnique.mockResolvedValue({
      status: 'ACCEPTED', fareStatus: 'AWAITING_TOPUP', paidFare: 2000, deliveryFee: 2000, customerFare: 2000, agreedFare: 2600, riderId: 'r1', consumerId: 'c1'
    });
    await applyTopUp('t1');
    expect(db.order.update.mock.calls[0][0].data).toMatchObject({
      paidFare: 2600,
      deliveryFee: { increment: 600 },
      totalAmount: { increment: 600 },
      fareStatus: 'LOCKED'
    });
    expect(ticket).not.toHaveBeenCalled();
  });

  it('is applied once', async () => {
    db.deliveryTopUp.updateMany.mockResolvedValue({ count: 0 });
    await applyTopUp('t1');
    expect(db.order.update).not.toHaveBeenCalled();
  });

  it('a top-up landing after the order was cancelled opens a refund ticket and changes nothing', async () => {
    db.order.findUnique.mockResolvedValue({ status: 'CANCELLED', fareStatus: 'AWAITING_TOPUP', paidFare: 2000, deliveryFee: 2000, agreedFare: 2600, consumerId: 'c1' });
    db.user.findUnique.mockResolvedValue({ name: 'Ada', email: 'ada@example.com' });
    await applyTopUp('t1');
    expect(db.order.update).not.toHaveBeenCalled();
    expect(ticket).toHaveBeenCalledWith(expect.objectContaining({ category: 'PAYMENT', priority: 'HIGH', orderId: 'o1' }));
  });

  it('a late top-up on a re-opened negotiation still counts towards the fare', async () => {
    db.order.findUnique.mockResolvedValue({ status: 'ACCEPTED', fareStatus: 'NEGOTIATING', paidFare: 2000, deliveryFee: 2000, customerFare: 2000, agreedFare: null, riderId: null, consumerId: 'c1' });
    await applyTopUp('t1');
    const data = db.order.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ paidFare: 2600, customerFare: 2600 });
    expect(data.fareStatus).toBeUndefined();
  });
});

describe('rider offers', () => {
  const negotiating = (over: Record<string, unknown> = {}) => ({
    id: 'o1', status: 'ACCEPTED', riderId: null, consumerId: 'c1', fareMode: 'OFFER', fareStatus: 'NEGOTIATING', autoAcceptFare: false,
    customerFare: 2000, paidFare: 2000, deliveryFee: 2000, deliveryPricing: { maxFare: 6000 }, negotiationExpiresAt: new Date(Date.now() + 60_000),
    ...over
  });
  const rider = { id: 'r1', userId: 'ru1', reviewer: false };

  beforeEach(() => {
    db.order.count.mockResolvedValue(0);
    db.deliveryOffer.findFirst.mockResolvedValue(null);
    db.deliveryOffer.create.mockImplementation(async ({ data }: any) => ({ id: 'of1', ...data }));
  });

  it('a counter is recorded for the customer to choose', async () => {
    db.order.findFirst.mockResolvedValue(negotiating());
    db.deliveryOffer.count.mockResolvedValue(0);
    const out = await riderOffer('o1', rider, 2500);
    expect(out.locked).toBeNull();
    expect(db.deliveryOffer.create.mock.calls[0][0].data).toMatchObject({ kind: 'RIDER_COUNTER', amount: 2500, round: 1, riderId: 'r1' });
    expect(db.notification.createMany.mock.calls[0][0].data[0]).toMatchObject({ userId: 'c1' });
  });

  it('counters are limited per rider and order', async () => {
    db.order.findFirst.mockResolvedValue(negotiating());
    db.deliveryOffer.count.mockResolvedValue(2);
    await expect(riderOffer('o1', rider, 2500)).rejects.toMatchObject({ code: 'COUNTER_LIMIT' });
  });

  it('a rider with a job in progress cannot bid', async () => {
    db.order.findFirst.mockResolvedValue(negotiating());
    db.order.count.mockResolvedValue(1);
    await expect(riderOffer('o1', rider)).rejects.toMatchObject({ code: 'HAS_ACTIVE_JOB' });
  });

  it('a closed negotiation takes no offers', async () => {
    db.order.findFirst.mockResolvedValue(negotiating({ fareStatus: 'EXPIRED' }));
    await expect(riderOffer('o1', rider)).rejects.toMatchObject({ code: 'NOT_NEGOTIATING' });
  });

  it('own orders are never biddable', async () => {
    db.order.findFirst.mockResolvedValue(null);
    await expect(riderOffer('o1', rider)).rejects.toMatchObject({ status: 404 });
    expect(db.order.findFirst.mock.calls[0][0].where).toMatchObject({ consumerId: { not: 'ru1' } });
  });
});
