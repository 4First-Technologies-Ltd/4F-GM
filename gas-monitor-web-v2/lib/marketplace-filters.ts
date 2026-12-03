/**
 * Marketplace filters, sorting and search for /marketplace. Pure functions over the loaded
 * catalog, so they can be tested and kept in step with the app's lib/marketplaceFilters.ts.
 *
 * Price means the headline price a card shows: ₦ per kg for gas, ₦ each for an accessory or
 * the 4FG Monitor. Dealers have no price and drop out of a price search.
 */
import {
  ACCESSORY_CATEGORY_LABEL,
  CATEGORY_LABEL,
  GAS_TYPE_LABEL,
  type AccessoryCategory,
  type Category,
  type GasType,
  type Listing
} from './catalog';

export type SortKey = 'nearest' | 'featured' | 'priceAsc' | 'priceDesc' | 'rating' | 'reviews' | 'newest';

export const SORT_LABEL: Record<SortKey, string> = {
  nearest: 'Nearest first',
  featured: 'Recommended',
  priceAsc: 'Price: low to high',
  priceDesc: 'Price: high to low',
  rating: 'Top rated',
  reviews: 'Most reviewed',
  newest: 'Newest'
};

export const DISTANCE_OPTIONS = [2, 5, 10, 25] as const;

export interface MarketFilters {
  q: string;
  categories: Category[];
  gasTypes: GasType[];
  accessoryCategories: AccessoryCategory[];
  brands: string[];
  minPrice: number | null;
  maxPrice: number | null;
  size: string;
  state: string;
  city: string;
  /** Km from the visitor; only listings with a known distance can match. */
  withinKm: number | null;
  minRating: number;
  inStockOnly: boolean;
  openNow: boolean;
  verifiedOnly: boolean;
  looseOnly: boolean;
}

export const EMPTY_FILTERS: MarketFilters = {
  q: '',
  categories: [],
  gasTypes: [],
  accessoryCategories: [],
  brands: [],
  minPrice: null,
  maxPrice: null,
  size: 'all',
  state: 'all',
  city: 'all',
  withinKm: null,
  minRating: 0,
  inStockOnly: false,
  openNow: false,
  verifiedOnly: false,
  looseOnly: false
};

/** The headline price a card shows, or undefined when there is none (dealers). */
export function headlinePrice(l: Listing): number | undefined {
  return l.pricePerKg != null ? l.pricePerKg : l.price;
}

const isInStock = (l: Listing) => l.inStock !== false && l.hours !== 'Out of stock';

/** Words a search matches: name, seller, place, category, gas type, brand, accessory kind. */
function haystack(l: Listing): string {
  return [
    l.title,
    l.vendor,
    l.location,
    l.city,
    l.state,
    l.brand ?? '',
    CATEGORY_LABEL[l.category],
    l.accessoryCategory ? ACCESSORY_CATEGORY_LABEL[l.accessoryCategory] : '',
    ...l.gasTypes.map((g) => GAS_TYPE_LABEL[g])
  ]
    .join(' ')
    .toLowerCase();
}

export function matches(l: Listing, f: MarketFilters): boolean {
  const q = f.q.trim().toLowerCase();
  if (q) {
    const text = haystack(l);
    // Every word must appear somewhere ("ikeja regulator" finds regulators in Ikeja).
    if (!q.split(/\s+/).every((w) => text.includes(w))) return false;
  }
  if (f.categories.length && !f.categories.includes(l.category)) return false;
  if (f.gasTypes.length && !l.gasTypes.some((t) => f.gasTypes.includes(t))) return false;
  if (f.accessoryCategories.length && (!l.accessoryCategory || !f.accessoryCategories.includes(l.accessoryCategory))) return false;
  if (f.brands.length && (!l.brand || !f.brands.some((b) => b.toLowerCase() === l.brand!.toLowerCase()))) return false;
  if (f.minPrice != null || f.maxPrice != null) {
    const p = headlinePrice(l);
    if (p == null) return false;
    if (f.minPrice != null && p < f.minPrice) return false;
    if (f.maxPrice != null && p > f.maxPrice) return false;
  }
  if (f.size !== 'all' && !l.sizes.includes(f.size)) return false;
  if (f.state !== 'all' && l.state !== f.state) return false;
  if (f.city !== 'all' && l.city !== f.city) return false;
  if (f.withinKm != null && (l.distanceKm == null || l.distanceKm > f.withinKm)) return false;
  if (f.minRating > 0 && l.rating < f.minRating) return false;
  if (f.inStockOnly && !isInStock(l)) return false;
  if (f.openNow && !l.isOpen) return false;
  if (f.verifiedOnly && !l.verified) return false;
  if (f.looseOnly && !l.sellsLoose) return false;
  return true;
}

/** Sorted copy. Ties keep the server's order (nearest first when it had a location). */
export function sortListings(list: Listing[], sort: SortKey, near?: { state?: string } | null): Listing[] {
  const index = new Map(list.map((l, i) => [l.id, i]));
  const tie = (a: Listing, b: Listing) => index.get(a.id)! - index.get(b.id)!;
  const sameState = (a: string, b: string) =>
    a.toLowerCase().replace(/\s+state$/, '') === b.toLowerCase().replace(/\s+state$/, '');
  const out = [...list];
  switch (sort) {
    case 'nearest': {
      const rank = (l: Listing) =>
        l.distanceKm != null ? l.distanceKm : near?.state && l.state && sameState(l.state, near.state) ? 1e6 : 2e6;
      return out.sort((a, b) => rank(a) - rank(b) || tie(a, b));
    }
    case 'priceAsc':
      return out.sort((a, b) => (headlinePrice(a) ?? Infinity) - (headlinePrice(b) ?? Infinity) || tie(a, b));
    case 'priceDesc':
      return out.sort((a, b) => (headlinePrice(b) ?? -Infinity) - (headlinePrice(a) ?? -Infinity) || tie(a, b));
    case 'rating':
      return out.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews || tie(a, b));
    case 'reviews':
      return out.sort((a, b) => b.reviews - a.reviews || b.rating - a.rating || tie(a, b));
    case 'newest':
      return out.sort((a, b) => (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0) || tie(a, b));
    default:
      return out.sort((a, b) => Number(b.featured ?? false) - Number(a.featured ?? false) || b.rating - a.rating || tie(a, b));
  }
}

export function applyFilters(list: Listing[], f: MarketFilters, sort: SortKey, near?: { state?: string } | null): Listing[] {
  return sortListings(
    list.filter((l) => matches(l, f)),
    sort,
    near
  );
}

/** Brands on sale, for the brand filter (most listings first). */
export function brandsIn(list: Listing[]): string[] {
  const count = new Map<string, { name: string; n: number }>();
  for (const l of list) {
    if (!l.brand) continue;
    const key = l.brand.toLowerCase();
    const cur = count.get(key);
    count.set(key, { name: cur?.name ?? l.brand, n: (cur?.n ?? 0) + 1 });
  }
  return [...count.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).map((b) => b.name);
}

/** How many filters are on (the search box is counted separately). */
export function activeCount(f: MarketFilters): number {
  return (
    f.categories.length +
    f.gasTypes.length +
    f.accessoryCategories.length +
    f.brands.length +
    (f.minPrice != null || f.maxPrice != null ? 1 : 0) +
    (f.size !== 'all' ? 1 : 0) +
    (f.state !== 'all' ? 1 : 0) +
    (f.city !== 'all' ? 1 : 0) +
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
  /** The filters with just this one removed. */
  without: MarketFilters;
}

const naira = (n: number) => `₦${n.toLocaleString('en-NG')}`;

/** One removable chip per active filter, for the row above the results. */
export function chipsFor(f: MarketFilters): Chip[] {
  const out: Chip[] = [];
  const drop = <K extends keyof MarketFilters>(key: K, value: MarketFilters[K]) => ({ ...f, [key]: value });
  for (const c of f.categories) out.push({ key: `cat:${c}`, label: CATEGORY_LABEL[c], without: drop('categories', f.categories.filter((x) => x !== c)) });
  for (const g of f.gasTypes) out.push({ key: `gas:${g}`, label: GAS_TYPE_LABEL[g], without: drop('gasTypes', f.gasTypes.filter((x) => x !== g)) });
  for (const a of f.accessoryCategories)
    out.push({ key: `acc:${a}`, label: ACCESSORY_CATEGORY_LABEL[a], without: drop('accessoryCategories', f.accessoryCategories.filter((x) => x !== a)) });
  for (const b of f.brands) out.push({ key: `brand:${b}`, label: b, without: drop('brands', f.brands.filter((x) => x !== b)) });
  if (f.minPrice != null || f.maxPrice != null) {
    const label =
      f.minPrice != null && f.maxPrice != null
        ? `${naira(f.minPrice)} – ${naira(f.maxPrice)}`
        : f.minPrice != null
          ? `From ${naira(f.minPrice)}`
          : `Up to ${naira(f.maxPrice!)}`;
    out.push({ key: 'price', label, without: { ...f, minPrice: null, maxPrice: null } });
  }
  if (f.size !== 'all') out.push({ key: 'size', label: f.size, without: drop('size', 'all') });
  if (f.state !== 'all') out.push({ key: 'state', label: f.state, without: { ...f, state: 'all', city: 'all' } });
  if (f.city !== 'all') out.push({ key: 'city', label: f.city, without: drop('city', 'all') });
  if (f.withinKm != null) out.push({ key: 'km', label: `Within ${f.withinKm} km`, without: drop('withinKm', null) });
  if (f.minRating > 0) out.push({ key: 'rating', label: `${f.minRating.toFixed(1)}★ & up`, without: drop('minRating', 0) });
  if (f.inStockOnly) out.push({ key: 'stock', label: 'In stock', without: drop('inStockOnly', false) });
  if (f.openNow) out.push({ key: 'open', label: 'Open now', without: drop('openNow', false) });
  if (f.verifiedOnly) out.push({ key: 'verified', label: 'Verified businesses', without: drop('verifiedOnly', false) });
  if (f.looseOnly) out.push({ key: 'loose', label: 'Sells loose gas', without: drop('looseOnly', false) });
  return out;
}

// ── Shareable URLs ─────────────────────────────────────────────────────────────

const list = (v: string | null) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
const num = (v: string | null) => (v != null && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const flag = (v: string | null) => v === '1' || v === 'true';

/** Reads filters from the page URL. Unknown values are dropped. `gas=` is the old single gas type link. */
export function filtersFromQuery(params: URLSearchParams): { filters: MarketFilters; sort: SortKey | null } {
  const pick = <T extends string>(values: string[], allowed: readonly T[]) => values.filter((v): v is T => (allowed as readonly string[]).includes(v));
  const gas = [...list(params.get('gasTypes')), ...list(params.get('gas'))];
  const sort = params.get('sort');
  const km = num(params.get('within'));
  return {
    filters: {
      q: params.get('q') ?? '',
      categories: pick(list(params.get('cat')), Object.keys(CATEGORY_LABEL) as Category[]),
      gasTypes: pick(gas, Object.keys(GAS_TYPE_LABEL) as GasType[]),
      accessoryCategories: pick(list(params.get('acc')), Object.keys(ACCESSORY_CATEGORY_LABEL) as AccessoryCategory[]),
      brands: list(params.get('brand')).slice(0, 20),
      minPrice: num(params.get('min')),
      maxPrice: num(params.get('max')),
      size: params.get('size') ?? 'all',
      state: params.get('state') ?? 'all',
      city: params.get('city') ?? 'all',
      withinKm: km != null && (DISTANCE_OPTIONS as readonly number[]).includes(km) ? km : null,
      minRating: Math.min(5, Math.max(0, num(params.get('rating')) ?? 0)),
      inStockOnly: flag(params.get('instock')),
      openNow: flag(params.get('open')),
      verifiedOnly: flag(params.get('verified')),
      looseOnly: flag(params.get('loose'))
    },
    sort: sort && sort in SORT_LABEL ? (sort as SortKey) : null
  };
}

/** The query string for these filters (empty values left out), so a filtered page can be shared. */
export function filtersToQuery(f: MarketFilters, sort: SortKey, defaultSort: SortKey): string {
  const q = new URLSearchParams();
  if (f.q.trim()) q.set('q', f.q.trim());
  if (f.categories.length) q.set('cat', f.categories.join(','));
  if (f.gasTypes.length) q.set('gasTypes', f.gasTypes.join(','));
  if (f.accessoryCategories.length) q.set('acc', f.accessoryCategories.join(','));
  if (f.brands.length) q.set('brand', f.brands.join(','));
  if (f.minPrice != null) q.set('min', String(f.minPrice));
  if (f.maxPrice != null) q.set('max', String(f.maxPrice));
  if (f.size !== 'all') q.set('size', f.size);
  if (f.state !== 'all') q.set('state', f.state);
  if (f.city !== 'all') q.set('city', f.city);
  if (f.withinKm != null) q.set('within', String(f.withinKm));
  if (f.minRating > 0) q.set('rating', String(f.minRating));
  if (f.inStockOnly) q.set('instock', '1');
  if (f.openNow) q.set('open', '1');
  if (f.verifiedOnly) q.set('verified', '1');
  if (f.looseOnly) q.set('loose', '1');
  if (sort !== defaultSort) q.set('sort', sort);
  return q.toString();
}

// ── Search suggestions and recent searches ─────────────────────────────────────

export interface Suggestion {
  label: string;
  kind: 'Product' | 'Brand' | 'Supplier' | 'Category' | 'Gas type';
}

/** Up to `max` suggestions for what the visitor is typing, drawn from what is on sale. */
export function suggestionsFor(list: Listing[], typed: string, max = 8): Suggestion[] {
  const q = typed.trim().toLowerCase();
  if (q.length < 2) return [];
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  const add = (label: string, kind: Suggestion['kind']) => {
    const key = label.toLowerCase();
    if (!label || seen.has(key) || !key.includes(q)) return;
    seen.add(key);
    out.push({ label, kind });
  };
  for (const [, label] of Object.entries(CATEGORY_LABEL)) add(label, 'Category');
  for (const [, label] of Object.entries(ACCESSORY_CATEGORY_LABEL)) add(label, 'Category');
  for (const [, label] of Object.entries(GAS_TYPE_LABEL)) add(label, 'Gas type');
  for (const l of list) {
    add(l.title, 'Product');
    if (l.brand) add(l.brand, 'Brand');
    add(l.vendor, 'Supplier');
  }
  // Starts-with first, then the rest; shorter first within each.
  return out
    .sort((a, b) => Number(!a.label.toLowerCase().startsWith(q)) - Number(!b.label.toLowerCase().startsWith(q)) || a.label.length - b.label.length)
    .slice(0, max);
}

const RECENT_KEY = '4fg_recent_searches';
const MAX_RECENT = 8;

export function loadRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export function saveRecentSearch(term: string): string[] {
  const t = term.trim();
  const next = t ? [t, ...loadRecentSearches().filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, MAX_RECENT) : loadRecentSearches();
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not remembering searches is harmless.
  }
  return next;
}

export function clearRecentSearches(): void {
  try {
    window.localStorage.removeItem(RECENT_KEY);
  } catch {
    // ignore
  }
}
