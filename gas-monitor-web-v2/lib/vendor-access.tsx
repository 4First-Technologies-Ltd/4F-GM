'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { accessApi, type VendorAccess, type VendorPermission } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

/**
 * What the signed-in owner or staff member may do in the business they are working in
 * (vendor staff roles), from GET /api/vendor/access. The dashboard uses it to choose
 * menu items and buttons; the server still checks every request on its own, so this
 * only decides what is shown.
 *
 * Loaded for VENDOR (the owner) and BRANCH_MANAGER (which now means "staff of a
 * business"). Read again when the window regains focus, so an owner's change to
 * someone's role reaches their open dashboard without a reload.
 */

interface VendorAccessValue {
  access: VendorAccess | null;
  loading: boolean;
  error: string | null;
  isOwner: boolean;
  /** True for the owner, else when the role has the permission. */
  can: (p: VendorPermission) => boolean;
  canAny: (ps: VendorPermission[]) => boolean;
  refresh: () => Promise<void>;
}

const Ctx = createContext<VendorAccessValue>({
  access: null,
  loading: false,
  error: null,
  isOwner: false,
  can: () => false,
  canAny: () => false,
  refresh: async () => {}
});

export function VendorAccessProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const applies = user?.role === 'VENDOR' || user?.role === 'BRANCH_MANAGER';
  const [access, setAccess] = useState<VendorAccess | null>(null);
  const [loading, setLoading] = useState(applies);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!applies) {
      setAccess(null);
      setLoading(false);
      return;
    }
    try {
      setAccess(await accessApi.get());
      setError(null);
    } catch (err) {
      setAccess(null);
      setError(err instanceof Error ? err.message : 'Could not load your access.');
    } finally {
      setLoading(false);
    }
  }, [applies]);

  // Reload when the person or their active role changes (role switch, sign-in).
  useEffect(() => {
    setLoading(applies);
    void refresh();
  }, [refresh, applies, user?.id, user?.role]);

  useEffect(() => {
    if (!applies) return;
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [applies, refresh]);

  const value = useMemo<VendorAccessValue>(() => {
    // Active role VENDOR is the owner acting as owner: no need to wait for the call.
    const isOwner = access ? access.isOwner : user?.role === 'VENDOR';
    const has = new Set(access?.permissions ?? []);
    const can = (p: VendorPermission) => isOwner || has.has(p);
    return { access, loading, error, isOwner, can, canAny: (ps) => ps.some(can), refresh };
  }, [access, loading, error, refresh, user?.role]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useVendorAccess = () => useContext(Ctx);

/** Plain words for each permission (the server's catalogue says the same; this avoids a round trip). */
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
  'support.tickets': 'Contact 4FG support'
};
