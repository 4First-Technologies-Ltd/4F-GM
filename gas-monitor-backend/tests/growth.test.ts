import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  promoCode: { findUnique: vi.fn() },
  promoRedemption: { count: vi.fn() },
  order: { count: vi.fn(), findFirst: vi.fn() },
  referral: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn(), count: vi.fn() },
  user: { findUnique: vi.fn(), updateMany: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  review: { create: vi.fn() }
}));
const notify = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/dispatch', () => ({ notifyUsers: notify }));

const { promoDiscount, validatePromo, normaliseCode, PromoError } = await import('../src/lib/promos');
const { applyDiscounts, MIN_CHARGE } = await import('../src/lib/discounts');
const { recordReferral, rewardReferralOnFirstPaidOrder } = await import('../src/lib/referrals');
const { submitReview, shortName } = await import('../src/lib/reviews');
const { splitOrder } = await import('../src/lib/earnings');

const NOW = new Date('2026-12-02T12:00:00Z');
const promo = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  code: 'GAS10',
  kind: 'PERCENT',
  value: 10,
  maxDiscount: null,
  minOrderAmount: 0,
  startsAt: null,
  endsAt: null,
  maxRedemptions: null,
  perUserLimit: 1,
  firstOrderOnly: false,
  isActive: true,
  ...over
});

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  db.promoRedemption.count.mockResolvedValue(0);
  db.order.count.mockResolvedValue(0);
});

describe('promo codes', () => {
  it('works out percent and fixed discounts with caps, never more than the gas', () => {
    expect(promoDiscount({ kind: 'PERCENT', value: 10, maxDiscount: null }, 12500)).toBe(1250);
    expect(promoDiscount({ kind: 'PERCENT', value: 50, maxDiscount: 2000 }, 12500)).toBe(2000);
    expect(promoDiscount({ kind: 'FIXED', value: 20000, maxDiscount: null }, 12500)).toBe(12500);
    expect(normaliseCode(' gas-10 ')).toBe('GAS10');
  });

  it('refuses inactive, expired, too-small, used-up and first-order-only codes', async () => {
    db.promoCode.findUnique.mockResolvedValueOnce(promo({ isActive: false }));
    await expect(validatePromo('GAS10', 'u1', 10000, NOW)).rejects.toThrow('not valid');
    db.promoCode.findUnique.mockResolvedValueOnce(promo({ endsAt: new Date('2026-12-01') }));
    await expect(validatePromo('GAS10', 'u1', 10000, NOW)).rejects.toThrow('expired');
    db.promoCode.findUnique.mockResolvedValueOnce(promo({ minOrderAmount: 20000 }));
    await expect(validatePromo('GAS10', 'u1', 10000, NOW)).rejects.toThrow('at least ₦20,000');
    db.promoCode.findUnique.mockResolvedValueOnce(promo({ maxRedemptions: 5 }));
    db.promoRedemption.count.mockResolvedValueOnce(5).mockResolvedValueOnce(0);
    await expect(validatePromo('GAS10', 'u1', 10000, NOW)).rejects.toThrow('used up');
    db.promoCode.findUnique.mockResolvedValueOnce(promo({ firstOrderOnly: true }));
    db.order.count.mockResolvedValueOnce(2);
    await expect(validatePromo('GAS10', 'u1', 10000, NOW)).rejects.toThrow('first order');
  });

  it('a customer can use a code only as often as allowed', async () => {
    db.promoCode.findUnique.mockResolvedValue(promo());
    db.promoRedemption.count.mockResolvedValue(1);
    await expect(validatePromo('GAS10', 'u1', 10000, NOW)).rejects.toThrow('already used');
  });

  it('a valid code gives its discount', async () => {
    db.promoCode.findUnique.mockResolvedValue(promo());
    await expect(validatePromo('gas10', 'u1', 10000, NOW)).resolves.toMatchObject({ discount: 1000 });
  });
});

describe('checkout discounts', () => {
  const priced = { supplierName: 'Gasco', unitPrice: 12500, totalAmount: 14500, deliveryFee: 2000 };

  it('free delivery takes off the delivery fee; total + discount is the full price', async () => {
    const d = await applyDiscounts(priced, { userId: 'u1', freeDelivery: true });
    expect(d).toMatchObject({ freeDelivery: true, discountAmount: 2000, totalAmount: 12500 });
  });

  it('a promo and free delivery together never take the charge below the minimum', async () => {
    db.promoCode.findUnique.mockResolvedValue(promo({ kind: 'FIXED', value: 50000 }));
    const d = await applyDiscounts(priced, { userId: 'u1', promoCode: 'BIG', freeDelivery: true });
    expect(d.totalAmount).toBe(MIN_CHARGE);
    expect(d.totalAmount + d.discountAmount).toBe(priced.totalAmount);
  });

  it('the vendor still earns on the full gas price (4FG pays the discount)', () => {
    // ₦12,500 of gas + ₦2,000 delivery, ₦1,250 promo: the customer pays ₦13,250.
    // earnings.ts: gas = total + discount − delivery fee = the full ₦12,500.
    const order = { totalAmount: 13250, discountAmount: 1250, deliveryFee: 2000 };
    const gas = order.totalAmount + order.discountAmount - order.deliveryFee;
    expect(gas).toBe(12500);
    expect(splitOrder(gas, 5).netAmount).toBe(11875);
  });

  it('rejects a bad promo code with its reason', async () => {
    db.promoCode.findUnique.mockResolvedValue(null);
    await expect(applyDiscounts(priced, { userId: 'u1', promoCode: 'NOPE', freeDelivery: false })).rejects.toBeInstanceOf(PromoError);
  });
});

describe('referrals', () => {
  it('ignores unknown codes, your own code and people who already ordered', async () => {
    db.user.findUnique.mockResolvedValueOnce(null);
    expect(await recordReferral('new', 'NOPE')).toBe(false);
    db.user.findUnique.mockResolvedValueOnce({ id: 'new', isSuspended: false });
    expect(await recordReferral('new', '4FGABC')).toBe(false);
    db.user.findUnique.mockResolvedValueOnce({ id: 'old', isSuspended: false });
    db.order.count.mockResolvedValueOnce(1);
    expect(await recordReferral('new', '4FGABC')).toBe(false);
    expect(db.referral.create).not.toHaveBeenCalled();
  });

  it('links a new account to the code it signed up with', async () => {
    db.user.findUnique.mockResolvedValueOnce({ id: 'old', isSuspended: false });
    db.referral.create.mockResolvedValueOnce({});
    expect(await recordReferral('new', ' 4fg-abc123 ')).toBe(true);
    expect(db.user.findUnique.mock.calls[0][0].where).toEqual({ referralCode: '4FGABC123' });
  });

  it('gives the new customer a credit on their first paid order only', async () => {
    db.referral.findUnique.mockResolvedValue({ id: 'r1', referrerId: 'old', refereeId: 'new', status: 'PENDING' });
    db.order.count.mockResolvedValueOnce(2);
    await rewardReferralOnFirstPaidOrder('new', 'o2');
    expect(db.referral.updateMany).not.toHaveBeenCalled();

    db.order.count.mockResolvedValueOnce(1);
    db.referral.updateMany.mockResolvedValueOnce({ count: 1 });
    db.referral.count.mockResolvedValueOnce(3);
    await rewardReferralOnFirstPaidOrder('new', 'o1');
    expect(db.user.updateMany).toHaveBeenCalledTimes(1); // only the new customer: the inviter is at 3 of 10
    expect(db.user.updateMany).toHaveBeenCalledWith({ where: { id: 'new' }, data: { freeDeliveryCredits: { increment: 1 } } });
    expect(notify).toHaveBeenCalledTimes(2);

    // A second call loses the compare-and-set: no double reward.
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
    db.referral.findUnique.mockResolvedValue({ id: 'r1', referrerId: 'old', refereeId: 'new', status: 'PENDING' });
    db.order.count.mockResolvedValueOnce(1);
    db.referral.updateMany.mockResolvedValueOnce({ count: 0 });
    await rewardReferralOnFirstPaidOrder('new', 'o1');
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it('the inviter earns a free delivery on every 10th invited customer who orders', async () => {
    for (const [active, earns] of [[9, false], [10, true], [11, false], [20, true]] as const) {
      vi.clearAllMocks();
      db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
      db.referral.findUnique.mockResolvedValue({ id: 'r1', referrerId: 'old', refereeId: 'new', status: 'PENDING' });
      db.order.count.mockResolvedValueOnce(1);
      db.referral.updateMany.mockResolvedValueOnce({ count: 1 });
      db.referral.count.mockResolvedValueOnce(active);
      await rewardReferralOnFirstPaidOrder('new', 'o1');
      const inviterPaid = db.user.updateMany.mock.calls.some((c) => c[0].where.id === 'old');
      expect(inviterPaid).toBe(earns);
    }
  });
});

describe('reviews', () => {
  it('only a delivered order, once, within the window', async () => {
    db.order.findFirst.mockResolvedValueOnce({ id: 'o1', status: 'OUT_FOR_DELIVERY', review: null });
    await expect(submitReview('c1', 'o1', { vendorRating: 5 }, NOW)).rejects.toThrow('once it has been delivered');
    db.order.findFirst.mockResolvedValueOnce({ id: 'o1', status: 'DELIVERED', review: { id: 'r' } });
    await expect(submitReview('c1', 'o1', { vendorRating: 5 }, NOW)).rejects.toThrow('already rated');
    db.order.findFirst.mockResolvedValueOnce({ id: 'o1', status: 'DELIVERED', review: null, deliveredAt: new Date('2026-10-01') });
    await expect(submitReview('c1', 'o1', { vendorRating: 5 }, NOW)).rejects.toThrow('30 days');
  });

  it('stores the vendor and rider of the order, ignoring a rider rating when there was no rider', async () => {
    db.order.findFirst.mockResolvedValueOnce({ id: 'o1', status: 'DELIVERED', review: null, vendorId: 'v1', riderId: null, deliveredAt: NOW });
    db.review.create.mockResolvedValueOnce({ vendorRating: 4 });
    await submitReview('c1', 'o1', { vendorRating: 4, riderRating: 5, comment: 'Quick' }, NOW);
    expect(db.review.create.mock.calls[0][0].data).toMatchObject({ vendorId: 'v1', riderId: null, riderRating: null, comment: 'Quick' });
  });

  it('shows reviewers by first name and initial', () => {
    expect(shortName('Ada Okafor')).toBe('Ada O.');
    expect(shortName('Ada')).toBe('Ada');
    expect(shortName('Deleted user')).toBe('A customer');
  });
});
