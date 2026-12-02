'use client';

import { useCallback, useEffect, useState, FormEvent } from 'react';
import { useAuth } from '@/lib/auth-context';
import { vendorApi, Branch, GasListing, GasType } from '@/lib/api';
import { formatNaira } from '@/lib/format';
import { Input } from '@/components/motion/input';
import { Button } from '@/components/motion/button/base';
import { ImageUpload } from '@/components/vendor/ImageUpload';
import { AlertCircle } from 'lucide-react';
import { AccessoryForm } from '@/components/vendor/AccessoryForm';
import { ACCESSORY_CATEGORY_LABEL } from '@/lib/catalog';

const GAS_TYPES: GasType[] = ['COOKING', 'MEDICAL', 'INDUSTRIAL', 'BULK', 'OTHER'];
const GAS_TYPE_LABEL: Record<GasType, string> = {
  COOKING: 'Cooking gas',
  MEDICAL: 'Medical gas',
  INDUSTRIAL: 'Industrial gas',
  BULK: 'Bulk gas',
  OTHER: 'Other'
};
const SIZE_OPTIONS = ['6kg', '12.5kg', '50kg'];

export default function ListingsPage() {
  const { user } = useAuth();
  const [listings, setListings] = useState<GasListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [gasType, setGasType] = useState<GasType>('COOKING');
  const [customName, setCustomName] = useState('');
  const [pricePerKg, setPricePerKg] = useState('');
  const [sizes, setSizes] = useState<string[]>([]);
  const [sellsLoose, setSellsLoose] = useState(false);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // Photo for the listing being created: the uploaded key (sent on save) and a preview.
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // Gas or accessory. A business billed by subscription sells accessories/services, not gas.
  const gasAllowed = user?.vendorBillingModel !== 'SUBSCRIPTION';
  const [addKind, setAddKind] = useState<'GAS' | 'ACCESSORY'>('GAS');
  const kind = gasAllowed ? addKind : 'ACCESSORY';
  const [editingId, setEditingId] = useState<string | null>(null);

  const isVendor = user?.role === 'VENDOR';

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

  function toggleSize(size: string) {
    setSizes((current) => (current.includes(size) ? current.filter((s) => s !== size) : [...current, size]));
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const price = Number(pricePerKg);
    if (!Number.isFinite(price) || price <= 0) {
      setFormError('Enter a price per kg greater than zero.');
      return;
    }
    if (sizes.length === 0 && !sellsLoose) {
      setFormError('Select at least one cylinder size, or turn on loose gas.');
      return;
    }
    setSubmitting(true);
    try {
      const listing = await vendorApi.createListing({
        ...(branchId ? { branchId } : {}),
        gasType,
        customName: customName.trim() || undefined,
        pricePerKg: price,
        cylinderSizes: sizes,
        sellsLoose,
        ...(imageKey ? { imageKey } : {})
      });
      setListings((current) => [listing, ...current]);
      setCustomName('');
      setPricePerKg('');
      setSizes([]);
      setSellsLoose(false);
      setImageKey(null);
      setImagePreview(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create listing.');
    } finally {
      setSubmitting(false);
    }
  }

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

  if (!isVendor) return null;

  // PENDING vendors can set up listings; the marketplace only shows approved vendors' listings.
  const notApproved = user.vendorStatus === 'REJECTED';

  return (
    <div className="grid gap-6 lg:grid-cols-2 max-w-5xl">
      <div className="rounded-2xl bg-card border border-border p-6 md:p-8 h-fit">
        <h2 className="text-xl font-semibold text-foreground mb-2">{editingId ? 'Edit accessory' : 'Add a listing'}</h2>
        {notApproved ? (
          <p className="text-sm text-muted-foreground">Your vendor application was not approved, so you cannot add listings. Contact support.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground mb-6">
              {user.vendorStatus === 'PENDING'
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
            {kind === 'ACCESSORY' || editingId ? (
              <AccessoryForm
                key={editingId ?? 'new'}
                branches={branches}
                existing={editingId ? listings.find((l) => l.id === editingId) ?? null : null}
                onCancel={editingId ? () => setEditingId(null) : undefined}
                onSaved={(saved) => {
                  setListings((all) => (all.some((l) => l.id === saved.id) ? all.map((l) => (l.id === saved.id ? saved : l)) : [saved, ...all]));
                  setEditingId(null);
                }}
              />
            ) : (
            <form onSubmit={handleCreate} noValidate className="space-y-4">
              {branches.length > 1 && (
                <div>
                  <label htmlFor="branchId" className="block text-sm font-medium text-foreground mb-2">
                    Branch
                  </label>
                  <select
                    id="branchId"
                    value={branchId || branches.find((b) => b.isMain)?.id || ''}
                    onChange={(e) => setBranchId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                        {b.isMain ? ' (main)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label htmlFor="gasType" className="block text-sm font-medium text-foreground mb-2">
                  Gas type
                </label>
                <select
                  id="gasType"
                  value={gasType}
                  onChange={(e) => setGasType(e.target.value as GasType)}
                  className="w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
                >
                  {GAS_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {GAS_TYPE_LABEL[type]}
                    </option>
                  ))}
                </select>
              </div>

              <Input
                label="Listing name (optional)"
                id="customName"
                type="text"
                value={customName}
                onChange={setCustomName}
                error={false}
                classNames={{ root: 'w-full' }}
              />

              <Input
                label="Price per kg (₦)"
                id="pricePerKg"
                type="number"
                min={1}
                step="0.01"
                value={pricePerKg}
                onChange={setPricePerKg}
                error={false}
                required
                classNames={{ root: 'w-full' }}
              />

              <div>
                <span className="block text-sm font-medium text-foreground mb-2">Cylinder sizes</span>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Cylinder sizes">
                  {SIZE_OPTIONS.map((size) => {
                    const active = sizes.includes(size);
                    return (
                      <button
                        key={size}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleSize(size)}
                        className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                          active
                            ? 'bg-primary text-primary-foreground shadow-sm'
                            : 'bg-muted text-muted-foreground hover:bg-muted/80'
                        }`}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-start gap-3 rounded-lg border border-border p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sellsLoose}
                  onChange={(e) => setSellsLoose(e.target.checked)}
                  className="mt-1 h-4 w-4"
                />
                <span>
                  <span className="block text-sm font-medium text-foreground">I sell loose gas by kg or amount</span>
                  <span className="block text-xs text-muted-foreground mt-1">
                    Customers can buy any weight (e.g. 3.5 kg) or say how much money they have. Leave off if you only
                    sell fixed cylinder sizes.
                  </span>
                </span>
              </label>

              <div>
                <p className="block text-sm font-medium text-foreground mb-2">Product photo (optional)</p>
                <div className="flex items-center gap-4">
                  {imagePreview && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={imagePreview} alt="" className="h-16 w-20 rounded-lg object-cover" />
                  )}
                  <ImageUpload
                    kind="listing"
                    label={imagePreview ? 'Change photo' : 'Add photo'}
                    disabled={submitting}
                    onUploaded={({ key, previewUrl }) => {
                      setImageKey(key);
                      setImagePreview(previewUrl);
                    }}
                    onError={setFormError}
                  />
                </div>
              </div>

              {formError && (
                <div
                  className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-sm text-destructive flex items-start gap-2"
                  role="alert"
                >
                  <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                  <div>{formError}</div>
                </div>
              )}

              <Button type="submit" variant="primary" size="sm" disabled={submitting}>
                {submitting ? 'Adding…' : 'Add listing'}
              </Button>
            </form>
            )}
          </>
        )}
      </div>

      <div className="rounded-2xl bg-card border border-border p-6 md:p-8">
        <h2 className="text-xl font-semibold text-foreground mb-6">Your listings</h2>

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
                        </p>
                      </>
                    )}
                    {branches.length > 1 && (
                      <p className="text-xs text-muted-foreground">
                        {branches.find((b) => b.id === listing.branchId)?.name}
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
                  {listing.kind === 'ACCESSORY' && (
                    <Button type="button" variant="secondary" size="sm" onClick={() => setEditingId(listing.id)}>
                      Edit
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busyId === listing.id || (listing.kind === 'ACCESSORY' && listing.stockQty === 0 && !listing.inStock)}
                    onClick={() => toggleStock(listing)}
                  >
                    {listing.inStock ? 'Mark out of stock' : 'Mark in stock'}
                  </Button>
                  <ImageUpload
                    kind="listing"
                    label={listing.imageUrl ? 'Change photo' : 'Add photo'}
                    disabled={busyId === listing.id}
                    onUploaded={({ key }) => changePhoto(listing, key)}
                    onError={setError}
                  />
                  {confirmDeleteId === listing.id ? (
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
