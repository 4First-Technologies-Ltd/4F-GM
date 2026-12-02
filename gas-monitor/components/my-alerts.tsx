import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { alertsApi, type ListingAlertRow } from '@/lib/api';

const C = { card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450' };
const naira = (n: number) => '₦' + Math.round(n).toLocaleString();

/** The customer's back-in-stock and price-drop alerts. Mirrors the website's MyAlerts. */
export function MyAlerts() {
  const [alerts, setAlerts] = useState<ListingAlertRow[]>([]);
  useFocusEffect(
    useCallback(() => {
      alertsApi.list().then(setAlerts).catch(() => {});
    }, []),
  );
  if (alerts.length === 0) return null;

  async function remove(a: ListingAlertRow) {
    await alertsApi.remove(a.listingId, a.kind).catch(() => {});
    setAlerts((all) => all.filter((x) => x.id !== a.id));
  }

  return (
    <View style={s.card}>
      <Text style={s.title}>Your alerts</Text>
      <Text style={s.muted}>We tell you once, in the app and by push, when it happens.</Text>
      {alerts.map((a) => {
        const name = a.listing.kind === 'ACCESSORY' ? a.listing.title ?? 'Item' : a.listing.customName ?? 'Gas';
        return (
          <View key={a.id} style={s.row}>
            <IconSymbol name={a.kind === 'BACK_IN_STOCK' ? 'bell.fill' : 'tag.fill'} size={16} color={C.accent} />
            <TouchableOpacity style={{ flex: 1 }} onPress={() => router.push({ pathname: '/order', params: { listingId: a.listingId } })} activeOpacity={0.7}>
              <Text style={s.name} numberOfLines={1}>{name}</Text>
              <Text style={s.muted} numberOfLines={1}>
                {a.listing.vendor.businessName} · {a.kind === 'BACK_IN_STOCK' ? 'when back in stock' : `below ${naira(a.priceAtSubscribe)}${a.listing.kind === 'ACCESSORY' ? '' : ' / kg'}`}
                {a.notifiedAt ? ' · sent' : ''}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => remove(a)} accessibilityLabel="Remove alert" hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <IconSymbol name="xmark.circle.fill" size={18} color={C.muted} />
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 8, marginTop: 8 },
  title: { color: C.text, fontSize: 15, fontWeight: '800' },
  muted: { color: C.muted, fontSize: 12 },
  name: { color: C.text, fontSize: 14, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 8 },
});
