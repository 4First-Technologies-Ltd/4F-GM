'use client';

import { useEffect, useState } from 'react';
import { staffApi, type StaffBranch } from '@/lib/api';

/** The branches a manager runs, on the profile page, with the "pause orders" switch for each. */
export function ManagerBranchesSection() {
  const [branches, setBranches] = useState<StaffBranch[] | null>(null);

  useEffect(() => {
    staffApi
      .me()
      .then(setBranches)
      .catch(() => setBranches([]));
  }, []);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function setAccepting(id: string, accepting: boolean) {
    setBusy(id);
    setError(null);
    try {
      await staffApi.setAccepting(id, accepting);
      setBranches((list) => list?.map((b) => (b.id === id ? { ...b, acceptingOrders: accepting } : b)) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the branch.');
    } finally {
      setBusy(null);
    }
  }

  if (branches === null) return null;

  return (
    <div className="mt-6 rounded-2xl bg-card p-6 shadow-sm">
      <h3 className="text-lg font-semibold text-foreground mb-4">Your branches</h3>
      {branches.length === 0 ? (
        <p className="text-sm text-muted-foreground">No branch assigned yet.</p>
      ) : (
        <ul className="space-y-3">
          {branches.map((b) => (
            <li key={b.id} className="text-sm">
              <p className="font-medium text-foreground">{b.name}</p>
              <p className="text-muted-foreground">{b.vendor.businessName}</p>
              <p className="text-muted-foreground">{b.address}</p>
              {!b.isActive || !!b.suspendedAt ? (
                <p className="text-destructive">{b.suspendedAt ? 'Suspended by 4FG' : 'Closed by the owner'}</p>
              ) : (
                <label className="mt-1 flex w-fit items-center gap-2">
                  <input
                    type="checkbox"
                    checked={b.acceptingOrders !== false}
                    disabled={busy === b.id}
                    onChange={(e) => setAccepting(b.id, e.target.checked)}
                  />
                  <span className={b.acceptingOrders === false ? 'font-medium text-amber-700' : 'text-foreground'}>
                    {b.acceptingOrders === false ? 'Orders paused' : 'Taking orders'}
                  </span>
                </label>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
    </div>
  );
}
