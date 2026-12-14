'use client';

import { FormEvent, Fragment, useCallback, useEffect, useState } from 'react';
import { DangerConfirm } from '@/components/common/DangerConfirm';
import { AlertCircle } from 'lucide-react';
import Link from 'next/link';
import { vendorApi, type Branch, type BranchInput, type OpeningHours, type TeamMember, type BranchCloseCheck } from '@/lib/api';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
import { OpeningHoursEditor, WEEK } from './OpeningHoursEditor';
import { Input } from '@/components/motion/input';
import { Button } from '@/components/motion/button/base';
import { StateCityFields } from './StateCityFields';
import { LocationPicker } from '@/components/maps/LocationPicker';

const EMPTY: BranchInput = { name: '', address: '', phone: '', state: '', city: '' };

/**
 * Who works on one branch (vendor staff roles), shown when its row's Staff button is opened.
 * Inviting people, choosing their role and changing their branches happen on Team.
 */
function BranchManagers({ branchId }: { branchId: string }) {
  const [staff, setStaff] = useState<TeamMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    vendorApi
      .getBranchStaff(branchId)
      .then((rows) => setStaff(rows as unknown as TeamMember[]))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Could not load the staff of this branch.');
        setStaff([]);
      });
  }, [branchId]);

  return (
    <div className="space-y-2">
      {staff === null && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {staff?.length === 0 && !error && <p className="text-sm text-muted-foreground">Nobody works on this branch yet.</p>}
      {!!staff?.length && (
        <ul className="flex flex-wrap gap-2">
          {staff.map((m) => (
            <li key={m.id} className="rounded-lg bg-muted/40 px-3 py-1.5 text-sm">
              <span className="font-medium text-foreground">{m.name ?? m.email}</span>
              <span className="text-xs text-muted-foreground">
                {' '}
                · {m.role?.name ?? 'Staff'}
                {m.allBranches ? ' · all branches' : ''}
                {m.status === 'ACTIVE' ? '' : m.status === 'EXPIRED' ? ' · invite expired' : ' · invited'}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link href="/dashboard/team" className="inline-block text-sm font-medium text-primary hover:underline">
        Invite people or change who works here on Team →
      </Link>
    </div>
  );
}

/**
 * A vendor's branches: add, edit, make main, close and reopen, plus the managers
 * of each. The cap comes from the vendor's plan; a branch an admin suspended
 * cannot be reopened or promoted by the vendor.
 */
export function hoursSummary(h?: OpeningHours | null): string {
  if (!h) return 'Open all day, every day';
  const open = WEEK.filter(({ key }) => h[key] !== null);
  if (open.length === 0) return 'Closed every day';
  const first = h[open[0].key];
  const same = first && open.every(({ key }) => {
    const d = h[key];
    return d && d.open === first.open && d.close === first.close;
  });
  const closed = WEEK.filter(({ key }) => h[key] === null).map((d) => d.label.slice(0, 3));
  if (same && first) return `${first.open}–${first.close}${closed.length ? ` · closed ${closed.join(', ')}` : ''}`;
  return `Open ${open.length} day${open.length === 1 ? '' : 's'} a week (see Edit)`;
}

export function BranchManager() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [max, setMax] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // `null` = form closed, 'new' = adding, otherwise the id being edited.
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<BranchInput>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // The branch being closed, and what closing it would affect (read from the server first).
  const [closing, setClosing] = useState<Branch | null>(null);
  const [closeCheck, setCloseCheck] = useState<BranchCloseCheck | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  // The branch whose staff list is open under its row.
  const [staffOpenId, setStaffOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await vendorApi.getBranches();
      setBranches(data.branches);
      setMax(data.maxBranches);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load branches.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const activeCount = branches.filter((b) => b.isActive).length;
  const atLimit = activeCount >= max;

  function openNew() {
    setForm(EMPTY);
    setFormError(null);
    setEditing('new');
  }

  function openEdit(b: Branch) {
    setForm({
      name: b.name,
      address: b.address,
      phone: b.phone,
      state: b.state ?? '',
      city: b.city ?? '',
      lga: b.lga ?? '',
      ...(b.lat != null && b.lng != null ? { lat: b.lat, lng: b.lng } : {}),
      openingHours: b.openingHours ?? null
    });
    setFormError(null);
    setEditing(b.id);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!form.name.trim() || !form.address.trim() || !form.phone.trim()) {
      setFormError('Branch name, address and phone are required.');
      return;
    }
    const payload: BranchInput = {
      name: form.name.trim(),
      address: form.address.trim(),
      phone: form.phone.trim(),
      ...(form.state ? { state: form.state } : {}),
      ...(form.city?.trim() ? { city: form.city.trim() } : {}),
      // Sent on edits even when empty, so it can be cleared.
      ...(form.lga?.trim() || editing !== 'new' ? { lga: form.lga?.trim() ?? '' } : {}),
      ...(form.lat != null && form.lng != null ? { lat: form.lat, lng: form.lng } : {}),
      // A new branch with no hours just leaves them out; an edit sends null to clear them.
      ...(form.openingHours ? { openingHours: form.openingHours } : editing === 'new' ? {} : { openingHours: null })
    };
    setSaving(true);
    try {
      if (editing === 'new') await vendorApi.createBranch(payload);
      else if (editing) await vendorApi.updateBranch(editing, payload);
      setEditing(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save the branch.');
    } finally {
      setSaving(false);
    }
  }

  async function setAccepting(b: Branch, accepting: boolean) {
    setBusyId(b.id);
    setError(null);
    try {
      await vendorApi.setBranchAccepting(b.id, accepting);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the branch.');
    } finally {
      setBusyId(null);
    }
  }

  function openClose(b: Branch) {
    setClosing(b);
    setCloseCheck(null);
    setCloseError(null);
    vendorApi
      .branchCloseCheck(b.id)
      .then(setCloseCheck)
      .catch((err) => setCloseError(err instanceof Error ? err.message : 'Could not check this branch. Try again.'));
  }

  async function confirmClose() {
    if (!closing) return;
    setBusyId(closing.id);
    setCloseError(null);
    try {
      await vendorApi.branchAction(closing.id, 'deactivate');
      setClosing(null);
      await load();
    } catch (err) {
      setCloseError(err instanceof Error ? err.message : 'Could not close the branch.');
    } finally {
      setBusyId(null);
    }
  }

  async function run(id: string, action: 'make-main' | 'deactivate' | 'reactivate') {
    setBusyId(id);
    setError(null);
    try {
      await vendorApi.branchAction(id, action);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the branch.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-foreground mb-1">Branches</h2>
          <p className="text-sm text-muted-foreground">
            {activeCount} of {max} open on your plan. Each branch has its own address, listings and orders.
          </p>
        </div>
        {editing === null && (
          <Button type="button" onClick={openNew} disabled={atLimit}>
            Add branch
          </Button>
        )}
      </div>

      {atLimit && editing === null && (
        <p className="rounded-lg bg-amber-100/50 px-4 py-3 text-sm text-amber-700">
          You have reached the branch limit for your plan. Close a branch to add another.
        </p>
      )}

      {error && (
        <div
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
          role="alert"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>{error}</div>
        </div>
      )}

      {editing !== null && (
        <form onSubmit={save} noValidate className="space-y-4 rounded-2xl border border-border bg-card p-6">
          <h3 className="text-lg font-semibold text-foreground">{editing === 'new' ? 'New branch' : 'Edit branch'}</h3>
          <Input
            label="Branch name"
            id="b-name"
            type="text"
            value={form.name}
            onChange={(v) => setForm((f) => ({ ...f, name: v }))}
            error={false}
            placeholder="Lekki Phase 1"
            classNames={{ root: 'w-full' }}
          />
          <Input
            label="Address"
            id="b-address"
            type="text"
            value={form.address}
            onChange={(v) => setForm((f) => ({ ...f, address: v }))}
            error={false}
            placeholder="Street and area"
            classNames={{ root: 'w-full' }}
          />
          <StateCityFields
            state={form.state ?? ''}
            city={form.city ?? ''}
            onStateChange={(v) => setForm((f) => ({ ...f, state: v }))}
            onCityChange={(v) => setForm((f) => ({ ...f, city: v }))}
            disabled={saving}
          />
          <Input
            label="Local government area (optional)"
            id="b-lga"
            type="text"
            value={form.lga ?? ''}
            onChange={(v) => setForm((f) => ({ ...f, lga: v }))}
            error={false}
            placeholder="e.g. Eti-Osa"
            classNames={{ root: 'w-full' }}
          />
          <LocationPicker
            key={editing ?? 'closed'}
            label="Branch on the map"
            value={form.lat != null && form.lng != null ? { lat: form.lat, lng: form.lng } : null}
            onChange={(p) => setForm((f) => ({ ...f, lat: p.lat, lng: p.lng }))}
            address={form.address}
            city={form.city}
            state={form.state}
            disabled={saving}
          />
          <Input
            label="Branch phone"
            id="b-phone"
            type="tel"
            value={form.phone}
            onChange={(v) => setForm((f) => ({ ...f, phone: v }))}
            error={false}
            placeholder="0801 234 5678"
            classNames={{ root: 'w-full' }}
          />
          <OpeningHoursEditor
            value={form.openingHours ?? null}
            onChange={(v) => setForm((f) => ({ ...f, openingHours: v }))}
            disabled={saving}
          />
          {formError && (
            <p className="text-sm text-destructive" role="alert">
              {formError}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
            <Button type="button" variant="ghost" disabled={saving} onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {loading && <p className="text-sm text-muted-foreground">Loading branches…</p>}

      {!loading && branches.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                {['Branch', 'Phone', 'Opening hours', 'Map pin', 'Orders', ''].map((h, i) => (
                  <th key={i} scope="col" className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {h || <span className="sr-only">Actions</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {branches.map((b) => {
                const suspended = !!b.suspendedAt;
                const live = b.isActive && !suspended;
                const showStaff = staffOpenId === b.id;
                return (
                  <Fragment key={b.id}>
                    <tr className={`align-top ${live ? '' : 'bg-muted/20 text-muted-foreground'}`}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-foreground">{b.name}</span>
                          {b.isMain && <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">Main</span>}
                          {suspended ? (
                            <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">Suspended</span>
                          ) : (
                            !b.isActive && <span className="rounded-md bg-amber-100/50 px-1.5 py-0.5 text-xs font-medium text-amber-700">Closed</span>
                          )}
                        </div>
                        <p className="mt-0.5 max-w-[16rem] text-xs text-muted-foreground">
                          {[b.address, b.city, b.lga, b.state].filter(Boolean).join(', ')}
                        </p>
                        {suspended && (
                          <p className="mt-1 max-w-[16rem] text-xs text-destructive">
                            Suspended by 4FG{b.suspendedReason ? `: ${b.suspendedReason}` : ''}. Contact support to have it restored.
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{b.phone}</td>
                      <td className="px-4 py-3 text-muted-foreground">{hoursSummary(b.openingHours)}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {b.lat != null && b.lng != null ? (
                          <span className="text-green-700">Set</span>
                        ) : (
                          <button
                            type="button"
                            className="font-medium text-amber-700 underline"
                            title="Without a pin, delivery fares and distances from this branch are guesses."
                            onClick={() => openEdit(b)}
                          >
                            Not set: add
                          </button>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {live ? (
                          <label className="flex w-fit items-center gap-2">
                            <input
                              type="checkbox"
                              checked={b.acceptingOrders !== false}
                              disabled={busyId === b.id}
                              onChange={(e) => setAccepting(b, e.target.checked)}
                              aria-label={`Taking orders at ${b.name}`}
                            />
                            <span className={b.acceptingOrders === false ? 'font-medium text-amber-700' : 'text-foreground'}>
                              {b.acceptingOrders === false ? 'Paused' : 'Taking orders'}
                            </span>
                          </label>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                          <button type="button" className="font-medium text-primary hover:text-primary/80" onClick={() => openEdit(b)}>
                            Edit
                          </button>
                          {live && !b.isMain && (
                            <button type="button" disabled={busyId === b.id} className="font-medium text-primary hover:text-primary/80" onClick={() => run(b.id, 'make-main')}>
                              Make main
                            </button>
                          )}
                          {b.isActive && (
                            <button
                              type="button"
                              aria-expanded={showStaff}
                              className="font-medium text-primary hover:text-primary/80"
                              onClick={() => setStaffOpenId(showStaff ? null : b.id)}
                            >
                              {showStaff ? 'Hide staff' : 'Staff'}
                            </button>
                          )}
                          {b.isActive && !b.isMain && (
                            <button type="button" className="font-medium text-destructive hover:text-destructive/80" onClick={() => openClose(b)}>
                              Close
                            </button>
                          )}
                          {!b.isActive && !suspended && (
                            <button type="button" disabled={busyId === b.id} className="font-medium text-primary hover:text-primary/80" onClick={() => run(b.id, 'reactivate')}>
                              Reopen
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {showStaff && (
                      <tr className="bg-muted/10">
                        <td colSpan={6} className="px-4 py-3">
                          <BranchManagers branchId={b.id} />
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
      <DangerConfirm
        open={!!closing}
        onClose={() => setClosing(null)}
        title={`Close ${closing?.name ?? 'this branch'}?`}
        intro="Closing takes this branch off 4FG until you reopen it. Nothing is deleted."
        loading={!closeCheck && !closeError}
        blocker={closeCheck?.reason?.message ?? null}
        happens={
          closeCheck
            ? [
                closeCheck.listings > 0
                  ? `${plural(closeCheck.listings, 'product')} sold here (${closeCheck.inStockListings} in stock) stop showing to customers and can't be ordered.`
                  : 'No products are listed here.',
                'Customers can no longer find or order from this branch.',
                ...(closeCheck.servicesOnlyHere > 0
                  ? [`${plural(closeCheck.servicesOnlyHere, 'service')} offered only from here can't be booked.`]
                  : []),
                ...(closeCheck.servicesAlsoElsewhere > 0
                  ? [`${plural(closeCheck.servicesAlsoElsewhere, 'service')} also offered elsewhere will be served by your other branches.`]
                  : []),
                ...(closeCheck.staffOnlyHere > 0
                  ? [
                      `${plural(closeCheck.staffOnlyHere, 'staff member')} who ${closeCheck.staffOnlyHere === 1 ? 'works' : 'work'} only here will have nothing to work on until you reopen it or give them another branch on Team.`
                    ]
                  : [])
              ]
            : []
        }
        stays={[
          'Past orders, earnings and reviews from this branch.',
          'Its products, prices, hours and staff list, ready for when you reopen.',
          "You can reopen it any time from this page (it counts toward your plan's branch limit again)."
        ]}
        confirmWord={closing?.name ?? ''}
        acknowledge="I understand customers will not be able to order from this branch while it is closed."
        confirmLabel="Close branch"
        busy={!!closing && busyId === closing.id}
        error={closeError}
        onConfirm={confirmClose}
      />
    </div>
  );
}
