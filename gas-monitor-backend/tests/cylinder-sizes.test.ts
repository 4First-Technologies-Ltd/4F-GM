import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cylinderSizesSchema,
  kgFromSize,
  sizeLabel,
  sizesForWrite,
  splitSizes,
  withTidySizes,
  withVendorSizes
} from '../src/lib/cylinderSizes';

/**
 * Vendor-chosen cylinder sizes (2026-12-13): any weight from 0.5 to 1,000 kg, one spelling,
 * smallest first, matched by weight when a customer orders.
 */

const db = vi.hoisted(() => ({ gasListing: { findFirst: vi.fn() } }));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/dispatch', () => ({ afterOrderPaid: vi.fn() }));

describe('reading a size', () => {
  it.each([
    ['12.5', 12.5],
    ['12.5kg', 12.5],
    ['12.5 kg', 12.5],
    [' 3 KG ', 3],
    ['45 kgs', 45],
    [10, 10]
  ])('%s is %s kg', (input, kg) => expect(kgFromSize(input)).toBe(kg));

  it.each(['Bulk tank', '12.5 litres', 'kg', '', '1,000'])('"%s" is not a weight', (input) => expect(kgFromSize(input)).toBeNull());

  it('writes one spelling', () => {
    expect(sizeLabel(12.5)).toBe('12.5 kg');
    expect(sizeLabel(6)).toBe('6 kg');
    expect(sizeLabel(0.75)).toBe('0.75 kg');
  });
});

describe('a listing\'s sizes', () => {
  it('are deduplicated across spellings, sorted, and include weights from the old free text', () => {
    expect(splitSizes(['50kg', '12.5kg', '12.5 kg', '6 kg'], '3 kg, Bulk tank, 2000 kg')).toEqual({
      sizes: ['3 kg', '6 kg', '12.5 kg', '50 kg'],
      unorderable: ['Bulk tank', '2000 kg']
    });
  });

  it('are shown tidied, keeping only the notes in otherSizes; vendors also see what cannot be ordered', () => {
    const l = { kind: 'GAS', cylinderSizes: ['12.5kg'], otherSizes: '25 kg, Bulk tank' };
    expect(withTidySizes(l)).toMatchObject({ cylinderSizes: ['12.5 kg', '25 kg'], otherSizes: 'Bulk tank' });
    expect(withVendorSizes(l).unorderableSizes).toEqual(['Bulk tank']);
    const acc = { kind: 'ACCESSORY', cylinderSizes: [], otherSizes: null };
    expect(withTidySizes(acc)).toBe(acc);
  });
});

describe('saving sizes', () => {
  it('accepts numbers and text, any weight in range, tidied', () => {
    expect(cylinderSizesSchema.parse([25, '3', '12.5kg', 12.5])).toEqual(['3 kg', '12.5 kg', '25 kg']);
    expect(cylinderSizesSchema.parse(['0.5', 1000])).toEqual(['0.5 kg', '1000 kg']);
  });

  it.each([[['0.4']], [[1001]], [['Bulk tank']], [[-5]]])('refuses %j', (list) => {
    expect(cylinderSizesSchema.safeParse(list).success).toBe(false);
  });

  it('refuses more than 30 sizes', () => {
    expect(cylinderSizesSchema.safeParse(Array.from({ length: 31 }, (_, i) => i + 1)).success).toBe(false);
  });

  it('folds old free-text weights into the sizes and keeps notes as notes', () => {
    expect(sizesForWrite(['6 kg'], '45 kg, Bulk tank')).toEqual({ cylinderSizes: ['6 kg', '45 kg'], otherSizes: 'Bulk tank' });
    expect(sizesForWrite(undefined, '')).toEqual({ otherSizes: null });
    expect(sizesForWrite(undefined, undefined)).toEqual({});
  });

  it('an edit sending only the free text keeps the saved sizes', () => {
    expect(sizesForWrite(undefined, '45 kg', ['6 kg', '12.5 kg'])).toEqual({ cylinderSizes: ['6 kg', '12.5 kg', '45 kg'], otherSizes: null });
  });

  it('a weight out of range in the free text is refused too', () => {
    expect(sizesForWrite(['6 kg'], '2000 kg')).toHaveProperty('error');
  });
});

describe('ordering a size', () => {
  const listing = (over: object = {}) => ({
    id: 'l1',
    vendorId: 'v1',
    branchId: null,
    pricePerKg: 1000,
    cylinderSizes: ['10kg', '45 kg'],
    otherSizes: '3 kg',
    sellsLoose: false,
    kind: 'GAS',
    title: null,
    price: null,
    stockQty: null,
    inStock: true,
    vendor: { businessName: 'Gasco' },
    branch: null,
    ...over
  });

  beforeEach(() => db.gasListing.findFirst.mockReset());

  it('matches by weight whatever the spelling, and stores the tidy label', async () => {
    const { priceListingOrder } = await import('../src/lib/pricing');
    db.gasListing.findFirst.mockResolvedValue(listing());
    await expect(priceListingOrder('l1', '10 kg', 1)).resolves.toMatchObject({ unitPrice: 10000, cylinderSize: '10 kg' });
    await expect(priceListingOrder('l1', '45kg', 2)).resolves.toMatchObject({ unitPrice: 45000, cylinderSize: '45 kg' });
    // A weight that only appeared in the old free-text field is orderable.
    await expect(priceListingOrder('l1', '3 kg', 1)).resolves.toMatchObject({ unitPrice: 3000 });
  });

  it('refuses a size the vendor does not fill', async () => {
    const { priceListingOrder, PricingError } = await import('../src/lib/pricing');
    db.gasListing.findFirst.mockResolvedValue(listing());
    await expect(priceListingOrder('l1', '12.5 kg', 1)).rejects.toBeInstanceOf(PricingError);
    await expect(priceListingOrder('l1', 'Bulk tank', 1)).rejects.toBeInstanceOf(PricingError);
  });
});
