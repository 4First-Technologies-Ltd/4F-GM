'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { BranchManager } from '@/components/vendor/BranchManager';
import { StaffBranches } from '@/components/staff/StaffBranches';
import { useVendorAccess } from '@/lib/vendor-access';
import { NoAccess } from '@/components/staff/NoAccess';

/** Owners manage the locations they sell from; staff may pause orders or set hours if their role allows. */
export default function BranchesPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const isVendor = user?.role === 'VENDOR';
  const isStaff = user?.role === 'BRANCH_MANAGER';
  const staff = useVendorAccess();

  useEffect(() => {
    if (!loading && user && !isVendor && !isStaff) router.replace('/dashboard');
  }, [loading, user, isVendor, isStaff, router]);

  if (isStaff) {
    if (staff.loading) return null;
    return staff.canAny(['branches.pause', 'branches.hours']) ? <StaffBranches /> : <NoAccess what="branches" />;
  }
  if (!isVendor) return null;
  return <BranchManager />;
}
