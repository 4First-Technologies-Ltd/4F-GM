import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  gasListing: { findFirst: vi.fn() }
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/settings', () => ({ getOrCreateSettings: vi.fn() }));

const { isReviewer, isReviewerEmail, demoStoreFilter, riderJobFilter, __testing } = await import('../src/lib/reviewAccess');
const { priceListingOrder } = await import('../src/lib/pricing');

const EMAILS = 'reviewer@4fgmonitor.com, Reviewer-Vendor@4fgmonitor.com,reviewer-rider@4fgmonitor.com';

beforeEach(() => {
  vi.clearAllMocks();
  __testing.clearCache();
  process.env.REVIEWER_EMAILS = EMAILS;
});
afterEach(() => {
  delete process.env.REVIEWER_EMAILS;
});

describe('app-store reviewer access', () => {
  it('does nothing when REVIEWER_EMAILS is unset', async () => {
    delete process.env.REVIEWER_EMAILS;
    expect(demoStoreFilter(false)).toEqual({});
    expect(riderJobFilter(false)).toEqual({});
    expect(await isReviewer('u1')).toBe(false);
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it('recognises reviewer emails case-insensitively', async () => {
    expect(isReviewerEmail('REVIEWER@4fgmonitor.com')).toBe(true);
    expect(isReviewerEmail('someone@example.com')).toBe(false);
    db.user.findUnique.mockResolvedValue({ email: 'reviewer-vendor@4fgmonitor.com' });
    expect(await isReviewer('u1')).toBe(true);
    // Cached: a second check does not hit the database.
    expect(await isReviewer('u1')).toBe(true);
    expect(db.user.findUnique).toHaveBeenCalledTimes(1);
  });

  it('hides the demo store from everyone else, never from a reviewer', () => {
    const emails = ['reviewer@4fgmonitor.com', 'reviewer-vendor@4fgmonitor.com', 'reviewer-rider@4fgmonitor.com'];
    expect(demoStoreFilter(false)).toEqual({ user: { email: { notIn: emails } } });
    expect(demoStoreFilter(true)).toEqual({});
  });

  it('real riders never get demo jobs (platform jobs stay); reviewer riders only get demo jobs', () => {
    const real = riderJobFilter(false) as { OR: object[] };
    expect(real.OR).toContainEqual({ vendorId: null });
    expect(riderJobFilter(true)).toMatchObject({ vendor: { user: { email: { in: expect.any(Array) } } } });
  });

  it('a non-reviewer cannot order from the demo store', async () => {
    db.gasListing.findFirst.mockResolvedValue(null);
    await expect(priceListingOrder('l1', '12.5kg', 1, {}, false)).rejects.toThrow('no longer available');
    const where = db.gasListing.findFirst.mock.calls[0][0].where;
    expect(where.vendor.AND).toEqual([demoStoreFilter(false)]);
  });
});
