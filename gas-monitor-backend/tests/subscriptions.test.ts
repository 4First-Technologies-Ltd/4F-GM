import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({ prisma: {} }));
vi.mock('../src/lib/email', () => ({ sendBillingEmail: vi.fn() }));
vi.mock('../src/lib/expoPush', () => ({ sendExpoPush: vi.fn() }));

import { billingModelFor, isVendorLive, liveVendorWhere, normaliseBusinessTypes } from '../src/lib/billing';
import { accessUntilFor, addInterval } from '../src/lib/subscriptions';

const now = new Date('2026-12-02T10:00:00Z');
const day = 86_400_000;

describe('business types and billing model', () => {
  it('treats a missing or empty list as gas', () => {
    expect(normaliseBusinessTypes(undefined)).toEqual(['GAS']);
    expect(normaliseBusinessTypes([])).toEqual(['GAS']);
  });

  it('dedupes and orders types', () => {
    expect(normaliseBusinessTypes(['SERVICES', 'GAS', 'SERVICES'])).toEqual(['GAS', 'SERVICES']);
  });

  it('bills anyone selling gas by commission, everyone else by subscription', () => {
    expect(billingModelFor(['GAS'])).toBe('COMMISSION');
    expect(billingModelFor(['GAS', 'ACCESSORIES', 'SERVICES'])).toBe('COMMISSION');
    expect(billingModelFor(['ACCESSORIES'])).toBe('SUBSCRIPTION');
    expect(billingModelFor(['SERVICES', 'ACCESSORIES'])).toBe('SUBSCRIPTION');
  });
});

describe('who customers can see', () => {
  const base = { status: 'APPROVED', user: { isSuspended: false } };

  it('shows approved commission vendors without a subscription', () => {
    expect(isVendorLive({ ...base, billingModel: 'COMMISSION' }, now)).toBe(true);
  });

  it('needs a subscription in force for subscription businesses', () => {
    expect(isVendorLive({ ...base, billingModel: 'SUBSCRIPTION' }, now)).toBe(false);
    expect(isVendorLive({ ...base, billingModel: 'SUBSCRIPTION', subscription: { accessUntil: new Date(now.getTime() + day) } }, now)).toBe(true);
    expect(isVendorLive({ ...base, billingModel: 'SUBSCRIPTION', subscription: { accessUntil: new Date(now.getTime() - 1) } }, now)).toBe(false);
  });

  it('never shows pending or suspended businesses, whatever they paid', () => {
    const paid = { billingModel: 'SUBSCRIPTION' as const, subscription: { accessUntil: new Date(now.getTime() + day) } };
    expect(isVendorLive({ ...paid, status: 'PENDING', user: { isSuspended: false } }, now)).toBe(false);
    expect(isVendorLive({ ...paid, status: 'APPROVED', user: { isSuspended: true } }, now)).toBe(false);
  });

  it('builds the same rule as a query', () => {
    expect(liveVendorWhere(now)).toEqual({
      status: 'APPROVED',
      user: { isSuspended: false },
      OR: [{ billingModel: 'COMMISSION' }, { subscription: { accessUntil: { gt: now } } }]
    });
  });
});

describe('subscription periods', () => {
  it('adds a calendar month or year', () => {
    expect(addInterval(new Date('2026-01-15T00:00:00Z'), 'MONTHLY').toISOString()).toBe('2026-02-15T00:00:00.000Z');
    expect(addInterval(new Date('2026-01-15T00:00:00Z'), 'YEARLY').toISOString()).toBe('2027-01-15T00:00:00.000Z');
  });

  it('keeps access to the period end while trialing or paid up', () => {
    const end = new Date(now.getTime() + 5 * day);
    expect(accessUntilFor({ status: 'TRIALING', currentPeriodEnd: end }, 7, now)).toEqual(end);
    expect(accessUntilFor({ status: 'ACTIVE', currentPeriodEnd: end }, 7, now)).toEqual(end);
  });

  it('adds the grace period after a failed renewal', () => {
    const end = new Date(now.getTime() - day);
    expect(accessUntilFor({ status: 'PAST_DUE', currentPeriodEnd: end }, 7, now)).toEqual(new Date(end.getTime() + 7 * day));
    expect(accessUntilFor({ status: 'PAST_DUE', currentPeriodEnd: end }, 0, now)).toEqual(end);
  });

  it('ends access now for cancelled or expired subscriptions', () => {
    const later = new Date(now.getTime() + 10 * day);
    expect(accessUntilFor({ status: 'CANCELLED', currentPeriodEnd: later }, 7, now)).toEqual(now);
    expect(accessUntilFor({ status: 'EXPIRED', currentPeriodEnd: later }, 7, now)).toEqual(now);
  });
});
