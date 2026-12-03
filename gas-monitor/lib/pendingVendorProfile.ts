import type { BranchInput, BusinessType } from '@/lib/api';

interface PendingVendorProfile {
  businessName: string;
  businessAddress: string;
  phone: string;
  rcNumber: string;
  /** What the business sells; decides commission vs subscription on the server. */
  businessTypes?: BusinessType[];
  lat?: number;
  lng?: number;
  branches?: BranchInput[];
}

let pending: PendingVendorProfile | null = null;

export function setPendingVendorProfile(profile: PendingVendorProfile) {
  pending = profile;
}

export function takePendingVendorProfile(): PendingVendorProfile | null {
  const current = pending;
  pending = null;
  return current;
}
