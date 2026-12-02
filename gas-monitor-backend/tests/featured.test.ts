import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({ prisma: {} }));
vi.mock('../src/lib/subscriptions', () => ({ listPlans: vi.fn() }));
vi.setConfig({ testTimeout: 30_000 });

import { featuredUntilFor, isFeatured } from '../src/lib/featured';

const now = new Date('2026-12-02T12:00:00Z');
const later = new Date(now.getTime() + 86_400_000);
const earlier = new Date(now.getTime() - 1);

describe('featured', () => {
  it('follows an admin feature until it runs out', () => {
    expect(isFeatured({ featuredUntil: later, vendor: {} }, now)).toBe(true);
    expect(isFeatured({ featuredUntil: earlier, vendor: {} }, now)).toBe(false);
    expect(isFeatured({ featuredUntil: null, vendor: {} }, now)).toBe(false);
  });

  it('follows a featured subscription plan only while it is in force', () => {
    const vendor = (featured: boolean, accessUntil: Date, billingModel = 'SUBSCRIPTION') => ({ billingModel, subscription: { accessUntil, plan: { featured } } });
    expect(isFeatured({ vendor: vendor(true, later) }, now)).toBe(true);
    expect(isFeatured({ vendor: vendor(true, earlier) }, now)).toBe(false);
    expect(isFeatured({ vendor: vendor(false, later) }, now)).toBe(false);
    // A business moved back to commission keeps no plan perks.
    expect(isFeatured({ vendor: vendor(true, later, 'COMMISSION') }, now)).toBe(false);
  });

  it('turns days into an end date, 0 stops it', () => {
    expect(featuredUntilFor(7, now)).toEqual(new Date(now.getTime() + 7 * 86_400_000));
    expect(featuredUntilFor(0, now)).toBeNull();
  });

  it('public listings carry only the flag, never billing details', async () => {
    const { toPublic } = await import('../src/routes/marketplace');
    const out = toPublic(
      {
        imageKey: null,
        imageKeys: [],
        featuredUntil: null,
        branch: null,
        vendor: { logoUrl: null, rcNumber: null, billingModel: 'SUBSCRIPTION', subscription: { accessUntil: later, plan: { featured: true } } }
      } as never,
      now
    ) as unknown as Record<string, unknown> & { vendor: Record<string, unknown> };
    expect(out.featured).toBe(true);
    expect(out).not.toHaveProperty('featuredUntil');
    expect(out.vendor).not.toHaveProperty('subscription');
    expect(out.vendor).not.toHaveProperty('billingModel');
  });
});
