'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertCircle, Building2, MapPin, ShieldCheck } from 'lucide-react';
import { accessApi } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { PERMISSION_LABEL, useVendorAccess } from '@/lib/vendor-access';
import { VendorOrders } from '@/components/vendor/VendorOrders';

/**
 * Home for staff of a business (vendor staff roles): which business, which role, which
 * branches, what the role allows. People who handle orders get the order list right here,
 * as branch managers always did.
 */
export function StaffHome() {
  const { refreshUser } = useAuth();
  const { access, loading, error, can, refresh } = useVendorAccess();
  const [switching, setSwitching] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  async function switchTo(staffId: string) {
    setSwitching(staffId);
    setSwitchError(null);
    try {
      await accessApi.switchBusiness(staffId);
      await refreshUser();
      await refresh();
    } catch (err) {
      setSwitchError(err instanceof Error ? err.message : 'Could not switch business.');
    } finally {
      setSwitching(null);
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;

  if (!access) {
    return (
      <div className="max-w-xl rounded-2xl border border-border bg-card p-6">
        <h2 className="text-xl font-semibold text-foreground">You are not on a team right now</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {error ?? 'The business owner may have removed your access.'} If you think this is a mistake, ask the owner to invite you
          again.
        </p>
      </div>
    );
  }

  const others = access.memberships.filter((m) => m.staffId !== access.staffId);

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-card p-6">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Building2 className="h-4 w-4" aria-hidden="true" />
          {access.business.businessName}
        </p>
        <h2 className="mt-1 text-2xl font-bold text-foreground">{access.role?.name ?? 'Staff'}</h2>
        <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {access.allBranches ? 'All branches' : access.branches.map((b) => b.name).join(', ') || 'No branches yet'}
        </p>

        <div className="mt-4">
          <p className="flex items-center gap-2 text-sm font-medium text-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            What you can do
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {access.permissions.map((p) => (
              <li key={p} className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                {PERMISSION_LABEL[p]}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            The business owner decides this. Customers&rsquo; names and emails are never shown to staff; delivery addresses are.
          </p>
        </div>

        {others.length > 0 && (
          <div className="mt-5 border-t border-border pt-4">
            <p className="text-sm font-medium text-foreground">You also work for</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {others.map((m) => (
                <button
                  key={m.staffId}
                  type="button"
                  disabled={switching !== null}
                  onClick={() => switchTo(m.staffId)}
                  className="rounded-lg border border-border px-3 py-2 text-sm text-foreground transition-colors hover:bg-muted disabled:opacity-60"
                >
                  {switching === m.staffId ? 'Switching…' : `${m.businessName} · ${m.roleName}`}
                </button>
              ))}
            </div>
            {switchError && (
              <p className="mt-2 flex items-center gap-1.5 text-sm text-destructive" role="alert">
                <AlertCircle className="h-4 w-4" /> {switchError}
              </p>
            )}
          </div>
        )}
      </div>

      {can('orders.view') ? (
        <VendorOrders />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[
            { show: can('stock.update') || can('products.edit') || can('prices.edit'), href: '/dashboard/listings', title: 'Products', text: 'Stock, prices and product details.' },
            { show: can('services.view') || can('services.edit'), href: '/dashboard/services', title: 'Services', text: 'Service listings and bookings.' },
            { show: can('branches.pause') || can('branches.hours'), href: '/dashboard/branches', title: 'Branches', text: 'Pause orders and opening hours.' },
            { show: can('earnings.view'), href: '/dashboard/earnings', title: 'Earnings', text: 'What orders and visits earned.' },
            { show: can('reviews.view'), href: '/dashboard/reviews', title: 'Reviews', text: 'What customers said.' }
          ]
            .filter((c) => c.show)
            .map((c) => (
              <Link key={c.href} href={c.href} className="rounded-2xl border border-border bg-card p-5 transition-colors hover:bg-muted/40">
                <p className="font-semibold text-foreground">{c.title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{c.text}</p>
              </Link>
            ))}
        </div>
      )}
    </div>
  );
}
