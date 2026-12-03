import React, { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { productReviewsApi, type ConsumerOrder } from '@/lib/api';
import { addToCart, clearCart, getCart } from '@/lib/cart';

const C = {
  card: '#FFFFFF',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  amber: '#D4A017',
  red: '#D32F2F',
};

/** The lines of an order that can be bought again from the cart (loose gas is ordered by weight or amount). */
function linesOf(order: ConsumerOrder) {
  const items = order.items?.length
    ? order.items.map((i) => ({ listingId: i.listingId, kind: i.kind, label: i.label, quantity: i.quantity, unitPrice: i.unitPrice }))
    : order.listingId
      ? [{ listingId: order.listingId, kind: 'GAS' as const, label: order.cylinderSize, quantity: order.quantity, unitPrice: 0 }]
      : [];
  return items.filter((i): i is typeof i & { listingId: string } => !!i.listingId && !/\(loose\)$/.test(i.label));
}

/**
 * "Buy again": puts this order's items in the cart and opens it. The cart checks prices with the
 * server before paying, and anything no longer sold is refused there with a clear message.
 */
export function BuyAgainButton({ order }: { order: ConsumerOrder }) {
  const lines = linesOf(order);
  const supplierKey = order.branchId ?? order.vendorId;
  if (order.status !== 'DELIVERED' || lines.length === 0 || !supplierKey) return null;

  function add(replace: boolean) {
    if (replace) clearCart();
    for (const l of lines) {
      addToCart(
        {
          supplierKey: supplierKey!,
          supplierName: order.supplierName ?? 'Supplier',
          listingId: l.listingId,
          title: l.label,
          size: l.kind === 'ACCESSORY' ? 'Each' : l.label,
          unitPrice: l.unitPrice,
          kind: l.kind,
          image: null,
          stockQty: null,
        },
        l.quantity,
        { replace: true },
      );
    }
    router.push('/order/cart' as never);
  }

  function onPress() {
    const cart = getCart();
    if (cart && cart.supplierKey !== supplierKey) {
      Alert.alert('Replace your cart?', `Your cart has items from ${cart.supplierName}. Buying this order again replaces them.`, [
        { text: 'Keep my cart', style: 'cancel' },
        { text: 'Replace', style: 'destructive', onPress: () => add(true) },
      ]);
    } else {
      add(false);
    }
  }

  return (
    <TouchableOpacity style={s.primary} onPress={onPress} activeOpacity={0.85} accessibilityRole="button">
      <IconSymbol name="arrow.clockwise" size={17} color="#fff" />
      <Text style={s.primaryText}>Buy again</Text>
    </TouchableOpacity>
  );
}

/** Rate each accessory in a delivered order, once each (within 30 days). */
export function RateProducts({ order, onRated }: { order: ConsumerOrder; onRated: (listingIds: string[]) => void }) {
  const rated = new Set((order.productReviews ?? []).map((r) => r.listingId));
  const products = (order.items ?? []).filter((i) => i.kind === 'ACCESSORY' && i.listingId && !rated.has(i.listingId));
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (order.status !== 'DELIVERED' || products.length === 0) return null;

  async function save() {
    const chosen = products.filter((p) => ratings[p.listingId!]);
    if (chosen.length === 0) return setError('Give at least one product a rating.');
    setBusy(true);
    setError('');
    try {
      await productReviewsApi.rate(
        order.id,
        chosen.map((p) => ({ listingId: p.listingId!, rating: ratings[p.listingId!], ...(comments[p.listingId!]?.trim() ? { comment: comments[p.listingId!].trim() } : {}) })),
      );
      onRated(chosen.map((p) => p.listingId!));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your ratings.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.card}>
      <Text style={s.title}>Rate what you bought</Text>
      {products.map((p) => (
        <View key={p.id} style={{ gap: 6 }}>
          <Text style={s.label}>{p.label}</Text>
          <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole="radiogroup">
            {[1, 2, 3, 4, 5].map((n) => (
              <TouchableOpacity key={n} onPress={() => setRatings((r) => ({ ...r, [p.listingId!]: n }))}
                accessibilityRole="radio" accessibilityState={{ checked: ratings[p.listingId!] === n }} accessibilityLabel={`${n} stars`}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}>
                <Text style={{ fontSize: 26, color: n <= (ratings[p.listingId!] ?? 0) ? C.amber : C.border }}>★</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput style={s.input} placeholder="What did you think? (optional)" placeholderTextColor={C.muted} maxLength={500}
            value={comments[p.listingId!] ?? ''} onChangeText={(t) => setComments((c) => ({ ...c, [p.listingId!]: t }))} />
        </View>
      ))}
      {!!error && <Text style={{ color: C.red, fontSize: 12 }}>{error}</Text>}
      <TouchableOpacity style={[s.secondary, busy && { opacity: 0.6 }]} onPress={save} disabled={busy} activeOpacity={0.85}>
        {busy ? <ActivityIndicator color={C.accent} /> : <Text style={s.secondaryText}>Save ratings</Text>}
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 12 },
  title: { color: C.text, fontSize: 15, fontWeight: '800' },
  label: { color: C.text, fontSize: 14, fontWeight: '600' },
  input: { borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, color: C.text, fontSize: 13 },
  primary: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accent, borderRadius: 14, minHeight: 50 },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  secondary: { backgroundColor: C.accentLight, borderRadius: 12, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: C.accent, fontSize: 14, fontWeight: '700' },
});
