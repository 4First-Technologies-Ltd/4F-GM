import { prisma } from './prisma';
import { kgFromSize, sizeLabel, splitSizes } from './cylinderSizes';
import { branchAvailability } from './openingHours';
import { demoStoreFilter, reviewerEmails } from './reviewAccess';
import { liveVendorWhere } from './billing';
import { StockError, checkAccessoryQuantity } from './accessories';
import { getOrCreateSettings } from './settings';

/**
 * Server-side order pricing. The client sends what it wants to buy; the amount
 * charged is always worked out here, so an edited request cannot pay less.
 *
 * 4FG Monitor price, delivery fee and minimum quantity are set by operators in
 * gas-monitor-admin (PlatformSettings). The vendor delivery fee and order limit
 * below are mirrored in gas-monitor-web-v2 `lib/catalog.ts` for display.
 */

/** Flat delivery fee added to vendor listing orders, in naira. */
export const DELIVERY_FEE = 2000;

/** Largest quantity any order may carry. The 4FG Monitor ships in tens. */
export const MAX_ORDER_QUANTITY = 20;

/** Size label used for listings sold loose by the kilogram (quantity = kg). */
export const PER_KG_SIZE = 'Per kg';

/**
 * Size sent when a customer buys loose gas by weight or by money (see
 * `LooseRequest`). The stored order carries a readable label like
 * "3.5 kg (loose)" with quantity 1, so every screen that shows
 * "size × quantity" keeps working without knowing about loose orders.
 */
export const LOOSE_SIZE = 'Loose';
export const MIN_LOOSE_KG = 0.5;
export const MAX_LOOSE_KG = 100;

/**
 * Cylinder swap: the customer hands back an empty cylinder of the same size and gets a full one
 * (the vendor's own cylinder, like for like, no deposit). The stored label is "12.5 kg (swap)".
 */
export const SWAP_NOTE = '(swap)';
export const swapLabel = (sizeLabelText: string) => `${sizeLabelText} ${SWAP_NOTE}`;
/** A size label without its "(loose)" / "(swap)" note: "12.5 kg (swap)" → "12.5 kg". */
export const plainSize = (label: string) => label.replace(/\((?:loose|swap)\)/i, '').trim();

/** How much loose gas: exactly one of `kg` (to 0.1 kg) or `amount` (whole naira of gas, delivery extra). */
export type LooseRequest = { kg?: number; amount?: number };

/**
 * Products sold by the platform itself rather than a marketplace vendor. Only
 * identity lives here; commercial terms come from admin settings.
 */
export const PLATFORM_PRODUCTS = {
  MONITOR: {
    supplierName: '4First Technologies Limited',
    sizes: ['Universal']
  }
} as const;

export type PlatformProduct = keyof typeof PLATFORM_PRODUCTS;

export type MonitorTerms = {
  unitPrice: number;
  deliveryFee: number;
  minQuantity: number;
  maxQuantity: number;
};

/** Current 4FG Monitor terms, as set in the admin dashboard. */
export async function getMonitorTerms(): Promise<MonitorTerms> {
  const settings = await getOrCreateSettings();
  return {
    unitPrice: settings.monitorUnitPrice,
    deliveryFee: settings.monitorDeliveryFee,
    minQuantity: settings.monitorMinQuantity,
    maxQuantity: MAX_ORDER_QUANTITY
  };
}

export type PricedOrder = {
  /** Set when the server decides the stored size label / quantity (loose orders). */
  cylinderSize?: string;
  quantity?: number;
  supplierName: string;
  unitPrice: number;
  totalAmount: number;
  /** The flat delivery fee inside `totalAmount` (vendor orders): platform and rider money, not the vendor's. */
  deliveryFee?: number;
  listingId?: string;
  vendorId?: string;
  branchId?: string;
  /** Listing orders: what was priced. Absent = gas. */
  kind?: 'GAS' | 'ACCESSORY';
  /** This listing order is a cylinder swap. */
  swap?: boolean;
  /** Cart orders: every line (lib/pricing.ts priceCart). */
  lines?: PricedLine[];
};

/** One priced line of an order, stored as an OrderItem. */
export type PricedLine = {
  listingId: string;
  kind: 'GAS' | 'ACCESSORY';
  label: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  /** A cylinder swap line (the customer returns an empty of the same size). */
  swap?: boolean;
};

export class PricingError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

/** Kilograms in a size label like "12.5 kg", or null for non-weight sizes. */
export function kgOf(size: string): number | null {
  const match = /(\d+(?:\.\d+)?)\s*kg/i.exec(size);
  return match ? Number(match[1]) : null;
}

function withDelivery(unitPrice: number, quantity: number, deliveryFee: number) {
  return unitPrice * quantity + deliveryFee;
}

/**
 * Prices an order for an approved vendor's listing. Vendor listings are priced
 * per kg, so only weight sizes the vendor actually offers can be ordered — or
 * `Per kg` when the listing has no weight sizes at all.
 */
export async function priceListingOrder(
  listingId: string,
  cylinderSize: string,
  quantity: number,
  loose: LooseRequest = {},
  /** Only app-store reviewer accounts may order from the demo store (lib/reviewAccess.ts). */
  buyerIsReviewer = false,
  /** A cylinder swap: only for a listing with swapEnabled and one of its weight sizes. */
  swap = false
): Promise<PricedOrder> {
  const listing = await prisma.gasListing.findFirst({
    where: {
      id: listingId,
      inStock: true,
      // Approved, not suspended, and on commission or with a subscription in force (lib/billing.ts).
      vendor: {
        ...liveVendorWhere(),
        ...(reviewerEmails().length && !buyerIsReviewer ? { AND: [demoStoreFilter(false)] } : {})
      },
      OR: [{ branchId: null }, { branch: { isActive: true, suspendedAt: null } }]
    },
    select: {
      id: true,
      vendorId: true,
      branchId: true,
      pricePerKg: true,
      cylinderSizes: true,
      otherSizes: true,
      sellsLoose: true,
      swapEnabled: true,
      swapDiscountPerKg: true,
      kind: true,
      title: true,
      price: true,
      stockQty: true,
      inStock: true,
      vendor: { select: { businessName: true } },
      branch: { select: { openingHours: true, acceptingOrders: true } }
    }
  });
  if (!listing) throw new PricingError('This listing is no longer available', 404);

  // Decided on server time (Lagos), so a phone with a wrong clock cannot order from a closed branch.
  const availability = branchAvailability(listing.branch);
  if (!availability.openNow) {
    throw new PricingError(
      availability.status === 'PAUSED'
        ? `${listing.vendor.businessName} is not taking orders right now. Please try again later.`
        : `${listing.vendor.businessName} is closed right now.${availability.opensAt ? ` It opens ${availability.opensAt}.` : ''}`,
      409
    );
  }

  // Accessories: fixed unit price; the stored size label is the product name (lib/accessories.ts).
  if (listing.kind === 'ACCESSORY') {
    if (swap) throw new PricingError('Accessories cannot be swapped');
    if (loose.kg != null || loose.amount != null) throw new PricingError('Accessories are not sold by weight or amount');
    try {
      checkAccessoryQuantity(listing, quantity);
    } catch (err) {
      if (err instanceof StockError) throw new PricingError(err.message, 409);
      throw err;
    }
    const unitPrice = Math.round(listing.price ?? 0);
    if (!(unitPrice > 0)) throw new PricingError('This item has no price yet', 409);
    return {
      kind: 'ACCESSORY',
      cylinderSize: (listing.title ?? 'Accessory').slice(0, 100),
      quantity,
      supplierName: listing.vendor.businessName,
      unitPrice,
      totalAmount: withDelivery(unitPrice, quantity, DELIVERY_FEE),
      deliveryFee: DELIVERY_FEE,
      listingId: listing.id,
      vendorId: listing.vendorId,
      branchId: listing.branchId ?? undefined
    };
  }

  if (swap) {
    if (!listing.swapEnabled) throw new PricingError(`${listing.vendor.businessName} does not offer cylinder swap on this listing`, 409);
    if (cylinderSize === LOOSE_SIZE || loose.kg != null || loose.amount != null) throw new PricingError('A swap is for a whole cylinder, not loose gas');
  }
  if (cylinderSize === LOOSE_SIZE) {
    return priceLooseOrder(listing, quantity, loose);
  }
  if (loose.kg != null || loose.amount != null) {
    throw new PricingError('Choose loose gas to order by weight or amount');
  }

  // Sizes are matched by weight, not spelling ("12.5kg" from an old cart = "12.5 kg"), against
  // the listing's tidied sizes (lib/cylinderSizes.ts: 0.5 to 1,000 kg, old free text included).
  const offered = splitSizes(listing.cylinderSizes, listing.otherSizes).sizes;
  const askedKg = kgFromSize(cylinderSize);

  let kg: number;
  let label: string | undefined;
  if (offered.length === 0 && cylinderSize === PER_KG_SIZE) {
    kg = 1;
  } else if (askedKg != null && offered.includes(sizeLabel(askedKg))) {
    kg = askedKg;
    label = sizeLabel(kg);
  } else {
    throw new PricingError(`${listing.vendor.businessName} does not sell the ${cylinderSize} size`);
  }

  if (swap && !label) throw new PricingError('Choose the cylinder size you will hand back');
  const perKg = swap ? Math.max(0, listing.pricePerKg - (listing.swapDiscountPerKg ?? 0)) : listing.pricePerKg;
  const unitPrice = Math.round(perKg * kg);
  if (swap && !(unitPrice > 0)) throw new PricingError('This swap has no price yet', 409);
  return {
    // The size as stored on the order, in the one spelling ("12.5 kg"), with "(swap)" for a swap.
    ...(label ? { cylinderSize: swap ? swapLabel(label) : label } : {}),
    ...(swap ? { swap: true } : {}),
    supplierName: listing.vendor.businessName,
    unitPrice,
    totalAmount: withDelivery(unitPrice, quantity, DELIVERY_FEE),
    deliveryFee: DELIVERY_FEE,
    listingId: listing.id,
    vendorId: listing.vendorId,
    branchId: listing.branchId ?? undefined
  };
}

export function priceLooseOrder(
  listing: { id: string; vendorId: string; branchId: string | null; pricePerKg: number; sellsLoose: boolean; vendor: { businessName: string } },
  quantity: number,
  loose: LooseRequest
): PricedOrder {
  if (!listing.sellsLoose) {
    throw new PricingError(`${listing.vendor.businessName} does not sell loose gas on this listing`);
  }
  if (quantity !== 1) throw new PricingError('Loose gas orders have a quantity of 1');
  if ((loose.kg == null) === (loose.amount == null)) {
    throw new PricingError('Give either the kilograms or the amount, not both');
  }

  let kg: number;
  let gasCost: number;
  if (loose.kg != null) {
    kg = Math.round(loose.kg * 10) / 10;
    gasCost = Math.round(listing.pricePerKg * kg);
  } else {
    // The customer pays exactly this much for gas; the kg is what it buys, rounded down to 0.01.
    gasCost = Math.round(loose.amount!);
    kg = Math.floor((gasCost / listing.pricePerKg) * 100) / 100;
  }
  if (kg < MIN_LOOSE_KG) throw new PricingError(`The minimum is ${MIN_LOOSE_KG} kg of gas`);
  if (kg > MAX_LOOSE_KG) throw new PricingError(`The most you can order at once is ${MAX_LOOSE_KG} kg`);

  return {
    cylinderSize: `${Number(kg.toFixed(2))} kg (loose)`,
    quantity: 1,
    supplierName: listing.vendor.businessName,
    unitPrice: gasCost,
    totalAmount: withDelivery(gasCost, 1, DELIVERY_FEE),
    deliveryFee: DELIVERY_FEE,
    listingId: listing.id,
    vendorId: listing.vendorId,
    branchId: listing.branchId ?? undefined
  };
}

export async function pricePlatformOrder(
  product: PlatformProduct,
  cylinderSize: string,
  quantity: number
): Promise<PricedOrder> {
  const item = PLATFORM_PRODUCTS[product];
  if (!(item.sizes as readonly string[]).includes(cylinderSize)) {
    throw new PricingError(`Unknown size ${cylinderSize}`);
  }
  const terms = await getMonitorTerms();
  if (quantity < terms.minQuantity) {
    throw new PricingError(`Minimum order is ${terms.minQuantity} units`);
  }
  return {
    supplierName: item.supplierName,
    unitPrice: terms.unitPrice,
    totalAmount: withDelivery(terms.unitPrice, quantity, terms.deliveryFee),
    // Recorded so the rider who delivers a platform order earns their share of it.
    deliveryFee: terms.deliveryFee
  };
}

/** Most lines in one cart order. */
export const MAX_CART_LINES = 20;

/** The line a single priced listing order makes. */
export function lineOf(p: PricedOrder, requested: { cylinderSize: string; quantity: number }): PricedLine {
  return {
    listingId: p.listingId ?? '',
    kind: p.kind ?? 'GAS',
    label: p.cylinderSize ?? requested.cylinderSize,
    quantity: p.quantity ?? requested.quantity,
    unitPrice: p.unitPrice,
    lineTotal: p.totalAmount - (p.deliveryFee ?? 0),
    ...(p.swap ? { swap: true } : {})
  };
}

/** "12.5 kg × 2, Regulator × 1": what order lists and alerts show for a cart. */
export function cartSummary(lines: { label: string; quantity: number }[]): string {
  const text = lines.map((l) => `${l.label} × ${l.quantity}`).join(', ');
  return text.length > 180 ? `${text.slice(0, 177)}…` : text;
}

/**
 * Prices a cart: every line priced as its own listing order (same rules, same stock and
 * opening-hours checks), all from ONE supplier branch (one pickup, one rider), and ONE
 * delivery fee for the lot. A single-line cart is exactly that line's order. The stored size
 * label becomes the lines summary and the quantity 1, so screens that print "size × qty" work.
 */
export async function priceCart(
  lines: { listingId: string; cylinderSize: string; quantity: number; looseKg?: number; looseAmount?: number; swap?: boolean }[],
  buyerIsReviewer = false
): Promise<PricedOrder> {
  if (lines.length === 0) throw new PricingError('Your cart is empty');
  if (lines.length > MAX_CART_LINES) throw new PricingError(`A cart can hold up to ${MAX_CART_LINES} items`);
  const priced: PricedOrder[] = [];
  for (const l of lines) {
    priced.push(await priceListingOrder(l.listingId, l.cylinderSize, l.quantity, { kg: l.looseKg, amount: l.looseAmount }, buyerIsReviewer, !!l.swap));
  }
  const first = priced[0];
  if (priced.some((p) => p.vendorId !== first.vendorId || (p.branchId ?? null) !== (first.branchId ?? null))) {
    throw new PricingError('A cart can only hold items from one supplier. Check out these items first, then start a new cart.', 409);
  }
  const pricedLines = priced.map((p, i) => lineOf(p, lines[i]));
  if (pricedLines.length === 1) return { ...first, lines: pricedLines };
  const gas = pricedLines.reduce((t, l) => t + l.lineTotal, 0);
  return {
    supplierName: first.supplierName,
    cylinderSize: cartSummary(pricedLines),
    quantity: 1,
    unitPrice: gas,
    totalAmount: gas + DELIVERY_FEE,
    deliveryFee: DELIVERY_FEE,
    listingId: first.listingId,
    vendorId: first.vendorId,
    branchId: first.branchId,
    kind: pricedLines.every((l) => l.kind === 'ACCESSORY') ? 'ACCESSORY' : 'GAS',
    lines: pricedLines
  };
}
