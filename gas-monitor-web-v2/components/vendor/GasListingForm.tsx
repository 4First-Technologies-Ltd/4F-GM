'use client';

import { FormEvent, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { vendorApi, type Branch, type GasListing, type GasType, type ListingPayload } from '@/lib/api';
import { Input } from '@/components/motion/input';
import { Button } from '@/components/motion/button/base';
import { ImageUpload } from './ImageUpload';
import { BranchMultiPicker } from './BranchMultiPicker';
import { CylinderSizesInput } from './CylinderSizesInput';
import { tidySizes } from '@/lib/cylinder-sizes';

export const GAS_TYPES: GasType[] = ['COOKING', 'MEDICAL', 'INDUSTRIAL', 'BULK', 'OTHER'];
export const GAS_TYPE_LABEL: Record<GasType, string> = {
  COOKING: 'Cooking gas',
  MEDICAL: 'Medical gas',
  INDUSTRIAL: 'Industrial gas',
  BULK: 'Bulk gas',
  OTHER: 'Other'
};

const field = 'w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50';

/**
 * Add or edit a gas product. Adding: tick the branches (one copy each), the sizes the vendor
 * fills (any weight, lib/cylinder-sizes.ts), loose gas, photo. Editing: the same details for
 * this copy, with "also apply at the other branches". An edit sends only what changed, so staff
 * allowed to change prices but not details (or the reverse) can still save; fields their role
 * does not cover are shown but locked.
 */
export function GasListingForm({
  branches,
  existing,
  copies = 0,
  canDetails = true,
  canPrice = true,
  onSaved,
  onCancel
}: {
  branches: Branch[];
  existing?: GasListing | null;
  /** On an edit: how many other branches sell the same product. */
  copies?: number;
  canDetails?: boolean;
  canPrice?: boolean;
  onSaved: (listings: GasListing[], copiesUpdated: boolean) => void;
  onCancel?: () => void;
}) {
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [gasType, setGasType] = useState<GasType>(existing?.gasType ?? 'COOKING');
  const [customName, setCustomName] = useState(existing?.customName ?? '');
  const [pricePerKg, setPricePerKg] = useState(existing ? String(existing.pricePerKg) : '');
  const [sizes, setSizes] = useState<string[]>(existing ? tidySizes(existing.cylinderSizes) : []);
  const [sellsLoose, setSellsLoose] = useState(existing?.sellsLoose ?? false);
  // Cylinder swap: the customer hands back an empty of the same size (your own cylinder, no deposit).
  const [swapEnabled, setSwapEnabled] = useState(existing?.swapEnabled ?? false);
  const [swapDiscount, setSwapDiscount] = useState(existing?.swapDiscountPerKg ? String(existing.swapDiscountPerKg) : '');
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [everywhere, setEverywhere] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const price = Number(pricePerKg);
    if (!Number.isFinite(price) || price <= 0) return setError('Enter a price per kg greater than zero.');
    if (sizes.length === 0 && !sellsLoose) return setError('Add at least one cylinder size, or turn on loose gas.');
    if (!existing && branches.length > 1 && branchIds.length === 0) return setError('Choose at least one branch.');
    const discount = swapDiscount.trim() === '' ? 0 : Number(swapDiscount);
    if (swapEnabled) {
      if (sizes.length === 0) return setError('Add at least one cylinder size to offer swaps: a swap is for a whole cylinder.');
      if (!Number.isFinite(discount) || discount < 0) return setError('The swap discount must be zero or more.');
      if (discount >= price) return setError('The swap discount must be less than the price per kg.');
    }

    setSaving(true);
    try {
      if (!existing) {
        const created = await vendorApi.createListing({
          ...(branchIds.length ? { branchIds } : {}),
          gasType,
          customName: customName.trim() || undefined,
          pricePerKg: price,
          cylinderSizes: sizes,
          sellsLoose,
          ...(swapEnabled ? { swapEnabled: true, swapDiscountPerKg: discount } : {}),
          ...(imageKey ? { imageKey } : {})
        });
        onSaved(created, false);
        return;
      }
      // Only what changed, each field needing its own permission on the server.
      const changes: Partial<ListingPayload> = {};
      if (canDetails) {
        if (gasType !== existing.gasType) changes.gasType = gasType;
        if (customName.trim() !== (existing.customName ?? '')) changes.customName = customName.trim();
        if (sizes.join('|') !== tidySizes(existing.cylinderSizes).join('|')) changes.cylinderSizes = sizes;
        if (sellsLoose !== (existing.sellsLoose ?? false)) changes.sellsLoose = sellsLoose;
        if (swapEnabled !== (existing.swapEnabled ?? false)) changes.swapEnabled = swapEnabled;
        if (swapEnabled && discount !== (existing.swapDiscountPerKg ?? 0)) changes.swapDiscountPerKg = discount;
      }
      if (canPrice && price !== existing.pricePerKg) changes.pricePerKg = price;
      if (Object.keys(changes).length === 0) {
        onSaved([existing], false);
        return;
      }
      const applyToCopies = copies > 0 && everywhere;
      const updated = await vendorApi.updateListing(existing.id, { ...changes, ...(applyToCopies ? { applyToCopies: true } : {}) });
      onSaved([updated], applyToCopies);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the listing.');
    } finally {
      setSaving(false);
    }
  }

  const unorderable = existing?.unorderableSizes ?? [];

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {!existing && branches.length > 1 && (
        <BranchMultiPicker
          branches={branches}
          value={branchIds}
          onChange={setBranchIds}
          label="Sell at"
          hint="Each branch gets its own copy, so stock and price can differ between branches."
        />
      )}

      <div>
        <label htmlFor="gasType" className="mb-2 block text-sm font-medium text-foreground">
          Gas type
        </label>
        <select id="gasType" value={gasType} disabled={!canDetails} onChange={(e) => setGasType(e.target.value as GasType)} className={field}>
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
        disabled={!canDetails}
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
        disabled={!canPrice}
        error={false}
        required
        classNames={{ root: 'w-full' }}
      />

      <CylinderSizesInput value={sizes} onChange={setSizes} disabled={!canDetails} />
      {unorderable.length > 0 && (
        <p className="rounded-lg border border-amber-300/50 bg-amber-100/50 p-3 text-xs text-amber-800" role="note">
          Customers cannot order {unorderable.map((u) => `“${u}”`).join(', ')}: a size needs a weight in kg. Add it above as a weight
          if you fill it.
        </p>
      )}

      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3">
        <input type="checkbox" checked={sellsLoose} disabled={!canDetails} onChange={(e) => setSellsLoose(e.target.checked)} className="mt-1 h-4 w-4" />
        <span>
          <span className="block text-sm font-medium text-foreground">I sell loose gas by kg or amount</span>
          <span className="mt-1 block text-xs text-muted-foreground">
            Customers can buy any weight (e.g. 3.5 kg) or say how much money they have. Leave off if you only sell fixed cylinder sizes.
          </span>
        </span>
      </label>

      <div className="rounded-lg border border-border p-3">
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" checked={swapEnabled} disabled={!canDetails} onChange={(e) => setSwapEnabled(e.target.checked)} className="mt-1 h-4 w-4" />
          <span>
            <span className="block text-sm font-medium text-foreground">I offer cylinder swap</span>
            <span className="mt-1 block text-xs text-muted-foreground">
              Customers hand back an empty cylinder of the same size and brand and get a full one. No deposit: the rider collects the empty at the door,
              and if the customer has none the order is cancelled and the gas refunded. Applies to each of your cylinder sizes.
            </span>
          </span>
        </label>
        {swapEnabled && (
          <label className="mt-3 block text-sm">
            <span className="mb-1 block font-medium">Swap discount (₦ per kg off your price, optional)</span>
            <input
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              inputMode="decimal"
              value={swapDiscount}
              disabled={!canDetails}
              onChange={(e) => setSwapDiscount(e.target.value)}
              placeholder="0"
            />
            {Number(pricePerKg) > 0 && Number(swapDiscount || 0) < Number(pricePerKg) && (
              <span className="mt-1 block text-xs text-muted-foreground">
                Customers pay ₦{Math.max(0, Number(pricePerKg) - Number(swapDiscount || 0)).toLocaleString('en-NG')}/kg for a swap.
              </span>
            )}
          </label>
        )}
      </div>

      {!existing && (
        <div>
          <p className="mb-2 block text-sm font-medium text-foreground">Product photo (optional)</p>
          <div className="flex items-center gap-4">
            {imagePreview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imagePreview} alt="" className="h-16 w-20 rounded-lg object-cover" />
            )}
            <ImageUpload
              kind="listing"
              label={imagePreview ? 'Change photo' : 'Add photo'}
              disabled={saving}
              onUploaded={({ key, previewUrl }) => {
                setImageKey(key);
                setImagePreview(previewUrl);
              }}
              onError={setError}
            />
          </div>
        </div>
      )}

      {existing && copies > 0 && (
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-1" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
          <span>
            Also apply these changes at the other {copies === 1 ? 'branch' : `${copies} branches`} selling this product
            <span className="block text-xs text-muted-foreground">Stock and which branch it is at stay as they are there.</span>
          </span>
        </label>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>{error}</div>
        </div>
      )}

      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={saving}>
          {saving ? 'Saving…' : existing ? 'Save changes' : 'Add listing'}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
