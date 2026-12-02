import type { BillingModel, BusinessType, Prisma } from '@prisma/client';

/**
 * Business types and how each business pays the platform.
 *
 *  - Anyone selling gas pays commission on each order (lib/plans.ts), and may also list
 *    accessories and offer services under that same commission (business decision, 2026-12-02).
 *  - A business that sells only accessories and/or services pays a subscription
 *    (lib/subscriptions.ts) and keeps the full price of what it sells.
 *
 * Admins can override the model per business (admin Vendors → Billing).
 */
export const BUSINESS_TYPES: BusinessType[] = ['GAS', 'ACCESSORIES', 'SERVICES'];

export const BUSINESS_TYPE_LABEL: Record<BusinessType, string> = {
  GAS: 'Gas',
  ACCESSORIES: 'Accessories',
  SERVICES: 'Services'
};

/** Deduplicated, in a stable order; empty or missing means gas (what every vendor was before). */
export function normaliseBusinessTypes(input: readonly BusinessType[] | null | undefined): BusinessType[] {
  const set = new Set(input ?? []);
  const out = BUSINESS_TYPES.filter((t) => set.has(t));
  return out.length ? out : ['GAS'];
}

export function billingModelFor(types: readonly BusinessType[]): BillingModel {
  return types.includes('GAS') ? 'COMMISSION' : 'SUBSCRIPTION';
}

/**
 * The one rule for "can customers see and buy from this business right now": approved,
 * not suspended, and either on commission or holding a subscription whose access runs
 * past `now` (trial, paid period, cancelled-but-not-ended, or a failed renewal still in grace).
 * `accessUntil` is kept up to date by lib/subscriptions.ts, so this stays one indexed check.
 */
export function liveVendorWhere(now: Date = new Date()): Prisma.VendorProfileWhereInput {
  return {
    status: 'APPROVED',
    user: { isSuspended: false },
    OR: [{ billingModel: 'COMMISSION' }, { subscription: { accessUntil: { gt: now } } }]
  };
}

/** The same rule for a vendor row already loaded. */
export function isVendorLive(
  v: {
    status: string;
    billingModel: BillingModel;
    user?: { isSuspended: boolean } | null;
    subscription?: { accessUntil: Date } | null;
  },
  now: Date = new Date()
): boolean {
  if (v.status !== 'APPROVED' || v.user?.isSuspended) return false;
  if (v.billingModel === 'COMMISSION') return true;
  return !!v.subscription && v.subscription.accessUntil.getTime() > now.getTime();
}
