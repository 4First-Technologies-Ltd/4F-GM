'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { track } from '@/lib/analytics';
import { Search, Filter, X, Star, MapPin, Check, Clock } from 'lucide-react';
import { TiltCard } from '@/components/motion/tilt-card';
import { PhoneMockup } from '@/components/mobile/phone-mockup';
import { AnimatedBadge } from '@/components/motion/animated-badge';
import { SellerMark } from '@/components/marketplace/SellerMark';
import {
  LISTINGS,
  ACCESSORY_CATEGORY_LABEL,
  CATEGORY_LABEL,
  GAS_TYPE_LABEL,
  SIZES,
  type AccessoryCategory,
  type Category,
  type GasType,
  isPurchasable,
  sellerRoleOf,
  SELLER_ROLE_LABEL,
  MONITOR_MOQ,
  type Listing
} from '@/lib/catalog';
import { fetchAllListings } from '@/lib/marketplace';
import { citiesIn, STATE_NAMES } from '@/lib/nigeria';
import { formatNaira } from '@/lib/format';
import { useVisitorLocation } from '@/lib/use-location';
import { NearYouBar } from '@/components/marketplace/NearYouBar';
import { RecentlyViewed } from '@/components/marketplace/RecentlyViewed';
import { Banners } from '@/components/marketplace/Banners';
import {
  DISTANCE_OPTIONS,
  EMPTY_FILTERS,
  SORT_LABEL,
  activeCount,
  applyFilters,
  brandsIn,
  chipsFor,
  clearRecentSearches,
  filtersFromQuery,
  filtersToQuery,
  loadRecentSearches,
  saveRecentSearch,
  suggestionsFor,
  type MarketFilters,
  type SortKey
} from '@/lib/marketplace-filters';

/** Quick price ranges; the min/max boxes take any amount. */
const PRICE_PRESETS: { label: string; min: number | null; max: number | null }[] = [
  { label: 'Under ₦2,000', min: null, max: 2000 },
  { label: '₦2,000 – ₦10,000', min: 2000, max: 10000 },
  { label: '₦10,000 – ₦50,000', min: 10000, max: 50000 },
  { label: 'Over ₦50,000', min: 50000, max: null }
];

/** "850 m" / "4.2 km". */
const fmtKm = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export default function MarketplacePage() {
  const [filters, setFilters] = useState<MarketFilters>(EMPTY_FILTERS);
  // Nearest first once the visitor shares a location or picks a state (lib/use-location.ts).
  const [sort, setSort] = useState<SortKey>('nearest');
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Platform listings render immediately; approved vendors' listings join once fetched.
  const [listings, setListings] = useState<Listing[]>(LISTINGS);
  const [searchFocused, setSearchFocused] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [minDraft, setMinDraft] = useState('');
  const [maxDraft, setMaxDraft] = useState('');
  const searchBox = useRef<HTMLDivElement>(null);
  const loc = useVisitorLocation();
  const nearKey = JSON.stringify(loc.near);
  const defaultSort: SortKey = loc.near ? 'nearest' : 'featured';
  const effectiveSort: SortKey = !loc.near && sort === 'nearest' ? 'featured' : sort;

  useEffect(() => {
    if (!loc.loaded || loc.status === 'locating') return;
    let cancelled = false;
    fetchAllListings(undefined, loc.near).then((all) => {
      if (!cancelled) setListings(all);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearKey, loc.loaded, loc.status]);

  // A shared or bookmarked link opens with its filters (and `?gas=` from the dashboard's Best Prices).
  useEffect(() => {
    const { filters: f, sort: s } = filtersFromQuery(new URLSearchParams(window.location.search));
    setFilters(f);
    setMinDraft(f.minPrice != null ? String(f.minPrice) : '');
    setMaxDraft(f.maxPrice != null ? String(f.maxPrice) : '');
    if (s) setSort(s);
    setRecent(loadRecentSearches());
    setHydrated(true);
  }, []);

  // Keep the URL in step so the page can be shared; replaceState, so Back leaves the marketplace.
  useEffect(() => {
    if (!hydrated) return;
    const qs = filtersToQuery(filters, effectiveSort, defaultSort);
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  }, [filters, effectiveSort, defaultSort, hydrated]);

  // Close the suggestions when clicking elsewhere.
  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (searchBox.current && !searchBox.current.contains(e.target as Node)) setSearchFocused(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const set = <K extends keyof MarketFilters>(key: K, value: MarketFilters[K]) => setFilters((f) => ({ ...f, [key]: value }));

  const results = useMemo(
    () => applyFilters(listings, filters, effectiveSort, loc.near),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listings, filters, effectiveSort, nearKey]
  );

  // A search counts once the visitor stops typing (data framework §10.1): the term, the filters, how many results.
  const resultCount = results.length;
  useEffect(() => {
    const q = filters.q.trim().toLowerCase();
    if (q.length < 2) return;
    const t = setTimeout(() => {
      const accessoriesOnly = filters.categories.length === 1 && filters.categories[0] === 'accessories';
      track(accessoriesOnly ? 'accessory_searched' : 'gas_searched', {
        q: q.slice(0, 60),
        results: resultCount,
        categories: filters.categories,
        gasTypes: filters.gasTypes,
        state: filters.state || null,
        sort: effectiveSort
      });
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.q]);
  const brands = useMemo(() => brandsIn(listings), [listings]);
  const chips = chipsFor(filters);
  const count = activeCount(filters);
  const suggestions = useMemo(() => suggestionsFor(listings, filters.q), [listings, filters.q]);
  const showAccessoryFilters = filters.categories.length === 0 || filters.categories.includes('accessories');
  const showGasFilters = filters.categories.length === 0 || filters.categories.includes('refill');

  const featuredVendors = useMemo(() => {
    const seen = new Set<string>();
    return listings.filter((l) => l.featured && !seen.has(l.vendor) && seen.add(l.vendor));
  }, [listings]);

  function runSearch(term: string) {
    set('q', term);
    if (term.trim()) setRecent(saveRecentSearch(term));
    setSearchFocused(false);
  }

  function clearAll() {
    setFilters(EMPTY_FILTERS);
    setMinDraft('');
    setMaxDraft('');
  }

  function applyPrice(min: number | null, max: number | null) {
    setFilters((f) => ({ ...f, minPrice: min, maxPrice: max }));
    setMinDraft(min != null ? String(min) : '');
    setMaxDraft(max != null ? String(max) : '');
  }

  return (
    <main>
      {/* Hero Section */}
      <section className="border-b border-border/70 bg-gradient-to-b from-card/50 to-background px-6 py-20 sm:py-28">
        <div className="mx-auto w-full max-w-7xl">
          <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
            <div>
              <AnimatedBadge status="success" className="w-fit">
                Vendor marketplace
              </AnimatedBadge>

              <h1 className="mt-6 max-w-3xl text-balance text-4xl font-semibold leading-tight sm:text-5xl md:text-6xl">
                Everything you need to keep the gas flowing
              </h1>

              <p className="mt-5 max-w-xl text-lg text-muted-foreground">
                Refills, new cylinders, the 4FG Monitor sensor, and safety accessories from verified vendors near you.
              </p>

              {/* Search with suggestions and recent searches */}
              <div ref={searchBox} className="relative mt-8 max-w-2xl">
                <form
                  role="search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    runSearch(filters.q);
                  }}
                >
                  <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <input
                    type="search"
                    role="combobox"
                    aria-label="Search the marketplace"
                    aria-autocomplete="list"
                    aria-controls="market-suggestions"
                    aria-expanded={searchFocused && (suggestions.length > 0 || (!filters.q.trim() && recent.length > 0))}
                    placeholder="Search products, brands, vendors, or locations…"
                    value={filters.q}
                    onFocus={() => setSearchFocused(true)}
                    onChange={(e) => {
                      set('q', e.target.value);
                      setSearchFocused(true);
                    }}
                    className="w-full rounded-lg border border-border/70 bg-card/50 py-3 pl-12 pr-10 text-sm placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                  />
                  {filters.q && (
                    <button
                      type="button"
                      onClick={() => set('q', '')}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      aria-label="Clear search"
                    >
                      <X size={18} />
                    </button>
                  )}
                </form>
                {searchFocused && (suggestions.length > 0 || (!filters.q.trim() && recent.length > 0)) && (
                  <div id="market-suggestions" className="absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden rounded-lg border border-border/70 bg-card shadow-lg">
                    {filters.q.trim() ? (
                      <ul role="listbox" aria-label="Suggestions">
                        {suggestions.map((sg) => (
                          <li key={`${sg.kind}:${sg.label}`}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={false}
                              onClick={() => runSearch(sg.label)}
                              className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted"
                            >
                              <span className="truncate">{sg.label}</span>
                              <span className="shrink-0 text-xs text-muted-foreground">{sg.kind}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div>
                        <div className="flex items-center justify-between px-4 pt-3 text-xs font-medium text-muted-foreground">
                          <span>Recent searches</span>
                          <button
                            type="button"
                            className="hover:text-foreground"
                            onClick={() => {
                              clearRecentSearches();
                              setRecent([]);
                            }}
                          >
                            Clear
                          </button>
                        </div>
                        <ul className="pb-2">
                          {recent.map((r) => (
                            <li key={r}>
                              <button
                                type="button"
                                onClick={() => runSearch(r)}
                                className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-muted"
                              >
                                <Clock size={14} className="text-muted-foreground" aria-hidden /> {r}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Category chips */}
              <div className="mt-6 flex flex-wrap gap-2">
                {(Object.keys(CATEGORY_LABEL) as Category[]).map((cat) => (
                  <button
                    key={cat}
                    onClick={() => set('categories', toggle(filters.categories, cat))}
                    aria-pressed={filters.categories.includes(cat)}
                    className={`rounded-full border px-4 py-2 text-sm font-medium transition-all ${
                      filters.categories.includes(cat)
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border/70 bg-card/50 hover:border-primary/50'
                    }`}
                  >
                    {CATEGORY_LABEL[cat]}
                  </button>
                ))}
              </div>

              {/* Merchant onboarding — sellers list themselves */}
              <p className="mt-8 text-sm text-muted-foreground">
                Sell gas, cylinders or accessories?{' '}
                <Link href="/sign-up?role=vendor" className="font-medium text-primary hover:underline">
                  Sign up as a vendor
                </Link>{' '}
                and set up your store profile. Looking for installation or repairs?{' '}
                <Link href="/services" className="font-medium text-primary hover:underline">
                  Find a service provider
                </Link>
                .
              </p>
            </div>

            <div className="relative flex items-center justify-center">
              <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-primary/10 via-accent/5 to-transparent blur-3xl" />
              <TiltCard max={8} glare className="relative z-10">
                <PhoneMockup src="/images/mobile/marketplace-v2.jpeg" alt="Marketplace section showing verified vendors and refill ordering" />
              </TiltCard>
            </div>
          </div>
        </div>
      </section>

      <RecentlyViewed />

      {/* Featured Vendors */}
      <section className="border-b border-border/70 px-6 py-20">
        <div className="mx-auto w-full max-w-7xl">
          <h2 className="text-3xl font-semibold">Featured suppliers</h2>
          <p className="mt-2 text-muted-foreground">Top-rated vendors, verified by the 4FG team.</p>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {featuredVendors.map((v) => (
              <TiltCard key={v.vendor} max={6} glare={false} className="overflow-hidden border border-border/70 bg-card/50 backdrop-blur">
                <div className="p-6">
                  <div className="flex items-start gap-3">
                    <SellerMark listing={v} size={48} className="h-12 w-12 rounded-lg" textClassName="text-sm" />
                    <div className="flex-1">
                      <h3 className="font-semibold">{v.vendor}</h3>
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        {v.reviews > 0 ? (
                          <>
                            <Star size={12} className="fill-current" /> {v.rating.toFixed(1)} · {v.reviews} reviews
                          </>
                        ) : (
                          'New on 4FG'
                        )}
                      </span>
                    </div>
                  </div>

                  <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
                    <MapPin size={14} className="mt-0.5 shrink-0" />
                    {v.location}
                  </p>

                  <div className="mt-4 flex items-center justify-between">
                    <span className={`rounded-full px-3 py-1 text-xs font-medium ${v.isOpen ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}>
                      {v.isOpen ? 'Open now' : v.hours}
                    </span>
                    <Link href={`/marketplace/${v.id}`} className="text-sm font-medium text-primary hover:underline">
                      Order now →
                    </Link>
                  </div>
                </div>
              </TiltCard>
            ))}
            <Link
              href="/sign-up?role=vendor"
              className="flex flex-col justify-center rounded-lg border border-dashed border-border/70 bg-card/30 p-6 transition-colors hover:border-primary/50"
            >
              <h3 className="font-semibold">Your store here</h3>
              <p className="mt-2 text-sm text-muted-foreground">Sign up as a vendor, set up your profile and start listing once approved.</p>
              <span className="mt-4 text-sm font-medium text-primary">Become a vendor →</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Browse Section */}
      <section className="px-6 py-20">
        <div className="mx-auto w-full max-w-7xl">
          <div className="mb-6 flex items-center justify-between lg:hidden">
            <button
              onClick={() => setFiltersOpen(!filtersOpen)}
              aria-expanded={filtersOpen}
              className="inline-flex items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-4 py-2 text-sm font-medium hover:bg-card"
            >
              <Filter size={16} />
              Filters {count > 0 ? `(${count})` : ''}
            </button>
          </div>

          <div className="grid gap-8 lg:grid-cols-[260px_1fr]">
            {/* Filters Sidebar */}
            <aside className={`${filtersOpen ? 'block' : 'hidden'} lg:block`} aria-label="Filters">
              <div className="sticky top-24 max-h-[calc(100dvh-7rem)] space-y-6 overflow-y-auto rounded-lg border border-border/70 bg-card/50 p-6 backdrop-blur">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">Filters</h3>
                  {count > 0 && (
                    <button onClick={clearAll} className="text-xs text-muted-foreground hover:text-foreground">
                      Clear all ({count})
                    </button>
                  )}
                </div>

                <CheckGroup
                  legend="Shop by"
                  options={(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => [c, CATEGORY_LABEL[c]])}
                  value={filters.categories}
                  onToggle={(c) => set('categories', toggle(filters.categories, c))}
                />

                {/* Price */}
                <fieldset className="space-y-3 border-t border-border/70 pt-4">
                  <legend className="text-sm font-medium">Price</legend>
                  <p className="text-xs text-muted-foreground">Per kg for gas, each for everything else.</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      aria-label="Minimum price"
                      placeholder="Min ₦"
                      value={minDraft}
                      onChange={(e) => setMinDraft(e.target.value)}
                      className="w-full rounded border border-border/70 bg-background px-2 py-1.5 text-sm"
                    />
                    <span className="text-muted-foreground">–</span>
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      aria-label="Maximum price"
                      placeholder="Max ₦"
                      value={maxDraft}
                      onChange={(e) => setMaxDraft(e.target.value)}
                      className="w-full rounded border border-border/70 bg-background px-2 py-1.5 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => applyPrice(minDraft.trim() ? Math.max(0, Number(minDraft)) : null, maxDraft.trim() ? Math.max(0, Number(maxDraft)) : null)}
                    className="w-full rounded border border-border/70 py-1.5 text-sm font-medium hover:bg-card"
                  >
                    Apply price
                  </button>
                  <div className="flex flex-wrap gap-1.5">
                    {PRICE_PRESETS.map((p) => {
                      const on = filters.minPrice === p.min && filters.maxPrice === p.max;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          aria-pressed={on}
                          onClick={() => (on ? applyPrice(null, null) : applyPrice(p.min, p.max))}
                          className={`rounded-full border px-2.5 py-1 text-xs ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border/70 hover:border-primary/50'}`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                {/* Availability */}
                <fieldset className="space-y-2 border-t border-border/70 pt-4">
                  <legend className="mb-1 text-sm font-medium">Availability</legend>
                  <Toggle label="In stock" checked={filters.inStockOnly} onChange={(v) => set('inStockOnly', v)} />
                  <Toggle label="Open now" checked={filters.openNow} onChange={(v) => set('openNow', v)} />
                  <Toggle label="Verified businesses" checked={filters.verifiedOnly} onChange={(v) => set('verifiedOnly', v)} />
                </fieldset>

                {/* Distance */}
                <fieldset className="space-y-2 border-t border-border/70 pt-4">
                  <legend className="mb-1 text-sm font-medium">Distance</legend>
                  {loc.near?.lat != null ? (
                    <div className="flex flex-wrap gap-1.5">
                      {DISTANCE_OPTIONS.map((km) => (
                        <button
                          key={km}
                          type="button"
                          aria-pressed={filters.withinKm === km}
                          onClick={() => set('withinKm', filters.withinKm === km ? null : km)}
                          className={`rounded-full border px-2.5 py-1 text-xs ${filters.withinKm === km ? 'border-primary bg-primary text-primary-foreground' : 'border-border/70 hover:border-primary/50'}`}
                        >
                          Within {km} km
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Share your location above to filter by distance.</p>
                  )}
                </fieldset>

                {/* Location — state, then city within that state */}
                <fieldset className="space-y-2 border-t border-border/70 pt-4">
                  <legend className="mb-3 text-sm font-medium">Location</legend>
                  <label className="sr-only" htmlFor="filter-state">
                    State
                  </label>
                  <select
                    id="filter-state"
                    value={filters.state}
                    onChange={(e) => setFilters((f) => ({ ...f, state: e.target.value, city: 'all' }))}
                    className="w-full rounded border border-border/70 bg-background px-3 py-2 text-sm"
                  >
                    <option value="all">All states</option>
                    {STATE_NAMES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  {filters.state !== 'all' && (
                    <>
                      <label className="sr-only" htmlFor="filter-city">
                        City
                      </label>
                      <select
                        id="filter-city"
                        value={filters.city}
                        onChange={(e) => set('city', e.target.value)}
                        className="w-full rounded border border-border/70 bg-background px-3 py-2 text-sm"
                      >
                        <option value="all">Anywhere in {filters.state}</option>
                        {citiesIn(filters.state).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                </fieldset>

                {showGasFilters && (
                  <>
                    <CheckGroup
                      legend="Gas type"
                      options={(Object.keys(GAS_TYPE_LABEL) as GasType[]).map((g) => [g, GAS_TYPE_LABEL[g]])}
                      value={filters.gasTypes}
                      onToggle={(g) => set('gasTypes', toggle(filters.gasTypes, g))}
                    />
                    <fieldset className="space-y-2 border-t border-border/70 pt-4">
                      <legend className="mb-1 text-sm font-medium">Cylinder size</legend>
                      <select
                        value={filters.size}
                        aria-label="Cylinder size"
                        onChange={(e) => set('size', e.target.value)}
                        className="w-full rounded border border-border/70 bg-background px-3 py-2 text-sm"
                      >
                        <option value="all">Any size</option>
                        {SIZES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <Toggle label="Sells loose gas (by kg or amount)" checked={filters.looseOnly} onChange={(v) => set('looseOnly', v)} />
                    </fieldset>
                  </>
                )}

                {showAccessoryFilters && (
                  <CheckGroup
                    legend="Accessory type"
                    options={(Object.keys(ACCESSORY_CATEGORY_LABEL) as AccessoryCategory[]).map((a) => [a, ACCESSORY_CATEGORY_LABEL[a]])}
                    value={filters.accessoryCategories}
                    onToggle={(a) => set('accessoryCategories', toggle(filters.accessoryCategories, a))}
                  />
                )}

                {brands.length > 0 && showAccessoryFilters && (
                  <CheckGroup
                    legend="Brand"
                    options={brands.slice(0, 15).map((b) => [b, b])}
                    value={filters.brands}
                    onToggle={(b) => set('brands', toggle(filters.brands, b))}
                  />
                )}

                {/* Rating */}
                <fieldset className="space-y-3 border-t border-border/70 pt-4">
                  <legend className="text-sm font-medium">Rating</legend>
                  {[4.5, 4.0, 3.0].map((r) => (
                    <label key={r} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="min-rating"
                        checked={filters.minRating === r}
                        onChange={() => set('minRating', r)}
                        className="h-4 w-4 rounded-full border-border/70"
                      />
                      <Star size={12} className="fill-current" /> {r.toFixed(1)} & up
                    </label>
                  ))}
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="min-rating"
                      checked={filters.minRating === 0}
                      onChange={() => set('minRating', 0)}
                      className="h-4 w-4 rounded-full border-border/70"
                    />
                    Any rating
                  </label>
                </fieldset>

                <button
                  onClick={() => setFiltersOpen(false)}
                  className="w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 lg:hidden"
                >
                  Show {results.length} result{results.length === 1 ? '' : 's'}
                </button>
              </div>
            </aside>

            {/* Results */}
            <div>
              <Banners placement="MARKETPLACE" />
              <NearYouBar loc={loc} />
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  <strong>{results.length}</strong> result{results.length === 1 ? '' : 's'}
                  {filters.q.trim() && <> for &ldquo;{filters.q.trim()}&rdquo;</>}
                </p>
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-muted-foreground">Sort</span>
                  <select
                    value={effectiveSort}
                    onChange={(e) => setSort(e.target.value as SortKey)}
                    className="rounded border border-border/70 bg-card/50 px-3 py-2 text-sm"
                  >
                    {(Object.keys(SORT_LABEL) as SortKey[])
                      .filter((k) => k !== 'nearest' || loc.near)
                      .map((k) => (
                        <option key={k} value={k}>
                          {SORT_LABEL[k]}
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              {chips.length > 0 && (
                <div className="mb-5 flex flex-wrap items-center gap-2" aria-label="Active filters">
                  {chips.map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => {
                        setFilters(c.without);
                        if (c.key === 'price') {
                          setMinDraft('');
                          setMaxDraft('');
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary hover:bg-primary/15"
                      aria-label={`Remove filter ${c.label}`}
                    >
                      {c.label} <X size={12} aria-hidden />
                    </button>
                  ))}
                  <button type="button" onClick={clearAll} className="text-xs text-muted-foreground underline hover:text-foreground">
                    Clear all
                  </button>
                </div>
              )}

              {results.length === 0 ? (
                <div className="rounded-lg border border-border/70 bg-card/50 p-12 text-center">
                  <h3 className="text-lg font-semibold">No listings match your filters</h3>
                  <p className="mt-2 text-muted-foreground">
                    Try removing a filter or searching for something broader — e.g. &ldquo;refill&rdquo; or &ldquo;regulator&rdquo;.
                  </p>
                  <button
                    onClick={clearAll}
                    className="mt-4 rounded-lg bg-primary px-6 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    Clear search & filters
                  </button>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {results.map((item) => (
                    <ResultCard key={item.id} item={item} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

function CheckGroup<T extends string>({
  legend,
  options,
  value,
  onToggle
}: {
  legend: string;
  options: [T, string][];
  value: T[];
  onToggle: (v: T) => void;
}) {
  return (
    <fieldset className="space-y-3 border-t border-border/70 pt-4">
      <legend className="text-sm font-medium">{legend}</legend>
      {options.map(([v, label]) => (
        <label key={v} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value.includes(v)} onChange={() => onToggle(v)} className="h-4 w-4 rounded border-border/70" />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 rounded border-border/70" />
      {label}
    </label>
  );
}

/** Accessories are products, not suppliers: the photo leads, then brand, name, one price and stock. */
function AccessoryCard({ item }: { item: Listing }) {
  const out = item.inStock === false || item.stockQty === 0;
  const low = !out && item.stockQty != null && item.stockQty <= 5;
  const rating = item.productRating && item.productRating.count > 0 ? item.productRating : null;
  return (
    <TiltCard max={6} glare={false} className="overflow-hidden border border-border/70 bg-card/50 backdrop-blur">
      <Link href={`/marketplace/${item.id}`} className="block">
        <div className="relative aspect-square w-full bg-muted/40">
          {item.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.image} alt={item.title} className={`h-full w-full object-cover ${out ? 'opacity-60' : ''}`} loading="lazy" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">No photo</div>
          )}
          {item.featured && (
            <span className="absolute left-3 top-3 rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">Featured</span>
          )}
          {out && <span className="absolute right-3 top-3 rounded-full bg-background/90 px-3 py-1 text-xs font-medium">Sold out</span>}
          {low && <span className="absolute right-3 top-3 rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">Only {item.stockQty} left</span>}
        </div>
        <div className="p-4">
          <p className="text-xs text-muted-foreground">
            {item.accessoryCategory ? ACCESSORY_CATEGORY_LABEL[item.accessoryCategory] : 'Accessory'}
            {item.brand && <> · {item.brand}</>}
          </p>
          <h3 className="mt-1 line-clamp-2 font-semibold leading-snug">{item.title}</h3>
          <p className="mt-2 text-xl font-bold">{item.price != null ? formatNaira(item.price) : '—'}</p>
          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1">
              <span className="break-words">{item.vendor}</span>
              {item.verified && <Check size={10} className="shrink-0 text-green-600" aria-label="Verified" />}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {rating ? (
                <>
                  <Star size={12} className="fill-current text-amber-500" /> {rating.average.toFixed(1)} ({rating.count})
                </>
              ) : (
                'New'
              )}
            </span>
          </div>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin size={11} /> {[item.city, item.state].filter(Boolean).join(', ') || item.location}
            {item.distanceKm != null && <strong className="ml-1 text-foreground">· {fmtKm(item.distanceKm)}</strong>}
          </p>
        </div>
      </Link>
    </TiltCard>
  );
}

function ResultCard({ item }: { item: Listing }) {
  if (item.kind === 'ACCESSORY') return <AccessoryCard item={item} />;
  return (
    <TiltCard max={6} glare={false} className="overflow-hidden border border-border/70 bg-card/50 backdrop-blur">
      <Link href={`/marketplace/${item.id}`} className="block p-5">
        <div className="flex items-start justify-between gap-2">
          <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            {CATEGORY_LABEL[item.category]}
          </span>
          {sellerRoleOf(item) === 'dealer' ? (
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">Authorized dealer</span>
          ) : sellerRoleOf(item) === 'manufacturer' ? (
            <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">Min. order {item.minOrderQty ?? MONITOR_MOQ}</span>
          ) : item.inStock === false ? (
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">Out of stock</span>
          ) : item.featured ? (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">Featured</span>
          ) : (
            item.deliveryToday && <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">Same-day</span>
          )}
        </div>

        <h3 className="mt-4 line-clamp-2 font-semibold">
          {item.title}
          {item.brand && <span className="ml-1 text-sm font-normal text-muted-foreground">· {item.brand}</span>}
        </h3>

        <div className="mt-3 flex items-center gap-2">
          <SellerMark listing={item} size={32} className="h-8 w-8 rounded" />
          <div className="flex-1">
            <p className="text-sm font-medium">{item.vendor}</p>
            <span className="text-xs text-muted-foreground">
              {item.verified && (
                <span className="inline-flex items-center gap-1">
                  <Check size={10} className="inline" /> Verified
                </span>
              )}
            </span>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            {item.reviews > 0 ? (
              <>
                <Star size={12} className="fill-current" /> {item.rating.toFixed(1)}
                <span className="text-muted-foreground">({item.reviews})</span>
              </>
            ) : (
              'New'
            )}
          </span>
          <span className="flex items-center gap-1">
            <MapPin size={12} /> {[item.city, item.state].filter(Boolean).join(', ') || item.location}
            {item.distanceKm != null && <strong className="ml-1 text-foreground">· {fmtKm(item.distanceKm)}</strong>}
          </span>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-4">
          {isPurchasable(item) ? (
            <>
              <div>
                <p className="text-xs text-muted-foreground">
                  {item.pricePerKg != null ? 'Price' : item.minOrderQty ? `From (min ${item.minOrderQty})` : 'From'}
                </p>
                <p className="font-semibold">
                  {item.pricePerKg != null ? (
                    <>
                      {formatNaira(item.pricePerKg)}
                      <span className="ml-1 text-xs font-normal text-muted-foreground">/ kg</span>
                    </>
                  ) : (
                    <>{formatNaira(item.price!)}</>
                  )}
                </p>
              </div>
              <span className="text-sm font-medium text-primary hover:underline">Order now →</span>
            </>
          ) : (
            <>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{SELLER_ROLE_LABEL[sellerRoleOf(item)]}</p>
                <p className="truncate text-sm font-medium">{item.contact?.phone ?? 'Contact for details'}</p>
              </div>
              <span className="text-sm font-medium text-primary hover:underline">Contact →</span>
            </>
          )}
        </div>
      </Link>
    </TiltCard>
  );
}
