import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import { normalizeState } from '@/constants/nigeria-states';

/**
 * Where the person is, for showing the nearest gas suppliers first (GoBuyMe's
 * StateContext, adapted). Mounted once in the root layout.
 *
 *  - On first open, `components/location-prompt.tsx` explains why and asks.
 *  - Granted: the phone's position (a last-known fix first, so it is instant) is sent
 *    with marketplace requests; the server sorts nearest first.
 *  - Denied or unavailable: the person picks a state, and that state's suppliers come first.
 *  - A state picked by hand wins over the location until they tap "Use my location".
 *
 * The position stays on the phone and in the request that needs it: it is never
 * stored, here or on the server. Only the chosen state and "asked already" are kept.
 */

const MANUAL_KEY = '4fg_manual_state';
const PROMPTED_KEY = '4fg_location_prompted';

export type LocationStatus = 'checking' | 'undetermined' | 'locating' | 'granted' | 'denied' | 'unavailable';

export interface Near {
  lat?: number;
  lng?: number;
  state?: string | null;
}

interface LocationValue {
  status: LocationStatus;
  coords: { lat: number; lng: number } | null;
  /** "Ikeja" or similar, from the phone's own reverse geocoding. */
  area: string | null;
  /** State from the location, or null. */
  detectedState: string | null;
  /** State picked by hand, or null when following the location. */
  manualState: string | null;
  /** What to send to the marketplace feed. Null until there is anything to go on. */
  near: Near | null;
  /** True once the first-open prompt was answered (allow or pick a state). */
  prompted: boolean;
  ready: boolean;
  askForLocation: () => Promise<boolean>;
  chooseState: (state: string) => Promise<void>;
  /** Drop the manual state and follow the location (asks again if needed). */
  followMyLocation: () => Promise<boolean>;
  markPrompted: () => void;
}

const Ctx = createContext<LocationValue | null>(null);

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<LocationStatus>('checking');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [area, setArea] = useState<string | null>(null);
  const [detectedState, setDetectedState] = useState<string | null>(null);
  const [manualState, setManualState] = useState<string | null>(null);
  const [prompted, setPrompted] = useState(true);
  const [ready, setReady] = useState(false);
  const busy = useRef(false);

  const locate = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setStatus((s) => (s === 'granted' ? s : 'locating'));
    try {
      let pos = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 });
      if (!pos) pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude: lat, longitude: lng } = pos.coords;
      // Only a real move (about 200 m) changes `near`, so screens do not refetch on every foreground.
      setCoords((prev) =>
        prev && Math.abs(prev.lat - lat) < 0.002 && Math.abs(prev.lng - lng) < 0.002 ? prev : { lat, lng },
      );
      setStatus('granted');
      try {
        const [place] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
        setArea(place?.district ?? place?.subregion ?? place?.city ?? null);
        setDetectedState(normalizeState(place?.region));
      } catch {
        // The label is a nicety; distance sorting works without it.
      }
    } catch {
      setStatus('unavailable');
    } finally {
      busy.current = false;
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const perm = await Location.getForegroundPermissionsAsync();
      if (perm.status === 'granted') await locate();
      else setStatus(perm.status === 'undetermined' ? 'undetermined' : 'denied');
    } catch {
      setStatus('unavailable');
    }
  }, [locate]);

  useEffect(() => {
    (async () => {
      const [manual, asked] = await Promise.all([
        SecureStore.getItemAsync(MANUAL_KEY).catch(() => null),
        SecureStore.getItemAsync(PROMPTED_KEY).catch(() => null),
      ]);
      setManualState(normalizeState(manual));
      setPrompted(asked === '1');
      setReady(true);
      await refresh();
    })();
  }, [refresh]);

  // Coming back from Settings with location switched on, or after travelling.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const markPrompted = useCallback(() => {
    setPrompted(true);
    SecureStore.setItemAsync(PROMPTED_KEY, '1').catch(() => {});
  }, []);

  const askForLocation = useCallback(async () => {
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setStatus('denied');
        return false;
      }
      await locate();
      return true;
    } catch {
      setStatus('unavailable');
      return false;
    }
  }, [locate]);

  const chooseState = useCallback(async (state: string) => {
    const s = normalizeState(state);
    if (!s) return;
    setManualState(s);
    await SecureStore.setItemAsync(MANUAL_KEY, s).catch(() => {});
  }, []);

  const followMyLocation = useCallback(async () => {
    setManualState(null);
    await SecureStore.deleteItemAsync(MANUAL_KEY).catch(() => {});
    return askForLocation();
  }, [askForLocation]);

  const near = useMemo<Near | null>(() => {
    if (manualState) return { state: manualState };
    if (coords) return { lat: coords.lat, lng: coords.lng, state: detectedState };
    return null;
  }, [manualState, coords, detectedState]);

  const value = useMemo<LocationValue>(
    () => ({
      status, coords, area, detectedState, manualState, near, prompted, ready,
      askForLocation, chooseState, followMyLocation, markPrompted,
    }),
    [status, coords, area, detectedState, manualState, near, prompted, ready, askForLocation, chooseState, followMyLocation, markPrompted],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUserLocation(): LocationValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useUserLocation must be used inside LocationProvider');
  return v;
}

/** One line for headers: "Near Ikeja", "Lagos", "Location off". */
export function locationLabel(v: Pick<LocationValue, 'status' | 'area' | 'detectedState' | 'manualState'>): string {
  if (v.manualState) return v.manualState === 'Federal Capital Territory' ? 'Suppliers in Abuja (FCT)' : `Suppliers in ${v.manualState}`;
  if (v.status === 'granted') return v.area ? `Near ${v.area}` : v.detectedState ? `Near you in ${v.detectedState}` : 'Near your location';
  if (v.status === 'checking' || v.status === 'locating') return 'Finding your location…';
  return 'Location off · choose your state';
}
