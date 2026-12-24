'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { vendorApi, Branch, GasListing } from '@/lib/api';
import { formatNaira } from '@/lib/format';
import { Button } from '@/components/motion/button/base';
import { ImageUpload } from '@/components/vendor/ImageUpload';
import { AlertCircle } from 'lucide-react';
import { AccessoryForm } from '@/components/vendor/AccessoryForm';
import { ACCESSORY_CATEGORY_LABEL } from '@/lib/catalog';
import { useVendorAccess } from '@/lib/vendor-access';
import { NoAccess } from '@/components/staff/NoAccess';
import { GasListingForm, GAS_TYPE_LABEL } from '@/components/vendor/GasListingForm';

/**
 * Inline price change for one listing: per kg for gas, each for an accessory. Sends only
 * the price, so staff with "Change prices" alone can use it (the server checks each field).
 */
function PriceEditor({
  listing,
  copies,
  onSaved
}: {
  listing: GasListing;
  /** The same product at other branches (copies), which "also apply" reaches. */
  copies: number;
  onSaved: (l: GasListing, copiesUpdated: boolean) => void;
}) {
  const isAccessory = listing.kind === 'ACCESSORY';
  const current = isAccessory ? listing.price ?? 0 : listing.pricePerKg;
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(current));
  const [everywhere, setEverywhere] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
      setErr('Enter a price greater than zero.');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      const applyToCopies = copies > 0 && everywhere ? { applyToCopies: true } : {};
      const updated = isAccessory
        ? await vendorApi.updateAccessory(listing.id, { price: Math.round(n), ...applyToCopies })
        : await vendorApi.updateListing(listing.id, { pricePerKg: n, ...applyToCopies });
      onSaved(updated, !!applyToCopies.applyToCopies);
      setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not change the price.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <Button type="button" variant="secondary" size="sm" onClick={() => { setValue(String(current)); setOpen(true); }}>
        Change price
      </Button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`price-${listing.id}`}>{isAccessory ? 'Price each (₦)' : 'Price per kg (₦)'}</label>
      <input
        id={`price-${listing.id}`}
        type="number"
        inputMode="decimal"
        min={1}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="w-28 rounded-lg border border-border bg-background px-2 py-1.5 text-sm"
      />
      <span className="text-xs text-muted-foreground">{isAccessory ? 'each' : 'per kg'}</span>
      <Button type="button" size="sm" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setOpen(false)}>Cancel</Button>
      {copies > 0 && (
        <label className="flex w-full items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
          Also change it at the other {copies === 1 ? 'branch' : `${copies} branches`} selling this product
        </label>
      )}
      {err && <span className="w-full text-xs text-destructive" role="alert">{err}</span>}
    </span>
  );
}


export default function ListingsPage() {
  const { user } = useAuth();
  const [listings, setListings] = useState<GasListing[]>([]);
  /** The same product at the business's other branches (loaded ones). */
  const copiesOf = (l: GasListing | null) => (l?.copyGroupId ? listings.filter((x) => x.copyGroupId === l.copyGroupId && x.id !== l.id) : []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchFilter, setBranchFilter] = useState('all');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // Owner, or staff whose role allows it (vendor staff roles). The owner never waits on the access call.
  const staff = useVendorAccess();
  const isOwnerUser = user?.role === 'VENDOR';
  const isStaff = user?.role === 'BRANCH_MANAGER';
  const allow = (p: Parameters<typeof staff.can>[0]) => isOwnerUser || staff.can(p);
  const canStock = allow('stock.update');
  const canDetails = allow('products.edit');
  const canPrice = allow('prices.edit');
  // A new product, or the full accessory form, sends details and a price together.
  const canAdd = canDetails && canPrice;
  // Gas or accessory. A business billed by subscription sells accessories/services, not gas.
  const billingModel = staff.access?.business.billingModel ?? user?.vendorBillingModel;
  const gasAllowed = billingModel !== 'SUBSCRIPTION';
  const [addKind, setAddKind] = useState<'GAS' | 'ACCESSORY'>('GAS');
  const kind = gasAllowed ? addKind : 'ACCESSORY';
  const [editingId, setEditingId] = useState<string | null>(null);

  const isVendor = isOwnerUser || (isStaff && (canStock || canDetails || canPrice));

  const loadListings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [l, b] = await Promise.all([vendorApi.getListings(), vendorApi.getBranches()]);
      setListings(l);
      // Only branches that can sell: open and not suspended by an admin.
      setBranches(b.branches.filter((x) => x.isActive && !x.suspendedAt));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load listings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isVendor) loadListings();
  }, [isVendor, loadListings]);

  async function changePhoto(listing: GasListing, key: string) {
    setBusyId(listing.id);
    setError(null);
    try {
      const updated = await vendorApi.updateListing(listing.id, { imageKey: key });
      setListings((current) => current.map((l) => (l.id === listing.id ? updated : l)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the photo.');
    } finally {
      setBusyId(null);
    }
  }

  async function toggleStock(listing: GasListing) {
    setBusyId(listing.id);
    setError(null);
    try {
      const updated = await vendorApi.updateListing(listing.id, { inStock: !listing.inStock });
      setListings((current) => current.map((l) => (l.id === listing.id ? updated : l)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update listing.');
    } finally {
      setBusyId(null);
    }
  }

  async function removeListing(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await vendorApi.deleteListing(id);
      setListings((current) => current.filter((l) => l.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete listing.');
    } finally {
      setBusyId(null);
      setConfirmDeleteId(null);
    }
  }

  if (isStaff && staff.loading) return null;
  if (isStaff && !isVendor) return <NoAccess what="products" />;
  if (!isVendor || !user) return null;

  // PENDING vendors can set up listings; the marketplace only shows approved vendors' listings.
  const vendorStatus = staff.access?.business.status ?? user.vendorStatus;
  const notApproved = vendorStatus === 'REJECTED';
  const showForm = canAdd || !!editingId;

  return (
    <div className={`grid gap-6 max-w-5xl ${showForm ? 'lg:grid-cols-2' : ''}`}>
      {showForm && (
      <div className="rounded-2xl bg-card border border-border p-6 md:p-8 h-fit">
        <h2 className="text-xl font-semibold text-foreground mb-2">{editingId ? (listings.find((l) => l.id === editingId)?.kind === 'ACCESSORY' ? 'Edit accessory' : 'Edit listing') : 'Add a listing'}</h2>
        {notApproved ? (
          <p className="text-sm text-muted-foreground">Your vendor application was not approved, so you cannot add listings. Contact support.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground mb-6">
              {vendorStatus === 'PENDING'
                ? 'Customers will see these in the marketplace once your account is approved.'
                : 'Consumers see these in the marketplace.'}
            </p>
            {gasAllowed && !editingId && (
              <div className="mb-5 flex gap-2" role="tablist" aria-label="What are you adding?">
                {(
                  [
                    ['GAS', 'Gas'],
                    ['ACCESSORY', 'Accessory']
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={addKind === k}
                    onClick={() => setAddKind(k)}
                    className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      addKind === k ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {(() => {
              const editing = editingId ? listings.find((l) => l.id === editingId) ?? null : null;
              const done = (saved: GasListing[], copiesUpdated: boolean) => {
                // A new product may come back as several copies; an edit "also applied" changed the others too.
                if (copiesUpdated) void loadListings();
                else setListings((all) => [...saved.filter((x) => !all.some((l) => l.id === x.id)), ...all.map((l) => saved.find((x) => x.id === l.id) ?? l)]);
                setEditingId(null);
              };
              const isAccessory = editing ? editing.kind === 'ACCESSORY' : kind === 'ACCESSORY';
              return isAccessory ? (
                <AccessoryForm
                  key={editingId ?? 'new'}
                  branches={branches}
                  existing={editing}
                  onCancel={editing ? () => setEditingId(null) : undefined}
                  copies={copiesOf(editing).length}
                  onSaved={done}
                />
              ) : (
                <GasListingForm
                  key={editingId ?? 'new-gas'}
                  branches={branches}
                  existing={editing}
                  copies={copiesOf(editing).length}
                  canDetails={canDetails}
                  canPrice={canPrice}
                  onCancel={editing ? () => setEditingId(null) : undefined}
                  onSaved={done}
                />
              );
            })()}
          </>
        )}
      </div>
      )}

      <div className="rounded-2xl bg-card border border-border p-6 md:p-8">
        <h2 className="text-xl font-semibold text-foreground mb-6">{isStaff ? 'Products' : 'Your listings'}</h2>

        {branches.length > 1 && listings.length > 0 && (
          <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Filter by branch">
            {[{ id: 'all', name: 'All branches' }, ...branches].map((b) => (
              <button
                key={b.id}
                type="button"
                role="tab"
                aria-selected={branchFilter === b.id}
                onClick={() => setBranchFilter(b.id)}
                className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  branchFilter === b.id
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                }`}
              >
                {b.name}
              </button>
            ))}
          </div>
        )}

        {error && (
          <div
            className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-sm text-destructive flex items-start gap-2 mb-4"
            role="alert"
          >
            <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
            <div>{error}</div>
          </div>
        )}

        {loading && <p className="text-sm text-muted-foreground">Loading listings…</p>}
        {!loading && !error && listings.length === 0 && (
          <p className="text-sm text-muted-foreground">No listings yet — add your first one.</p>
        )}

        {listings.length > 0 && (
          <ul className="divide-y divide-border -my-4">
            {listings
              .filter((l) => branchFilter === 'all' || l.branchId === branchFilter)
              .map((listing) => (
              <li key={listing.id} className="py-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  {listing.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={listing.imageUrl} alt="" className="h-14 w-[4.5rem] flex-shrink-0 rounded-lg object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    {listing.kind === 'ACCESSORY' ? (
                      <>
                        <p className="font-medium text-foreground">{listing.title}</p>
                        <p className="text-sm text-muted-foreground">
                          {formatNaira(listing.price ?? 0)} each · {ACCESSORY_CATEGORY_LABEL[listing.accessoryCategory ?? 'OTHER']}
                          {listing.brand ? ` · ${listing.brand}` : ''}
                          {listing.stockQty != null ? ` · ${listing.stockQty} in stock` : ''}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="font-medium text-foreground">{listing.customName || GAS_TYPE_LABEL[listing.gasType]}</p>
                        <p className="text-sm text-muted-foreground">
                          {formatNaira(listing.pricePerKg)}/kg
                          {listing.cylinderSizes.length > 0 ? ` · ${listing.cylinderSizes.join(', ')}` : ''}
                          {listing.sellsLoose ? ' · sold loose by kg or amount' : ''}
                          {listing.swapEnabled ? ' · cylinder swap' : ''}
                        </p>
                        {(listing.unorderableSizes?.length ?? 0) > 0 && (
                          <p className="text-xs text-amber-700">
                            Customers cannot order {listing.unorderableSizes!.map((u) => `“${u}”`).join(', ')}. Edit to add it as a weight in kg.
                          </p>
                        )}
                      </>
                    )}
                    {branches.length > 1 && (
                      <p className="text-xs text-muted-foreground">
                        {branches.find((b) => b.id === listing.branchId)?.name}
                        {copiesOf(listing).length > 0 &&
                          ` · also at ${copiesOf(listing)
                            .map((c) => branches.find((b) => b.id === c.branchId)?.name)
                            .filter(Boolean)
                            .join(', ')}`}
                      </p>
                    )}
                  </div>
                  <span
                    className={`inline-flex flex-shrink-0 px-2.5 py-1 rounded-full text-xs font-medium ${
                      listing.inStock ? 'bg-green-100/50 text-green-700' : 'bg-red-100/50 text-red-700'
                    }`}
                  >
                    {listing.inStock ? 'In stock' : 'Out of stock'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/* Accessories use the full form (details and price together); gas sends only what changed. */}
                  {(listing.kind === 'ACCESSORY' ? canAdd : canDetails || canPrice) && (
                    <Button type="button" variant="secondary" size="sm" onClick={() => setEditingId(listing.id)}>
                      Edit
                    </Button>
                  )}
                  {canStock && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busyId === listing.id || (listing.kind === 'ACCESSORY' && listing.stockQty === 0 && !listing.inStock)}
                    onClick={() => toggleStock(listing)}
                  >
                    {listing.inStock ? 'Mark out of stock' : 'Mark in stock'}
                  </Button>
                  )}
                  {canPrice && (
                    <PriceEditor
                      listing={listing}
                      copies={copiesOf(listing).length}
                      onSaved={(u, copiesUpdated) => {
                        if (copiesUpdated) void loadListings();
                        else setListings((current) => current.map((l) => (l.id === u.id ? u : l)));
                      }}
                    />
                  )}
                  {canDetails && (
                  <ImageUpload
                    kind="listing"
                    label={listing.imageUrl ? 'Change photo' : 'Add photo'}
                    disabled={busyId === listing.id}
                    onUploaded={({ key }) => changePhoto(listing, key)}
                    onError={setError}
                  />
                  )}
                  {!isOwnerUser ? null : confirmDeleteId === listing.id ? (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={busyId === listing.id}
                        onClick={() => removeListing(listing.id)}
                      >
                        Confirm delete
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDeleteId(null)}>
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyId === listing.id}
                      onClick={() => setConfirmDeleteId(listing.id)}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
