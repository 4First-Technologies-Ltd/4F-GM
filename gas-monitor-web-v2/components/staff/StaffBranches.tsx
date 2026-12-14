'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { vendorApi, type Branch, type OpeningHours } from '@/lib/api';
import { Button } from '@/components/motion/button/base';
import { OpeningHoursEditor } from '@/components/vendor/OpeningHoursEditor';
import { hoursSummary } from '@/components/vendor/BranchManager';
import { useVendorAccess } from '@/lib/vendor-access';

/**
 * Branches for staff (vendor staff roles): the ones they work on, with the pause switch
 * ("Pause orders") and opening hours ("Edit opening hours"). Everything else about a
 * branch, its location included, stays with the owner, and the server refuses the rest.
 */
export function StaffBranches() {
  const { can } = useVendorAccess();
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; hours: OpeningHours | null } | null>(null);

  const load = useCallback(async () => {
    try {
      setBranches((await vendorApi.getBranches()).branches);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load branches.');
      setBranches((b) => b ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(id: string, fn: () => Promise<unknown>) {
    setBusyId(id);
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the branch.');
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h2 className="mb-1 text-2xl font-bold text-foreground">Branches</h2>
        <p className="text-sm text-muted-foreground">The branches you work on. The owner manages everything else about them.</p>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>{error}</div>
        </div>
      )}
      {branches === null && <p className="text-sm text-muted-foreground">Loading…</p>}
      {branches?.length === 0 && !error && <p className="text-sm text-muted-foreground">You are not on any branch yet.</p>}

      {!!branches?.length && (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                {['Branch', 'Opening hours', 'Orders', ''].map((h, i) => (
                  <th key={i} scope="col" className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {h || <span className="sr-only">Actions</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {branches.map((b) => {
                const live = b.isActive && !b.suspendedAt;
                const editingThis = editing?.id === b.id;
                return (
                  <Fragment key={b.id}>
                    <tr className={`align-top ${live ? '' : 'bg-muted/20 text-muted-foreground'}`}>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-foreground">{b.name}</span>
                        {!live && <span className="ml-1.5 text-xs font-medium text-muted-foreground">({b.suspendedAt ? 'suspended by 4FG' : 'closed'})</span>}
                        <p className="mt-0.5 max-w-[18rem] text-xs text-muted-foreground">{b.address}</p>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {can('branches.hours') ? hoursSummary(b.openingHours) : hoursSummary(b.openingHours).replace(' (see Edit)', '')}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {live && can('branches.pause') ? (
                          <label className="flex w-fit items-center gap-2">
                            <input
                              type="checkbox"
                              checked={b.acceptingOrders !== false}
                              disabled={busyId === b.id}
                              onChange={(e) => run(b.id, () => vendorApi.setBranchAccepting(b.id, e.target.checked))}
                              aria-label={`Taking orders at ${b.name}`}
                            />
                            <span className={b.acceptingOrders === false ? 'font-medium text-amber-700' : 'text-foreground'}>
                              {b.acceptingOrders === false ? 'Paused' : 'Taking orders'}
                            </span>
                          </label>
                        ) : live ? (
                          <span>{b.acceptingOrders === false ? 'Paused' : 'Taking orders'}</span>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {can('branches.hours') && !editingThis && (
                          <button
                            type="button"
                            className="font-medium text-primary hover:text-primary/80"
                            onClick={() => setEditing({ id: b.id, hours: b.openingHours ?? null })}
                          >
                            Edit opening hours
                          </button>
                        )}
                      </td>
                    </tr>
                    {editingThis && editing && (
                      <tr className="bg-muted/10">
                        <td colSpan={4} className="space-y-3 px-4 py-4">
                          <OpeningHoursEditor value={editing.hours} onChange={(hours) => setEditing({ id: b.id, hours })} disabled={busyId === b.id} />
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={busyId === b.id}
                              onClick={async () => {
                                // Only the hours are sent: staff may change nothing else here.
                                if (await run(b.id, () => vendorApi.updateBranch(b.id, { openingHours: editing.hours }))) setEditing(null);
                              }}
                            >
                              {busyId === b.id ? 'Saving…' : 'Save hours'}
                            </Button>
                            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                              Cancel
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
