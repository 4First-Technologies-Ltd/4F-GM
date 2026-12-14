'use client';

import { useEffect, useState } from 'react';
import { Crosshair, Loader2, MapPin, X } from 'lucide-react';
import { deliveryApi, type DeliveryQuote } from '@/lib/api';

export type Point = { lat: number; lng: number };

/**
 * Delivery is priced by distance (backend lib/deliveryPricing.ts). The customer can share
 * where they are with one tap; otherwise the server looks the typed address up. The
 * position is sent with the quote and the order only, never kept in the browser.
 */
export function UseMyLocation({ point, onChange }: { point: Point | null; onChange: (p: Point | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function locate() {
    if (!('geolocation' in navigator)) {
      setError('This browser cannot share your location. Type the address instead.');
      return;
    }
    setBusy(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBusy(false);
        onChange({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        setBusy(false);
        setError('Could not get your location. Type the address and we will find it.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  if (point) {
    return (
      <p className="mt-2 flex items-center gap-2 text-xs text-primary">
        <MapPin className="h-3.5 w-3.5" aria-hidden />
        Delivering to your current location
        <button type="button" className="inline-flex items-center gap-1 text-muted-foreground underline" onClick={() => onChange(null)}>
          <X className="h-3 w-3" aria-hidden /> Use the address instead
        </button>
      </p>
    );
  }
  return (
    <div className="mt-2">
      <button type="button" onClick={locate} disabled={busy} className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline disabled:opacity-60">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Crosshair className="h-3.5 w-3.5" aria-hidden />}
        I&apos;m at the delivery address: use my location
      </button>
      {error && <p className="mt-1 text-xs text-muted-foreground">{error}</p>}
    </div>
  );
}

/** The fare range for delivering this listing to the address / point. Null until known (or for platform products). */
export function useDeliveryFare(listingId: string | null, address: string, point: Point | null) {
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const addr = address.trim();

  useEffect(() => {
    if (!listingId) {
      setQuote(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = window.setTimeout(() => {
      deliveryApi
        .quote({ listingId, ...(point ?? {}), ...(addr.length >= 5 ? { address: addr } : {}) })
        .then((q) => {
          if (cancelled) return;
          setQuote(q);
          setError(null);
        })
        .catch((e) => {
          if (cancelled) return;
          setQuote(null);
          setError(e instanceof Error ? e.message : 'Could not price the delivery.');
        })
        .finally(() => !cancelled && setLoading(false));
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [listingId, addr, point]);

  return { quote, error, loading };
}

/** "4.2 km" / "distance unknown" next to the delivery fee. */
export function fareNote(q: DeliveryQuote | null | undefined): string | null {
  if (!q) return null;
  return q.distanceKm != null ? `${q.distanceKm} km` : 'standard fare (address not located)';
}
