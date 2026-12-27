import { track } from '@/lib/analytics';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  Platform, ActivityIndicator, TextInput, Modal, KeyboardAvoidingView, Alert, Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { useBackStep } from '@/hooks/use-back-step';
import { sellerOf } from '@/lib/seller';
import { MarketFilterSheet } from '@/components/market-filter-sheet';
import { addToCart, cartCount, useCart } from '@/lib/cart';
import { SwapTerms } from '@/components/swap-terms';
import { isSwapSize, orderSize, swapPricePerKg, swapSizeOf } from '@/lib/swap';
import { ProductExtras } from '@/components/product-extras';
import { Banners } from '@/components/banners';
import { clearRecentlyViewed, loadRecentlyViewed, recordView, type ViewedItem } from '@/lib/recentlyViewed';
import {
  EMPTY_FILTERS, SORT_LABEL, activeCount, applyFilters, brandsIn, chipsFor, clearRecentSearches,
  loadRecentSearches, saveRecentSearch, suggestionsFor, type MarketFilters, type SortKey,
} from '@/lib/marketplaceFilters';
import { locationLabel, useUserLocation } from '@/lib/location';
import { StatePicker } from '@/components/state-picker';
import { DEFAULT_FARE_CHOICE, FareChoice, fareFields, type FareChoiceValue } from '@/components/fare-choice';
import { deliveryTo, fareNote, ordersApi, marketplaceApi, monitorApi, savedApi, type MarketplaceListing, type OrderQuote, type PaymentProviderOption, type ReorderSuggestion, type AccessoryCategory } from '@/lib/api';
import { ACCESSORY_CATEGORY_LABEL } from '@/components/accessory-form';
import { useAddresses } from '@/hooks/use-addresses';
import { UseMyLocationButton } from '@/components/use-my-location';
import { quoteByAmount, quoteByKg, MIN_LOOSE_KG, MAX_LOOSE_KG } from '@/lib/looseOrder';

// ── Palette ───────────────────────────────────────────────────────────────────
const C = {
  bg: '#EDF7ED',
  card: '#FFFFFF',
  surface: '#F5FBF5',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  dim: '#AECAAE',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  red: '#D32F2F',
};

const cardShadow = Platform.select({
  ios: { shadowColor: '#1A2E1A', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 8 },
  android: { elevation: 2 },
  default: {},
});

// ── Types ─────────────────────────────────────────────────────────────────────
type GasType = 'cooking' | 'medical' | 'industrial' | 'bulk' | 'other' | 'accessory';

/** Flat delivery fee the server adds to every vendor order, in naira. */
const DELIVERY_FEE = 2000;

interface CylinderOpt { size: string; price: number; label: string; sub: string }

interface Supplier {
  id: string;
  options: CylinderOpt[];
  name: string;
  types: GasType[];
  address: string;
  lat: number;
  lng: number;
  sizes: string[];
  isOpen: boolean;
  hours: string | null;
  rating: number | null;
  initials: string;
  color: string;
  /** Vendor's business logo and this listing's product photo (public URLs). */
  logoUrl: string | null;
  imageUrl: string | null;
  /** What the vendor charges per kg: the headline price everywhere. */
  pricePerKg: number;
  /** Customers may order by kg or by amount, not only by cylinder size. */
  sellsLoose: boolean;
  /** Fixed cylinder sizes exist (otherwise the only size is the "Per kg" fallback). */
  hasSizes: boolean;
  /** The supplier swaps cylinders (the customer hands back an empty of the same size): swap variants are in `options`. */
  swapEnabled?: boolean;
  /** Km from the customer, worked out by the server from the branch location. */
  distanceKm: number | null;
  /** Set for an accessory: a product at a fixed price, ordered by quantity (no sizes, no loose). */
  accessory?: { title: string; brand: string | null; price: number; stockQty: number | null; category: AccessoryCategory };
  // For the filters (lib/marketplaceFilters.ts).
  inStock: boolean;
  reviews: number;
  verified: boolean;
  createdAt: string | null;
  /** ₦/kg for gas, ₦ each for accessories. */
  headlinePrice: number;
  /** The selling branch (or the vendor, for listings from before branches): a cart holds one. */
  branchKey: string;
  /** Featured by 4FG or by the business's plan. */
  featured: boolean;
}

/** The size label sent for an accessory: the server prices it per unit and stores the product name. */
const ACCESSORY_SIZE = 'Each';

// ── Helpers ───────────────────────────────────────────────────────────────────
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fmtDist(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

function fmtPrice(n: number): string {
  return '₦' + n.toLocaleString();
}

// ── Filter categories ─────────────────────────────────────────────────────────
const FILTERS = [
  { id: 'all',        label: 'All'          },
  { id: 'cooking',    label: 'Cooking Gas'  },
  { id: 'medical',    label: 'Medical O₂'  },
  { id: 'industrial', label: 'Industrial'   },
  { id: 'bulk',       label: 'Bulk LPG'    },
  { id: 'accessory',  label: 'Accessories' },
];

const TYPE_META: Record<GasType, { color: string; label: string }> = {
  cooking:    { color: '#2D7450', label: 'Cooking Gas'  },
  medical:    { color: '#1565C0', label: 'Medical O₂'  },
  industrial: { color: '#E65100', label: 'Industrial'   },
  bulk:       { color: '#6A1B9A', label: 'Bulk LPG'    },
  other:      { color: '#546E7A', label: 'Other'       },
  accessory:  { color: '#00838F', label: 'Accessory'   },
};

// ── Live marketplace listings → supplier cards ───────────────────────────────
const TYPE_BY_GAS: Record<MarketplaceListing['gasType'], GasType> = {
  COOKING: 'cooking', MEDICAL: 'medical', INDUSTRIAL: 'industrial', BULK: 'bulk', OTHER: 'other',
};
const AVATAR_COLORS = ['#2D7450', '#1565C0', '#E65100', '#6A1B9A', '#00838F', '#AD1457'];

function kgOf(size: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*kg/i.exec(size);
  return m ? Number(m[1]) : null;
}

/** Mirrors the server's pricing so the screen shows what will be charged. */
function toSupplier(l: MarketplaceListing, i: number): Supplier {
  if (l.kind === 'ACCESSORY') return toAccessory(l, i);
  const sizes = [...l.cylinderSizes, ...(l.otherSizes ?? '').split(',').map((x) => x.trim())]
    .filter((x) => kgOf(x) != null);
  const baseOptions: CylinderOpt[] = sizes.length
    ? sizes.map((size) => ({ size, price: Math.round(l.pricePerKg * kgOf(size)!), label: size, sub: '' }))
    : [{ size: 'Per kg', price: Math.round(l.pricePerKg), label: 'Per kg', sub: 'Sold by weight' }];
  // Cylinder swap (lib/swap.ts): each weight size gains a swap variant at the price per kg less the swap discount.
  const swapEnabled = !!l.swapEnabled && sizes.length > 0;
  const options: CylinderOpt[] = swapEnabled
    ? [
        ...baseOptions,
        ...sizes.map((size) => ({
          size: swapSizeOf(size),
          price: Math.round(swapPricePerKg(l.pricePerKg, l.swapDiscountPerKg ?? 0) * kgOf(size)!),
          label: size,
          sub: 'Swap your empty',
        })),
      ]
    : baseOptions;
  const seller = sellerOf(l);
  const name = seller.name;
  return {
    id: l.id,
    options,
    name,
    types: [TYPE_BY_GAS[l.gasType] ?? 'other'],
    address: seller.address,
    lat: seller.lat,
    lng: seller.lng,
    sizes: baseOptions.map((o) => o.size),
    swapEnabled,
    // Hours and the vendor's pause switch are decided by the server (Lagos time).
    isOpen: l.inStock && (l.availability?.openNow ?? true),
    hours: !l.inStock ? 'Out of stock' : l.availability && l.availability.label !== 'Open' ? l.availability.label : null,
    // Customer rating, once a supplier has any visible reviews.
    rating: l.vendor.rating?.count ? l.vendor.rating.average : null,
    initials: l.vendor.businessName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
    color: AVATAR_COLORS[i % AVATAR_COLORS.length],
    logoUrl: l.vendor.logoUrl,
    imageUrl: l.imageUrl,
    pricePerKg: l.pricePerKg,
    sellsLoose: l.sellsLoose,
    hasSizes: sizes.length > 0,
    distanceKm: l.distanceKm ?? null,
    inStock: l.inStock,
    reviews: l.vendor.rating?.count ?? 0,
    verified: l.vendor.verified ?? true,
    createdAt: l.createdAt ?? null,
    headlinePrice: l.pricePerKg,
    branchKey: l.branch?.id ?? l.vendor.id,
    featured: l.featured ?? false,
  };
}

/** An accessory as a one-option card: the order form then works as for gas, by quantity. */
function toAccessory(l: MarketplaceListing, i: number): Supplier {
  const seller = sellerOf(l);
  const name = seller.name;
  const price = Math.round(l.price ?? 0);
  const title = l.title?.trim() || 'Accessory';
  const soldOut = !l.inStock || (l.stockQty != null && l.stockQty <= 0);
  return {
    id: l.id,
    options: [{ size: ACCESSORY_SIZE, price, label: title, sub: l.brand ?? '' }],
    name,
    types: ['accessory'],
    address: seller.address,
    lat: seller.lat,
    lng: seller.lng,
    sizes: [],
    isOpen: !soldOut && (l.availability?.openNow ?? true),
    hours: soldOut
      ? 'Out of stock'
      : l.stockQty != null && l.stockQty <= 5
        ? `Only ${l.stockQty} left`
        : l.availability && l.availability.label !== 'Open' ? l.availability.label : null,
    rating: l.vendor.rating?.count ? l.vendor.rating.average : null,
    initials: l.vendor.businessName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
    color: AVATAR_COLORS[i % AVATAR_COLORS.length],
    logoUrl: l.vendor.logoUrl,
    imageUrl: l.imageUrl,
    pricePerKg: 0,
    sellsLoose: false,
    hasSizes: true,
    distanceKm: l.distanceKm ?? null,
    accessory: { title, brand: l.brand ?? null, price, stockQty: l.stockQty ?? null, category: l.accessoryCategory ?? 'OTHER' },
    inStock: !soldOut,
    reviews: l.vendor.rating?.count ?? 0,
    verified: l.vendor.verified ?? true,
    createdAt: l.createdAt ?? null,
    headlinePrice: price,
    branchKey: l.branch?.id ?? l.vendor.id,
    featured: l.featured ?? false,
  };
}

// ── Accessory Card ────────────────────────────────────────────────────────────
// A product, not a supplier: photo first, then brand, name, one price and stock.
function AccessoryCard({
  supplier,
  distance,
  onPress,
}: {
  supplier: Supplier;
  distance: number | null;
  onPress: () => void;
}) {
  const acc = supplier.accessory!;
  const soldOut = !supplier.inStock;
  const low = !soldOut && acc.stockQty != null && acc.stockQty <= 5;
  return (
    <TouchableOpacity style={[s.accCard, cardShadow]} activeOpacity={0.85} onPress={onPress}>
      <View style={s.accPhoto}>
        {supplier.imageUrl ? (
          <Image source={{ uri: supplier.imageUrl }} style={{ width: '100%', height: '100%', opacity: soldOut ? 0.55 : 1 }} resizeMode="cover" />
        ) : (
          <Text style={s.accNoPhoto}>No photo</Text>
        )}
        {supplier.featured && <Text style={[s.accTag, { left: 10, backgroundColor: '#FEF3C7', color: '#78350F' }]}>★ Featured</Text>}
        {soldOut ? (
          <Text style={[s.accTag, { right: 10, backgroundColor: '#FFFFFFE6', color: C.text }]}>Sold out</Text>
        ) : low ? (
          <Text style={[s.accTag, { right: 10, backgroundColor: '#FEF3C7', color: '#78350F' }]}>Only {acc.stockQty} left</Text>
        ) : null}
      </View>
      <View style={{ padding: 14, gap: 4 }}>
        <Text style={s.accMeta} numberOfLines={1}>
          {ACCESSORY_CATEGORY_LABEL[acc.category] ?? 'Accessory'}{acc.brand ? ` · ${acc.brand}` : ''}
        </Text>
        <Text style={s.accTitle} numberOfLines={2}>{acc.title}</Text>
        <Text style={s.accPrice}>{fmtPrice(acc.price)}</Text>
        <View style={s.accFoot}>
          <Text style={s.accSeller}>{supplier.name}{supplier.verified ? ' ✓' : ''}</Text>
          <Text style={s.accSeller}>{supplier.rating != null ? `⭐ ${supplier.rating}` : 'New'}</Text>
        </View>
        {distance !== null && <Text style={s.accSeller}>{fmtDist(distance)} away</Text>}
      </View>
    </TouchableOpacity>
  );
}

// ── Supplier Card ─────────────────────────────────────────────────────────────
function SupplierCard({
  supplier,
  distance,
  onPress,
}: {
  supplier: Supplier;
  distance: number | null;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      style={[s.supplierCard, cardShadow]}
      activeOpacity={0.85}
      onPress={onPress}
    >
      <View style={s.cardTop}>
        <View style={[s.avatar, { backgroundColor: supplier.color + '1A', borderColor: supplier.color + '40', overflow: 'hidden' }]}>
          {supplier.logoUrl ? (
            <Image source={{ uri: supplier.logoUrl }} style={{ width: '100%', height: '100%' }} />
          ) : (
            <Text style={[s.avatarText, { color: supplier.color }]}>{supplier.initials}</Text>
          )}
        </View>

        <View style={{ flex: 1 }}>
          <Text style={s.supplierName}>{supplier.name}</Text>
          {supplier.featured && <Text style={s.featuredTag}>★ Featured</Text>}
          <Text style={s.supplierAddress} numberOfLines={2}>
            {supplier.address}
          </Text>
          <View style={s.typeBadgeRow}>
            {supplier.types.map((t) => (
              <View key={t} style={[s.typeBadge, { backgroundColor: TYPE_META[t].color + '18', borderColor: TYPE_META[t].color + '44' }]}>
                <Text style={[s.typeBadgeText, { color: TYPE_META[t].color }]}>{TYPE_META[t].label}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={s.cardMeta}>
          {distance !== null && (
            <Text style={s.distText}>{fmtDist(distance)}</Text>
          )}
          <View style={[s.openBadge, { backgroundColor: supplier.isOpen ? C.accentLight : '#FFF0F0' }]}>
            <Text style={[s.openText, { color: supplier.isOpen ? C.accent : C.red }]}>
              {supplier.isOpen ? 'Open' : 'Closed'}
            </Text>
          </View>
          {supplier.hours ? <Text style={s.hoursText}>{supplier.hours}</Text> : null}
        </View>
      </View>

      {supplier.imageUrl ? (
        <Image source={{ uri: supplier.imageUrl }} style={{ width: '100%', height: 140, borderRadius: 12 }} resizeMode="cover" />
      ) : null}

      <View style={s.cardBottom}>
        <View style={s.sizesRow}>
          {supplier.sizes.slice(0, 3).map((sz) => (
            <View key={sz} style={s.sizeChip}>
              <Text style={s.sizeChipText}>{sz}</Text>
            </View>
          ))}
          {supplier.sizes.length > 3 && (
            <Text style={s.moreSizes}>+{supplier.sizes.length - 3}</Text>
          )}
        </View>
        <View style={s.cardBottomRight}>
          <Text style={s.pricePerKg}>{fmtPrice(supplier.pricePerKg)}<Text style={s.pricePerKgUnit}> / kg</Text></Text>
          {supplier.rating != null ? <Text style={s.ratingText}>⭐ {supplier.rating}</Text> : <View />}
          <View style={[s.orderArrow, !supplier.isOpen && s.orderArrowClosed]}>
            <IconSymbol name="arrow.right" size={15} color={supplier.isOpen ? '#fff' : C.dim} />
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
}

// ── Main Screen ───────────────────────────────────────────────────────────────
export default function SuppliersScreen() {
  const [screen, setScreen] = useState<'suppliers' | 'order'>('suppliers');
  const [selectedSupplier, setSelectedSupplier] = useState<(Supplier & { distance: number | null }) | null>(null);

  // Asked once at first open (components/location-prompt.tsx); the server sorts nearest first.
  const loc = useUserLocation();
  const userCoords = loc.manualState ? null : loc.coords;
  const locating = loc.status === 'checking' || loc.status === 'locating';
  const [pickState, setPickState] = useState(false);

  const [activeFilter, setActiveFilter] = useState('all');
  // Search, filters and sort (lib/marketplaceFilters.ts, mirrors the website's marketplace).
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [marketFilters, setMarketFilters] = useState<MarketFilters>(EMPTY_FILTERS);
  const [sortKey, setSortKey] = useState<SortKey>('nearest');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [recent, setRecent] = useState<ViewedItem[]>([]);
  useEffect(() => { loadRecentlyViewed().then(setRecent); }, []);
  useEffect(() => { loadRecentSearches().then(setRecentSearches); }, []);
  function runSearch(term: string) {
    setSearch(term);
    setSearchFocused(false);
    if (term.trim()) saveRecentSearch(term).then(setRecentSearches);
  }
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [listState, setListState] = useState<'loading' | 'ok' | 'error'>('loading');

  async function loadSuppliers() {
    setListState('loading');
    try {
      const { listings } = await marketplaceApi.listings(loc.near, { accessories: true });
      setSuppliers(listings.map(toSupplier));
      setListState('ok');
    } catch {
      setListState('error');
    }
  }
  // Wait for the location check (a moment) so the list loads once, already in order.
  const nearKey = JSON.stringify(loc.near);
  useEffect(() => {
    if (!locating) void loadSuppliers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearKey, locating]);

  // Opened from a low-gas alert: the monitor says which cylinder size is needed and who sells it.
  // `listingId`: opened from the Saved tab, which wants that supplier's order form straight away.
  // `gasType`: opened from the home Best Prices card, which wants the suppliers of that gas.
  const { deviceId, listingId, gasType } = useLocalSearchParams<{ deviceId?: string; listingId?: string; gasType?: string }>();
  const [suggestion, setSuggestion] = useState<ReorderSuggestion | null>(null);
  useEffect(() => {
    if (!deviceId) return;
    let cancelled = false;
    monitorApi.reorder(deviceId).then((r) => { if (!cancelled) setSuggestion(r); }).catch(() => {});
    return () => { cancelled = true; };
  }, [deviceId]);

  const [activeTab, setActiveTab] = useState<'new' | 'orders'>('new');
  const [selectedSize, setSelectedSize] = useState(1);
  // The customer's confirmation that they will hand back an empty cylinder (cylinder swap, lib/swap.ts).
  const [swapOk, setSwapOk] = useState(false);
  const [quantity, setQuantity] = useState(1);
  // At most 10 a time; an accessory whose stock is counted, at most what is left.
  const maxQty = selectedSupplier?.accessory?.stockQty != null ? Math.max(1, Math.min(10, selectedSupplier.accessory.stockQty)) : 10;
  // How the customer buys: a fixed cylinder size, kilograms of gas, or a naira amount.
  const [mode, setMode] = useState<'size' | 'kg' | 'amount'>('size');
  const [looseInput, setLooseInput] = useState('');
  const [placing, setPlacing] = useState(false);
  // Offers: a promo code (applied once checked) and a referral free delivery.
  const [promoInput, setPromoInput] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [useFree, setUseFree] = useState(false);
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  // Open bidding (only while switched on): the fare offered to riders, or "riders name their price".
  const [fareChoice, setFareChoice] = useState<FareChoiceValue>(DEFAULT_FARE_CHOICE);
  const fareRange = quote?.delivery?.bidding ? quote.delivery : null;

  // Payment gateways the backend has enabled. The picker only shows when there is a choice;
  // if the list cannot be loaded the server default is used.
  const [providers, setProviders] = useState<PaymentProviderOption[]>([]);
  const [provider, setProvider] = useState('');
  useEffect(() => {
    let cancelled = false;
    ordersApi.paymentProviders()
      .then((res) => {
        if (cancelled) return;
        setProviders(res.providers);
        setProvider(res.default);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Address picker state
  const { addresses: savedAddresses, add: saveAddress } = useAddresses();
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [showAddrModal, setShowAddrModal] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newAddrLabel, setNewAddrLabel] = useState('');
  const [newAddrFull, setNewAddrFull] = useState('');
  const [newAddrAt, setNewAddrAt] = useState<{ lat: number; lng: number } | null>(null);

  const selectedAddress = savedAddresses.find((a) => a.id === selectedAddressId) ?? null;

  // The server already sends nearest first with `distanceKm`. An older server does not:
  // then the distance is worked out here from the vendor's location.
  const suppliersWithDist = suppliers.map((sup) => ({
    ...sup,
    distance: sup.distanceKm ?? (userCoords && Number.isFinite(sup.lat) && Number.isFinite(sup.lng) ? haversineKm(userCoords.lat, userCoords.lng, sup.lat, sup.lng) : null),
  }));

  // The type pill narrows first; then search, filters and sort (lib/marketplaceFilters.ts).
  // Nearest first by default; suppliers without a known location keep the server's order, at the end.
  const byPill = suppliersWithDist.filter((sup) => activeFilter === 'all' || sup.types.includes(activeFilter as GasType));
  const filtered = applyFilters(byPill, { ...marketFilters, q: search }, sortKey);
  // A search counts once typing stops (data framework §10.1): the term, filters, results.
  const resultCount = filtered.length;
  useEffect(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return;
    const t = setTimeout(() => {
      track(activeFilter === 'accessory' ? 'accessory_searched' : 'gas_searched', { q: q.slice(0, 60), results: resultCount, pill: activeFilter, sort: sortKey });
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  const countFor = (f: MarketFilters) => applyFilters(byPill, { ...f, q: search }, sortKey).length;
  const brands = brandsIn(suppliersWithDist);
  const chips = chipsFor(marketFilters);
  const suggestions = suggestionsFor(suppliersWithDist, search);

  // True when the order form was opened from another screen (home, Saved, an alert):
  // back then returns there, not to a supplier list the customer never saw.
  const openedByLink = useRef(false);

  function selectSupplier(supplier: (typeof filtered)[0]) {
    openedByLink.current = false;
    // Remembered on this phone for "Recently viewed".
    void recordView({
      id: supplier.id,
      title: supplier.accessory?.title ?? `${TYPE_META[supplier.types[0]]?.label ?? 'Gas'} · ${supplier.name}`,
      vendor: supplier.name,
      image: supplier.imageUrl,
      priceLabel: supplier.accessory ? fmtPrice(supplier.accessory.price) : `${fmtPrice(supplier.pricePerKg)} / kg`,
    }).then(() => loadRecentlyViewed().then(setRecent));
    track(supplier.accessory ? 'accessory_viewed' : 'supplier_viewed', { listingId: supplier.id });
    setSelectedSupplier(supplier);
    setScreen('order');
    setActiveTab('new');
    setQuantity(1);
    setSelectedSize(0);
    setLooseInput('');
    setMode(supplier.hasSizes ? 'size' : supplier.sellsLoose ? 'kg' : 'size');
    setSelectedAddressId(savedAddresses.find((a) => a.isDefault)?.id ?? null);
  }

  /** Jump straight to the order form with the vendor and the monitor's cylinder size chosen. */
  function pickSuggestion(o: ReorderSuggestion['options'][number]) {
    const sup = filtered.find((x) => x.id === o.listingId) ?? suppliersWithDist.find((x) => x.id === o.listingId);
    if (!sup) return;
    selectSupplier(sup);
    setSelectedSize(Math.max(0, sup.options.findIndex((c) => c.size === o.cylinderSize)));
  }

  function backToSuppliers() {
    setScreen('suppliers');
    setSelectedSupplier(null);
  }

  /** The order form's back, for both the header arrow and Android's button. */
  const leaveOrderForm = useCallback(() => {
    const returnToCaller = openedByLink.current && router.canGoBack();
    openedByLink.current = false;
    backToSuppliers();
    if (returnToCaller) router.back();
  }, []);
  useBackStep(screen === 'order', leaveOrderForm);

  // Opened from the Saved tab: show that supplier's order form straight away. The param is
  // cleared once used, so tapping the same saved item again later opens it again.
  useEffect(() => {
    if (!listingId || listState !== 'ok') return;
    router.setParams({ listingId: undefined });
    const sup = suppliersWithDist.find((x) => x.id === listingId);
    if (sup) {
      selectSupplier(sup);
      openedByLink.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId, listState]);

  // Opened from Best Prices: show the supplier list filtered to that gas type. A type with no
  // filter pill ("Other") shows every supplier. The param is cleared once used.
  useEffect(() => {
    if (!gasType) return;
    router.setParams({ gasType: undefined });
    const type = TYPE_BY_GAS[gasType as MarketplaceListing['gasType']];
    setActiveFilter(type && FILTERS.some((f) => f.id === type) ? type : 'all');
    backToSuppliers();
  }, [gasType]);

  // Saved items ("Save & continue shopping"). Re-read whenever an order form opens, since
  // the Saved tab can remove items in between.
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [savingItem, setSavingItem] = useState(false);
  const selectedId = selectedSupplier?.id;
  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    savedApi.ids().then((ids) => { if (!cancelled) setSavedIds(ids); }).catch(() => {});
    return () => { cancelled = true; };
  }, [selectedId]);
  const isSaved = !!selectedId && savedIds.includes(selectedId);

  async function saveAndContinue() {
    if (!selectedSupplier) return;
    const id = selectedSupplier.id;
    setSavingItem(true);
    try {
      if (!isSaved) await savedApi.save(id);
      setSavedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      backToSuppliers();
    } catch (err: any) {
      Alert.alert('Could not save', err?.message ?? 'Please try again.');
    } finally {
      setSavingItem(false);
    }
  }

  async function removeSaved() {
    if (!selectedSupplier) return;
    const id = selectedSupplier.id;
    setSavingItem(true);
    try {
      await savedApi.remove(id);
      setSavedIds((prev) => prev.filter((x) => x !== id));
    } catch (err: any) {
      Alert.alert('Could not remove', err?.message ?? 'Please try again.');
    } finally {
      setSavingItem(false);
    }
  }

  async function addAddress() {
    if (!newAddrLabel.trim() || !newAddrFull.trim()) return;
    try {
      const created = await saveAddress(newAddrLabel.trim(), newAddrFull.trim(), newAddrAt);
      setNewAddrAt(null);
      setSelectedAddressId(created.id);
      setNewAddrLabel('');
      setNewAddrFull('');
      setShowAddForm(false);
      setShowAddrModal(false);
    } catch (err: any) {
      Alert.alert('Could not save address', err?.message ?? 'Please try again.');
    }
  }

  function closeAddrModal() {
    setShowAddrModal(false);
    setShowAddForm(false);
  }

  // Cart: one supplier branch at a time (lib/cart.ts). Loose gas is ordered directly, not carted.
  const cart = useCart();
  function addCurrentToCart(replace = false) {
    if (!selectedSupplier) return;
    const opt = options[selectedSize];
    if (!opt) return;
    const r = addToCart(
      {
        supplierKey: selectedSupplier.branchKey,
        supplierName: selectedSupplier.name,
        listingId: selectedSupplier.id,
        title: selectedSupplier.accessory?.title ?? `${TYPE_META[selectedSupplier.types[0]]?.label ?? 'Gas'} · ${opt.size}`,
        size: opt.size,
        unitPrice: opt.price,
        kind: selectedSupplier.accessory ? 'ACCESSORY' : 'GAS',
        image: selectedSupplier.imageUrl,
        stockQty: selectedSupplier.accessory?.stockQty ?? null,
      },
      quantity,
      { replace },
    );
    if (r.ok) {
      Alert.alert('Added to cart', `${quantity} × ${selectedSupplier.accessory?.title ?? opt.size} added.`, [
        { text: 'Keep shopping', onPress: backToSuppliers },
        { text: 'View cart', onPress: () => router.push('/order/cart' as never) },
      ]);
    } else if (r.reason === 'OTHER_SUPPLIER') {
      Alert.alert(
        'Start a new cart?',
        `Your cart has items from ${r.supplierName}. A cart holds one supplier's items so they arrive together in one delivery. Starting a new cart removes them.`,
        [
          { text: 'Keep my cart', style: 'cancel' },
          { text: 'Start a new cart', style: 'destructive', onPress: () => addCurrentToCart(true) },
        ],
      );
    } else {
      Alert.alert('Cart is full', 'Check out your cart first, then add more.');
    }
  }

  async function handlePlaceOrder() {
    if (!selectedAddressId || !selectedSupplier || !selectedAddress) return;
    if (mode === 'size' && isSwapSize(cylinder.size) && !swapOk) {
      Alert.alert('Cylinder swap', 'Confirm that you will hand back an empty cylinder for the swap.');
      return;
    }
    setPlacing(true);
    try {
      const paymentProvider = provider ? { paymentProvider: provider } : {};
      const offers = {
        ...(promoCode && !quote?.promoError ? { promoCode } : {}),
        ...(useFree && quote?.freeDelivery ? { useFreeDelivery: true } : {}),
      };
      const result = await ordersApi.initialize({
        ...itemPayload(),
        ...deliveryTo(selectedAddress),
        ...paymentProvider,
        ...offers,
        ...fareFields(fareRange, fareChoice),
      });
      router.push({
        pathname: '/order/payment',
        params: {
          authorizationUrl: result.authorizationUrl,
          reference: result.reference,
          orderId: result.orderId,
          amount: String(result.amount),
          supplierName: selectedSupplier.name,
        },
      });
    } catch (err: any) {
      Alert.alert('Payment Error', err?.message ?? 'Could not start payment. Please try again.');
    } finally {
      setPlacing(false);
    }
  }

  const options = selectedSupplier?.options ?? [];
  const cylinder = options[selectedSize] ?? options[0] ?? { size: '', price: 0, label: '', sub: '' };
  const loose =
    mode === 'amount'
      ? quoteByAmount(looseInput, selectedSupplier?.pricePerKg ?? 0)
      : quoteByKg(looseInput, selectedSupplier?.pricePerKg ?? 0);
  const looseReady = mode === 'size' || (loose.kg > 0 && !loose.error);
  const gasCost = mode === 'size' ? cylinder.price * quantity : loose.gasCost;
  // The server quote wins once it arrives (it knows the promo and the free delivery).
  const total = quote ? quote.totalAmount : gasCost + DELIVERY_FEE;

  /** What is being bought, as the order API takes it. */
  function itemPayload() {
    const listingId = selectedSupplier?.id ?? '';
    return mode === 'size'
      ? { listingId, ...orderSize(cylinder.size), quantity }
      : { listingId, cylinderSize: 'Loose', quantity: 1, ...(mode === 'kg' ? { looseKg: loose.kg } : { looseAmount: loose.gasCost }) };
  }

  // Re-quote when the order or the offers change (debounced). A failed quote just
  // falls back to the local estimate; the server checks everything again at payment.
  const quoteKey = selectedSupplier && looseReady
    ? JSON.stringify([selectedSupplier.id, mode, cylinder.size, quantity, loose.kg, loose.gasCost, promoCode, useFree, selectedAddress?.id ?? null, fareChoice, !!fareRange])
    : '';
  useEffect(() => {
    if (!quoteKey) { setQuote(null); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      ordersApi
        // The delivery fare depends on where it goes (backend lib/deliveryPricing.ts).
        .quote({ ...itemPayload(), ...(selectedAddress ? deliveryTo(selectedAddress) : {}), ...fareFields(fareRange, fareChoice), ...(promoCode ? { promoCode } : {}), ...(useFree ? { useFreeDelivery: true } : {}) })
        .then((q) => { if (!cancelled) setQuote(q); })
        .catch(() => { if (!cancelled) setQuote(null); });
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
    // itemPayload reads the same values that make up quoteKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey]);

  // ── Supplier List ───────────────────────────────────────────────────────────
  if (screen === 'suppliers') {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top']}>
        <StatusBar style="dark" />

        <View style={s.header}>
          <TouchableOpacity style={s.backBtn} onPress={() => router.back()} activeOpacity={0.7}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <IconSymbol name="chevron.left" size={22} color={C.accent} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.headerTitle}>Find a Supplier</Text>
            <Text style={s.headerSub}>{listState === 'loading' ? 'Loading suppliers…' : `${filtered.length} result${filtered.length !== 1 ? 's' : ''}`}</Text>
          </View>
          <TouchableOpacity style={s.headerBadge} onPress={() => router.push('/order/cart' as never)} activeOpacity={0.7}
            accessibilityLabel={cartCount(cart) ? `Cart, ${cartCount(cart)} items` : 'Cart'}>
            <IconSymbol name="cart.fill" size={18} color={C.accent} />
            {cartCount(cart) > 0 && (
              <View style={s.cartBadge}><Text style={s.cartBadgeText}>{cartCount(cart) > 99 ? '99+' : cartCount(cart)}</Text></View>
            )}
          </TouchableOpacity>
        </View>

        <View style={s.locationBar}>
          {locating ? (
            <ActivityIndicator size="small" color={C.accent} />
          ) : (
            <IconSymbol name="location.fill" size={13} color={loc.near ? C.accent : C.muted} />
          )}
          <Text style={[s.locationText, { flex: 1 }, !loc.near && { color: C.muted }]} numberOfLines={1}>
            {locationLabel(loc)}
          </Text>
          <TouchableOpacity onPress={() => setPickState(true)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} activeOpacity={0.7}>
            <Text style={[s.locationText, { color: C.accent, fontWeight: '700' }]}>Change</Text>
          </TouchableOpacity>
        </View>
        <StatePicker visible={pickState} onClose={() => setPickState(false)} />

        {/* Search with suggestions and recent searches */}
        <View style={s.searchWrap}>
          <View style={s.searchBox}>
            <IconSymbol name="magnifyingglass" size={16} color={C.muted} />
            <TextInput
              style={s.searchInput}
              value={search}
              onChangeText={(t) => { setSearch(t); setSearchFocused(true); }}
              onFocus={() => setSearchFocused(true)}
              onSubmitEditing={() => runSearch(search)}
              placeholder="Search gas, accessories, brands, suppliers"
              placeholderTextColor={C.dim}
              returnKeyType="search"
              accessibilityLabel="Search suppliers and products"
            />
            {!!search && (
              <TouchableOpacity onPress={() => setSearch('')} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel="Clear search">
                <IconSymbol name="xmark.circle.fill" size={18} color={C.dim} />
              </TouchableOpacity>
            )}
          </View>
          {searchFocused && (suggestions.length > 0 || (!search.trim() && recentSearches.length > 0)) && (
            <View style={[s.suggestBox, cardShadow]}>
              {search.trim() ? (
                suggestions.map((sg) => (
                  <TouchableOpacity key={`${sg.kind}:${sg.label}`} style={s.suggestItem} onPress={() => runSearch(sg.label)} activeOpacity={0.7}>
                    <Text style={s.suggestItemText}>{sg.label}</Text>
                    <Text style={s.suggestItemKind}>{sg.kind}</Text>
                  </TouchableOpacity>
                ))
              ) : (
                <>
                  <View style={s.recentHead}>
                    <Text style={s.suggestItemKind}>Recent searches</Text>
                    <TouchableOpacity onPress={() => { clearRecentSearches(); setRecentSearches([]); }}>
                      <Text style={[s.suggestItemKind, { color: C.accent }]}>Clear</Text>
                    </TouchableOpacity>
                  </View>
                  {recentSearches.map((r) => (
                    <TouchableOpacity key={r} style={s.suggestItem} onPress={() => runSearch(r)} activeOpacity={0.7}>
                      <Text style={s.suggestItemText}>{r}</Text>
                    </TouchableOpacity>
                  ))}
                </>
              )}
            </View>
          )}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.filterRow}
          style={s.filterScroll}
        >
          <TouchableOpacity
            style={[s.filterPill, activeCount(marketFilters) > 0 && s.filterPillActive, { flexDirection: 'row', alignItems: 'center', gap: 6 }]}
            onPress={() => { setSearchFocused(false); setSheetOpen(true); }}
            activeOpacity={0.7}
            accessibilityLabel="Filter and sort"
          >
            <IconSymbol name="line.3.horizontal" size={14} color={activeCount(marketFilters) > 0 ? '#fff' : C.muted} />
            <Text style={[s.filterPillText, activeCount(marketFilters) > 0 && s.filterPillTextActive]}>
              Filters{activeCount(marketFilters) > 0 ? ` (${activeCount(marketFilters)})` : ''}
            </Text>
          </TouchableOpacity>
          {FILTERS.map((f) => (
            <TouchableOpacity
              key={f.id}
              style={[s.filterPill, activeFilter === f.id && s.filterPillActive]}
              onPress={() => setActiveFilter(f.id)}
              activeOpacity={0.7}
            >
              <Text style={[s.filterPillText, activeFilter === f.id && s.filterPillTextActive]}>
                {f.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {(chips.length > 0 || sortKey !== 'nearest') && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow} style={{ flexGrow: 0 }}>
            {sortKey !== 'nearest' && (
              <TouchableOpacity style={s.activeChip} onPress={() => setSortKey('nearest')} activeOpacity={0.7} accessibilityLabel={`Sorted by ${SORT_LABEL[sortKey]}. Tap to sort nearest first`}>
                <Text style={s.activeChipText}>{SORT_LABEL[sortKey]}  ✕</Text>
              </TouchableOpacity>
            )}
            {chips.map((c) => (
              <TouchableOpacity key={c.key} style={s.activeChip} onPress={() => setMarketFilters(c.without)} activeOpacity={0.7} accessibilityLabel={`Remove filter ${c.label}`}>
                <Text style={s.activeChipText}>{c.label}  ✕</Text>
              </TouchableOpacity>
            ))}
            {chips.length > 0 && (
              <TouchableOpacity onPress={() => setMarketFilters(EMPTY_FILTERS)} activeOpacity={0.7} style={{ justifyContent: 'center' }}>
                <Text style={[s.activeChipText, { color: C.muted, textDecorationLine: 'underline' }]}>Clear all</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        )}

        <MarketFilterSheet
          visible={sheetOpen}
          value={marketFilters}
          sort={sortKey}
          brands={brands}
          hasLocation={suppliersWithDist.some((x) => x.distance != null)}
          showGas={activeFilter !== 'accessory'}
          showAccessories={activeFilter === 'all' || activeFilter === 'accessory'}
          countFor={countFor}
          onClose={() => setSheetOpen(false)}
          onApply={(f, sk) => { setMarketFilters(f); setSortKey(sk); setSheetOpen(false); }}
        />

        <ScrollView contentContainerStyle={s.listContainer} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" onScrollBeginDrag={() => setSearchFocused(false)}>
          {suggestion && (
            <View style={[s.suggestCard, cardShadow]}>
              {suggestion.hasOpenOrder ? (
                <>
                  <Text style={s.suggestTitle}>A refill is already on the way</Text>
                  <Text style={s.suggestSub}>You have a paid order that has not been delivered yet. You can still order another below.</Text>
                </>
              ) : suggestion.needsCylinder || suggestion.sizeKg == null ? (
                <>
                  <Text style={s.suggestTitle}>Tell us which cylinder your monitor is on</Text>
                  <Text style={s.suggestSub}>Set the cylinder in the monitor settings and we will suggest matching suppliers.</Text>
                </>
              ) : suggestion.options.length === 0 ? (
                <>
                  <Text style={s.suggestTitle}>Refill for your {suggestion.sizeKg} kg cylinder</Text>
                  <Text style={s.suggestSub}>No supplier near you lists this size right now. Browse everyone below.</Text>
                </>
              ) : (
                <>
                  <Text style={s.suggestTitle}>Refill for your {suggestion.sizeKg} kg cylinder</Text>
                  {suggestion.options.map((o) => (
                    <TouchableOpacity key={o.listingId} style={s.suggestRow} activeOpacity={0.7} onPress={() => pickSuggestion(o)}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.suggestName}>{o.vendorName}{o.branchName ? ` · ${o.branchName}` : ''}</Text>
                        <Text style={s.suggestSub}>{o.previous ? 'You have ordered here before' : o.city ?? 'Available now'}</Text>
                      </View>
                      <Text style={s.suggestPrice}>{fmtPrice(o.total)}</Text>
                    </TouchableOpacity>
                  ))}
                  <Text style={s.suggestNote}>Prices include the delivery fee.</Text>
                </>
              )}
            </View>
          )}
          {!search && chips.length === 0 && <Banners placement="MARKETPLACE" />}
          {!search && chips.length === 0 && recent.some((r) => suppliersWithDist.some((x) => x.id === r.id)) && (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={s.recentTitle}>Recently viewed</Text>
                <TouchableOpacity onPress={() => { clearRecentlyViewed(); setRecent([]); }}>
                  <Text style={{ color: C.muted, fontSize: 12 }}>Clear</Text>
                </TouchableOpacity>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                {recent.map((r) => {
                  const sup = suppliersWithDist.find((x) => x.id === r.id);
                  if (!sup) return null;
                  return (
                    <TouchableOpacity key={r.id} style={[s.recentCard, cardShadow]} onPress={() => selectSupplier(sup)} activeOpacity={0.85}>
                      {r.image ? <Image source={{ uri: r.image }} style={s.recentImg} /> : <View style={[s.recentImg, { backgroundColor: C.accentLight }]} />}
                      <Text style={s.recentName}>{r.title}</Text>
                      <Text style={s.recentPrice}>{r.priceLabel}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}
          {filtered.length === 0 ? (
            <View style={s.emptyState}>
              <View style={s.emptyIconCircle}>
                <IconSymbol name="location.fill" size={32} color={C.dim} />
              </View>
              <Text style={s.emptyTitle}>{listState === 'loading' ? 'Loading…' : listState === 'error' ? 'Could not load suppliers' : 'No suppliers found'}</Text>
              <Text style={s.emptySubtitle}>{listState === 'error' ? 'Check your connection and tap to retry' : search || chips.length ? 'Nothing matches. Try a broader search or remove a filter.' : 'Try selecting a different category'}</Text>
              {listState !== 'error' && (!!search || chips.length > 0) && (
                <TouchableOpacity onPress={() => { setSearch(''); setMarketFilters(EMPTY_FILTERS); }} style={{ marginTop: 12 }}>
                  <Text style={{ color: C.accent, fontWeight: '600' }}>Clear search and filters</Text>
                </TouchableOpacity>
              )}
              {listState === 'error' && (
                <TouchableOpacity onPress={loadSuppliers} style={{ marginTop: 12 }}>
                  <Text style={{ color: C.accent, fontWeight: '600' }}>Retry</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            filtered.map((sup) =>
              sup.accessory ? (
                <AccessoryCard key={sup.id} supplier={sup} distance={sup.distance} onPress={() => selectSupplier(sup)} />
              ) : (
                <SupplierCard key={sup.id} supplier={sup} distance={sup.distance} onPress={() => selectSupplier(sup)} />
              ),
            )
          )}
          <View style={{ height: 32 }} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ── Order Form ──────────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top']}>
      <StatusBar style="dark" />

      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={leaveOrderForm} activeOpacity={0.7} accessibilityLabel="Back"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <IconSymbol name="chevron.left" size={22} color={C.accent} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>Order Refill</Text>
          {selectedSupplier && <Text style={s.headerSub}>{selectedSupplier.name}</Text>}
        </View>
        <View style={s.headerBadge}>
          <IconSymbol name="cart.fill" size={18} color={C.accent} />
        </View>
      </View>

      {selectedSupplier && (
        <View style={[s.supplierStrip, cardShadow]}>
          <View style={[s.stripAvatar, { backgroundColor: selectedSupplier.color + '1A', overflow: 'hidden' }]}>
            {selectedSupplier.logoUrl ? (
              <Image source={{ uri: selectedSupplier.logoUrl }} style={{ width: '100%', height: '100%' }} />
            ) : (
              <Text style={[s.stripAvatarText, { color: selectedSupplier.color }]}>{selectedSupplier.initials}</Text>
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.stripName}>{selectedSupplier.accessory?.title ?? selectedSupplier.name}</Text>
            <Text style={s.stripAddr} numberOfLines={1}>
              {selectedSupplier.accessory ? `From ${selectedSupplier.name}` : selectedSupplier.address}
            </Text>
          </View>
          {selectedSupplier.distance !== null && (
            <Text style={s.stripDist}>{fmtDist(selectedSupplier.distance as number)}</Text>
          )}
        </View>
      )}

      <View style={s.tabBar}>
        <TouchableOpacity style={[s.tab, activeTab === 'new' && s.tabActive]}
          onPress={() => setActiveTab('new')} activeOpacity={0.7}>
          <Text style={[s.tabText, activeTab === 'new' && s.tabTextActive]}>New Order</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.tab, activeTab === 'orders' && s.tabActive]}
          onPress={() => setActiveTab('orders')} activeOpacity={0.7}>
          <Text style={[s.tabText, activeTab === 'orders' && s.tabTextActive]}>My Orders</Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'new' ? (
        <ScrollView contentContainerStyle={s.formContainer}
          showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

          {selectedSupplier?.sellsLoose && (
            <View style={[s.card, cardShadow]}>
              <Text style={s.cardTitle}>How do you want to buy?</Text>
              <View style={s.modeRow}>
                {([
                  ['size', 'By size', selectedSupplier.hasSizes],
                  ['kg', 'By weight', true],
                  ['amount', 'By amount', true],
                ] as const)
                  .filter(([, , shown]) => shown)
                  .map(([id, label]) => (
                    <TouchableOpacity key={id} style={[s.modeBtn, mode === id && s.modeBtnActive]}
                      onPress={() => { setMode(id); setLooseInput(''); }} activeOpacity={0.7}>
                      <Text style={[s.modeText, mode === id && s.modeTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  ))}
              </View>
            </View>
          )}

          {mode === 'size' ? (
            <>
            <View style={[s.card, cardShadow]}>
              <Text style={s.cardTitle}>{selectedSupplier?.accessory ? 'Item' : 'Select Cylinder Size'}</Text>
              {/* Sideways scroll: every size keeps its natural width instead of being squeezed into the card. */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.sizeGrid}>
                {options.map((c, i) => (
                  <TouchableOpacity key={c.size}
                    style={[s.sizeCard, selectedSize === i && s.sizeCardActive]}
                    onPress={() => setSelectedSize(i)} activeOpacity={0.7}>
                    <Text style={[s.sizeBadge, selectedSize === i && s.sizeBadgeActive]}>{c.label}</Text>
                    <Text style={[s.sizeWeight, selectedSize === i && s.sizeWeightActive]}>{isSwapSize(c.size) ? 'Swap' : c.size}</Text>
                    <Text style={[s.sizePrice, selectedSize === i && s.sizePriceActive]}>{fmtPrice(c.price)}</Text>
                    <Text style={[s.sizeSub, selectedSize === i && s.sizeSubActive]}>{c.sub}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {isSwapSize(cylinder.size) && <SwapTerms checked={swapOk} onChange={setSwapOk} />}
            </View>

            <View style={[s.card, cardShadow]}>
              <Text style={s.cardTitle}>Quantity</Text>
              <View style={s.qtyRow}>
                <TouchableOpacity
                  style={[s.qtyBtn, quantity <= 1 && s.qtyBtnDisabled]}
                  onPress={() => setQuantity((q) => Math.max(1, q - 1))}
                  disabled={quantity <= 1} activeOpacity={0.7}>
                  <IconSymbol name="minus" size={20} color={quantity <= 1 ? C.dim : C.accent} />
                </TouchableOpacity>
                <Text style={s.qtyNum}>{quantity}</Text>
                <TouchableOpacity
                  style={[s.qtyBtn, quantity >= maxQty && s.qtyBtnDisabled]}
                  onPress={() => setQuantity((q) => Math.min(maxQty, q + 1))}
                  disabled={quantity >= maxQty} activeOpacity={0.7}>
                  <IconSymbol name="plus" size={20} color={quantity >= maxQty ? C.dim : C.accent} />
                </TouchableOpacity>
              </View>
            </View>

            </>
          ) : (
            <View style={[s.card, cardShadow]}>
              <Text style={s.cardTitle}>{mode === 'kg' ? 'How many kg of gas?' : 'How much money do you have?'}</Text>
              <Text style={s.looseRate}>{selectedSupplier ? `${fmtPrice(selectedSupplier.pricePerKg)} per kg` : ''}</Text>
              <TextInput
                style={s.looseInput}
                value={looseInput}
                onChangeText={setLooseInput}
                keyboardType={mode === 'kg' ? 'decimal-pad' : 'number-pad'}
                placeholder={mode === 'kg' ? 'e.g. 3.5' : 'e.g. 5000'}
                placeholderTextColor={C.dim}
                maxLength={8}
              />
              {loose.error ? (
                <Text style={[s.looseHint, { color: C.red }]}>{loose.error}</Text>
              ) : loose.kg > 0 ? (
                <Text style={s.looseHint}>
                  {mode === 'amount'
                    ? `${fmtPrice(loose.gasCost)} buys ${loose.kg} kg of gas.`
                    : `${loose.kg} kg costs ${fmtPrice(loose.gasCost)}.`}
                </Text>
              ) : (
                <Text style={s.looseHint}>Between {MIN_LOOSE_KG} and {MAX_LOOSE_KG} kg. Delivery is added at the end.</Text>
              )}
            </View>
          )}

          <View style={[s.card, cardShadow]}>
            <View style={s.cardTitleRow}>
              <IconSymbol name="location.fill" size={15} color={C.accent} />
              <Text style={s.cardTitle}>Delivery Address</Text>
            </View>
            <TouchableOpacity
              style={[s.addrSelector, !selectedAddress && s.addrSelectorEmpty]}
              onPress={() => setShowAddrModal(true)}
              activeOpacity={0.75}
            >
              {selectedAddress ? (
                <View style={{ flex: 1 }}>
                  <Text style={s.addrSelLabel}>{selectedAddress.label}</Text>
                  <Text style={s.addrSelFull} numberOfLines={2}>{selectedAddress.fullAddress}</Text>
                </View>
              ) : (
                <Text style={s.addrSelPlaceholder}>Select a delivery address</Text>
              )}
              <IconSymbol name="chevron.right" size={16} color={C.muted} />
            </TouchableOpacity>
          </View>

          {fareRange && (
            <FareChoice key={`${fareRange.minFare}-${fareRange.maxFare}`} quote={fareRange} value={fareChoice} onChange={setFareChoice} />
          )}

          <View style={[s.card, cardShadow]}>
            <Text style={s.cardTitle}>Order Summary</Text>
            <View style={s.summaryRow}>
              <Text style={s.summaryLabel}>
                {mode === 'size'
                  ? `${cylinder.size} cylinder × ${quantity}`
                  : loose.kg > 0
                    ? `${loose.kg} kg of gas @ ${fmtPrice(selectedSupplier?.pricePerKg ?? 0)}/kg`
                    : 'Gas'}
              </Text>
              <Text style={s.summaryValue}>{fmtPrice(gasCost)}</Text>
            </View>
            <View style={s.summaryRow}>
              <Text style={s.summaryLabel}>Delivery fee{fareNote(quote?.delivery) ? ` · ${fareNote(quote?.delivery)}` : ''}</Text>
              <Text style={[s.summaryValue, quote?.freeDelivery && { textDecorationLine: 'line-through', color: C.muted }]}>
                {fmtPrice(quote?.deliveryFee ?? DELIVERY_FEE)}
              </Text>
            </View>
            {!!quote?.freeDelivery && (
              <View style={s.summaryRow}>
                <Text style={[s.summaryLabel, { color: C.accent }]}>Free delivery (invite reward)</Text>
                <Text style={[s.summaryValue, { color: C.accent }]}>−{fmtPrice(quote.deliveryFee)}</Text>
              </View>
            )}
            {!!quote && quote.promoDiscount > 0 && (
              <View style={s.summaryRow}>
                <Text style={[s.summaryLabel, { color: C.accent }]}>Promo {promoCode}</Text>
                <Text style={[s.summaryValue, { color: C.accent }]}>−{fmtPrice(quote.promoDiscount)}</Text>
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <TextInput
                style={s.promoInput}
                value={promoInput}
                onChangeText={(t) => setPromoInput(t.toUpperCase())}
                placeholder="Promo code"
                placeholderTextColor={C.muted}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={20}
              />
              {promoCode ? (
                <TouchableOpacity style={s.promoBtn} onPress={() => { setPromoCode(''); setPromoInput(''); }}>
                  <Text style={s.promoBtnText}>Remove</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[s.promoBtn, !promoInput.trim() && { opacity: 0.5 }]}
                  disabled={!promoInput.trim()}
                  onPress={() => setPromoCode(promoInput.trim())}>
                  <Text style={s.promoBtnText}>Apply</Text>
                </TouchableOpacity>
              )}
            </View>
            {!!promoCode && !!quote?.promoError && <Text style={{ color: C.red, fontSize: 12, marginTop: 4 }}>{quote.promoError}</Text>}
            {(quote?.freeDeliveryCredits ?? 0) > 0 && (
              <TouchableOpacity
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 }}
                onPress={() => setUseFree((v) => !v)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: useFree }}>
                <IconSymbol name={useFree ? 'checkmark.circle.fill' : 'checkmark.circle'} size={20} color={C.accent} />
                <Text style={{ color: C.text, fontSize: 13 }}>Use a free delivery ({quote?.freeDeliveryCredits} left)</Text>
              </TouchableOpacity>
            )}

            <View style={[s.summaryRow, s.summaryTotal]}>
              <Text style={s.summaryTotalLabel}>Total</Text>
              <Text style={s.summaryTotalValue}>{fmtPrice(total)}</Text>
            </View>
          </View>

          {providers.length > 1 && (
            <View style={s.payWith}>
              <Text style={s.payWithTitle}>Pay with</Text>
              {providers.map((p) => {
                const on = provider === p.id;
                return (
                  <TouchableOpacity
                    key={p.id}
                    style={[s.payOption, on && s.payOptionOn]}
                    onPress={() => setProvider(p.id)}
                    disabled={placing}
                    activeOpacity={0.8}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`Pay with ${p.label}`}>
                    <View style={[s.payRadio, on && s.payRadioOn]}>
                      {on && <View style={s.payRadioDot} />}
                    </View>
                    <Text style={s.payOptionText}>{p.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {!selectedAddressId && (
            <Text style={s.addressHint}>Select a delivery address to place your order</Text>
          )}

          <TouchableOpacity
            style={[s.placeBtn, (!selectedAddressId || placing || !looseReady || (mode === 'size' && isSwapSize(cylinder.size) && !swapOk)) && { opacity: 0.55 }]}
            onPress={handlePlaceOrder}
            disabled={!selectedAddressId || placing || !looseReady || (mode === 'size' && isSwapSize(cylinder.size) && !swapOk)}
            activeOpacity={0.85}>
            {placing
              ? <ActivityIndicator color="#fff" />
              : <>
                  <IconSymbol name="cart.fill" size={18} color="#fff" />
                  <Text style={s.placeBtnText}>Place Order</Text>
                </>}
          </TouchableOpacity>

          {mode === 'size' && (
            <TouchableOpacity
              style={[s.saveBtn, placing && { opacity: 0.55 }]}
              onPress={() => addCurrentToCart()}
              disabled={placing || !selectedSupplier?.isOpen}
              activeOpacity={0.85}
              accessibilityRole="button">
              <IconSymbol name="cart.fill" size={18} color={C.accent} />
              <Text style={s.saveBtnText}>Add to cart</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[s.saveBtn, (savingItem || placing) && { opacity: 0.55 }]}
            onPress={saveAndContinue}
            disabled={savingItem || placing}
            activeOpacity={0.85}>
            <IconSymbol name={isSaved ? 'bookmark.fill' : 'bookmark'} size={18} color={C.accent} />
            <Text style={s.saveBtnText}>{isSaved ? 'Saved · Continue shopping' : 'Save & continue shopping'}</Text>
          </TouchableOpacity>
          {selectedSupplier && (
            <ProductExtras
              listingId={selectedSupplier.id}
              title={selectedSupplier.accessory?.title ?? options[selectedSize]?.size ?? 'Gas'}
              supplier={selectedSupplier.name}
              isAccessory={!!selectedSupplier.accessory}
              soldOut={!selectedSupplier.inStock}
            />
          )}
          {isSaved && (
            <TouchableOpacity onPress={removeSaved} disabled={savingItem} activeOpacity={0.7} style={s.unsaveBtn}>
              <Text style={s.unsaveText}>Remove from saved</Text>
            </TouchableOpacity>
          )}

          <View style={{ height: 32 }} />
        </ScrollView>
      ) : (
        <View style={s.ordersWrap}>
          <View style={s.emptyState}>
            <View style={s.emptyIconCircle}>
              <IconSymbol name="clock.fill" size={32} color={C.dim} />
            </View>
            <Text style={s.emptyTitle}>Track your orders</Text>
            <Text style={s.emptySubtitle}>After placing an order, view your full history in the History tab.</Text>
            <TouchableOpacity style={s.emptyBtn} onPress={() => router.push('/order/history')} activeOpacity={0.8}>
              <Text style={s.emptyBtnText}>View Order History</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* ── Address picker modal ── */}
      <Modal
        visible={showAddrModal}
        transparent
        animationType="slide"
        onRequestClose={closeAddrModal}
      >
        <KeyboardAvoidingView behavior="padding" style={s.modalOverlay}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={closeAddrModal} />
          <View style={s.modalSheet}>
            <View style={s.modalHandle} />
            <Text style={s.modalTitle}>
              {showAddForm ? 'Add New Address' : 'Select Address'}
            </Text>

            {!showAddForm && (
              <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 280 }}>
                {savedAddresses.map((addr) => (
                  <TouchableOpacity
                    key={addr.id}
                    style={[s.addrOption, selectedAddressId === addr.id && s.addrOptionActive]}
                    onPress={() => { setSelectedAddressId(addr.id); closeAddrModal(); }}
                    activeOpacity={0.75}
                  >
                    <View style={[s.addrRadio, selectedAddressId === addr.id && s.addrRadioActive]}>
                      {selectedAddressId === addr.id && <View style={s.addrRadioDot} />}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.addrOptLabel}>{addr.label}</Text>
                      <Text style={s.addrOptFull} numberOfLines={2}>{addr.fullAddress}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}

            {showAddForm ? (
              <View style={s.addFormWrap}>
                <Text style={s.addFormInputLabel}>Label</Text>
                <TextInput
                  style={s.addrInput}
                  value={newAddrLabel}
                  onChangeText={setNewAddrLabel}
                  placeholder="e.g. Home, Office"
                  placeholderTextColor={C.muted + '99'}
                  autoFocus
                />
                <Text style={[s.addFormInputLabel, { marginTop: 10 }]}>Full Address</Text>
                <TextInput
                  style={[s.addrInput, s.addrInputMulti]}
                  value={newAddrFull}
                  onChangeText={(t) => { setNewAddrFull(t); if (!t.trim()) setNewAddrAt(null); }}
                  placeholder="Street, area, city"
                  placeholderTextColor={C.muted + '99'}
                  multiline
                  numberOfLines={2}
                  textAlignVertical="top"
                />
                <UseMyLocationButton
                  onAddress={(address, at) => {
                    setNewAddrFull(address);
                    setNewAddrAt(at);
                    if (!newAddrLabel.trim()) setNewAddrLabel('Current location');
                  }}
                />
                <View style={s.addFormActions}>
                  <TouchableOpacity style={s.modalCancelBtn} onPress={() => setShowAddForm(false)} activeOpacity={0.7}>
                    <Text style={s.modalCancelBtnText}>Back</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.modalSaveBtn, (!newAddrLabel.trim() || !newAddrFull.trim()) && { opacity: 0.45 }]}
                    onPress={addAddress}
                    disabled={!newAddrLabel.trim() || !newAddrFull.trim()}
                    activeOpacity={0.85}
                  >
                    <Text style={s.modalSaveBtnText}>Save & Select</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity style={s.addAddrBtn} onPress={() => setShowAddForm(true)} activeOpacity={0.8}>
                <IconSymbol name="plus" size={16} color={C.accent} />
                <Text style={s.addAddrBtnText}>Add New Address</Text>
              </TouchableOpacity>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 12,
  },
  backBtn: {
    width: 40, height: 40,
    borderRadius: 12,
    backgroundColor: C.accentLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { color: C.text, fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  headerSub: { color: C.muted, fontSize: 12, marginTop: 1 },
  headerBadge: {
    width: 44, height: 44,
    borderRadius: 22,
    backgroundColor: C.accentLight,
    borderWidth: 1,
    borderColor: C.accent + '40',
    alignItems: 'center',
    justifyContent: 'center',
  },

  locationBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 20,
    marginBottom: 14,
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  locationText: { color: C.text, fontSize: 13, fontWeight: '500', flex: 1 },

  searchWrap: { paddingHorizontal: 16, marginBottom: 8, zIndex: 10 },
  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card, borderRadius: 14,
    borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, minHeight: 46,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 14, paddingVertical: 10 },
  suggestBox: {
    position: 'absolute', top: 50, left: 16, right: 16, backgroundColor: C.card, borderRadius: 14,
    borderWidth: 1, borderColor: C.border, paddingVertical: 4, zIndex: 20,
  },
  suggestItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  suggestItemText: { color: C.text, fontSize: 14, flex: 1 },
  suggestItemKind: { color: C.muted, fontSize: 12 },
  recentHead: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 8 },
  chipRow: { gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
  activeChip: { borderRadius: 999, borderWidth: 1, borderColor: C.accent + '66', backgroundColor: C.accentLight, paddingHorizontal: 12, paddingVertical: 6 },
  activeChipText: { color: C.accent, fontSize: 12, fontWeight: '700' },
  filterScroll: {
    flexGrow: 0,
    flexShrink: 0,
    height: 44,
    marginBottom: 14,
  },
  filterRow: {
    paddingHorizontal: 20,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  filterPill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.card,
  },
  filterPillActive: {
    borderColor: C.accent,
    backgroundColor: C.accent,
  },
  filterPillText: { color: C.muted, fontSize: 13, fontWeight: '600', lineHeight: 18 },
  filterPillTextActive: { color: '#FFFFFF', fontWeight: '700', lineHeight: 18 },

  listContainer: { paddingHorizontal: 20, gap: 12 },
  suggestCard: { backgroundColor: C.accentLight, borderRadius: 16, borderWidth: 1, borderColor: C.accent + '40', padding: 14, gap: 8 },
  suggestTitle: { fontSize: 15, fontWeight: '700', color: C.text },
  suggestSub: { fontSize: 12, color: C.muted },
  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.card, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: C.border },
  suggestName: { fontSize: 14, fontWeight: '600', color: C.text },
  suggestPrice: { fontSize: 14, fontWeight: '700', color: C.accent },
  suggestNote: { fontSize: 11, color: C.muted },

  accCard: {
    backgroundColor: C.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  accPhoto: { width: '100%', aspectRatio: 1.2, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  accNoPhoto: { color: C.muted, fontSize: 12 },
  accTag: { position: 'absolute', top: 10, fontSize: 11, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  accMeta: { color: C.muted, fontSize: 12 },
  accTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  accPrice: { color: C.accent, fontSize: 20, fontWeight: '800', marginTop: 2 },
  accFoot: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 6 },
  accSeller: { color: C.muted, fontSize: 12, flexShrink: 1 },

  supplierCard: {
    backgroundColor: C.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    padding: 16,
    gap: 12,
  },
  cardTop: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  avatar: {
    width: 48, height: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 15, fontWeight: '800' },
  supplierName: { color: C.text, fontSize: 15, fontWeight: '700', marginBottom: 2 },
  supplierAddress: { color: C.muted, fontSize: 12, marginBottom: 6 },
  typeBadgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  typeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  typeBadgeText: { fontSize: 10, fontWeight: '700' },
  cardMeta: { alignItems: 'flex-end', gap: 5, minWidth: 64 },
  distText: { color: C.text, fontSize: 13, fontWeight: '700' },
  openBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  openText: { fontSize: 11, fontWeight: '700' },
  hoursText: { color: C.dim, fontSize: 10 },

  cardBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: C.border,
    paddingTop: 10,
  },
  sizesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 },
  pricePerKg: { color: C.accent, fontSize: 15, fontWeight: '800' },
  pricePerKgUnit: { color: C.muted, fontSize: 11, fontWeight: '600' },
  modeRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  modeBtn: {
    flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 12,
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.border,
  },
  modeBtnActive: { backgroundColor: C.accent, borderColor: C.accent },
  modeText: { color: C.text, fontSize: 13, fontWeight: '700' },
  modeTextActive: { color: '#fff' },
  looseRate: { color: C.muted, fontSize: 12, marginTop: 2 },
  looseInput: {
    marginTop: 10, borderWidth: 1, borderColor: C.border, borderRadius: 12, backgroundColor: C.surface,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 20, fontWeight: '700', color: C.text,
  },
  looseHint: { color: C.muted, fontSize: 12, marginTop: 8 },
  sizeChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
  },
  sizeChipText: { color: C.text, fontSize: 11, fontWeight: '600' },
  moreSizes: { color: C.muted, fontSize: 11, alignSelf: 'center' },
  cardBottomRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ratingText: { color: C.muted, fontSize: 12, fontWeight: '600' },
  orderArrow: {
    width: 34, height: 34,
    borderRadius: 17,
    backgroundColor: C.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderArrowClosed: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },

  supplierStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 20,
    marginBottom: 14,
    backgroundColor: C.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
  },
  stripAvatar: {
    width: 40, height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripAvatarText: { fontSize: 13, fontWeight: '800' },
  stripName: { color: C.text, fontSize: 14, fontWeight: '700' },
  stripAddr: { color: C.muted, fontSize: 11, marginTop: 1 },
  stripDist: { color: C.accent, fontSize: 13, fontWeight: '700' },

  tabBar: {
    flexDirection: 'row',
    marginHorizontal: 20,
    marginBottom: 16,
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 4,
  },
  tab: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  tabActive: { backgroundColor: C.accent },
  tabText: { color: C.muted, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: '#FFFFFF', fontWeight: '700' },

  formContainer: { paddingHorizontal: 20, gap: 14 },
  card: {
    backgroundColor: C.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    padding: 18,
    gap: 14,
  },
  cardTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },

  sizeGrid: { flexDirection: 'row', gap: 8, paddingVertical: 2, paddingRight: 4 },
  sizeCard: {
    minWidth: 84,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.surface,
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 10,
    gap: 3,
  },
  sizeCardActive: { borderColor: C.accent, backgroundColor: C.accentLight },
  sizeBadge: { color: C.muted, fontSize: 9, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  sizeBadgeActive: { color: C.accent },
  sizeWeight: { color: C.text, fontSize: 14, fontWeight: '800' },
  sizeWeightActive: { color: C.accent },
  sizePrice: { color: C.muted, fontSize: 12, fontWeight: '600' },
  sizePriceActive: { color: C.accent, fontWeight: '700' },
  sizeSub: { color: C.dim, fontSize: 9, textAlign: 'center' },
  sizeSubActive: { color: C.accent + 'AA' },

  qtyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 28 },
  qtyBtn: {
    width: 48, height: 48,
    borderRadius: 24,
    backgroundColor: C.accentLight,
    borderWidth: 1,
    borderColor: C.accent + '40',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnDisabled: { backgroundColor: C.surface, borderColor: C.border },
  qtyNum: { color: C.text, fontSize: 30, fontWeight: '800', minWidth: 44, textAlign: 'center' },

  promoInput: {
    flex: 1, borderWidth: 1.5, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, minHeight: 42,
    color: C.text, fontSize: 14, letterSpacing: 1,
  },
  promoBtn: { borderWidth: 1.5, borderColor: C.accent, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center' },
  promoBtnText: { color: C.accent, fontWeight: '700', fontSize: 13 },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  summaryLabel: { color: C.muted, fontSize: 14 },
  summaryValue: { color: C.text, fontSize: 14, fontWeight: '600' },
  summaryTotal: { borderTopWidth: 2, borderTopColor: C.accent + '50', marginTop: 2, paddingTop: 14 },
  summaryTotalLabel: { color: C.text, fontSize: 15, fontWeight: '700' },
  summaryTotalValue: { color: C.accent, fontSize: 20, fontWeight: '800' },

  addressHint: { color: C.muted, fontSize: 12, textAlign: 'center', marginTop: -4 },

  payWith: { gap: 8 },
  payWithTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  payOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: C.card,
    borderWidth: 1.5,
    borderColor: C.border,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  payOptionOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  payRadio: {
    width: 20, height: 20, borderRadius: 10,
    borderWidth: 2, borderColor: C.dim,
    alignItems: 'center', justifyContent: 'center',
  },
  payRadioOn: { borderColor: C.accent },
  payRadioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent },
  payOptionText: { color: C.text, fontSize: 15, fontWeight: '600' },

  placeBtn: {
    backgroundColor: C.accent,
    borderRadius: 16,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 4,
  },
  placeBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  recentTitle: { color: C.text, fontSize: 15, fontWeight: '800' },
  featuredTag: { color: '#8A5300', fontSize: 11, fontWeight: '800', marginTop: 1 },
  recentCard: { width: 130, backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 8, gap: 4 },
  recentImg: { width: '100%', height: 70, borderRadius: 10 },
  recentName: { color: C.text, fontSize: 12, fontWeight: '700' },
  recentPrice: { color: C.accent, fontSize: 12, fontWeight: '800' },
  cartBadge: {
    position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
    backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center',
  },
  cartBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  saveBtn: {
    backgroundColor: C.accentLight,
    borderWidth: 1.5,
    borderColor: C.accent + '60',
    borderRadius: 16,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 10,
  },
  saveBtnText: { color: C.accent, fontSize: 15, fontWeight: '700' },
  unsaveBtn: { alignItems: 'center', paddingVertical: 12 },
  unsaveText: { color: C.muted, fontSize: 13, textDecorationLine: 'underline' },

  ordersWrap: { flex: 1, paddingHorizontal: 20, paddingTop: 4 },
  orderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  orderDot: { width: 10, height: 10, borderRadius: 5 },
  orderTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  orderMeta: { color: C.muted, fontSize: 12, marginTop: 2 },
  processingBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    backgroundColor: C.accentLight,
  },
  processingText: { color: C.accent, fontSize: 11, fontWeight: '700' },

  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 60,
    gap: 10,
  },
  emptyIconCircle: {
    width: 80, height: 80,
    borderRadius: 40,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  emptyTitle: { color: C.text, fontSize: 18, fontWeight: '700' },
  emptySubtitle: { color: C.muted, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  emptyBtn: {
    marginTop: 8,
    backgroundColor: C.accent,
    borderRadius: 14,
    paddingHorizontal: 28,
    paddingVertical: 13,
  },
  emptyBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },

  // Address selector (inside card)
  addrSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surface,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 10,
  },
  addrSelectorEmpty: { borderColor: C.border },
  addrSelLabel: { color: C.text, fontSize: 13, fontWeight: '700', marginBottom: 2 },
  addrSelFull: { color: C.muted, fontSize: 13, lineHeight: 18 },
  addrSelPlaceholder: { color: C.muted + '99', fontSize: 14, flex: 1 },

  // Address picker modal
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000088' },
  modalSheet: {
    backgroundColor: C.card,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 24,
    gap: 14,
  },
  modalHandle: {
    width: 40, height: 4,
    borderRadius: 2,
    backgroundColor: C.border,
    alignSelf: 'center',
    marginBottom: 4,
  },
  modalTitle: { color: C.text, fontSize: 17, fontWeight: '800', letterSpacing: -0.3 },

  addrOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  addrOptionActive: {
    backgroundColor: C.accentLight,
    borderRadius: 12,
    paddingHorizontal: 10,
    borderBottomWidth: 0,
    marginBottom: 1,
  },
  addrRadio: {
    width: 20, height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: C.dim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addrRadioActive: { borderColor: C.accent },
  addrRadioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent },
  addrOptLabel: { color: C.text, fontSize: 14, fontWeight: '700', marginBottom: 2 },
  addrOptFull: { color: C.muted, fontSize: 12, lineHeight: 17 },

  addAddrBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: C.accent + '50',
    borderStyle: 'dashed',
    backgroundColor: C.accentLight,
  },
  addAddrBtnText: { color: C.accent, fontSize: 14, fontWeight: '700' },

  addFormWrap: { gap: 2 },
  addFormInputLabel: { color: C.text, fontSize: 13, fontWeight: '600', marginBottom: 6 },
  addrInput: {
    borderWidth: 1.5,
    borderColor: C.border,
    borderRadius: 12,
    backgroundColor: C.surface,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: C.text,
    fontSize: 14,
  },
  addrInputMulti: { minHeight: 70, textAlignVertical: 'top' },
  addFormActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: C.border,
    alignItems: 'center',
  },
  modalCancelBtnText: { color: C.muted, fontSize: 14, fontWeight: '600' },
  modalSaveBtn: {
    flex: 2,
    backgroundColor: C.accent,
    borderRadius: 13,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalSaveBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
});
