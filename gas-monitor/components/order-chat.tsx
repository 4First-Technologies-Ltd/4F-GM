import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ordersApi, riderApi, type ChatMessage, type OrderTracking } from '@/lib/api';

const C = { card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8', surface: '#F5FBF5', red: '#D32F2F' };
const POLL_MS = 8000;

/**
 * Chat between the customer and the rider of an order (backend lib/orderChat.ts). Open while
 * the rider has the job; polls every 8 seconds while shown. `side` is who is using it.
 */
export function OrderChat({ orderId, side }: { orderId: string; side: 'CUSTOMER' | 'RIDER' }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const api = side === 'CUSTOMER' ? ordersApi : riderApi;
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const t = await api.messages(orderId);
      if (!alive.current) return;
      setMessages(t.messages);
      setOpen(t.open);
    } catch {
      // Keep what is shown; the next poll tries again.
    } finally {
      if (alive.current) setLoaded(true);
    }
  }, [api, orderId]);

  useEffect(() => {
    alive.current = true;
    load();
    const id = setInterval(load, POLL_MS);
    return () => { alive.current = false; clearInterval(id); };
  }, [load]);

  async function send() {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    setErr('');
    try {
      const m = await api.sendMessage(orderId, body);
      setMessages((list) => [...list, m]);
      setText('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send.');
    } finally {
      setSending(false);
    }
  }

  if (!loaded) return null;
  if (!open && messages.length === 0) return null;
  const other = side === 'CUSTOMER' ? 'rider' : 'customer';

  return (
    <View style={s.card}>
      <Text style={s.title}>Chat with the {other}</Text>
      {messages.length === 0 && <Text style={s.muted}>Send a message, e.g. how to find your gate.</Text>}
      {messages.map((m) => {
        const mine = m.senderRole === side;
        return (
          <View key={m.id} style={[s.bubble, mine ? s.mine : s.theirs]}>
            <Text style={[s.bubbleText, mine && { color: '#fff' }]}>{m.body}</Text>
            <Text style={[s.time, mine && { color: '#E8F5E8' }]}>
              {new Date(m.createdAt).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })}
              {mine && m.readAt ? ' · seen' : ''}
            </Text>
          </View>
        );
      })}
      {open ? (
        <View style={s.row}>
          <TextInput
            style={s.input}
            value={text}
            onChangeText={setText}
            placeholder="Type a message"
            placeholderTextColor={C.muted}
            maxLength={500}
            multiline
          />
          <TouchableOpacity style={[s.send, (!text.trim() || sending) && { opacity: 0.5 }]} disabled={!text.trim() || sending} onPress={send}>
            {sending ? <ActivityIndicator color="#fff" /> : <Text style={s.sendText}>Send</Text>}
          </TouchableOpacity>
        </View>
      ) : (
        <Text style={s.muted}>The chat closed when the delivery finished.</Text>
      )}
      {!!err && <Text style={{ color: C.red, fontSize: 12 }}>{err}</Text>}
    </View>
  );
}

/**
 * Where the rider is while they bring the customer's gas (backend `GET /orders/:id/tracking`).
 * Polls every 20 seconds; opens the position in the phone's maps app.
 */
export function RiderTracking({ orderId }: { orderId: string }) {
  const [t, setT] = useState<OrderTracking | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => ordersApi.tracking(orderId).then((x) => alive && setT(x)).catch(() => {});
    load();
    const id = setInterval(load, 20_000);
    return () => { alive = false; clearInterval(id); };
  }, [orderId]);

  if (!t?.live) return null;
  const pos = t.position;
  const ago = pos ? Math.max(0, Math.round((Date.now() - Date.parse(pos.at)) / 60_000)) : null;
  return (
    <View style={s.card}>
      <Text style={s.title}>Your rider is on the way</Text>
      <Text style={s.body}>
        {t.rider?.name}{t.rider?.vehicleType ? ` · ${t.rider.vehicleType}` : ''}
      </Text>
      {pos ? (
        <>
          <Text style={s.muted}>
            Last seen {ago === 0 ? 'just now' : `${ago} min ago`}
            {t.kmFromPickup != null ? ` · ${t.kmFromPickup} km from the pickup` : ''}
          </Text>
          <TouchableOpacity onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${pos.lat},${pos.lng}`)}>
            <Text style={s.link}>See on the map</Text>
          </TouchableOpacity>
        </>
      ) : (
        <Text style={s.muted}>Waiting for the rider&apos;s location…</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 8, marginBottom: 12 },
  title: { color: C.text, fontSize: 16, fontWeight: '800' },
  body: { color: C.text, fontSize: 14 },
  muted: { color: C.muted, fontSize: 13 },
  link: { color: C.accent, fontWeight: '700', fontSize: 14 },
  bubble: { maxWidth: '82%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  mine: { alignSelf: 'flex-end', backgroundColor: C.accent },
  theirs: { alignSelf: 'flex-start', backgroundColor: C.accentLight },
  bubbleText: { color: C.text, fontSize: 14 },
  time: { color: C.muted, fontSize: 10, marginTop: 2 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'flex-end' },
  input: { flex: 1, borderWidth: 1.5, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, minHeight: 42, maxHeight: 110, color: C.text, backgroundColor: C.surface },
  send: { backgroundColor: C.accent, borderRadius: 12, paddingHorizontal: 16, height: 42, justifyContent: 'center' },
  sendText: { color: '#fff', fontWeight: '700' },
});
