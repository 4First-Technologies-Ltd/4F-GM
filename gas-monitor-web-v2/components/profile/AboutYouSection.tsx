'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { authApi } from '@/lib/api';
import { Button } from '@/components/motion/button/base';
import {
  CATEGORIES, CATEGORY_LABEL, DELIVERY_LABEL, FREQUENCY_LABEL, FUEL_LABEL,
  type CookingFuel, type CustomerCategory, type DeliveryPreference, type HouseholdProfile, type PurchaseFrequency
} from '@/lib/customer-profile';
import { STATE_NAMES } from '@/lib/nigeria';

const field = 'w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50';
const label = 'mb-1.5 block text-sm font-medium text-foreground';

function Saved({ show }: { show: boolean }) {
  return show ? (
    <span className="flex items-center gap-1 text-sm text-primary">
      <Check className="h-4 w-4" /> Saved
    </span>
  ) : null;
}

/**
 * "About you": what kind of customer and where (data framework §4.1). Optional, and only
 * what the person tells us.
 */
export function AboutYouSection() {
  const { user, updateProfile } = useAuth();
  const [category, setCategory] = useState<CustomerCategory | ''>(user?.customerCategory ?? '');
  const [state, setState] = useState(user?.state ?? '');
  const [lga, setLga] = useState(user?.lga ?? '');
  const [city, setCity] = useState(user?.city ?? '');
  const [area, setArea] = useState(user?.area ?? '');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await updateProfile({ customerCategory: category || null, state: state || null, lga: lga.trim() || null, city: city.trim() || null, area: area.trim() || null });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="rounded-2xl bg-card border border-border p-6 md:p-8 space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-foreground mb-1">About you</h2>
        <p className="text-sm text-muted-foreground">Optional. Helps us bring the right suppliers and services to your area.</p>
      </div>
      <div>
        <label htmlFor="ay-category" className={label}>You are buying for</label>
        <select id="ay-category" className={field} value={category} onChange={(e) => setCategory(e.target.value as CustomerCategory | '')}>
          <option value="">Prefer not to say</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
          ))}
        </select>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="ay-state" className={label}>State</label>
          <select id="ay-state" className={field} value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">Choose…</option>
            {STATE_NAMES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ay-lga" className={label}>Local government area</label>
          <input id="ay-lga" className={field} value={lga} maxLength={60} onChange={(e) => setLga(e.target.value)} placeholder="e.g. Ikeja" />
        </div>
        <div>
          <label htmlFor="ay-city" className={label}>City or town</label>
          <input id="ay-city" className={field} value={city} maxLength={60} onChange={(e) => setCity(e.target.value)} />
        </div>
        <div>
          <label htmlFor="ay-area" className={label}>Area or community</label>
          <input id="ay-area" className={field} value={area} maxLength={60} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Opebi" />
        </div>
      </div>
      {error && (
        <p className="flex items-start gap-2 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4" /> {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        <Saved show={saved} />
      </div>
    </form>
  );
}

type Draft = {
  householdSize: string; cylinderCount: string; cylinderSizes: string; applianceCount: string;
  primaryFuel: CookingFuel | ''; secondaryFuel: CookingFuel | ''; purchaseFrequency: PurchaseFrequency | '';
  typicalRefillKg: string; monthlySpendNaira: string; preferredDelivery: DeliveryPreference | '';
};
const EMPTY: Draft = { householdSize: '', cylinderCount: '', cylinderSizes: '', applianceCount: '', primaryFuel: '', secondaryFuel: '', purchaseFrequency: '', typicalRefillKg: '', monthlySpendNaira: '', preferredDelivery: '' };
const num = (v: string) => (v.trim() === '' ? null : Number(v));
const toDraft = (h: HouseholdProfile): Draft => ({
  householdSize: h.householdSize?.toString() ?? '',
  cylinderCount: h.cylinderCount?.toString() ?? '',
  cylinderSizes: h.cylinderSizesKg.join(', '),
  applianceCount: h.applianceCount?.toString() ?? '',
  primaryFuel: h.primaryFuel ?? '',
  secondaryFuel: h.secondaryFuel ?? '',
  purchaseFrequency: h.purchaseFrequency ?? '',
  typicalRefillKg: h.typicalRefillKg?.toString() ?? '',
  monthlySpendNaira: h.monthlySpendNaira?.toString() ?? '',
  preferredDelivery: h.preferredDelivery ?? ''
});

/**
 * The optional household profile (data framework §4.2). Everything here is what the
 * customer chooses to tell us; it can be cleared at any time and goes with the account.
 */
export function HouseholdSection() {
  const [d, setD] = useState<Draft | null>(null);
  const [has, setHas] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...(x ?? EMPTY), [k]: v }));

  useEffect(() => {
    authApi
      .getHousehold()
      .then((h) => {
        setHas(!!h);
        setD(h ? toDraft(h) : EMPTY);
      })
      .catch(() => setD(EMPTY));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!d) return;
    const sizes = d.cylinderSizes.split(/[,\s]+/).filter(Boolean).map(Number);
    if (sizes.some((n) => !Number.isFinite(n) || n < 0.5 || n > 1000)) return setError('Cylinder sizes are weights in kg, like 12.5, 6');
    setBusy(true);
    setError(null);
    try {
      const h = await authApi.saveHousehold({
        householdSize: num(d.householdSize), cylinderCount: num(d.cylinderCount), cylinderSizesKg: sizes, applianceCount: num(d.applianceCount),
        primaryFuel: d.primaryFuel || null, secondaryFuel: d.secondaryFuel || null, purchaseFrequency: d.purchaseFrequency || null,
        typicalRefillKg: num(d.typicalRefillKg), monthlySpendNaira: num(d.monthlySpendNaira), preferredDelivery: d.preferredDelivery || null
      });
      setD(toDraft(h));
      setHas(true);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    try {
      await authApi.clearHousehold();
      setD(EMPTY);
      setHas(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear it.');
    } finally {
      setBusy(false);
    }
  }

  if (!d) return null;
  const n = (k: keyof Draft, text: string, extra: { min?: number; step?: string; placeholder?: string } = {}) => (
    <div>
      <label htmlFor={`hh-${k}`} className={label}>{text}</label>
      <input id={`hh-${k}`} type="number" inputMode="decimal" min={extra.min ?? 0} step={extra.step ?? '1'} className={field} value={d[k]} placeholder={extra.placeholder} onChange={(e) => set(k, e.target.value as never)} />
    </div>
  );
  const pick = <T extends string>(k: keyof Draft, text: string, labels: Record<T, string>) => (
    <div>
      <label htmlFor={`hh-${k}`} className={label}>{text}</label>
      <select id={`hh-${k}`} className={field} value={d[k]} onChange={(e) => set(k, e.target.value as never)}>
        <option value="">Prefer not to say</option>
        {(Object.keys(labels) as T[]).map((v) => (
          <option key={v} value={v}>{labels[v]}</option>
        ))}
      </select>
    </div>
  );

  return (
    <form onSubmit={save} className="rounded-2xl bg-card border border-border p-6 md:p-8 space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-foreground mb-1">Your home and gas use</h2>
        <p className="text-sm text-muted-foreground">
          Optional. Answer as much or as little as you like. We use it to understand gas use in your area, never to guess your income, and it
          is deleted with your account.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {n('householdSize', 'People in your home', { min: 1 })}
        {n('cylinderCount', 'Gas cylinders you have')}
        <div className="sm:col-span-2">
          <label htmlFor="hh-sizes" className={label}>Their sizes (kg)</label>
          <input id="hh-sizes" className={field} value={d.cylinderSizes} onChange={(e) => set('cylinderSizes', e.target.value)} placeholder="e.g. 12.5, 6" />
        </div>
        {n('applianceCount', 'Gas cookers and appliances')}
        {pick('primaryFuel', 'Main cooking fuel', FUEL_LABEL)}
        {pick('secondaryFuel', 'Other fuel you use', FUEL_LABEL)}
        {pick('purchaseFrequency', 'How often you buy gas', FREQUENCY_LABEL)}
        {n('typicalRefillKg', 'Usual refill (kg)', { step: '0.5', placeholder: 'e.g. 12.5' })}
        {n('monthlySpendNaira', 'Rough monthly spend on gas (₦)', { step: '500' })}
        {pick('preferredDelivery', 'How you prefer to get gas', DELIVERY_LABEL)}
      </div>
      {error && (
        <p className="flex items-start gap-2 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4" /> {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        {has && (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={clear}>
            Clear my answers
          </Button>
        )}
        <Saved show={saved} />
      </div>
    </form>
  );
}
