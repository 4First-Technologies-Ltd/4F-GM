import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  order: { findFirst: vi.fn() },
  productReview: { createMany: vi.fn() }
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/expoPush', () => ({ sendExpoPush: vi.fn() }));

import { alertDue } from '../src/lib/listingAlerts';
import { submitProductReviews } from '../src/lib/productReviews';

beforeEach(() => vi.clearAllMocks());

describe('listing alerts', () => {
  const accessory = { kind: 'ACCESSORY', inStock: true, stockQty: 4, pricePerKg: 0, price: 9000 };
  const gas = { kind: 'GAS', inStock: true, stockQty: null, pricePerKg: 1100, price: null };

  it('back in stock fires once the item can be ordered again', () => {
    expect(alertDue({ kind: 'BACK_IN_STOCK', priceAtSubscribe: 9000 }, accessory)).toBe(true);
    expect(alertDue({ kind: 'BACK_IN_STOCK', priceAtSubscribe: 9000 }, { ...accessory, inStock: false })).toBe(false);
    expect(alertDue({ kind: 'BACK_IN_STOCK', priceAtSubscribe: 9000 }, { ...accessory, stockQty: 0 })).toBe(false);
  });

  it('price drop fires only below the price when it was asked, and only when it can be bought', () => {
    expect(alertDue({ kind: 'PRICE_DROP', priceAtSubscribe: 10000 }, accessory)).toBe(true);
    expect(alertDue({ kind: 'PRICE_DROP', priceAtSubscribe: 9000 }, accessory)).toBe(false);
    expect(alertDue({ kind: 'PRICE_DROP', priceAtSubscribe: 10000 }, { ...accessory, inStock: false })).toBe(false);
  });

  it('compares gas per kg', () => {
    expect(alertDue({ kind: 'PRICE_DROP', priceAtSubscribe: 1200 }, gas)).toBe(true);
    expect(alertDue({ kind: 'PRICE_DROP', priceAtSubscribe: 1100 }, gas)).toBe(false);
  });
});

describe('product reviews', () => {
  const delivered = {
    id: 'o1',
    status: 'DELIVERED',
    deliveredAt: new Date('2026-12-01T10:00:00Z'),
    listingId: 'gas1',
    listing: { kind: 'GAS' },
    items: [
      { listingId: 'gas1', kind: 'GAS' },
      { listingId: 'acc1', kind: 'ACCESSORY' },
      { listingId: 'acc2', kind: 'ACCESSORY' }
    ],
    productReviews: [{ listingId: 'acc2' }]
  };
  const now = new Date('2026-12-02T10:00:00Z');

  it('saves ratings of accessories in the order not yet rated', async () => {
    db.order.findFirst.mockResolvedValue(delivered);
    db.productReview.createMany.mockResolvedValue({ count: 1 });
    expect(await submitProductReviews('u1', 'o1', { ratings: [{ listingId: 'acc1', rating: 5 }, { listingId: 'acc2', rating: 1 }] }, now)).toBe(1);
    expect(db.productReview.createMany.mock.calls[0][0].data).toEqual([{ orderId: 'o1', listingId: 'acc1', consumerId: 'u1', rating: 5, comment: null }]);
  });

  it('refuses gas lines, products from other orders, undelivered orders and late ratings', async () => {
    db.order.findFirst.mockResolvedValue(delivered);
    await expect(submitProductReviews('u1', 'o1', { ratings: [{ listingId: 'gas1', rating: 4 }] }, now)).rejects.toThrow('only rate products from this order');
    await expect(submitProductReviews('u1', 'o1', { ratings: [{ listingId: 'other', rating: 4 }] }, now)).rejects.toThrow('only rate products from this order');
    db.order.findFirst.mockResolvedValue({ ...delivered, status: 'OUT_FOR_DELIVERY' });
    await expect(submitProductReviews('u1', 'o1', { ratings: [{ listingId: 'acc1', rating: 4 }] }, now)).rejects.toThrow('delivered');
    db.order.findFirst.mockResolvedValue(delivered);
    await expect(submitProductReviews('u1', 'o1', { ratings: [{ listingId: 'acc1', rating: 4 }] }, new Date('2027-02-01T00:00:00Z'))).rejects.toThrow('30 days');
  });

  it('says so when everything was already rated', async () => {
    db.order.findFirst.mockResolvedValue(delivered);
    await expect(submitProductReviews('u1', 'o1', { ratings: [{ listingId: 'acc2', rating: 3 }] }, now)).rejects.toThrow('already rated');
  });

  it('only the customer who placed it can rate (scoped lookup)', async () => {
    db.order.findFirst.mockResolvedValue(null);
    await expect(submitProductReviews('intruder', 'o1', { ratings: [{ listingId: 'acc1', rating: 5 }] }, now)).rejects.toThrow('Order not found');
    expect(db.order.findFirst.mock.calls[0][0].where).toEqual({ id: 'o1', consumerId: 'intruder' });
  });
});
