import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ gasListing: { findFirst: vi.fn() }, order: { update: vi.fn() } }));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
const cancel = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/dispatch', () => ({ afterOrderPaid: vi.fn(), cancelPaidOrder: cancel }));

const listing = (over: object = {}) => ({
  id: 'l1',
  vendorId: 'v1',
  branchId: null,
  pricePerKg: 1000,
  cylinderSizes: ['6 kg', '12.5 kg'],
  otherSizes: null,
  sellsLoose: true,
  swapEnabled: true,
  swapDiscountPerKg: 100,
  kind: 'GAS',
  title: null,
  price: null,
  stockQty: null,
  inStock: true,
  vendor: { businessName: 'Gasco' },
  branch: null,
  ...over
});

describe('pricing a cylinder swap', () => {
  beforeEach(() => db.gasListing.findFirst.mockReset());

  it('prices per kg less the swap discount and labels the line', async () => {
    const { priceListingOrder } = await import('../src/lib/pricing');
    db.gasListing.findFirst.mockResolvedValue(listing());
    // (1000 − 100) × 12.5 kg
    await expect(priceListingOrder('l1', '12.5kg', 1, {}, false, true)).resolves.toMatchObject({
      cylinderSize: '12.5 kg (swap)',
      unitPrice: 11250,
      swap: true,
      totalAmount: 11250 + 2000
    });
  });

  it('a normal order of the same size is unchanged', async () => {
    const { priceListingOrder } = await import('../src/lib/pricing');
    db.gasListing.findFirst.mockResolvedValue(listing());
    const p = await priceListingOrder('l1', '12.5 kg', 1);
    expect(p).toMatchObject({ cylinderSize: '12.5 kg', unitPrice: 12500 });
    expect(p.swap).toBeUndefined();
  });

  it('refuses a swap on a listing that does not offer it', async () => {
    const { priceListingOrder, PricingError } = await import('../src/lib/pricing');
    db.gasListing.findFirst.mockResolvedValue(listing({ swapEnabled: false }));
    await expect(priceListingOrder('l1', '12.5 kg', 1, {}, false, true)).rejects.toBeInstanceOf(PricingError);
  });

  it('refuses a swap of loose gas, of a size the vendor does not fill, and of an accessory', async () => {
    const { priceListingOrder, PricingError } = await import('../src/lib/pricing');
    db.gasListing.findFirst.mockResolvedValue(listing());
    await expect(priceListingOrder('l1', 'Loose', 1, { kg: 3 }, false, true)).rejects.toBeInstanceOf(PricingError);
    await expect(priceListingOrder('l1', '45 kg', 1, {}, false, true)).rejects.toBeInstanceOf(PricingError);
    db.gasListing.findFirst.mockResolvedValue(listing({ kind: 'ACCESSORY', price: 5000, title: 'Regulator' }));
    await expect(priceListingOrder('l1', 'Each', 1, {}, false, true)).rejects.toThrow(/cannot be swapped/);
  });

  it('refuses a swap whose discount leaves no price', async () => {
    const { priceListingOrder, PricingError } = await import('../src/lib/pricing');
    db.gasListing.findFirst.mockResolvedValue(listing({ swapDiscountPerKg: 1000 }));
    await expect(priceListingOrder('l1', '6 kg', 1, {}, false, true)).rejects.toBeInstanceOf(PricingError);
  });

  it('a cart keeps the swap flag per line', async () => {
    const { priceCart } = await import('../src/lib/pricing');
    db.gasListing.findFirst.mockResolvedValue(listing());
    const cart = await priceCart([
      { listingId: 'l1', cylinderSize: '12.5 kg', quantity: 1, swap: true },
      { listingId: 'l1', cylinderSize: '6 kg', quantity: 1 }
    ]);
    expect(cart.lines?.map((l) => !!l.swap)).toEqual([true, false]);
    expect(cart.cylinderSize).toBe('12.5 kg (swap) × 1, 6 kg × 1');
    expect(cart.totalAmount).toBe(11250 + 6000 + 2000);
  });

  it('plainSize strips the loose and swap notes', async () => {
    const { plainSize } = await import('../src/lib/pricing');
    expect(plainSize('12.5 kg (swap)')).toBe('12.5 kg');
    expect(plainSize('4.16 kg (loose)')).toBe('4.16 kg');
  });
});

describe('swap setup rules', () => {
  it('needs sizes and a discount below the price', async () => {
    const { swapSetupProblem } = await import('../src/lib/swap');
    expect(swapSetupProblem(false, 5000, 1000, [])).toBeNull();
    expect(swapSetupProblem(true, 0, 1000, ['6 kg'])).toBeNull();
    expect(swapSetupProblem(true, 0, 1000, [])).toMatch(/at least one cylinder size/);
    expect(swapSetupProblem(true, 1000, 1000, ['6 kg'])).toMatch(/less than the price/);
  });
});

describe('a swap that fails at the door', () => {
  beforeEach(() => {
    cancel.mockReset();
    db.order.update.mockReset().mockResolvedValue({});
  });

  it('cancels the order from OUT_FOR_DELIVERY for this rider only, and records the outcome', async () => {
    const { failSwapAtDoor } = await import('../src/lib/swap');
    cancel.mockResolvedValue({ ok: true, order: { id: 'o1' } });
    const out = await failSwapAtDoor('o1', 'r1', ' no empty ');
    expect(out.ok).toBe(true);
    expect(cancel).toHaveBeenCalledWith('o1', { riderId: 'r1', hasSwap: true }, expect.objectContaining({ by: 'rider', from: ['OUT_FOR_DELIVERY'], skipRiderNotice: true }));
    expect(cancel.mock.calls[0][2].refundNote).toMatch(/delivery fee is not refunded/);
    expect(db.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { swapOutcome: 'NOT_RETURNED' } });
  });

  it('records nothing when the order could not be cancelled', async () => {
    const { failSwapAtDoor } = await import('../src/lib/swap');
    cancel.mockResolvedValue({ ok: false, status: 409, error: 'x' });
    const out = await failSwapAtDoor('o1', 'r1');
    expect(out.ok).toBe(false);
    expect(db.order.update).not.toHaveBeenCalled();
  });
});
