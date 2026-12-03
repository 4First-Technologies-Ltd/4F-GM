import { haversineKm } from './dispatch';

/**
 * Orders marketplace listings for the person looking at them (web and mobile both
 * call GET /api/marketplace/listings with these query params):
 *
 *  - `lat`/`lng` (their location, when they allowed it): nearest first, by the
 *    branch the listing is sold from, else the vendor's business location. Each
 *    listing gets `distanceKm`. Listings without coordinates go last, newest first.
 *  - `state` (picked by hand when location is off): that state's listings first.
 *  - neither: unchanged (newest first).
 *
 * The position is used for this one response only and is never stored or logged.
 */

export interface Viewer {
  lat?: number;
  lng?: number;
  state?: string;
}

type Place = { lat: number | null; lng: number | null; state?: string | null } | null | undefined;
export interface Locatable {
  branch?: Place;
  vendor: NonNullable<Place>;
}

const num = (v: unknown): number | undefined => {
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** Reads `?lat=&lng=&state=` and drops anything out of range. */
export function parseViewer(query: Record<string, unknown>): Viewer {
  const lat = num(query.lat);
  const lng = num(query.lng);
  const state = typeof query.state === 'string' ? query.state.trim().slice(0, 60) : '';
  const coordsOk = lat !== undefined && lng !== undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
  return { ...(coordsOk ? { lat, lng } : {}), ...(state ? { state } : {}) };
}

const where = (l: Locatable) => {
  const b = l.branch;
  if (b && b.lat != null && b.lng != null) return { lat: b.lat, lng: b.lng };
  if (l.vendor.lat != null && l.vendor.lng != null) return { lat: l.vendor.lat, lng: l.vendor.lng };
  return null;
};

const stateOf = (l: Locatable) => (l.branch?.state ?? l.vendor.state ?? '').trim().toLowerCase();

/** Lagos and "Lagos State" are the same place. */
const sameState = (a: string, b: string) => {
  const norm = (s: string) => s.toLowerCase().replace(/\s+state$/, '').replace(/^fct\b.*|^federal capital territory$/, 'abuja').trim();
  return a !== '' && norm(a) === norm(b);
};

export function orderByProximity<T extends Locatable>(listings: T[], viewer: Viewer): Array<T & { distanceKm: number | null }> {
  if (viewer.lat !== undefined && viewer.lng !== undefined) {
    const here = { lat: viewer.lat, lng: viewer.lng };
    const withDistance = listings.map((l, i) => {
      const p = where(l);
      return { l, i, d: p ? haversineKm(here, p) : null };
    });
    // Stable: equal distances (and unknowns) keep the incoming newest-first order.
    withDistance.sort((a, b) => {
      if (a.d === null && b.d === null) return a.i - b.i;
      if (a.d === null) return 1;
      if (b.d === null) return -1;
      return a.d - b.d || a.i - b.i;
    });
    return withDistance.map(({ l, d }) => ({ ...l, distanceKm: d === null ? null : Math.round(d * 10) / 10 }));
  }

  const out = listings.map((l) => ({ ...l, distanceKm: null }));
  if (!viewer.state) return out;
  const st = viewer.state;
  return [...out.filter((l) => sameState(stateOf(l), st)), ...out.filter((l) => !sameState(stateOf(l), st))];
}
