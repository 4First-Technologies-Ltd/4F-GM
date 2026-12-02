'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Where the visitor is, for showing the nearest suppliers first (mirror of the
 * app's `gas-monitor/lib/location.tsx`). The browser asks for permission only when
 * the visitor presses "Use my location" (or already allowed it on an earlier visit).
 * A state picked by hand is used instead when location is off.
 *
 * Coordinates go only into the marketplace request and are never stored; this
 * browser keeps just the choice ("use location" or a state name).
 */

const KEY = '4fg_location_choice';

export type LocationChoice = { kind: 'geo' } | { kind: 'state'; state: string } | { kind: 'dismissed' };
export type GeoStatus = 'idle' | 'locating' | 'granted' | 'denied' | 'unavailable';

export interface Near {
  lat?: number;
  lng?: number;
  state?: string;
}

function readChoice(): LocationChoice | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as LocationChoice) : null;
  } catch {
    return null;
  }
}

function writeChoice(c: LocationChoice | null) {
  try {
    if (c) window.localStorage.setItem(KEY, JSON.stringify(c));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Private windows may refuse storage; the choice then lasts for this visit.
  }
}

export function useVisitorLocation() {
  const [choice, setChoice] = useState<LocationChoice | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<GeoStatus>('idle');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);

  const locate = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('unavailable');
      return;
    }
    setStatus('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setStatus('granted');
      },
      (err) => setStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: false, maximumAge: 30 * 60 * 1000, timeout: 15000 }
    );
  }, []);

  useEffect(() => {
    const c = readChoice();
    setChoice(c);
    setLoaded(true);
    // Allowed on an earlier visit: locate without asking again.
    if (c?.kind === 'geo') locate();
  }, [locate]);

  const followMyLocation = useCallback(() => {
    const c: LocationChoice = { kind: 'geo' };
    setChoice(c);
    writeChoice(c);
    locate();
  }, [locate]);

  const chooseState = useCallback((state: string) => {
    const c: LocationChoice = { kind: 'state', state };
    setChoice(c);
    writeChoice(c);
    setCoords(null);
  }, []);

  const dismiss = useCallback(() => {
    const c: LocationChoice = { kind: 'dismissed' };
    setChoice(c);
    writeChoice(c);
  }, []);

  const near: Near | null =
    choice?.kind === 'state' ? { state: choice.state } : coords ? { lat: coords.lat, lng: coords.lng } : null;

  return {
    loaded,
    choice,
    status,
    near,
    /** Nothing chosen yet on this browser: show the "near you" prompt. */
    shouldAsk: loaded && choice === null,
    followMyLocation,
    chooseState,
    dismiss
  };
}
