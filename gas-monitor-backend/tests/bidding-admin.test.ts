import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  order: { findMany: vi.fn(), findUnique: vi.fn() },
  deliveryNegotiationEvent: { findMany: vi.fn() },
  deliveryOffer: { findMany: vi.fn() },
  deliveryTopUp: { findMany: vi.fn() },
  riderProfile: { findMany: vi.fn() }
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));

import { adminNegotiation, biddingStats, outcomeOf } from '../src/lib/biddingAdmin';

beforeEach(() => vi.clearAllMocks());

describe('outcomeOf', () => {
  const done = { status: 'OUT_FOR_DELIVERY', fareStatus: 'LOCKED' };
  it('is open while negotiating or waiting for the top-up', () => {
    expect(outcomeOf({ status: 'ACCEPTED', fareStatus: 'NEGOTIATING' }, [])).toBe('OPEN');
    expect(outcomeOf({ status: 'ACCEPTED', fareStatus: 'AWAITING_TOPUP' }, [])).toBe('OPEN');
    expect(outcomeOf({ status: 'CANCELLED', fareStatus: 'NEGOTIATING' }, [])).toBe('CANCELLED');
  });
  it('reads who settled the fare', () => {
    expect(outcomeOf(done, [{ actor: 'RIDER', type: 'OFFERED' }, { actor: 'CUSTOMER', type: 'LOCKED' }])).toBe('CUSTOMER_CHOSE');
    expect(outcomeOf(done, [{ actor: 'CUSTOMER', type: 'ACCEPTED' }, { actor: 'CUSTOMER', type: 'TOPUP_PAID' }])).toBe('CUSTOMER_CHOSE');
    expect(outcomeOf(done, [{ actor: 'RIDER', type: 'ACCEPTED_FARE' }, { actor: 'RIDER', type: 'LOCKED' }])).toBe('RIDER_TOOK');
    expect(outcomeOf(done, [{ actor: 'SYSTEM', type: 'WINDOW_CLOSED' }, { actor: 'RIDER', type: 'LOCKED' }])).toBe('WINDOW_CLOSED');
    expect(outcomeOf(done, [{ actor: 'ADMIN', type: 'LOCKED' }])).toBe('ADMIN');
  });
  it('uses the last lock after a lapsed top-up reopened the order', () => {
    const events = [
      { actor: 'CUSTOMER', type: 'ACCEPTED' },
      { actor: 'SYSTEM', type: 'TOPUP_LAPSED' },
      { actor: 'SYSTEM', type: 'REOPENED' },
      { actor: 'ADMIN', type: 'LOCKED' }
    ];
    expect(outcomeOf(done, events)).toBe('ADMIN');
  });
  it('cancelled before any agreement', () => {
    expect(outcomeOf({ status: 'CANCELLED', fareStatus: 'EXPIRED' }, [{ actor: 'SYSTEM', type: 'WINDOW_CLOSED' }])).toBe('CANCELLED');
  });
});

describe('biddingStats', () => {
  it('adds up fares, outcomes, offers and top-ups', async () => {
    const t0 = new Date('2026-12-07T10:00:00Z');
    const at = (min: number) => new Date(t0.getTime() + min * 60_000);
    db.order.findMany.mockResolvedValue([
      // Customer chose a ₦2,500 offer on ₦2,000 paid, after 4 min.
      { id: 'a', status: 'DELIVERED', fareMode: 'OFFER', fareStatus: 'LOCKED', autoAcceptFare: false, paidFare: 2000, agreedFare: 2500, deliveryFee: 2500, freeDeliveryUsed: false, acceptedAt: t0, fareLockedAt: at(4) },
      // First-come at the fare, after 2 min.
      { id: 'b', status: 'DELIVERED', fareMode: 'OFFER', fareStatus: 'LOCKED', autoAcceptFare: true, paidFare: 3000, agreedFare: 3000, deliveryFee: 3000, freeDeliveryUsed: false, acceptedAt: t0, fareLockedAt: at(2) },
      // Free delivery, agreed ₦500 above, after 6 min.
      { id: 'c', status: 'OUT_FOR_DELIVERY', fareMode: 'OPEN', fareStatus: 'LOCKED', autoAcceptFare: true, paidFare: 2000, agreedFare: 2500, deliveryFee: 2500, freeDeliveryUsed: true, acceptedAt: t0, fareLockedAt: at(6) },
      // Still open.
      { id: 'd', status: 'ACCEPTED', fareMode: 'OFFER', fareStatus: 'NEGOTIATING', autoAcceptFare: true, paidFare: 2000, agreedFare: null, deliveryFee: 2000, freeDeliveryUsed: false, acceptedAt: t0, fareLockedAt: null }
    ]);
    db.deliveryNegotiationEvent.findMany.mockResolvedValue([
      { orderId: 'a', actor: 'CUSTOMER', type: 'ACCEPTED' },
      { orderId: 'a', actor: 'CUSTOMER', type: 'TOPUP_PAID' },
      { orderId: 'b', actor: 'RIDER', type: 'LOCKED' },
      { orderId: 'c', actor: 'CUSTOMER', type: 'LOCKED' },
      { orderId: 'd', actor: 'SYSTEM', type: 'TOPUP_LAPSED' }
    ]);
    db.deliveryOffer.findMany.mockResolvedValue([
      { orderId: 'a', riderId: 'r1', kind: 'RIDER_COUNTER' },
      { orderId: 'a', riderId: 'r2', kind: 'ACCEPT_CUSTOMER_FARE' },
      { orderId: 'a', riderId: 'r1', kind: 'CUSTOMER_COUNTER' },
      { orderId: 'b', riderId: 'r2', kind: 'ACCEPT_CUSTOMER_FARE' },
      { orderId: 'c', riderId: 'r3', kind: 'RIDER_COUNTER' }
    ]);
    db.deliveryTopUp.findMany.mockResolvedValue([
      { status: 'PAID', amount: 500 },
      { status: 'FAILED', amount: 500 }
    ]);

    const s = await biddingStats(30, new Date('2026-12-08T00:00:00Z'));
    expect(s.orders).toBe(4);
    expect(s.modes).toEqual({ OFFER: 3, OPEN: 1 });
    expect(s.firstComeShare).toBe(50); // b and d
    expect(s.outcomes).toMatchObject({ CUSTOMER_CHOSE: 2, RIDER_TOOK: 1, OPEN: 1 });
    expect(s.settled).toBe(3);
    expect(s.avgPaidFare).toBe(2333);
    expect(s.avgAgreedFare).toBe(2667);
    expect(s.aboveAskedShare).toBe(67);
    expect(s.avgUpliftPercent).toBe(25);
    expect(s.medianMinutesToRider).toBe(4);
    expect(s.offersPerOrder).toBe(1);
    expect(s.ridersBidding).toBe(3);
    expect(s.riderCounters).toBe(2);
    expect(s.customerCounters).toBe(1);
    expect(s.topUps).toEqual({ started: 2, paid: 1, failed: 1, lapsed: 1, paidAmount: 500 });
    expect(s.freeDeliveryAbsorbed).toBe(500);
  });

  it('handles a period with no negotiated orders', async () => {
    db.order.findMany.mockResolvedValue([]);
    const s = await biddingStats(7);
    expect(s.orders).toBe(0);
    expect(s.avgAgreedFare).toBeNull();
    expect(s.offersPerOrder).toBeNull();
    expect(db.deliveryOffer.findMany).not.toHaveBeenCalled();
  });
});

describe('adminNegotiation', () => {
  it('names riders and reports the outcome', async () => {
    db.order.findUnique.mockResolvedValue({ id: 'o1', status: 'ACCEPTED', fareMode: 'OFFER', fareStatus: 'LOCKED' });
    db.deliveryNegotiationEvent.findMany.mockResolvedValue([{ id: 'e1', actor: 'CUSTOMER', type: 'LOCKED', riderId: 'r1', amount: 2500, note: null, createdAt: new Date() }]);
    db.deliveryOffer.findMany.mockResolvedValue([{ id: 'f1', riderId: 'r1', kind: 'RIDER_COUNTER', amount: 2500, round: 1, status: 'ACCEPTED' }]);
    db.deliveryTopUp.findMany.mockResolvedValue([]);
    db.riderProfile.findMany.mockResolvedValue([{ id: 'r1', user: { name: 'Ada Obi' } }]);
    const v = await adminNegotiation('o1');
    expect(v?.fare.outcome).toBe('CUSTOMER_CHOSE');
    expect(v?.events[0].riderName).toBe('Ada Obi');
    expect(v?.offers[0].riderName).toBe('Ada Obi');
  });

  it('is null for an unknown order and has no outcome for fixed fares', async () => {
    db.order.findUnique.mockResolvedValueOnce(null);
    expect(await adminNegotiation('x')).toBeNull();
    db.order.findUnique.mockResolvedValueOnce({ id: 'o2', status: 'DELIVERED', fareMode: 'FIXED', fareStatus: null });
    db.deliveryNegotiationEvent.findMany.mockResolvedValue([]);
    db.deliveryOffer.findMany.mockResolvedValue([]);
    db.deliveryTopUp.findMany.mockResolvedValue([]);
    db.riderProfile.findMany.mockResolvedValue([]);
    expect((await adminNegotiation('o2'))?.fare.outcome).toBeNull();
  });
});
