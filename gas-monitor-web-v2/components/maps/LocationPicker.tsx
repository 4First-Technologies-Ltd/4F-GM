'use client';

import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import { AlertTriangle, Crosshair, MapPin, Search } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { geoApi, type LatLng } from '@/lib/api';

/**
 * Where a business or branch is, set on a map. Delivery fares, "nearest suppliers" and
 * rider distances all start from this point (a branch without one falls back to the
 * business's point, then to the flat fallback fare).
 *
 * The pin stays in the middle and the map moves under it (easier on a phone than
 * dragging a small marker, and no marker images to bundle). Three ways to get close:
 * search the address typed above (our backend geocoder, Nigeria only; hidden when the
 * server has no key), "Use my location" (the browser asks), or pan and zoom by hand.
 *
 * Map tiles come from OpenStreetMap, no key, like the listing map (LocationMap.tsx).
 * Leaflet is loaded only when the map is opened.
 */

const NIGERIA_CENTRE: LatLng = { lat: 9.082, lng: 8.6753 };
const STREET_ZOOM = 17;

/** Same box the server uses for "in Nigeria" (lib/geocode.ts). */
export const inNigeria = (p: LatLng) => p.lat >= 3.5 && p.lat <= 14.5 && p.lng >= 2.4 && p.lng <= 15;

const round = (n: number) => Math.round(n * 1e6) / 1e6;
const same = (a: LatLng | null, b: LatLng | null) => !!a && !!b && round(a.lat) === round(b.lat) && round(a.lng) === round(b.lng);

export function LocationPicker({
  value,
  onChange,
  address,
  city,
  state,
  disabled,
  label = 'Location on the map'
}: {
  value: LatLng | null;
  onChange: (next: LatLng) => void;
  /** The address typed in the form, used by "Find this address". */
  address?: string;
  city?: string;
  state?: string;
  disabled?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(!!value);
  const [searchAvailable, setSearchAvailable] = useState(false);
  const [busy, setBusy] = useState<'search' | 'gps' | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  // The latest value/onChange, read inside Leaflet's event handlers.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  useEffect(() => {
    geoApi
      .config()
      .then((c) => setSearchAvailable(c.available))
      .catch(() => setSearchAvailable(false));
  }, []);

  // Create the map when it is opened; tear it down when the form goes away.
  useEffect(() => {
    if (!open || !box.current || map.current) return;
    let cancelled = false;
    void import('leaflet').then((L) => {
      if (cancelled || !box.current || map.current) return;
      const start = latest.current.value;
      const m = L.map(box.current, {
        center: start ?? NIGERIA_CENTRE,
        zoom: start ? STREET_ZOOM : 6,
        scrollWheelZoom: false // the page should scroll past the map, not zoom it
      });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(m);
      m.on('moveend', () => {
        // The first view of a never-set location is the whole country: not a choice yet.
        if (!latest.current.value && m.getZoom() < 12) return;
        const c = m.getCenter();
        const next = { lat: round(c.lat), lng: round(c.lng) };
        if (!same(next, latest.current.value)) latest.current.onChange(next);
      });
      map.current = m;
      // The box may have just appeared (an opened form): measure it once it is laid out.
      requestAnimationFrame(() => m.invalidateSize());
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(
    () => () => {
      map.current?.remove();
      map.current = null;
    },
    []
  );

  /** Move the map (and so the pin) to a point found by search or GPS. */
  function goTo(p: LatLng) {
    onChange({ lat: round(p.lat), lng: round(p.lng) });
    setOpen(true);
    // The map may still be loading; it starts at the value once it exists.
    map.current?.setView(p, STREET_ZOOM);
  }

  async function findAddress() {
    const q = (address ?? '').trim();
    if (q.length < 5) {
      setNote('Type the street address above first, then find it on the map.');
      return;
    }
    setBusy('search');
    setNote(null);
    try {
      const res = await geoApi.search(q, { city: city || undefined, state: state || undefined });
      if (!res.available) {
        setSearchAvailable(false);
        setNote('Address search is not available right now. Use your location or move the map.');
      } else if (!res.point) {
        setNote('We could not find that address. Move the map so the pin sits on your shop.');
        setOpen(true);
      } else {
        goTo(res.point);
        setNote('Check the pin and drag the map if it is not exactly on your shop.');
      }
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not search for the address.');
    } finally {
      setBusy(null);
    }
  }

  function useMyLocation() {
    if (!('geolocation' in navigator)) {
      setNote('This browser cannot share its location. Move the map instead.');
      return;
    }
    setBusy('gps');
    setNote(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBusy(null);
        goTo({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setNote('This is where your device is now. Only use it if you are at the shop.');
      },
      () => {
        setBusy(null);
        setNote('Could not get your location. Allow location access, or move the map instead.');
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }

  const outside = value && !inNigeria(value);

  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="block text-sm font-medium text-foreground">
        {label} <span className="font-normal text-muted-foreground">(recommended)</span>
      </legend>
      <p className="text-xs text-muted-foreground">
        Delivery fares and &ldquo;nearest suppliers&rdquo; are worked out from this pin. Without it they are guesses, and customers may pay a flat delivery fare.
      </p>

      <div className="flex flex-wrap gap-2">
        {searchAvailable && (
          <Button type="button" size="sm" variant="outline" onClick={findAddress} disabled={busy !== null}>
            <Search size={14} /> {busy === 'search' ? 'Finding…' : 'Find this address'}
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={useMyLocation} disabled={busy !== null}>
          <Crosshair size={14} /> {busy === 'gps' ? 'Getting location…' : 'Use my location'}
        </Button>
        {!open && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
            <MapPin size={14} /> Place it on the map
          </Button>
        )}
      </div>

      {open && (
        <div className="overflow-hidden rounded-xl border border-border/70">
          <div className="relative">
            <div
              ref={box}
              className="h-72 w-full"
              role="application"
              aria-label="Map. Drag or use the arrow keys to move the pin onto the shop; plus and minus zoom."
            />
            {/* The pin: fixed in the middle, its tip on the chosen point. */}
            <div className="pointer-events-none absolute left-1/2 top-1/2 z-[500] -translate-x-1/2 -translate-y-full text-primary drop-shadow">
              <MapPin size={36} fill="currentColor" stroke="white" strokeWidth={1.5} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-card/60 p-3 text-xs text-muted-foreground">
            <span>
              {value ? (
                <>
                  Pin at <span className="font-mono text-foreground">{value.lat.toFixed(5)}, {value.lng.toFixed(5)}</span>
                </>
              ) : (
                'Zoom in and drag the map until the pin sits on the shop.'
              )}
            </span>
            {value && (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${value.lat},${value.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary hover:underline"
              >
                Check in Google Maps
              </a>
            )}
          </div>
        </div>
      )}

      {outside && (
        <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          This pin is outside Nigeria. Customers will not see you as nearby until it is on your shop.
        </p>
      )}
      {note && !outside && <p className="text-xs text-muted-foreground" role="status">{note}</p>}
    </fieldset>
  );
}
