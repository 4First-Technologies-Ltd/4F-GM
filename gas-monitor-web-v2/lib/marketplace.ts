/**
 * Public marketplace feed: listings created by vendors who signed up, set up
 * their profile and were approved. Maps backend `GasListing` rows onto the
 * catalog `Listing` shape so the marketplace, listing page and checkout render
 * vendor listings and platform-owned ones (lib/catalog.ts) the same way.
 *
 * Deliberately does not import lib/api.ts — that module pulls in client-only
 * storage, and the listing page fetches from a server component.
 */
import {
  ACCESSORY_SIZE,
  getListing,
  LISTINGS,
  type AccessoryCategory,
  MONITOR_LISTING_ID,
  PER_KG_SIZE,
  type GasType as CatalogGasType,
  type Listing
} from './catalog';
import { NIGERIAN_STATES } from './nigeria';
import { isSwapSize, swapPricePerKg } from './swap';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:9000';

type ApiGasType = 'COOKING' | 'MEDICAL' | 'INDUSTRIAL' | 'BULK' | 'OTHER';

export interface PublicListing {
  id: string;
  /** GAS (per kg) or ACCESSORY (fixed price). Older backends omit it: gas. */
  kind?: 'GAS' | 'ACCESSORY';
  gasType: ApiGasType;
  title?: string | null;
  accessoryCategory?: AccessoryCategory | null;
  brand?: string | null;
  price?: number | null;
  stockQty?: number | null;
  description?: string | null;
  specs?: { label: string; value: string }[] | null;
  /** Extra photos after imageUrl (accessories). */
  imageUrls?: string[];
  /** Accessories: the product's own rating. */
  productRating?: { average: number; count: number };
  /** Featured by 4FG or by the business's plan. */
  featured?: boolean;
  customName: string | null;
  pricePerKg: number;
  cylinderSizes: string[];
  otherSizes: string | null;
  /** Vendor can fill any quantity, so customers may order by kg or by amount. */
  sellsLoose?: boolean;
  /** Cylinder swap offered on this listing (lib/swap.ts), and the naira per kg it takes off. */
  swapEnabled?: boolean;
  swapDiscountPerKg?: number;
  inStock: boolean;
  /** Product photo (public URL), if the vendor added one. */
  imageUrl?: string | null;
  createdAt: string;
  /** Km from the visitor, when asked with `?lat=&lng=`. */
  distanceKm?: number | null;
  /** The branch the listing is sold from; null for listings that predate branches. */
  branch: {
    id: string;
    name: string;
    isMain: boolean;
    address: string;
    state: string | null;
    city: string | null;
    lat: number | null;
    lng: number | null;
    phone: string;
    /** The branch's week, Mon first; null = open all day. */
    hours?: { day: string; hours: string }[] | null;
  } | null;
  /** Open right now, decided by the server on Lagos time (opening hours and the vendor's pause switch). */
  availability?: { status: 'OPEN' | 'CLOSED' | 'PAUSED'; openNow: boolean; label: string; opensAt?: string };
  vendor: {
    id: string;
    /** Average customer rating (visible reviews). Older backends omit it. */
    rating?: { average: number; count: number };
    businessName: string;
    businessAddress: string;
    state: string | null;
    city: string | null;
    bio: string | null;
    logoUrl: string | null;
    lat: number | null;
    lng: number | null;
    phone: string;
    /** A CAC RC number is on file (the number is never public). Older backends omit it. */
    verified?: boolean;
  };
}

const GAS_TYPE_MAP: Record<ApiGasType, CatalogGasType | null> = {
  COOKING: 'cooking',
  MEDICAL: 'medical',
  INDUSTRIAL: 'industrial',
  BULK: 'bulk',
  OTHER: null
};

const GAS_TYPE_TITLE: Record<ApiGasType, string> = {
  COOKING: 'Cooking gas refill',
  MEDICAL: 'Medical oxygen supply',
  INDUSTRIAL: 'Industrial gas refill',
  BULK: 'Bulk LPG supply',
  OTHER: 'Gas supply'
};

/** Kilograms in a size label like "12.5 kg", or null for non-weight sizes. */
export function kgOf(size: string): number | null {
  const match = /(\d+(?:\.\d+)?)\s*kg/i.exec(size);
  return match ? Number(match[1]) : null;
}

/** Unit price for a size. Vendor listings are priced per kg; others are flat. */
export function priceFor(listing: Listing, size: string): number | undefined {
  const kg = kgOf(size);
  // A swap ("12.5 kg (swap)") is the per-kg price less the supplier's swap discount.
  if (listing.pricePerKg != null && isSwapSize(size)) return Math.round(swapPricePerKg(listing) * (kg ?? 1));
  // A listing with no weight sizes is sold per kg ("Per kg" size, qty = kg).
  if (listing.pricePerKg != null) return Math.round(listing.pricePerKg * (kg ?? 1));
  return listing.price;
}

/**
 * Profiles created before vendors picked a state and city only have a
 * free-text business address, so those are inferred by matching it against
 * the Nigerian state/city vocabulary used by the filters.
 */
function locate(address: string): { state: string; city: string } {
  const text = address.toLowerCase();
  const has = (name: string) => new RegExp(`\\b${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text);
  for (const s of NIGERIAN_STATES) {
    const city = s.cities.find(has);
    if (city) return { state: s.name, city };
  }
  const state = NIGERIAN_STATES.find((s) => has(s.name));
  return { state: state?.name ?? '', city: '' };
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
}

export function toCatalogListing(l: PublicListing): Listing {
  if (l.kind === 'ACCESSORY') return accessoryListing(l);
  const extraSizes = (l.otherSizes ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  // Only weight sizes can be priced from a per-kg rate, so only those are
  // orderable; anything else ("Bulk Tank") is mentioned as on request.
  const allSizes = [...l.cylinderSizes, ...extraSizes];
  const sizes = allSizes.filter((s) => kgOf(s) != null);
  const onRequest = allSizes.filter((s) => kgOf(s) == null);
  const title = l.customName?.trim() || GAS_TYPE_TITLE[l.gasType];
  const gasType = GAS_TYPE_MAP[l.gasType];
  // A listing is sold from a branch, so its location and phone are the branch's;
  // listings that predate branches fall back to the vendor's own.
  const b = l.branch;
  const address = b?.address ?? l.vendor.businessAddress;
  const phone = b?.phone ?? l.vendor.phone;
  // The seed branch is just "Main branch": only a named branch is worth showing.
  const sellerName =
    b && !b.isMain && b.name.trim() ? `${l.vendor.businessName} · ${b.name.trim()}` : l.vendor.businessName;
  // Vendors pick state and city at sign-up; older profiles fall back to the address.
  const guessed = locate(address);
  const bState = b ? b.state : l.vendor.state;
  const state = bState ?? l.vendor.state ?? guessed.state;
  const city = (b ? b.city : l.vendor.city) ?? (state === guessed.state ? guessed.city : '');
  const weights = sizes.map((s) => kgOf(s)!);
  const baseDescription =
    l.vendor.bio?.trim() || `${title} from ${sellerName}, ${address}.`;

  return {
    id: l.id,
    vendor: sellerName,
    initials: initialsOf(l.vendor.businessName),
    color: '#2D7450',
    title,
    description:
      onRequest.length > 0
        ? `${baseDescription} Also available on request: ${onRequest.join(', ')}.`
        : baseDescription,
    category: 'refill',
    gasTypes: gasType ? [gasType] : [],
    // A loose-only listing has no fixed sizes: it is bought by weight or amount.
    sizes: sizes.length > 0 ? sizes : l.sellsLoose ? [] : [PER_KG_SIZE],
    sellsLoose: l.sellsLoose ?? false,
    swapEnabled: l.swapEnabled ?? false,
    swapDiscountPerKg: l.swapDiscountPerKg ?? 0,
    location: address,
    state,
    city,
    lat: (b ? b.lat : l.vendor.lat) ?? l.vendor.lat ?? undefined,
    lng: (b ? b.lng : l.vendor.lng) ?? l.vendor.lng ?? undefined,
    distanceKm: l.distanceKm ?? undefined,
    // Logos and photos are public R2 URLs (older logos are data: URLs). SellerMark
    // renders them unoptimised, so no next/image host allow-list is needed.
    logo: l.vendor.logoUrl ?? undefined,
    image: l.imageUrl ?? undefined,
    // "From" price: the smallest size on offer, or the per-kg rate if none parse.
    price: Math.round(l.pricePerKg * (weights.length > 0 ? Math.min(...weights) : 1)),
    pricePerKg: l.pricePerKg,
    sellerRole: 'vendor',
    contact: { phone },
    rating: l.vendor.rating?.average ?? 0,
    reviews: l.vendor.rating?.count ?? 0,
    vendorId: l.vendor.id,
    branchId: l.branch?.id,
    // Older backends send no availability: in stock then means orderable.
    isOpen: l.inStock && (l.availability?.openNow ?? true),
    hours: !l.inStock ? 'Out of stock' : l.availability?.label ?? 'In stock',
    weekHours: b?.hours ?? undefined,
    kind: 'GAS',
    featured: l.featured ?? false,
    inStock: l.inStock,
    createdAt: l.createdAt,
    verified: l.vendor.verified ?? true
  };
}

/** Where a vendor listing is sold from: the branch, else the vendor (listings from before branches). */
function placeOf(l: PublicListing) {
  const b = l.branch;
  const address = b?.address ?? l.vendor.businessAddress;
  const guessed = locate(address);
  const state = (b ? b.state : l.vendor.state) ?? l.vendor.state ?? guessed.state;
  const city = (b ? b.city : l.vendor.city) ?? (state === guessed.state ? guessed.city : '');
  const sellerName = b && !b.isMain && b.name.trim() ? `${l.vendor.businessName} · ${b.name.trim()}` : l.vendor.businessName;
  return {
    address,
    state,
    city,
    sellerName,
    phone: b?.phone ?? l.vendor.phone,
    lat: (b ? b.lat : l.vendor.lat) ?? l.vendor.lat ?? undefined,
    lng: (b ? b.lng : l.vendor.lng) ?? l.vendor.lng ?? undefined
  };
}

/** An accessory: a product at a fixed price, with optional stock, brand, gallery and specs. */
function accessoryListing(l: PublicListing): Listing {
  const p = placeOf(l);
  const title = l.title?.trim() || 'Accessory';
  const photos = [l.imageUrl, ...(l.imageUrls ?? [])].filter((u): u is string => !!u);
  const counted = l.stockQty != null;
  const soldOut = !l.inStock || (counted && (l.stockQty ?? 0) <= 0);
  return {
    id: l.id,
    kind: 'ACCESSORY',
    accessoryCategory: l.accessoryCategory ?? 'OTHER',
    brand: l.brand?.trim() || undefined,
    stockQty: counted ? (l.stockQty ?? 0) : undefined,
    specs: l.specs ?? undefined,
    vendor: p.sellerName,
    initials: initialsOf(l.vendor.businessName),
    color: '#2D7450',
    title,
    description: l.description?.trim() || `${title} from ${p.sellerName}, ${p.address}.`,
    category: 'accessories',
    gasTypes: [],
    sizes: [ACCESSORY_SIZE],
    location: p.address,
    state: p.state,
    city: p.city,
    lat: p.lat,
    lng: p.lng,
    distanceKm: l.distanceKm ?? undefined,
    logo: l.vendor.logoUrl ?? undefined,
    image: photos[0],
    gallery: photos.length > 1 ? photos.map((src, i) => ({ src, alt: `${title} photo ${i + 1}`, tone: 'light' as const })) : undefined,
    price: Math.round(l.price ?? 0),
    sellerRole: 'vendor',
    contact: { phone: p.phone },
    rating: l.vendor.rating?.average ?? 0,
    reviews: l.vendor.rating?.count ?? 0,
    vendorId: l.vendor.id,
    branchId: l.branch?.id,
    isOpen: !soldOut && (l.availability?.openNow ?? true),
    hours: soldOut ? 'Out of stock' : l.availability?.label ?? 'In stock',
    weekHours: l.branch?.hours ?? undefined,
    inStock: !soldOut,
    productRating: l.productRating,
    featured: l.featured ?? false,
    createdAt: l.createdAt,
    verified: l.vendor.verified ?? true
  };
}

/** Query string for the feed: nearest first with coordinates, else that state first. */
function nearQuery(near?: { lat?: number; lng?: number; state?: string } | null): string {
  // Accessories too: this client knows how to show and price them.
  const q = new URLSearchParams({ kinds: 'GAS,ACCESSORY' });
  if (near?.lat != null && near?.lng != null) {
    q.set('lat', near.lat.toFixed(4));
    q.set('lng', near.lng.toFixed(4));
  } else if (near?.state) {
    q.set('state', near.state);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/**
 * Approved vendors' listings. With `near` the server sorts nearest first and adds
 * `distanceKm` (see gas-monitor-backend/src/lib/proximity.ts). Returns [] when the
 * backend is unreachable.
 */
export async function fetchVendorListings(
  init?: RequestInit,
  near?: { lat?: number; lng?: number; state?: string } | null
): Promise<Listing[]> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/marketplace/listings${nearQuery(near)}`, init);
    if (!res.ok) return [];
    const data = (await res.json()) as { listings: PublicListing[] };
    return data.listings.map(toCatalogListing);
  } catch {
    return [];
  }
}

/** 4FG Monitor terms, set by operators in gas-monitor-admin. */
export interface MonitorTerms {
  unitPrice: number;
  deliveryFee: number;
  minQuantity: number;
  maxQuantity: number;
}

/** Current monitor terms, or null when the backend is unreachable. */
export async function fetchMonitorTerms(init?: RequestInit): Promise<MonitorTerms | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/marketplace/monitor`, init);
    if (!res.ok) return null;
    return ((await res.json()) as { monitor: MonitorTerms }).monitor;
  } catch {
    return null;
  }
}

/**
 * Applies admin-set terms to the platform's 4FG Monitor listing. Without them
 * the catalog values stand in for display only — checkout is always charged
 * what the backend prices.
 */
function withMonitorTerms(listing: Listing, terms: MonitorTerms | null): Listing {
  if (listing.id !== MONITOR_LISTING_ID || !terms) return listing;
  return {
    ...listing,
    price: terms.unitPrice,
    deliveryFee: terms.deliveryFee,
    minOrderQty: terms.minQuantity
  };
}

/** A platform-owned listing by id, else an approved vendor's listing. */
export async function findListing(id: string, init?: RequestInit): Promise<Listing | undefined> {
  const local = getListing(id);
  if (local) {
    return local.id === MONITOR_LISTING_ID ? withMonitorTerms(local, await fetchMonitorTerms(init)) : local;
  }
  try {
    const res = await fetch(`${API_BASE_URL}/api/marketplace/listings/${encodeURIComponent(id)}`, init);
    if (!res.ok) return undefined;
    const data = (await res.json()) as { listing: PublicListing };
    return toCatalogListing(data.listing);
  } catch {
    return undefined;
  }
}

/** Platform-owned listings followed by vendor listings. */
export async function fetchAllListings(
  init?: RequestInit,
  near?: { lat?: number; lng?: number; state?: string } | null
): Promise<Listing[]> {
  const [terms, vendorListings] = await Promise.all([fetchMonitorTerms(init), fetchVendorListings(init, near)]);
  return [...LISTINGS.map((l) => withMonitorTerms(l, terms)), ...vendorListings];
}

/** A product's reviews (accessories): its rating and the newest reviews, first names only. */
export async function fetchProductReviews(
  id: string
): Promise<{ rating: { average: number; count: number }; reviews: { id: string; rating: number; comment: string | null; createdAt: string; reviewer: string }[] } | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/marketplace/listings/${encodeURIComponent(id)}/reviews`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
