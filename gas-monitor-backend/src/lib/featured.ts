/**
 * Featured listings and services. A listing is featured while an admin's `featuredUntil` is in the
 * future, or while its business is on a subscription plan with `featured` that is in force
 * (`accessUntil` in the future). Clients get only `featured: boolean`, never the plan or dates.
 */

export interface FeaturedSource {
  featuredUntil?: Date | null;
  vendor: {
    billingModel?: string | null;
    subscription?: { accessUntil: Date; plan: { featured: boolean } } | null;
  };
}

/** Pure rule (tested). */
export function isFeatured(row: FeaturedSource, now: Date = new Date()): boolean {
  if (row.featuredUntil && row.featuredUntil.getTime() > now.getTime()) return true;
  const sub = row.vendor.subscription;
  return row.vendor.billingModel === 'SUBSCRIPTION' && !!sub && sub.plan.featured && sub.accessUntil.getTime() > now.getTime();
}

/** What the public selects need to decide it (stripped again before sending). */
export const featuredVendorSelect = {
  billingModel: true,
  subscription: { select: { accessUntil: true, plan: { select: { featured: true } } } }
} as const;

/** Removes the inputs of the rule from a vendor object, so nothing about billing leaks. */
export function stripFeaturedInputs<T extends Record<string, unknown>>(vendor: T): Omit<T, 'billingModel' | 'subscription'> {
  const { billingModel: _b, subscription: _s, ...rest } = vendor as T & { billingModel?: unknown; subscription?: unknown };
  return rest;
}

/** Admin action: feature for `days` from now, or stop (0). Returns the new featuredUntil. */
export function featuredUntilFor(days: number, now: Date = new Date()): Date | null {
  return days > 0 ? new Date(now.getTime() + days * 86_400_000) : null;
}
