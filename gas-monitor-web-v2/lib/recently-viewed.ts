'use client';

/**
 * Listings this browser opened recently, newest first, kept in localStorage (never sent
 * anywhere). A snapshot (title, image, price) is stored so the strip renders without a
 * fetch; the product page always shows the live listing.
 */

export interface ViewedItem {
  id: string;
  title: string;
  vendor: string;
  image?: string;
  /** "₦1,100 / kg" or "₦8,500": what the card showed. */
  priceLabel?: string;
  viewedAt: string;
}

const KEY = '4fg_recently_viewed';
const MAX = 12;

export function loadRecentlyViewed(): ViewedItem[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as ViewedItem[]).filter((x) => x && typeof x.id === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export function recordView(item: Omit<ViewedItem, 'viewedAt'>): void {
  try {
    const next = [{ ...item, viewedAt: new Date().toISOString() }, ...loadRecentlyViewed().filter((x) => x.id !== item.id)].slice(0, MAX);
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not remembering is harmless.
  }
}

export function clearRecentlyViewed(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
