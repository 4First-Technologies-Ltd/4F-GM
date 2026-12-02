/**
 * Suppliers-tab filters, sorting and search. Pure functions over the loaded feed, kept in step
 * with the website's gas-monitor-web-v2/lib/marketplace-filters.ts (same rules, same labels).
 *
 * Price means the headline price a card shows: ₦ per kg for gas, ₦ each for an accessory.
 */
import * as SecureStore from 'expo-secure-store';
import type { AccessoryCategory } from './api';

export type SortKey = 'nearest' | 'priceAsc' | 'priceDesc' | 'rating' | 'reviews' | 'newest';

export const SORT_LABEL: Record<SortKey, string> = {
  nearest: 'Nearest first',
  priceAsc: 'Price: low to high',
  priceDesc: 'Price: high to low',
  rating: 'Top rated',
  reviews: 'Most reviewed',
  newest: 'Newest',
};

export const DISTANCE_OPTIONS = [2, 5, 10, 25] as const;

export const ACCESSORY_LABEL: Record<AccessoryCategory, string> = {
  CYLINDER: 'Cylinders',
  REGULATOR: 'Regulators',
  HOSE: 'Hoses and pipes',
  BURNER: 'Burners and stoves',
  COOKER: 'Cookers',
  VALVE: 'Valves and fittings',
  SAFETY: 'Safety',
  OTHER: 'Other',
};

/** What a card needs to be filtered. The Suppliers screen's Supplier type satisfies it. */
export interface Filterable {
  id: string;
  name: string;
  address: string;
  /** Gas types ('cooking'…) or 'accessory'. */
  types: string[];
  sizes: string[];
  isOpen: boolean;
  inStock: boolean;
  sellsLoose: boolean;
  /** Average rating, null when there are no reviews yet. */
  rating: number | null;
  reviews: number;
  verified: boolean;
  createdAt: string | null;
  /** ₦/kg for gas, ₦ each for accessories. */
  headlinePrice: number;
  distance: number | null;
  accessory?: { title: string; brand: string | null; category: AccessoryCategory } | null;
}

export interface MarketFilters {
  q: string;
  accessoryCategories: AccessoryCategory[];
  brands: string[];
  minPrice: number | null;
  maxPrice: number | null;
  size: string | null;
  withinKm: number | null;
  minRating: number;
  inStockOnly: boolean;
  openNow: boolean;
  verifiedOnly: boolean;
  looseOnly: boolean;
}

export const EMPTY_FILTERS: MarketFilters = {
  q: '',
  accessoryCategories: [],
  brands: [],
  minPrice: null,
  maxPrice: null,
  size: null,
  withinKm: null,
  minRating: 0,
  inStockOnly: false,
  openNow: false,
  verifiedOnly: false,
  looseOnly: false,
};

const TYPE_WORDS: Record<string, string> = {
  cooking: 'cooking gas lpg',
  medical: 'medical oxygen',
  industrial: 'industrial gas',
  bulk: 'bulk lpg',
  other: 'other gas',
  accessory: 'accessory accessories',
};

function haystack(x: Filterable): string {
  return [
    x.name,
    x.address,
    x.accessory?.title ?? '',
    x.accessory?.brand ?? '',
    x.accessory ? ACCESSORY_LABEL[x.accessory.category] : '',
    ...x.types.map((t) => TYPE_WORDS[t] ?? t),
  ]
    .join(' ')
    .toLowerCase();
}

export function matches(x: Filterable, f: MarketFilters): boolean {
  const q = f.q.trim().toLowerCase();
  if (q && !q.split(/\s+/).every((w) => haystack(x).includes(w))) return false;
  if (f.accessoryCategories.length && (!x.accessory || !f.accessoryCategories.includes(x.accessory.category))) return false;
  if (f.brands.length && (!x.accessory?.brand || !f.brands.some((b) => b.toLowerCase() === x.accessory!.brand!.toLowerCase()))) return false;
  if (f.minPrice != null && x.headlinePrice < f.minPrice) return false;
  if (f.maxPrice != null && x.headlinePrice > f.maxPrice) return false;
  if (f.size && !x.sizes.includes(f.size)) return false;
  if (f.withinKm != null && (x.distance == null || x.distance > f.withinKm)) return false;
  if (f.minRating > 0 && (x.rating ?? 0) < f.minRating) return false;
  if (f.inStockOnly && !x.inStock) return false;
  if (f.openNow && !x.isOpen) return false;
  if (f.verifiedOnly && !x.verified) return false;
  if (f.looseOnly && !x.sellsLoose) return false;
  return true;
}

/** Sorted copy; ties keep the incoming order (the server's nearest-first order). */
export function sortItems<T extends Filterable>(items: T[], sort: SortKey): T[] {
  const index = new Map(items.map((x, i) => [x.id, i]));
  const tie = (a: T, b: T) => index.get(a.id)! - index.get(b.id)!;
  const out = [...items];
  switch (sort) {
    case 'priceAsc':
      return out.sort((a, b) => a.headlinePrice - b.headlinePrice || tie(a, b));
    case 'priceDesc':
      return out.sort((a, b) => b.headlinePrice - a.headlinePrice || tie(a, b));
    case 'rating':
      return out.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.reviews - a.reviews || tie(a, b));
    case 'reviews':
      return out.sort((a, b) => b.reviews - a.reviews || (b.rating ?? 0) - (a.rating ?? 0) || tie(a, b));
    case 'newest':
      return out.sort((a, b) => (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0) || tie(a, b));
    default:
      // Known distance first, nearest first; unknown keep their place at the end.
      return out.sort((a, b) => {
        if (a.distance == null && b.distance == null) return tie(a, b);
        if (a.distance == null) return 1;
        if (b.distance == null) return -1;
        return a.distance - b.distance || tie(a, b);
      });
  }
}

export function applyFilters<T extends Filterable>(items: T[], f: MarketFilters, sort: SortKey): T[] {
  return sortItems(items.filter((x) => matches(x, f)), sort);
}

/** Brands on sale, most listings first. */
export function brandsIn(items: Filterable[]): string[] {
  const count = new Map<string, { name: string; n: number }>();
  for (const x of items) {
    const b = x.accessory?.brand;
    if (!b) continue;
    const cur = count.get(b.toLowerCase());
    count.set(b.toLowerCase(), { name: cur?.name ?? b, n: (cur?.n ?? 0) + 1 });
  }
  return [...count.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).map((x) => x.name);
}

export function activeCount(f: MarketFilters): number {
  return (
    f.accessoryCategories.length +
    f.brands.length +
    (f.minPrice != null || f.maxPrice != null ? 1 : 0) +
    (f.size ? 1 : 0) +
    (f.withinKm != null ? 1 : 0) +
    (f.minRating > 0 ? 1 : 0) +
    Number(f.inStockOnly) +
    Number(f.openNow) +
    Number(f.verifiedOnly) +
    Number(f.looseOnly)
  );
}

export interface Chip {
  key: string;
  label: string;
  without: MarketFilters;
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString()}`;

export function chipsFor(f: MarketFilters): Chip[] {
  const out: Chip[] = [];
  for (const a of f.accessoryCategories) out.push({ key: `acc:${a}`, label: ACCESSORY_LABEL[a], without: { ...f, accessoryCategories: f.accessoryCategories.filter((x) => x !== a) } });
  for (const b of f.brands) out.push({ key: `brand:${b}`, label: b, without: { ...f, brands: f.brands.filter((x) => x !== b) } });
  if (f.minPrice != null || f.maxPrice != null) {
    const label =
      f.minPrice != null && f.maxPrice != null ? `${naira(f.minPrice)} – ${naira(f.maxPrice)}` : f.minPrice != null ? `From ${naira(f.minPrice)}` : `Up to ${naira(f.maxPrice!)}`;
    out.push({ key: 'price', label, without: { ...f, minPrice: null, maxPrice: null } });
  }
  if (f.size) out.push({ key: 'size', label: f.size, without: { ...f, size: null } });
  if (f.withinKm != null) out.push({ key: 'km', label: `Within ${f.withinKm} km`, without: { ...f, withinKm: null } });
  if (f.minRating > 0) out.push({ key: 'rating', label: `${f.minRating.toFixed(1)}★ & up`, without: { ...f, minRating: 0 } });
  if (f.inStockOnly) out.push({ key: 'stock', label: 'In stock', without: { ...f, inStockOnly: false } });
  if (f.openNow) out.push({ key: 'open', label: 'Open now', without: { ...f, openNow: false } });
  if (f.verifiedOnly) out.push({ key: 'verified', label: 'Verified', without: { ...f, verifiedOnly: false } });
  if (f.looseOnly) out.push({ key: 'loose', label: 'Loose gas', without: { ...f, looseOnly: false } });
  return out;
}

export interface Suggestion {
  label: string;
  kind: 'Product' | 'Brand' | 'Supplier' | 'Category';
}

export function suggestionsFor(items: Filterable[], typed: string, max = 8): Suggestion[] {
  const q = typed.trim().toLowerCase();
  if (q.length < 2) return [];
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  const add = (label: string | null | undefined, kind: Suggestion['kind']) => {
    if (!label) return;
    const key = label.toLowerCase();
    if (seen.has(key) || !key.includes(q)) return;
    seen.add(key);
    out.push({ label, kind });
  };
  for (const label of Object.values(ACCESSORY_LABEL)) add(label, 'Category');
  for (const label of ['Cooking gas', 'Medical oxygen', 'Industrial gas', 'Bulk LPG']) add(label, 'Category');
  for (const x of items) {
    add(x.accessory?.title, 'Product');
    add(x.accessory?.brand, 'Brand');
    add(x.name, 'Supplier');
  }
  return out
    .sort((a, b) => Number(!a.label.toLowerCase().startsWith(q)) - Number(!b.label.toLowerCase().startsWith(q)) || a.label.length - b.label.length)
    .slice(0, max);
}

// ── Recent searches (this phone only) ────────────────────────────────────────
const RECENT_KEY = '4fg_recent_searches';
const MAX_RECENT = 8;

export async function loadRecentSearches(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(RECENT_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export async function saveRecentSearch(term: string): Promise<string[]> {
  const t = term.trim();
  const current = await loadRecentSearches();
  if (!t) return current;
  const next = [t, ...current.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, MAX_RECENT);
  try {
    await SecureStore.setItemAsync(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not remembering searches is harmless.
  }
  return next;
}

export async function clearRecentSearches(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(RECENT_KEY);
  } catch {
    // ignore
  }
}
