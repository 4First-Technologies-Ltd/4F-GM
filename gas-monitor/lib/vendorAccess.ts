import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { accessApi, type VendorAccess, type VendorPermission } from './api';

/**
 * What the signed-in owner or staff member may do in the business they work in (vendor
 * staff roles; website twin: gas-monitor-web-v2 lib/vendor-access.tsx). Screens use it to
 * choose tabs and buttons; the server checks every request on its own.
 *
 * One copy is shared by every screen and read again when a screen comes into focus, so an
 * owner's change to someone's role reaches their app without a restart.
 */

let cached: VendorAccess | null = null;
let inflight: Promise<VendorAccess | null> | null = null;
const listeners = new Set<(a: VendorAccess | null) => void>();

function publish(a: VendorAccess | null) {
  cached = a;
  listeners.forEach((l) => l(a));
}

/** Fetch again (after a switch of business, or on focus). Errors leave the last answer. */
export function refreshVendorAccess(): Promise<VendorAccess | null> {
  if (!inflight) {
    inflight = accessApi
      .get()
      .then((a) => {
        publish(a);
        return a;
      })
      .catch(() => cached)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Forget it (sign-out). */
export function clearVendorAccess() {
  publish(null);
}

export function useVendorAccess() {
  const [access, setAccess] = useState<VendorAccess | null>(cached);
  const [loading, setLoading] = useState(!cached);

  useEffect(() => {
    listeners.add(setAccess);
    return () => {
      listeners.delete(setAccess);
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshVendorAccess().finally(() => setLoading(false));
    }, []),
  );

  const isOwner = !!access?.isOwner;
  const can = useCallback(
    (p: VendorPermission) => isOwner || !!access?.permissions.includes(p),
    [access, isOwner],
  );
  const canAny = useCallback((ps: VendorPermission[]) => ps.some(can), [can]);
  return { access, loading, isOwner, can, canAny, refresh: refreshVendorAccess };
}

export const PERMISSION_LABEL: Record<VendorPermission, string> = {
  'orders.view': 'See orders',
  'orders.respond': 'Accept or reject orders',
  'stock.update': 'Update stock',
  'products.edit': 'Add and edit products',
  'prices.edit': 'Change prices',
  'branches.pause': 'Pause orders',
  'branches.hours': 'Edit opening hours',
  'services.view': 'See service bookings',
  'services.handle': 'Handle service bookings',
  'services.edit': 'Add and edit services',
  'earnings.view': 'See earnings',
  'reviews.view': 'See reviews',
  'support.tickets': 'Contact 4FG support',
};
