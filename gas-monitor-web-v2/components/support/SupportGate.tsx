'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useVendorAccess } from '@/lib/vendor-access';
import { NoAccess } from '@/components/staff/NoAccess';

/** The business support pages: the owner, and staff whose role has "Contact 4FG support". */
export function SupportGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const staff = useVendorAccess();
  const isOwner = user?.role === 'VENDOR';
  const isStaff = user?.role === 'BRANCH_MANAGER';

  useEffect(() => {
    // Customers, riders and companies reach 4FG through the contact page.
    if (!loading && user && !isOwner && !isStaff) router.replace('/dashboard');
  }, [loading, user, isOwner, isStaff, router]);

  if (isOwner) return <>{children}</>;
  if (!isStaff || staff.loading) return null;
  return staff.can('support.tickets') ? <>{children}</> : <NoAccess what="4FG support" />;
}
