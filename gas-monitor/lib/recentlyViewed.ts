import * as SecureStore from 'expo-secure-store';

/**
 * Listings this phone opened recently, newest first, kept on the phone (never sent anywhere).
 * Mirrors the website's lib/recently-viewed.ts.
 */
export interface ViewedItem {
  id: string;
  title: string;
  vendor: string;
  image: string | null;
  priceLabel: string;
}

const KEY = '4fg_recently_viewed';
const MAX = 12;

export async function loadRecentlyViewed(): Promise<ViewedItem[]> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as ViewedItem[]).filter((x) => x && typeof x.id === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export async function recordView(item: ViewedItem): Promise<void> {
  try {
    const next = [item, ...(await loadRecentlyViewed()).filter((x) => x.id !== item.id)].slice(0, MAX);
    await SecureStore.setItemAsync(KEY, JSON.stringify(next));
  } catch {
    // Not remembering is harmless.
  }
}

export async function clearRecentlyViewed(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // ignore
  }
}
