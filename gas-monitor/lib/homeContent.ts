/**
 * Content and helpers for the home screen (app/(tabs)/index.tsx). The website mirrors this in
 * gas-monitor-web-v2/lib/home-content.ts: keep the two in step.
 */
import * as SecureStore from 'expo-secure-store';
import type { MarketplaceListing, MonitorDayPoint } from './api';

// ── Greeting ──────────────────────────────────────────────────────────────────
export function greetingFor(d: Date = new Date()): string {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function dateLabel(d: Date = new Date()): string {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export const firstNameOf = (name?: string | null): string => name?.trim().split(/\s+/)[0] ?? '';

// ── Weekly usage ──────────────────────────────────────────────────────────────
export interface DayBar {
  key: string;
  label: string;
  /** Gas used that day in kg; null when the monitor sent no readings that day. */
  kg: number | null;
  today: boolean;
}

const LAGOS_OFFSET_MS = 3_600_000; // Lagos is UTC+1 all year
const lagosDateKey = (ms: number) => new Date(ms + LAGOS_OFFSET_MS).toISOString().slice(0, 10);

/** The last seven Lagos days, oldest first, with usage filled in where the monitor reported. */
export function weekBars(points: MonitorDayPoint[], now: number = Date.now()): DayBar[] {
  const byDay = new Map<string, MonitorDayPoint>();
  for (const p of points) byDay.set(lagosDateKey(Date.parse(p.day)), p);
  const bars: DayBar[] = [];
  for (let i = 6; i >= 0; i--) {
    const key = lagosDateKey(now - i * 86_400_000);
    const p = byDay.get(key);
    bars.push({
      key,
      label: ['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(`${key}T12:00:00Z`).getUTCDay()],
      kg: p && p.readings > 0 ? p.consumedKg : null,
      today: i === 0,
    });
  }
  return bars;
}

/**
 * Days of gas left at the recent rate of use. Today is left out when earlier days exist, since a
 * part-day would make the rate look low. Null until there is any use to go on.
 */
export function daysLeft(kgLeft: number, bars: DayBar[]): number | null {
  const withData = bars.filter((b): b is DayBar & { kg: number } => b.kg != null);
  const past = withData.filter((b) => !b.today);
  const basis = past.length > 0 ? past : withData;
  if (basis.length === 0) return null;
  const avg = basis.reduce((sum, b) => sum + b.kg, 0) / basis.length;
  if (!(avg > 0.05)) return null;
  return Math.max(0, Math.round(kgLeft / avg));
}

// ── Circular cards ────────────────────────────────────────────────────────────
export type StoryId = 'deals' | 'safety' | 'tips' | 'rewards' | 'new';

export const SAFETY_TIPS: { title: string; body: string }[] = [
  { title: 'Smell gas?', body: 'Do not switch anything on or off and keep flames away. Open windows, close the cylinder valve if it is safe to reach, leave the room and call your supplier or the emergency services.' },
  { title: 'Check for leaks with soapy water', body: 'Brush soapy water on the hose and connections. Bubbles mean a leak. Never use a flame to look for one.' },
  { title: 'Look at the hose and regulator', body: 'Check them often for cracks, stiffness or wear, and replace them when they look worn.' },
  { title: 'Keep the cylinder upright and ventilated', body: 'Stand it on a flat surface, away from heat and direct sun, with air moving around it.' },
  { title: 'Close the valve when you are done', body: 'Turn the cylinder valve off after cooking, at night and before you leave the house.' },
  { title: 'Store spare cylinders outside living areas', body: 'Never keep them in bedrooms, basements or closed cupboards.' },
];

export const SAVING_TIPS: { title: string; body: string }[] = [
  { title: 'Cover your pots', body: 'A lid keeps the heat in, so food cooks faster and uses less gas.' },
  { title: 'Match the pot to the burner', body: 'A flame wider than the pot heats the air, not your food.' },
  { title: 'Turn it down once it boils', body: 'A gentle simmer cooks as well as a hard boil and uses much less gas.' },
  { title: 'Soak beans and thaw food first', body: 'Less time on the flame means less gas used.' },
  { title: 'Keep the burners clean', body: 'A clean burner gives a steady blue flame that heats efficiently.' },
];

const RECENT_MS = 30 * 86_400_000;

export type ListingGasType = MarketplaceListing['gasType'];

export const GAS_TYPE_NAME: Record<ListingGasType, string> = {
  COOKING: 'Cooking gas',
  MEDICAL: 'Medical oxygen',
  INDUSTRIAL: 'Industrial gas',
  BULK: 'Bulk LPG',
  OTHER: 'Other gas',
};

export interface BestPrice {
  gasType: ListingGasType;
  pricePerKg: number;
  /** The vendor's name when exactly one vendor has the lowest price; null on a tie (never pick one). */
  vendorName: string | null;
}

/** The fields the Best Price rule reads, so it stays independent of the marketplace list UI. */
interface PriceCandidate {
  kind?: 'GAS' | 'ACCESSORY';
  gasType: ListingGasType;
  pricePerKg: number;
  inStock: boolean;
  availability?: { openNow: boolean };
  vendor: { id: string; businessName: string };
}

/** Gas only (never accessories), in stock, priced, and orderable now (not paused or closed). */
function isBestPriceCandidate(l: PriceCandidate): boolean {
  if (l.kind === 'ACCESSORY') return false;
  if (!l.inStock || !(l.pricePerKg > 0)) return false;
  if (l.availability && l.availability.openNow === false) return false;
  return true;
}

/**
 * The lowest active price per kg for each gas type, cheapest first. A price per kg covers every
 * cylinder size (a size is priced at price per kg x weight). When one vendor alone has the lowest
 * price its name is returned; when two or more vendors share it, no name, and no vendor is chosen.
 */
export function bestPricesOf(listings: PriceCandidate[]): BestPrice[] {
  const best = new Map<ListingGasType, { price: number; vendors: Map<string, string> }>();
  for (const l of listings) {
    if (!isBestPriceCandidate(l)) continue;
    const cur = best.get(l.gasType);
    if (!cur || l.pricePerKg < cur.price) best.set(l.gasType, { price: l.pricePerKg, vendors: new Map([[l.vendor.id, l.vendor.businessName]]) });
    else if (l.pricePerKg === cur.price) cur.vendors.set(l.vendor.id, l.vendor.businessName);
  }
  return [...best]
    .map(([gasType, b]) => ({ gasType, pricePerKg: b.price, vendorName: b.vendors.size === 1 ? [...b.vendors.values()][0] : null }))
    .sort((a, b) => a.pricePerKg - b.pricePerKg);
}

/** The home tile's figure: best price for cooking gas, or null when there is no valid gas listing. */
export function bestCookingPrice(listings: PriceCandidate[] | null | undefined): BestPrice | null {
  return bestPricesOf(listings ?? []).find((b) => b.gasType === 'COOKING') ?? null;
}

/** Listings added in the last 30 days, newest first. */
export function newestOf(listings: MarketplaceListing[], now: number = Date.now()): MarketplaceListing[] {
  return listings
    .filter((l) => l.inStock && l.createdAt && now - Date.parse(l.createdAt) <= RECENT_MS)
    .sort((a, b) => Date.parse(b.createdAt as string) - Date.parse(a.createdAt as string))
    .slice(0, 3);
}

/** Changes when a card has something new to show, which is what puts its ring back. */
export function storySignature(id: StoryId, listings: MarketplaceListing[] | null): string {
  if (id === 'deals') return bestPricesOf(listings ?? []).map((b) => `${b.gasType}:${b.pricePerKg}:${b.vendorName ?? ''}`).join(',');
  if (id === 'new') return newestOf(listings ?? []).map((l) => l.id).join(',');
  return 'v1';
}

// ── Which cards have been opened ──────────────────────────────────────────────
const SEEN_KEY = '4fg_home_seen';

export async function loadSeen(): Promise<Record<string, string>> {
  try {
    const raw = await SecureStore.getItemAsync(SEEN_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export async function saveSeen(seen: Record<string, string>): Promise<void> {
  try {
    await SecureStore.setItemAsync(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Not remembering is harmless: the rings just show again next time.
  }
}
