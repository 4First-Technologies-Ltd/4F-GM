import { track } from './analytics';
import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';
import { isSwapSize, orderSize } from './swap';

/**
 * The shopping cart, kept on this phone. One supplier branch per cart: one pickup, one rider,
 * one delivery fee, one payment (backend lib/pricing.ts priceCart). Adding from another supplier
 * asks to start a new cart. Mirrors the website's lib/cart.ts; checkout is priced by the server.
 */

export interface CartLine {
  listingId: string;
  title: string;
  /** Cylinder size, or "Each" for an accessory. */
  size: string;
  quantity: number;
  unitPrice: number;
  kind: 'GAS' | 'ACCESSORY';
  image: string | null;
  maxQty: number;
}

export interface Cart {
  supplierKey: string;
  supplierName: string;
  lines: CartLine[];
}

const KEY = '4fg_cart';
/** Mirrors MAX_CART_LINES / MAX_ORDER_QUANTITY in the backend. */
export const MAX_CART_LINES = 20;
export const MAX_LINE_QTY = 20;

let cart: Cart | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

async function persist() {
  try {
    if (cart) await SecureStore.setItemAsync(KEY, JSON.stringify(cart));
    else await SecureStore.deleteItemAsync(KEY);
  } catch {
    // Not saving the cart only means it is gone after the app restarts.
  }
}

/** Loads the saved cart once (called by useCart). */
async function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    const parsed = raw ? (JSON.parse(raw) as Cart) : null;
    if (parsed && Array.isArray(parsed.lines) && parsed.lines.length && !cart) {
      cart = parsed;
      emit();
    }
  } catch {
    // start empty
  }
}

function set(next: Cart | null) {
  cart = next && next.lines.length ? next : null;
  emit();
  void persist();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  void load();
  return () => {
    listeners.delete(cb);
  };
}

/** The cart right now, outside React. */
export const getCart = (): Cart | null => cart;

export function useCart(): Cart | null {
  return useSyncExternalStore(subscribe, () => cart, () => cart);
}

/** Whether any line is a cylinder swap (the customer must hand back an empty). */
export const cartHasSwap = (c: Cart | null) => !!c?.lines.some((l) => isSwapSize(l.size));

export const cartCount = (c: Cart | null) => (c ? c.lines.reduce((t, l) => t + l.quantity, 0) : 0);
export const cartSubtotal = (c: Cart | null) => (c ? c.lines.reduce((t, l) => t + l.unitPrice * l.quantity, 0) : 0);

export type AddResult = { ok: true } | { ok: false; reason: 'OTHER_SUPPLIER'; supplierName: string } | { ok: false; reason: 'FULL' };

export function addToCart(
  item: { supplierKey: string; supplierName: string; listingId: string; title: string; size: string; unitPrice: number; kind: 'GAS' | 'ACCESSORY'; image: string | null; stockQty: number | null },
  quantity: number,
  opts: { replace?: boolean } = {},
): AddResult {
  let current = cart;
  if (current && current.supplierKey !== item.supplierKey) {
    if (!opts.replace) return { ok: false, reason: 'OTHER_SUPPLIER', supplierName: current.supplierName };
    current = null;
  }
  const maxQty = item.stockQty != null ? Math.max(1, Math.min(MAX_LINE_QTY, item.stockQty)) : MAX_LINE_QTY;
  const lines = [...(current?.lines ?? [])];
  const i = lines.findIndex((l) => l.listingId === item.listingId && l.size === item.size);
  if (i >= 0) {
    lines[i] = { ...lines[i], quantity: Math.min(maxQty, lines[i].quantity + quantity), unitPrice: item.unitPrice, maxQty };
  } else {
    if (lines.length >= MAX_CART_LINES) return { ok: false, reason: 'FULL' };
    lines.push({
      listingId: item.listingId,
      title: item.title,
      size: item.size,
      quantity: Math.min(maxQty, quantity),
      unitPrice: item.unitPrice,
      kind: item.kind,
      image: item.image,
      maxQty,
    });
  }
  set({ supplierKey: item.supplierKey, supplierName: item.supplierName, lines });
  track(item.kind === 'ACCESSORY' ? 'accessory_added_to_cart' : 'gas_added_to_cart', { listingId: item.listingId, size: item.size, quantity });
  return { ok: true };
}

export function setLineQuantity(listingId: string, size: string, quantity: number) {
  if (!cart) return;
  const line = cart.lines.find((l) => l.listingId === listingId && l.size === size);
  if (line && quantity <= 0) track(line.kind === 'ACCESSORY' ? 'accessory_removed_from_cart' : 'gas_removed_from_cart', { listingId, size, quantity: line.quantity });
  set({
    ...cart,
    lines: cart.lines
      .map((l) => (l.listingId === listingId && l.size === size ? { ...l, quantity: Math.max(0, Math.min(l.maxQty, quantity)) } : l))
      .filter((l) => l.quantity > 0),
  });
}

export const removeLine = (listingId: string, size: string) => setLineQuantity(listingId, size, 0);

export function clearCart() {
  set(null);
}

/** What checkout sends: the server prices every line again. */
export function cartItems(c: Cart) {
  return c.lines.map((l) => ({ listingId: l.listingId, ...orderSize(l.size), quantity: l.quantity }));
}
