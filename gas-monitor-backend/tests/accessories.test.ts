import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  order: { findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  gasListing: { updateMany: vi.fn(), update: vi.fn() },
  $transaction: vi.fn()
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
// Some tests import the marketplace routes, which load a lot; slow under the full parallel run.
vi.setConfig({ testTimeout: 30_000 });

import { StockError, accessoryData, accessorySchema, checkAccessoryQuantity, deductStock, restoreStock } from '../src/lib/accessories';

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
});

describe('accessory input', () => {
  const base = { kind: 'ACCESSORY', title: '12.5 kg cylinder', accessoryCategory: 'CYLINDER', price: 35000 };

  it('accepts a minimal product', () => {
    expect(accessorySchema.safeParse(base).success).toBe(true);
  });

  it('needs a name, a category and a positive price', () => {
    expect(accessorySchema.safeParse({ ...base, title: '' }).success).toBe(false);
    expect(accessorySchema.safeParse({ ...base, accessoryCategory: 'TOASTER' }).success).toBe(false);
    expect(accessorySchema.safeParse({ ...base, price: 0 }).success).toBe(false);
  });

  it('caps the gallery and the details list', () => {
    expect(accessorySchema.safeParse({ ...base, imageKeys: Array(6).fill('k') }).success).toBe(false);
    expect(accessorySchema.safeParse({ ...base, specs: Array(13).fill({ label: 'a', value: 'b' }) }).success).toBe(false);
  });

  it('gives gas-only columns neutral values and rounds the price', () => {
    const d = accessoryData({ title: 'Hose', accessoryCategory: 'HOSE', price: 2499.6, inStock: true });
    expect(d).toMatchObject({ kind: 'ACCESSORY', gasType: 'OTHER', pricePerKg: 0, cylinderSizes: [], sellsLoose: false, price: 2500, stockQty: null });
  });

  it('is out of stock when counted stock is 0, whatever the switch says', () => {
    expect(accessoryData({ title: 'Hose', accessoryCategory: 'HOSE', price: 100, stockQty: 0, inStock: true }).inStock).toBe(false);
  });
});

describe('checkout quantity', () => {
  const item = { title: 'Regulator', stockQty: 3, inStock: true };

  it('allows up to what is left', () => {
    expect(() => checkAccessoryQuantity(item, 3)).not.toThrow();
  });

  it('refuses more than is left, and out-of-stock items', () => {
    expect(() => checkAccessoryQuantity(item, 4)).toThrow('Only 3 left');
    expect(() => checkAccessoryQuantity({ ...item, inStock: false }, 1)).toThrow(StockError);
    expect(() => checkAccessoryQuantity({ ...item, stockQty: 0 }, 1)).toThrow('out of stock');
  });

  it('does not count stock when the vendor does not', () => {
    expect(() => checkAccessoryQuantity({ ...item, stockQty: null }, 20)).not.toThrow();
  });
});

describe('stock on payment and cancellation', () => {
  const paid = { quantity: 2, stockDeducted: false, listing: { id: 'l1', kind: 'ACCESSORY', stockQty: 5 }, items: [] as unknown[] };

  it('takes the quantity off once, when there is enough', async () => {
    db.order.findUnique.mockResolvedValue(paid);
    db.order.updateMany.mockResolvedValue({ count: 1 });
    db.gasListing.updateMany.mockResolvedValue({ count: 1 });
    expect(await deductStock('o1')).toBe(true);
    expect(db.gasListing.updateMany).toHaveBeenCalledWith({ where: { id: 'l1', stockQty: { gte: 2 } }, data: { stockQty: { decrement: 2 } } });
  });

  it('reports a paid order that exceeds what is left (the transaction, claim included, is rolled back)', async () => {
    db.order.findUnique.mockResolvedValue(paid);
    db.order.updateMany.mockResolvedValue({ count: 1 });
    db.gasListing.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await deductStock('o1')).toBe(false);
  });

  it('takes every accessory line of a cart, merged per listing, and skips gas lines', async () => {
    db.order.findUnique.mockResolvedValue({
      quantity: 1,
      stockDeducted: false,
      listing: { id: 'l1', kind: 'ACCESSORY', stockQty: 5 },
      items: [
        { quantity: 2, listing: { id: 'l1', kind: 'ACCESSORY', stockQty: 5 } },
        { quantity: 1, listing: { id: 'l1', kind: 'ACCESSORY', stockQty: 5 } },
        { quantity: 3, listing: { id: 'g1', kind: 'GAS', stockQty: null } },
        { quantity: 4, listing: { id: 'l2', kind: 'ACCESSORY', stockQty: null } }
      ]
    });
    db.order.updateMany.mockResolvedValue({ count: 1 });
    db.gasListing.updateMany.mockResolvedValue({ count: 1 });
    expect(await deductStock('o1')).toBe(true);
    const takes = db.gasListing.updateMany.mock.calls.filter(([a]) => a.data?.stockQty?.decrement);
    expect(takes).toEqual([[{ where: { id: 'l1', stockQty: { gte: 3 } }, data: { stockQty: { decrement: 3 } } }]]);
  });

  it('never deducts twice', async () => {
    db.order.findUnique.mockResolvedValue({ ...paid, stockDeducted: true });
    expect(await deductStock('o1')).toBe(true);
    expect(db.gasListing.updateMany).not.toHaveBeenCalled();
  });

  it('leaves gas orders alone', async () => {
    db.order.findUnique.mockResolvedValue({ ...paid, listing: { id: 'l1', kind: 'GAS', stockQty: null } });
    expect(await deductStock('o1')).toBe(true);
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it('puts stock back once on cancellation and back on sale', async () => {
    db.order.findUnique.mockResolvedValue({ ...paid, stockDeducted: true });
    db.order.updateMany.mockResolvedValue({ count: 1 });
    await restoreStock('o1');
    expect(db.gasListing.update).toHaveBeenCalledWith({ where: { id: 'l1' }, data: { stockQty: { increment: 2 }, inStock: true } });
  });

  it('does not put back stock that was never taken', async () => {
    db.order.findUnique.mockResolvedValue(paid);
    await restoreStock('o1');
    expect(db.gasListing.update).not.toHaveBeenCalled();
  });
});

describe('which listings a client gets', () => {
  it('is gas only unless the client asks for accessories', async () => {
    vi.doMock('../src/lib/subscriptions', () => ({ listPlans: vi.fn() }));
    const { kindsOf } = await import('../src/routes/marketplace');
    expect(kindsOf(undefined)).toEqual(['GAS']);
    expect(kindsOf('nonsense')).toEqual(['GAS']);
    expect(kindsOf('ACCESSORY')).toEqual(['ACCESSORY']);
    expect(kindsOf('gas,accessory')).toEqual(['GAS', 'ACCESSORY']);
  });
});

describe('public listing shape', () => {
  it('turns the RC number into a verified flag and never sends the number', async () => {
    vi.doMock('../src/lib/subscriptions', () => ({ listPlans: vi.fn() }));
    const { toPublic } = await import('../src/routes/marketplace');
    const out = toPublic({
      imageKey: null,
      imageKeys: [],
      branch: null,
      vendor: { logoUrl: null, rcNumber: 'RC1234567', businessName: 'Acme' }
    } as never) as unknown as { vendor: Record<string, unknown> };
    expect(out.vendor.verified).toBe(true);
    expect(out.vendor).not.toHaveProperty('rcNumber');
    expect(JSON.stringify(out)).not.toContain('RC1234567');
  });
});

describe('cart pricing', () => {
  it('keeps one supplier branch per cart and charges one delivery fee', async () => {
    vi.resetModules();
    const listings: Record<string, unknown> = {
      a: { id: 'a', vendorId: 'v1', branchId: 'b1', kind: 'ACCESSORY', title: 'Regulator', price: 8000, stockQty: null, inStock: true, pricePerKg: 0, cylinderSizes: [], otherSizes: null, sellsLoose: false, vendor: { businessName: 'Acme' }, branch: null },
      g: { id: 'g', vendorId: 'v1', branchId: 'b1', kind: 'GAS', title: null, price: null, stockQty: null, inStock: true, pricePerKg: 1000, cylinderSizes: ['12.5 kg'], otherSizes: null, sellsLoose: false, vendor: { businessName: 'Acme' }, branch: null },
      x: { id: 'x', vendorId: 'v1', branchId: 'b2', kind: 'GAS', title: null, price: null, stockQty: null, inStock: true, pricePerKg: 1000, cylinderSizes: ['12.5 kg'], otherSizes: null, sellsLoose: false, vendor: { businessName: 'Acme' }, branch: null }
    };
    vi.doMock('../src/lib/prisma', () => ({ prisma: { gasListing: { findFirst: vi.fn(({ where }) => Promise.resolve(listings[where.id] ?? null)) } } }));
    vi.doMock('../src/lib/settings', () => ({ getOrCreateSettings: vi.fn() }));
    const { priceCart, DELIVERY_FEE } = await import('../src/lib/pricing');
    const cart = await priceCart([
      { listingId: 'g', cylinderSize: '12.5 kg', quantity: 2 },
      { listingId: 'a', cylinderSize: 'Each', quantity: 1 }
    ]);
    expect(cart.totalAmount).toBe(12500 * 2 + 8000 + DELIVERY_FEE);
    expect(cart.deliveryFee).toBe(DELIVERY_FEE);
    expect(cart.lines?.map((l) => [l.label, l.quantity, l.lineTotal])).toEqual([['12.5 kg', 2, 25000], ['Regulator', 1, 8000]]);
    expect(cart.cylinderSize).toBe('12.5 kg × 2, Regulator × 1');
    expect(cart.quantity).toBe(1);
    await expect(priceCart([{ listingId: 'g', cylinderSize: '12.5 kg', quantity: 1 }, { listingId: 'x', cylinderSize: '12.5 kg', quantity: 1 }])).rejects.toThrow('one supplier');
    await expect(priceCart([])).rejects.toThrow('empty');
  });
});
