import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { geoApi } from '@/lib/api';

/**
 * Where a business or branch is, set on a map (website twin: gas-monitor-web-v2
 * components/maps/LocationPicker.tsx). Delivery fares, "nearest suppliers" and rider
 * distances all start from this point; a branch without one falls back to the
 * business's point, then to the flat fallback fare.
 *
 * The form shows the chosen point and a button; the map opens full screen (a map inside a
 * scrolling form fights the scroll gesture, and a full-screen map is easier to aim). The
 * pin stays in the middle and the map moves under it. Ways to get close: search the
 * address typed in the form (our backend geocoder, hidden without a server key), the
 * phone's location, or pan and zoom by hand.
 *
 * The map is Leaflet + OpenStreetMap tiles in a WebView: no API key and no new native
 * module (react-native-webview is already in the app). Leaflet loads from unpkg, pinned
 * with Subresource Integrity hashes.
 */

export type LatLng = { lat: number; lng: number };

const C = {
  card: '#FFFFFF',
  surface: '#F5FBF5',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  red: '#D32F2F',
  amber: '#B45309',
};

const NIGERIA_CENTRE = { lat: 9.082, lng: 8.6753 };
/** Closer than this, a pin means a street, not a region. */
const MIN_PICK_ZOOM = 12;

/** Same box the server uses for "in Nigeria" (backend lib/geocode.ts). */
export const inNigeria = (p: LatLng) => p.lat >= 3.5 && p.lat <= 14.5 && p.lng >= 2.4 && p.lng <= 15;
const round = (n: number) => Math.round(n * 1e6) / 1e6;

function mapHtml(start: LatLng, zoom: number) {
  return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="">
<style>
html,body,#m{height:100%;margin:0;background:#EDF7ED}
#pin{position:absolute;left:50%;top:50%;transform:translate(-50%,-100%);z-index:1000;pointer-events:none}
</style></head><body>
<div id="m"></div>
<div id="pin"><svg width="40" height="40" viewBox="0 0 24 24"><path fill="#2D7450" stroke="#fff" stroke-width="1.5" d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.6" fill="#fff"/></svg></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin=""
  onerror="window.ReactNativeWebView.postMessage(JSON.stringify({error:true}))"></script>
<script>
(function(){
  if (!window.L) return;
  var m = L.map('m', { zoomControl: true, attributionControl: true }).setView([${start.lat}, ${start.lng}], ${zoom});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(m);
  function send(){ var c = m.getCenter(); window.ReactNativeWebView.postMessage(JSON.stringify({ lat: c.lat, lng: c.lng, zoom: m.getZoom() })); }
  m.on('moveend', send);
  window.goTo = function(lat, lng){ m.setView([lat, lng], 17); };
  send();
})();
true;
</script></body></html>`;
}

export function LocationPicker({
  value,
  onChange,
  address,
  city,
  state,
  label = 'Location on the map',
}: {
  value: LatLng | null;
  onChange: (next: LatLng) => void;
  /** The address typed in the form, used by "Find this address". */
  address?: string;
  city?: string;
  state?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [searchAvailable, setSearchAvailable] = useState(false);
  // What the map is centred on right now (only committed on "Use this spot").
  const [centre, setCentre] = useState<{ lat: number; lng: number; zoom: number } | null>(null);
  const [busy, setBusy] = useState<'search' | 'gps' | null>(null);
  const [note, setNote] = useState('');
  const [mapFailed, setMapFailed] = useState(false);
  // Where the map starts: fixed when it opens, so re-renders do not reload the page.
  const [start, setStart] = useState<{ at: LatLng; zoom: number }>({ at: NIGERIA_CENTRE, zoom: 6 });
  const web = useRef<WebView>(null);

  useEffect(() => {
    geoApi.config().then((c) => setSearchAvailable(c.available)).catch(() => setSearchAvailable(false));
  }, []);

  function openAt(at: LatLng | null) {
    setStart(at ? { at, zoom: 17 } : value ? { at: value, zoom: 17 } : { at: NIGERIA_CENTRE, zoom: 6 });
    setCentre(null);
    setMapFailed(false);
    setOpen(true);
  }

  /** Move the map to a point found by search or GPS (opening it if needed). */
  function goTo(p: LatLng) {
    if (!open) {
      openAt(p);
      return;
    }
    web.current?.injectJavaScript(`window.goTo && window.goTo(${p.lat}, ${p.lng}); true;`);
  }

  async function findAddress() {
    const q = (address ?? '').trim();
    if (q.length < 5) {
      setNote('Type the street address first, then find it on the map.');
      return;
    }
    setBusy('search');
    setNote('');
    try {
      const res = await geoApi.search(q, { city: city || undefined, state: state || undefined });
      if (!res.available) {
        setSearchAvailable(false);
        setNote('Address search is not available right now. Use your location or move the map.');
      } else if (!res.point) {
        setNote('We could not find that address. Move the map so the pin sits on the shop.');
        if (!open) openAt(null);
      } else {
        goTo(res.point);
        setNote('Check the pin and move the map if it is not exactly on the shop.');
      }
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not search for the address.');
    } finally {
      setBusy(null);
    }
  }

  async function useMyLocation() {
    setBusy('gps');
    setNote('');
    try {
      // Loaded on demand, like the rest of the app: a failing native module must not crash the form.
      const Location = await import('expo-location');
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Location needed', 'Allow location access, or move the map to your shop instead.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      goTo({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      setNote('This is where your phone is now. Only use it if you are at the shop.');
    } catch {
      setNote('Could not get your location. Move the map instead.');
    } finally {
      setBusy(null);
    }
  }

  function onMessage(e: WebViewMessageEvent) {
    try {
      const msg = JSON.parse(e.nativeEvent.data);
      if (msg.error) setMapFailed(true);
      else if (typeof msg.lat === 'number' && typeof msg.lng === 'number') setCentre(msg);
    } catch {
      // Not ours.
    }
  }

  const zoomedIn = !!centre && centre.zoom >= MIN_PICK_ZOOM;

  function confirm() {
    if (!centre || !zoomedIn) return;
    onChange({ lat: round(centre.lat), lng: round(centre.lng) });
    setOpen(false);
  }

  const outside = value && !inNigeria(value);

  const actions = (inModal: boolean) => (
    <View style={st.actions}>
      {searchAvailable && (
        <TouchableOpacity style={st.chip} onPress={findAddress} disabled={busy !== null} activeOpacity={0.8}>
          {busy === 'search' ? <ActivityIndicator size="small" color={C.accent} /> : <IconSymbol name="magnifyingglass" size={15} color={C.accent} />}
          <Text style={st.chipText}>Find this address</Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity style={st.chip} onPress={useMyLocation} disabled={busy !== null} activeOpacity={0.8}>
        {busy === 'gps' ? <ActivityIndicator size="small" color={C.accent} /> : <IconSymbol name="location.fill" size={15} color={C.accent} />}
        <Text style={st.chipText}>Use my location</Text>
      </TouchableOpacity>
      {!inModal && (
        <TouchableOpacity style={st.chip} onPress={() => openAt(null)} activeOpacity={0.8}>
          <IconSymbol name="map" size={15} color={C.accent} />
          <Text style={st.chipText}>{value ? 'Move the pin' : 'Place it on the map'}</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  return (
    <View style={st.wrap}>
      <Text style={st.label}>
        {label}
        {'  '}
        <Text style={{ color: C.muted, fontWeight: '400' }}>(recommended)</Text>
      </Text>
      <Text style={st.help}>
        Delivery fares and &quot;nearest suppliers&quot; are worked out from this pin. Without it they are guesses.
      </Text>

      {value ? (
        <View style={st.chosen}>
          <IconSymbol name="mappin" size={15} color={C.accent} />
          <Text style={st.chosenText} numberOfLines={1}>
            Pin at {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
          </Text>
          <TouchableOpacity onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${value.lat},${value.lng}`)}>
            <Text style={st.link}>Check</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {actions(false)}
      {!!outside && <Text style={st.warn}>This pin is outside Nigeria. Customers will not see you as nearby until it is on your shop.</Text>}
      {!!note && !open && <Text style={st.note}>{note}</Text>}

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={st.sheet} edges={['top', 'bottom']}>
          <View style={st.sheetHead}>
            <TouchableOpacity onPress={() => setOpen(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={st.link}>Cancel</Text>
            </TouchableOpacity>
            <Text style={st.sheetTitle}>{label}</Text>
            <View style={{ width: 48 }} />
          </View>
          <View style={{ paddingHorizontal: 16 }}>{actions(true)}</View>
          {!!note && <Text style={[st.note, { paddingHorizontal: 16 }]}>{note}</Text>}

          <View style={st.mapBox}>
            {mapFailed ? (
              <View style={st.center}>
                <Text style={st.note}>The map could not load. Check your connection, or use your location while at the shop.</Text>
              </View>
            ) : (
              <WebView
                ref={web}
                originWhitelist={['*']}
                // A real origin so map tile requests carry a referrer (OpenStreetMap's tile policy).
                source={{ html: mapHtml(start.at, start.zoom), baseUrl: 'https://4fgmonitor.com' }}
                onMessage={onMessage}
                javaScriptEnabled
                setSupportMultipleWindows={false}
                startInLoadingState
                renderLoading={() => (
                  <View style={st.center}>
                    <ActivityIndicator color={C.accent} />
                  </View>
                )}
                onError={() => setMapFailed(true)}
              />
            )}
          </View>

          <View style={st.footer}>
            <Text style={st.footerText}>
              {centre
                ? zoomedIn
                  ? `Pin at ${centre.lat.toFixed(5)}, ${centre.lng.toFixed(5)}`
                  : 'Zoom in until you can see the street, then put the pin on the shop.'
                : 'Loading the map…'}
            </Text>
            <TouchableOpacity style={[st.primary, !zoomedIn && { opacity: 0.5 }]} onPress={confirm} disabled={!zoomedIn} activeOpacity={0.85}>
              <Text style={st.primaryText}>Use this spot</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { gap: 8 },
  label: { fontSize: 13, fontWeight: '700', color: C.text },
  help: { fontSize: 12, color: C.muted, lineHeight: 17 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  chipText: { fontSize: 13, fontWeight: '600', color: C.accent },
  chosen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: C.accentLight,
  },
  chosenText: { flex: 1, fontSize: 13, color: C.text, fontFamily: 'FiraCode_400Regular' },
  link: { fontSize: 14, fontWeight: '700', color: C.accent },
  note: { fontSize: 12, color: C.muted, lineHeight: 17 },
  warn: { fontSize: 12, color: C.red, lineHeight: 17 },
  sheet: { flex: 1, backgroundColor: C.card },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  mapBox: { flex: 1, marginTop: 10, borderTopWidth: 1, borderBottomWidth: 1, borderColor: C.border },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  footer: { padding: 16, gap: 10 },
  footerText: { fontSize: 13, color: C.muted, textAlign: 'center' },
  primary: { backgroundColor: C.accent, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
