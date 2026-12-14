'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { useVendorAccess } from '@/lib/vendor-access';
import { vendorApi, type Branch } from '@/lib/api';
import { BranchMultiPicker } from './BranchMultiPicker';
import { formatNaira } from '@/lib/format';
import {
  REQUEST_STATUS_LABEL,
  SERVICE_CATEGORY_LABEL,
  vendorServicesApi,
  type ServiceCategory,
  type VendorService,
  type VendorServiceRequest
} from '@/lib/services';

const field = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50';
const CATEGORIES = Object.keys(SERVICE_CATEGORY_LABEL) as ServiceCategory[];

/**
 * A business's services and booking queue: add or edit services (call-out fee, price note,
 * areas), then accept / decline paid bookings, start the visit and complete it with the
 * customer's 4-digit PIN. Mirrors the app's vendor Services screen.
 */
export function VendorServices() {
  const [services, setServices] = useState<VendorService[] | null>(null);
  const [requests, setRequests] = useState<VendorServiceRequest[]>([]);
  const [editing, setEditing] = useState<VendorService | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pins, setPins] = useState<Record<string, string>>({});
  // Owner, or staff whose role allows it (vendor staff roles); the server checks each request too.
  const { can, access } = useVendorAccess();
  const canView = can('services.view');
  const canHandle = can('services.handle');
  const canEdit = can('services.edit');
  // Branches this person may offer services from (staff: theirs; the server narrows the list).
  const [branches, setBranches] = useState<Branch[]>([]);
  useEffect(() => {
    vendorApi
      .getBranches()
      .then((b) => setBranches(b.branches.filter((x) => x.isActive && !x.suspendedAt)))
      .catch(() => setBranches([]));
  }, []);
  const branchName = (id: string) => branches.find((b) => b.id === id)?.name;
  // "The whole business" is for the owner and staff on every branch.
  const wholeBusinessAllowed = !access || access.isOwner || access.allBranches;

  const load = useCallback(() => {
    Promise.all([vendorServicesApi.list(), canView ? vendorServicesApi.requests() : Promise.resolve([])])
      .then(([s, r]) => {
        setServices(s);
        setRequests(r);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load your services.'));
  }, [canView]);
  useEffect(load, [load]);

  async function act(r: VendorServiceRequest, action: 'accept' | 'start' | 'decline' | 'cancel' | 'complete') {
    let body: Record<string, unknown> | undefined;
    if (action === 'decline') {
      const reason = window.prompt('Why can you not take it? (optional, shown to 4FG)') ?? undefined;
      body = reason ? { reason } : {};
    }
    if (action === 'cancel') {
      const reason = window.prompt('Why are you cancelling? The customer is refunded.');
      if (!reason || reason.trim().length < 3) return;
      body = { reason };
    }
    if (action === 'complete') body = { pin: pins[r.id] ?? '' };
    setBusy(r.id);
    setError(null);
    try {
      await vendorServicesApi.act(r.id, action, body);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setBusy(null);
    }
  }

  const open = requests.filter((r) => ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'].includes(r.status));
  const past = requests.filter((r) => !['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'].includes(r.status));

  return (
    <div className="max-w-5xl space-y-8">
      <div>
        <h2 className="mb-1 text-2xl font-bold text-foreground">Services</h2>
        <p className="text-sm text-muted-foreground">
          Customers pay your call-out fee in the app to book a visit; you agree the price of the work with them on site. You are
          credited the call-out fee less 4FG&apos;s commission when you complete the visit with the customer&apos;s PIN.
        </p>
      </div>
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" /> {error}
        </div>
      )}

      {canView && (
      <section>
        <h3 className="mb-3 text-lg font-semibold">Bookings to handle</h3>
        {open.length === 0 ? (
          <p className="text-sm text-muted-foreground">No bookings waiting.</p>
        ) : (
          <ul className="space-y-3">
            {open.map((r) => (
              <li key={r.id} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{r.service.title}</p>
                    <p className="text-sm text-muted-foreground">
                      {r.customerHidden ? '' : `${r.customer.name} · `}
                      {r.customer.phone ? `${r.customer.phone} · ` : ''}
                      {r.preferredTime}
                    </p>
                    <p className="text-sm text-muted-foreground">{r.address}</p>
                    {branches.length > 1 && r.branch && <p className="text-xs text-muted-foreground">Served by {r.branch.name}</p>}
                    {r.notes && <p className="mt-1 text-sm">“{r.notes}”</p>}
                  </div>
                  <div className="text-right text-sm">
                    <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">{REQUEST_STATUS_LABEL[r.status]}</span>
                    <p className="mt-1 text-muted-foreground">
                      You get {formatNaira(r.payout.net)} of {formatNaira(r.calloutFee)}
                    </p>
                  </div>
                </div>
                {canHandle && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {r.status === 'REQUESTED' && (
                    <>
                      <Button type="button" variant="primary" size="sm" disabled={busy === r.id} onClick={() => act(r, 'accept')}>
                        Accept
                      </Button>
                      <Button type="button" variant="ghost" size="sm" disabled={busy === r.id} onClick={() => act(r, 'decline')}>
                        Decline
                      </Button>
                    </>
                  )}
                  {r.status === 'ACCEPTED' && (
                    <Button type="button" variant="primary" size="sm" disabled={busy === r.id} onClick={() => act(r, 'start')}>
                      I&apos;m on site
                    </Button>
                  )}
                  {r.status === 'IN_PROGRESS' && (
                    <>
                      <input
                        className="w-24 rounded-lg border border-border bg-background px-3 py-1.5 text-center font-mono text-sm"
                        inputMode="numeric"
                        maxLength={4}
                        placeholder="PIN"
                        aria-label="Customer's 4-digit PIN"
                        value={pins[r.id] ?? ''}
                        onChange={(e) => setPins((p) => ({ ...p, [r.id]: e.target.value.replace(/\D/g, '') }))}
                      />
                      <Button type="button" variant="primary" size="sm" disabled={busy === r.id || (pins[r.id] ?? '').length !== 4} onClick={() => act(r, 'complete')}>
                        Complete visit
                      </Button>
                    </>
                  )}
                  {['ACCEPTED', 'IN_PROGRESS'].includes(r.status) && (
                    <Button type="button" variant="ghost" size="sm" disabled={busy === r.id} onClick={() => act(r, 'cancel')}>
                      Cancel
                    </Button>
                  )}
                </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Your services</h3>
          {editing === null && canEdit && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing('new')}>
              Add a service
            </Button>
          )}
        </div>
        {editing !== null && (
          <ServiceForm
            existing={editing === 'new' ? null : editing}
            branches={branches}
            wholeBusinessAllowed={wholeBusinessAllowed}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              load();
            }}
          />
        )}
        {!services ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : services.length === 0 ? (
          <p className="text-sm text-muted-foreground">No services yet. Add one so customers can book you.</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {services.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-medium">
                    {s.title} {!s.isActive && <span className="text-xs text-muted-foreground">(hidden)</span>}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {SERVICE_CATEGORY_LABEL[s.category]} · call-out {formatNaira(s.calloutFee)}
                    {s.pricingNote ? ` · ${s.pricingNote}` : ''}
                    {s.areas.length ? ` · ${s.areas.join(', ')}` : ''}
                  </p>
                  {branches.length > 1 && (
                    <p className="text-xs text-muted-foreground">
                      {(s.branchIds ?? []).length === 0
                        ? 'Whole business'
                        : (s.branchIds ?? []).map((id) => branchName(id) ?? 'another branch').join(', ')}
                    </p>
                  )}
                </div>
                {canEdit && s.canEdit !== false && (
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(s)}>
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      vendorServicesApi
                        .update(s.id, { isActive: !s.isActive })
                        .then(load)
                        .catch((e) => setError(e instanceof Error ? e.message : 'Could not save.'))
                    }
                  >
                    {s.isActive ? 'Hide' : 'Show'}
                  </Button>
                </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section>
          <h3 className="mb-3 text-lg font-semibold">Past bookings</h3>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card text-sm">
            {past.slice(0, 30).map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 p-3">
                <span>
                  {r.service.title}
                  {r.customerHidden ? '' : ` · ${r.customer.name}`}
                </span>
                <span className="text-muted-foreground">
                  {REQUEST_STATUS_LABEL[r.status]}
                  {r.status === 'COMPLETED' ? ` · you get ${formatNaira(r.payout.net)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ServiceForm({
  existing,
  branches,
  wholeBusinessAllowed,
  onSaved,
  onCancel
}: {
  existing: VendorService | null;
  /** The branches this person may offer it from (staff: theirs). */
  branches: Branch[];
  /** "The whole business" is for the owner and every-branch staff. */
  wholeBusinessAllowed: boolean;
  onSaved: () => void;
  onCancel: () => void;
}) {
  // Empty = the whole business. A new service from someone who cannot choose that starts on their first branch.
  const [branchIds, setBranchIds] = useState<string[]>(
    existing?.branchIds ?? (existing?.branchId ? [existing.branchId] : wholeBusinessAllowed ? [] : branches.slice(0, 1).map((b) => b.id))
  );
  const [category, setCategory] = useState<ServiceCategory>(existing?.category ?? 'INSTALLATION');
  const [title, setTitle] = useState(existing?.title ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [fee, setFee] = useState(existing ? String(existing.calloutFee) : '');
  const [note, setNote] = useState(existing?.pricingNote ?? '');
  const [areas, setAreas] = useState((existing?.areas ?? []).join(', '));
  const [radius, setRadius] = useState(existing?.radiusKm != null ? String(existing.radiusKm) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const calloutFee = Number(fee);
    if (title.trim().length < 3) return setError('Give the service a name.');
    if (!Number.isInteger(calloutFee) || calloutFee < 500) return setError('The call-out fee is at least ₦500 (whole naira).');
    setBusy(true);
    try {
      const payload = {
        category,
        title: title.trim(),
        description: description.trim() || undefined,
        calloutFee,
        pricingNote: note.trim() || undefined,
        areas: areas.split(',').map((a) => a.trim()).filter((a) => a.length >= 2),
        radiusKm: radius.trim() ? Number(radius) : null,
        branchIds
      };
      if (!wholeBusinessAllowed && branchIds.length === 0) {
        setBusy(false);
        return setError('Choose at least one of your branches.');
      }
      if (existing) await vendorServicesApi.update(existing.id, payload);
      else await vendorServicesApi.create(payload);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the service.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="mb-4 space-y-3 rounded-2xl border border-border bg-card p-5">
      {branches.length > 1 && (
        <BranchMultiPicker
          branches={branches}
          value={branchIds}
          onChange={setBranchIds}
          label="Offered from"
          hint="A booking goes to the ticked branch nearest the customer."
          allLabel={wholeBusinessAllowed ? 'The whole business (every branch)' : undefined}
        />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Kind of service</span>
          <select className={field} value={category} onChange={(e) => setCategory(e.target.value as ServiceCategory)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {SERVICE_CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Name</span>
          <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="e.g. Gas cooker installation" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Call-out fee (₦, paid in the app)</span>
          <input className={field} type="number" min={500} value={fee} onChange={(e) => setFee(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Price of the work (shown, optional)</span>
          <input className={field} value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="e.g. From ₦5,000 or Quote on visit" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Areas covered (comma separated)</span>
          <input className={field} value={areas} onChange={(e) => setAreas(e.target.value)} placeholder="Ikeja, Yaba, Surulere" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">How far you travel (km, optional)</span>
          <input className={field} type="number" min={1} value={radius} onChange={(e) => setRadius(e.target.value)} />
        </label>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Description (optional)</span>
        <textarea className={`${field} min-h-[80px]`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
      </label>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {busy ? 'Saving…' : existing ? 'Save changes' : 'Add service'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
