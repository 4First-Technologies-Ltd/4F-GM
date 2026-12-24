'use client';

import { track } from './analytics';
import { useSyncExternalStore } from 'react';
import type { Listing } from './catalog';
import { isSwapSize, orderSize } from './swap';

/**
 * The shopping cart, kept in this browser (localStorage). One supplier branch per cart: one
 * pickup, one rider, one delivery fee, one payment (backend lib/pricing.ts priceCart). Adding
 * something from another supplier asks to start a new cart. Prices here are what the customer
 * saw; checkout is always priced by the server.
 */

export interface CartLine {
  listingId: string;
  title: string;
  /** Cylinder size, or "Each" for an accessory. */
  size: string;
  quantity: number;
  /** What one unit cost when added (display only). */
  unitPrice: number;
  kind: 'GAS' | 'ACCESSORY';
  image?: string;
  /** Accessories with counted stock: the most that can be ordered. */
  maxQty?: number;
}

export interface Cart {
  /** The supplier branch (or the vendor, for listings from before branches). */
  supplierKey: string;
  supplierName: string;
  lines: CartLine[];
  updatedAt: string;
}

const KEY = '4fg_cart';
/** Mirrors MAX_CART_LINES / MAX_ORDER_QUANTITY in the backend. */
export const MAX_CART_LINES = 20;
export const MAX_LINE_QTY = 20;

let cache: Cart | null | undefined;
const listeners = new Set<() => void>();

function read(): Cart | null {
  if (cache !== undefined) return cache;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Cart) : null;
    cache = parsed && Array.isArray(parsed.lines) && parsed.lines.length ? parsed : null;
  } catch {
    cache = null;
  }
  return cache;
}

function write(cart: Cart | null) {
  cache = cart && cart.lines.length ? { ...cart, updatedAt: new Date().toISOString() } : null;
  try {
    if (cache) window.localStorage.setItem(KEY, JSON.stringify(cache));
    else window.localStorage.removeItem(KEY);
  } catch {
    // A private window may refuse storage: the cart then lasts this visit only.
  }
  listeners.forEach((l) => l());
}

// Another tab changed the cart.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    cache = undefined;
    listeners.forEach((l) => l());
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The cart, live. Null on the server and when empty. */
export function useCart(): Cart | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

export const supplierKeyOf = (l: Listing) => l.branchId ?? l.vendorId ?? l.vendor;

/** Whether any line is a cylinder swap (the customer must hand back an empty). */
export const cartHasSwap = (cart: Cart | null) => !!cart?.lines.some((l) => isSwapSize(l.size));

export function cartCount(cart: Cart | null): number {
  return cart ? cart.lines.reduce((t, l) => t + l.quantity, 0) : 0;
}

export function cartSubtotal(cart: Cart | null): number {
  return cart ? cart.lines.reduce((t, l) => t + l.unitPrice * l.quantity, 0) : 0;
}

export type AddResult = { ok: true } | { ok: false; reason: 'OTHER_SUPPLIER'; supplierName: string } | { ok: false; reason: 'FULL' };

/**
 * Adds a line (or more of the same listing and size). `replace` empties a cart from another
 * supplier first; without it that case is reported so the page can ask.
 */
export function addToCart(listing: Listing, size: string, quantity: number, unitPrice: number, opts: { replace?: boolean } = {}): AddResult {
  const key = supplierKeyOf(listing);
  let cart = read();
  if (cart && cart.supplierKey !== key) {
    if (!opts.replace) return { ok: false, reason: 'OTHER_SUPPLIER', supplierName: cart.supplierName };
    cart = null;
  }
  const lines = [...(cart?.lines ?? [])];
  const maxQty = listing.kind === 'ACCESSORY' && listing.stockQty != null ? Math.min(MAX_LINE_QTY, listing.stockQty) : MAX_LINE_QTY;
  const i = lines.findIndex((l) => l.listingId === listing.id && l.size === size);
  if (i >= 0) {
    lines[i] = { ...lines[i], quantity: Math.min(maxQty, lines[i].quantity + quantity), unitPrice, maxQty };
  } else {
    if (lines.length >= MAX_CART_LINES) return { ok: false, reason: 'FULL' };
    lines.push({
      listingId: listing.id,
      title: listing.title,
      size,
      quantity: Math.min(maxQty, quantity),
      unitPrice,
      kind: listing.kind === 'ACCESSORY' ? 'ACCESSORY' : 'GAS',
      image: listing.image,
      maxQty
    });
  }
  write({ supplierKey: key, supplierName: listing.vendor, lines, updatedAt: '' });
  track(listing.kind === 'ACCESSORY' ? 'accessory_added_to_cart' : 'gas_added_to_cart', { listingId: listing.id, size, quantity });
  return { ok: true };
}

export function setLineQuantity(listingId: string, size: string, quantity: number) {
  const cart = read();
  if (!cart) return;
  const line = cart.lines.find((l) => l.listingId === listingId && l.size === size);
  if (line && quantity <= 0) track(line.kind === 'ACCESSORY' ? 'accessory_removed_from_cart' : 'gas_removed_from_cart', { listingId, size, quantity: line.quantity });
  const lines = cart.lines
    .map((l) => (l.listingId === listingId && l.size === size ? { ...l, quantity: Math.max(0, Math.min(l.maxQty ?? MAX_LINE_QTY, quantity)) } : l))
    .filter((l) => l.quantity > 0);
  write({ ...cart, lines });
}

export function removeLine(listingId: string, size: string) {
  setLineQuantity(listingId, size, 0);
}

export function clearCart() {
  write(null);
}

/** What checkout sends: the server prices every line again. */
export function cartItems(cart: Cart) {
  return cart.lines.map((l) => ({ listingId: l.listingId, ...orderSize(l.size), quantity: l.quantity }));
}
