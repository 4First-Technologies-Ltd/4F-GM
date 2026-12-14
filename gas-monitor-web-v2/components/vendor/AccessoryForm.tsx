'use client';

import { FormEvent, useState } from 'react';
import { AlertCircle, Plus, X } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { BranchMultiPicker } from './BranchMultiPicker';
import { ImageUpload } from '@/components/vendor/ImageUpload';
import { vendorApi, type AccessoryCategory, type Branch, type GasListing } from '@/lib/api';
import { ACCESSORY_CATEGORY_LABEL } from '@/lib/catalog';

const CATEGORIES = Object.keys(ACCESSORY_CATEGORY_LABEL) as AccessoryCategory[];
/** Mirrors MAX_GALLERY / MAX_SPECS in gas-monitor-backend/src/lib/accessories.ts. */
const MAX_EXTRA_PHOTOS = 5;
const MAX_SPECS = 12;

const field =
  'w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50';

interface Photo {
  key: string;
  url: string;
}

/**
 * Add or edit an accessory (cylinder, regulator, hose, burner, cooker…): fixed price, optional
 * stock count, brand, description, up to 6 photos and a short list of details. The server checks
 * every photo key belongs to this vendor. Mirrors the app's accessory form.
 */
export function AccessoryForm({
  branches,
  existing,
  copies = 0,
  onSaved,
  onCancel
}: {
  branches: Branch[];
  existing?: GasListing | null;
  /** On an edit: how many other branches sell the same product (copies). */
  copies?: number;
  /** Every listing saved (a new product at several branches comes back as several copies). */
  onSaved: (listings: GasListing[], copiesUpdated: boolean) => void;
  onCancel?: () => void;
}) {
  // A new accessory can go to several branches at once (one copy each); an edit moves one copy.
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [everywhere, setEverywhere] = useState(false);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [category, setCategory] = useState<AccessoryCategory>(existing?.accessoryCategory ?? 'REGULATOR');
  const [brand, setBrand] = useState(existing?.brand ?? '');
  const [price, setPrice] = useState(existing?.price != null ? String(existing.price) : '');
  const [countStock, setCountStock] = useState(existing ? existing.stockQty != null : true);
  const [stock, setStock] = useState(existing?.stockQty != null ? String(existing.stockQty) : '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [branchId, setBranchId] = useState(existing?.branchId ?? '');
  const [main, setMain] = useState<Photo | null>(
    existing?.imageUrl ? { key: '', url: existing.imageUrl } : null
  );
  // Gallery keys come back from the API; the URLs are shown, the keys are sent back unchanged.
  const [extras, setExtras] = useState<Photo[]>(
    (existing?.imageKeys ?? []).map((key, i) => ({ key, url: existing?.imageUrls?.[i] ?? '' }))
  );
  const [specs, setSpecs] = useState<{ label: string; value: string }[]>(existing?.specs ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const priceNum = Number(price);
    if (title.trim().length < 2) return setError('Give the product a name.');
    if (!(priceNum > 0)) return setError('Enter a price.');
    const stockNum = countStock ? Number(stock) : null;
    if (countStock && (!Number.isInteger(stockNum) || (stockNum ?? -1) < 0)) return setError('Enter how many you have in stock (0 or more).');
    const cleanSpecs = specs.map((s) => ({ label: s.label.trim(), value: s.value.trim() })).filter((s) => s.label && s.value);

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        accessoryCategory: category,
        brand: brand.trim(),
        price: priceNum,
        stockQty: stockNum,
        description: description.trim(),
        specs: cleanSpecs,
        imageKeys: extras.map((p) => p.key),
        ...(main?.key ? { imageKey: main.key } : main ? {} : { imageKey: null }),
        ...(existing ? (branchId ? { branchId } : {}) : branchIds.length ? { branchIds } : {})
      };
      if (!existing && branches.length > 1 && branchIds.length === 0) {
        setSaving(false);
        return setError('Choose at least one branch.');
      }
      const applyToCopies = !!existing && copies > 0 && everywhere;
      const saved = existing
        ? [await vendorApi.updateAccessory(existing.id, { ...payload, ...(applyToCopies ? { applyToCopies: true } : {}) })]
        : await vendorApi.createAccessory(payload);
      onSaved(saved, applyToCopies);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the accessory.');
    } finally {
      setSaving(false);
    }
  }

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
      {existing && branches.length > 1 && (
        <div>
          <label htmlFor="acc-branch" className="mb-2 block text-sm font-medium text-foreground">
            Branch
          </label>
          <select id="acc-branch" className={field} value={branchId || branches.find((b) => b.isMain)?.id || ''} onChange={(e) => setBranchId(e.target.value)}>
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
        <label htmlFor="acc-title" className="mb-2 block text-sm font-medium text-foreground">
          Product name
        </label>
        <input id="acc-title" className={field} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="e.g. 12.5 kg gas cylinder" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="acc-cat" className="mb-2 block text-sm font-medium text-foreground">
            Category
          </label>
          <select id="acc-cat" className={field} value={category} onChange={(e) => setCategory(e.target.value as AccessoryCategory)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {ACCESSORY_CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="acc-brand" className="mb-2 block text-sm font-medium text-foreground">
            Brand (optional)
          </label>
          <input id="acc-brand" className={field} value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={60} />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="acc-price" className="mb-2 block text-sm font-medium text-foreground">
            Price each (₦)
          </label>
          <input id="acc-price" className={field} type="number" min={1} value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div>
          <label htmlFor="acc-stock" className="mb-2 block text-sm font-medium text-foreground">
            In stock
          </label>
          <input
            id="acc-stock"
            className={field}
            type="number"
            min={0}
            disabled={!countStock}
            value={countStock ? stock : ''}
            placeholder={countStock ? 'How many' : 'Not counted'}
            onChange={(e) => setStock(e.target.value)}
          />
          <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={!countStock} onChange={(e) => setCountStock(!e.target.checked)} /> Don&apos;t count stock
          </label>
        </div>
      </div>

      <div>
        <label htmlFor="acc-desc" className="mb-2 block text-sm font-medium text-foreground">
          Description (optional)
        </label>
        <textarea id="acc-desc" className={`${field} min-h-[88px]`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
      </div>

      <div>
        <p className="mb-2 block text-sm font-medium text-foreground">Photos</p>
        <div className="flex flex-wrap items-center gap-3">
          {main && (
            <span className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={main.url} alt="Main photo" className="h-16 w-20 rounded-lg object-cover ring-2 ring-primary" />
              <button type="button" onClick={() => setMain(null)} className="absolute -right-2 -top-2 rounded-full bg-card p-0.5 shadow" aria-label="Remove main photo">
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
          {extras.map((p, i) => (
            <span key={p.key || i} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {p.url ? <img src={p.url} alt={`Photo ${i + 2}`} className="h-16 w-20 rounded-lg object-cover" /> : <span className="block h-16 w-20 rounded-lg bg-muted" />}
              <button
                type="button"
                onClick={() => setExtras((all) => all.filter((_, j) => j !== i))}
                className="absolute -right-2 -top-2 rounded-full bg-card p-0.5 shadow"
                aria-label={`Remove photo ${i + 2}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
          {(!main || extras.length < MAX_EXTRA_PHOTOS) && (
            <ImageUpload
              kind="listing"
              label={main ? 'Add another photo' : 'Add main photo'}
              disabled={saving}
              onUploaded={({ key, previewUrl }) => (main ? setExtras((all) => [...all, { key, url: previewUrl }]) : setMain({ key, url: previewUrl }))}
              onError={setError}
            />
          )}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">The first photo is the one customers see in the marketplace. Up to 6 in all.</p>
      </div>

      <div>
        <p className="mb-2 block text-sm font-medium text-foreground">Details (optional)</p>
        <div className="space-y-2">
          {specs.map((sp, i) => (
            <div key={i} className="flex gap-2">
              <input
                className={field}
                placeholder="e.g. Weight"
                value={sp.label}
                maxLength={40}
                aria-label={`Detail ${i + 1} name`}
                onChange={(e) => setSpecs((all) => all.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              />
              <input
                className={field}
                placeholder="e.g. 14 kg empty"
                value={sp.value}
                maxLength={120}
                aria-label={`Detail ${i + 1} value`}
                onChange={(e) => setSpecs((all) => all.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
              />
              <button type="button" onClick={() => setSpecs((all) => all.filter((_, j) => j !== i))} aria-label={`Remove detail ${i + 1}`} className="px-2 text-muted-foreground hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
        {specs.length < MAX_SPECS && (
          <button type="button" onClick={() => setSpecs((all) => [...all, { label: '', value: '' }])} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-primary">
            <Plus className="h-4 w-4" /> Add a detail
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>{error}</div>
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

      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={saving}>
          {saving ? 'Saving…' : existing ? 'Save changes' : 'Add accessory'}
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
