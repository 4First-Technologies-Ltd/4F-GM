'use client';

import Link from 'next/link';
import { useVendorAccess } from '@/lib/vendor-access';

/**
 * On a staff member's Account page: which business, role and branches they have
 * (vendor staff roles). Pausing orders and opening hours are on Branches, for roles
 * that allow them.
 */
export function ManagerBranchesSection() {
  const { access, loading, canAny } = useVendorAccess();
  if (loading) return null;

  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h3 className="text-lg font-semibold text-foreground">Your team</h3>
      {!access ? (
        <p className="mt-2 text-sm text-muted-foreground">You are not on a business team right now.</p>
      ) : (
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Business</dt>
            <dd className="font-medium text-foreground">{access.business.businessName}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Role</dt>
            <dd className="font-medium text-foreground">{access.role?.name ?? 'Staff'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Branches</dt>
            <dd className="font-medium text-foreground">
              {access.allBranches ? 'All branches' : access.branches.map((b) => b.name).join(', ') || 'None yet'}
            </dd>
          </div>
        </dl>
      )}
      {access && canAny(['branches.pause', 'branches.hours']) && (
        <Link href="/dashboard/branches" className="mt-4 inline-block text-sm font-medium text-primary hover:underline">
          Pause orders or change opening hours →
        </Link>
      )}
    </section>
  );
}
