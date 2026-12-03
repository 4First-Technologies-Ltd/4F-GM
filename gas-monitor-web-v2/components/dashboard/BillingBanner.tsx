'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CreditCard } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';

/**
 * Shown to a subscription business (accessories / services only) whose listings are hidden
 * because it has no trial or paid plan running. Approval is a separate banner (ApprovalBanner).
 */
export default function BillingBanner() {
  const { user } = useAuth();
  const pathname = usePathname();
  if (!user || user.role !== 'VENDOR' || user.vendorBillingModel !== 'SUBSCRIPTION' || user.vendorBillingOk !== false) return null;
  if (pathname?.startsWith('/dashboard/billing')) return null;
  const pastDue = user.vendorSubscriptionStatus === 'EXPIRED' || user.vendorSubscriptionStatus === 'CANCELLED';
  return (
    <div role="alert" className="mb-6 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
      <CreditCard className="mt-0.5 h-5 w-5 flex-shrink-0" />
      <div>
        <p className="text-sm font-semibold">{pastDue ? 'Your subscription has ended' : 'Choose a plan to go live'}</p>
        <p className="mt-1 text-sm">
          {pastDue
            ? 'Customers cannot see your listings until you pay for a plan again.'
            : 'Customers will see your listings once you are approved and have a free trial or plan running.'}{' '}
          <Link href="/dashboard/billing" className="font-semibold underline">
            Open Billing
          </Link>
        </p>
      </div>
    </div>
  );
}
