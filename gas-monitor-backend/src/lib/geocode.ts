/**
 * Turns a typed Nigerian address into coordinates, so delivery can be priced by
 * distance (lib/deliveryPricing.ts) even when the customer did not share their
 * location (old app builds, addresses typed on the website).
 *
 * Google Geocoding API with `GEOCODING_API_KEY` (falls back to GOOGLE_PLACES_API_KEY:
 * the same Google project works if the Geocoding API is enabled on it). Without a key
 * nothing is looked up and delivery is charged the fallback fare.
 *
 * Results are cached in memory (addresses repeat: the quote, then checkout). The
 * address text is sent to Google and nowhere else; it is never logged.
 */

export type LatLng = { lat: number; lng: number };

const CACHE_MAX = 500;
const CACHE_MS = 24 * 60 * 60_000;
const cache = new Map<string, { at: number; value: LatLng | null }>();

const apiKey = () => process.env.GEOCODING_API_KEY || process.env.GOOGLE_PLACES_API_KEY || '';

export const geocodingConfigured = () => !!apiKey() && process.env.GEOCODING_ENABLED !== 'false';

/** Inside Nigeria's bounding box (with a little margin). */
export function inNigeria(p: LatLng): boolean {
  return p.lat >= 3.5 && p.lat <= 14.5 && p.lng >= 2.4 && p.lng <= 15;
}

export function validLatLng(lat: unknown, lng: unknown): LatLng | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const p = { lat, lng };
  return inNigeria(p) ? p : null;
}

export async function geocodeAddress(text: string): Promise<LatLng | null> {
  const address = text.trim().replace(/\s+/g, ' ');
  if (address.length < 5 || !geocodingConfigured()) return null;
  const key = address.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  let value: LatLng | null = null;
  try {
    const url =
      'https://maps.googleapis.com/maps/api/geocode/json?' +
      new URLSearchParams({ address, components: 'country:NG', region: 'ng', key: apiKey() }).toString();
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null; // not cached: try again next time
    const body = (await res.json()) as {
      status?: string;
      results?: { geometry?: { location?: { lat: number; lng: number } }; partial_match?: boolean }[];
    };
    if (body.status !== 'OK' && body.status !== 'ZERO_RESULTS') {
      console.warn('[geocode] lookup failed', { status: body.status });
      return null;
    }
    const loc = body.results?.[0]?.geometry?.location;
    value = loc ? validLatLng(loc.lat, loc.lng) : null;
  } catch {
    return null;
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), value });
  return value;
}
