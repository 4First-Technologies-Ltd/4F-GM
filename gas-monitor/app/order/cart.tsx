import React, { useEffect, useState } from 'react';
import { TourTarget, useAutoTour } from '@/components/tour/TourTarget';
import { ScreenHelpButton } from '@/components/tour/ScreenHelpButton';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Image, Platform, Alert, Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { DEFAULT_FARE_CHOICE, FareChoice, fareFields, type FareChoiceValue } from '@/components/fare-choice';
import { deliveryTo, fareNote, ordersApi, type OrderQuote, type PaymentProviderOption } from '@/lib/api';
import { cartHasSwap, cartItems, cartSubtotal, clearCart, removeLine, setLineQuantity, useCart } from '@/lib/cart';
import { SwapTerms } from '@/components/swap-terms';
import { useAddresses } from '@/hooks/use-addresses';

const C = {
  bg: '#EDF7ED',
  card: '#FFFFFF',
  surface: '#F5FBF5',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  dim: '#AECAAE',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  red: '#D32F2F',
};

const cardShadow = Platform.select({
  ios: { shadowColor: '#1A2E1A', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8 },
  android: { elevation: 2 },
  default: {},
});

/** Mirrors DELIVERY_FEE in the backend (one per order). The server quote is the authority. */
const DELIVERY_FEE = 2000;
const naira = (n: number) => '₦' + Math.round(n).toLocaleString();

/**
 * The cart: one supplier's items, one delivery, one payment. Mirrors the website's /cart.
 * Paying opens the same Paystack screen as a single order; the cart is emptied once paid.
 */
export default function CartScreen() {
  const cart = useCart();
  useAutoTour('consumer.cart', !!cart);
  const { addresses } = useAddresses();
  const [addressId, setAddressId] = useState<string | null>(null);
  // Cylinder swap lines: the customer confirms they will hand back an empty (lib/swap.ts).
  const [swapOk, setSwapOk] = useState(false);
  const [providers, setProviders] = useState<PaymentProviderOption[]>([]);
  const [provider, setProvider] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [useFree, setUseFree] = useState(false);
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  // Open bidding (only while switched on): the fare offered to riders, or "riders name their price".
  const [fareChoice, setFareChoice] = useState<FareChoiceValue>(DEFAULT_FARE_CHOICE);
  const fareRange = quote?.delivery?.bidding ? quote.delivery : null;
  const [placing, setPlacing] = useState(false);

  useEffect(() => {
    if (!addressId && addresses.length) setAddressId((addresses.find((a) => a.isDefault) ?? addresses[0]).id);
  }, [addresses, addressId]);

  useEffect(() => {
    ordersApi.paymentProviders().then((r) => { setProviders(r.providers); setProvider(r.default); }).catch(() => {});
  }, []);

  const itemsKey = cart ? JSON.stringify(cartItems(cart)) : '';
  // The delivery fare depends on where it goes (backend lib/deliveryPricing.ts).
  const quoteAddress = addresses.find((a) => a.id === addressId) ?? null;
  useEffect(() => {
    if (!cart) { setQuote(null); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      ordersApi
        .quote({ items: cartItems(cart), ...(quoteAddress ? deliveryTo(quoteAddress) : {}), ...fareFields(fareRange, fareChoice), ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}), ...(useFree ? { useFreeDelivery: true } : {}) })
        .then((q) => { if (!cancelled) { setQuote(q); setQuoteError(''); } })
        .catch((e) => { if (!cancelled) { setQuote(null); setQuoteError(e instanceof Error ? e.message : 'Could not price your cart.'); } });
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, promoCode, useFree, addressId, addresses.length, fareChoice, !!fareRange]);

  const estimate = cartSubtotal(cart);
  const total = quote ? quote.totalAmount : estimate + DELIVERY_FEE;
  const address = addresses.find((a) => a.id === addressId) ?? null;

  async function placeOrder() {
    if (!cart || !address) return;
    if (cartHasSwap(cart) && !swapOk) {
      Alert.alert('Cylinder swap', 'Confirm that you will hand back an empty cylinder for the swap.');
      return;
    }
    setPlacing(true);
    try {
      const result = await ordersApi.initialize({
        items: cartItems(cart),
        ...deliveryTo(address),
        ...fareFields(fareRange, fareChoice),
        ...(provider ? { paymentProvider: provider } : {}),
        ...(promoCode.trim() && !quote?.promoError ? { promoCode: promoCode.trim() } : {}),
        ...(useFree && quote?.freeDelivery ? { useFreeDelivery: true } : {}),
      });
      router.push({
        pathname: '/order/payment',
        params: {
          authorizationUrl: result.authorizationUrl,
          reference: result.reference,
          orderId: result.orderId,
          amount: String(result.amount),
          supplierName: cart.supplierName,
          // The payment screen empties the cart once this order is confirmed paid.
          cart: '1',
        },
      });
    } catch (e) {
      Alert.alert('Could not start checkout', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setPlacing(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => router.back()} activeOpacity={0.7} accessibilityLabel="Back"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <IconSymbol name="chevron.left" size={22} color={C.accent} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>Your cart</Text>
          {cart && <Text style={s.sub}>From {cart.supplierName} · one delivery</Text>}
        </View>
        {cart && <ScreenHelpButton tourId="consumer.cart" />}
        {cart && (
          <TouchableOpacity onPress={() => Alert.alert('Empty your cart?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Empty', style: 'destructive', onPress: clearCart }])}>
            <Text style={{ color: C.muted, fontSize: 13, fontWeight: '600' }}>Empty</Text>
          </TouchableOpacity>
        )}
      </View>

      {!cart ? (
        <View style={s.empty}>
          <View style={s.emptyIcon}><IconSymbol name="cart.fill" size={30} color={C.dim} /></View>
          <Text style={s.emptyTitle}>Your cart is empty</Text>
          <Text style={s.emptySub}>Add gas or accessories from one supplier, then check out in one go.</Text>
          <TouchableOpacity style={s.primary} onPress={() => router.replace('/order')} activeOpacity={0.85}>
            <Text style={s.primaryText}>Find a supplier</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <TourTarget id="cart.lines" style={[s.card, cardShadow, { paddingVertical: 4 }]}>
            {cart.lines.map((l, i) => (
              <View key={`${l.listingId}:${l.size}`} style={[s.line, i > 0 && { borderTopWidth: 1, borderTopColor: C.border }]}>
                {l.image ? <Image source={{ uri: l.image }} style={s.thumb} /> : <View style={[s.thumb, { alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface }]}><IconSymbol name="cart.fill" size={18} color={C.dim} /></View>}
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={s.lineTitle} numberOfLines={2}>{l.title}</Text>
                  <Text style={s.muted}>{l.kind === 'GAS' ? `${l.size} · ` : ''}{naira(l.unitPrice)} each</Text>
                  <View style={s.qtyRow}>
                    <TouchableOpacity style={s.qtyBtn} onPress={() => setLineQuantity(l.listingId, l.size, l.quantity - 1)} accessibilityLabel={`One fewer ${l.title}`}>
                      <IconSymbol name="minus" size={16} color={C.accent} />
                    </TouchableOpacity>
                    <Text style={s.qty}>{l.quantity}</Text>
                    <TouchableOpacity style={[s.qtyBtn, l.quantity >= l.maxQty && { opacity: 0.4 }]} disabled={l.quantity >= l.maxQty}
                      onPress={() => setLineQuantity(l.listingId, l.size, l.quantity + 1)} accessibilityLabel={`One more ${l.title}`}>
                      <IconSymbol name="plus" size={16} color={C.accent} />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => removeLine(l.listingId, l.size)} style={{ marginLeft: 'auto' }} accessibilityLabel={`Remove ${l.title}`}>
                      <Text style={{ color: C.red, fontSize: 12, fontWeight: '600' }}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                </View>
                <Text style={s.lineTotal}>{naira(l.unitPrice * l.quantity)}</Text>
              </View>
            ))}
          </TourTarget>

          <TouchableOpacity onPress={() => router.replace('/order')} activeOpacity={0.7}>
            <Text style={s.link}>+ Add more from {cart.supplierName}</Text>
          </TouchableOpacity>

          <TourTarget id="cart.address" style={[s.card, cardShadow]}>
            <Text style={s.section}>Deliver to</Text>
            {addresses.length === 0 ? (
              <TouchableOpacity onPress={() => router.push('/order/addresses')} activeOpacity={0.7}>
                <Text style={s.link}>Add a delivery address</Text>
              </TouchableOpacity>
            ) : (
              addresses.map((a) => (
                <TouchableOpacity key={a.id} style={[s.option, addressId === a.id && s.optionOn]} onPress={() => setAddressId(a.id)} activeOpacity={0.8}>
                  <Text style={[s.optionTitle, addressId === a.id && { color: C.accent }]}>{a.label}</Text>
                  <Text style={s.muted} numberOfLines={2}>{a.fullAddress}</Text>
                </TouchableOpacity>
              ))
            )}
          </TourTarget>

          <TourTarget id="cart.offers" style={[s.card, cardShadow]}>
            <Text style={s.section}>Offers</Text>
            <TextInput style={s.input} value={promoCode} onChangeText={(t) => setPromoCode(t.toUpperCase())} placeholder="Promo code (optional)" placeholderTextColor={C.dim} autoCapitalize="characters" maxLength={30} />
            {!!quote?.promoError && !!promoCode.trim() && <Text style={{ color: C.red, fontSize: 12 }}>{quote.promoError}</Text>}
            {(quote?.freeDeliveryCredits ?? 0) > 0 && (
              <View style={s.switchRow}>
                <Text style={s.muted}>Use a free delivery ({quote!.freeDeliveryCredits} left)</Text>
                <Switch value={useFree} onValueChange={setUseFree} trackColor={{ true: C.accent, false: C.border }} />
              </View>
            )}
          </TourTarget>

          {providers.length > 1 && (
            <View style={[s.card, cardShadow]}>
              <Text style={s.section}>Pay with</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {providers.map((p) => (
                  <TouchableOpacity key={p.id} style={[s.chip, provider === p.id && s.chipOn]} onPress={() => setProvider(p.id)} activeOpacity={0.8}>
                    <Text style={[s.chipText, provider === p.id && { color: C.accent }]}>{p.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {cartHasSwap(cart) && (
            <View style={[s.card, cardShadow]}>
              <SwapTerms checked={swapOk} onChange={setSwapOk} />
            </View>
          )}

          {fareRange && (
            <FareChoice key={`${fareRange.minFare}-${fareRange.maxFare}`} quote={fareRange} value={fareChoice} onChange={setFareChoice} />
          )}

          <TourTarget id="cart.total" style={[s.card, cardShadow]}>
            <Row label="Items" value={naira(quote?.subtotal ?? estimate)} />
            <Row label={fareNote(quote?.delivery) ? `Delivery · ${fareNote(quote?.delivery)}` : 'Delivery'} value={quote?.freeDelivery ? 'Free' : naira(quote?.deliveryFee ?? DELIVERY_FEE)} />
            {!!quote?.promoDiscount && <Row label="Promo" value={`−${naira(quote.promoDiscount)}`} accent />}
            <View style={{ height: 1, backgroundColor: C.border, marginVertical: 6 }} />
            <Row label="Total" value={naira(total)} bold />
            {!!quoteError && <Text style={{ color: C.red, fontSize: 12, marginTop: 6 }}>{quoteError}</Text>}
          </TourTarget>

          <TourTarget id="cart.pay"><TouchableOpacity
            style={[s.primary, (!address || placing || !!quoteError || (cartHasSwap(cart) && !swapOk)) && { opacity: 0.55 }]}
            disabled={!address || placing || !!quoteError || (cartHasSwap(cart) && !swapOk)}
            onPress={placeOrder}
            activeOpacity={0.85}
          >
            {placing ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Place order · {naira(total)}</Text>}
          </TouchableOpacity></TourTarget>
          {!address && <Text style={[s.muted, { textAlign: 'center' }]}>Choose a delivery address to place your order.</Text>}
          <View style={{ height: 32 }} />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function Row({ label, value, bold, accent }: { label: string; value: string; bold?: boolean; accent?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
      <Text style={[s.muted, bold && { color: C.text, fontWeight: '800', fontSize: 15 }]}>{label}</Text>
      <Text style={[{ color: C.text, fontSize: 14, fontWeight: '600' }, bold && { fontWeight: '800', fontSize: 16 }, accent && { color: C.accent }]}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12 },
  backBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 20, fontWeight: '800' },
  sub: { color: C.muted, fontSize: 12, marginTop: 1 },
  body: { paddingHorizontal: 16, gap: 12 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 },
  line: { flexDirection: 'row', gap: 12, paddingVertical: 10 },
  thumb: { width: 60, height: 50, borderRadius: 10 },
  lineTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  lineTotal: { color: C.text, fontSize: 14, fontWeight: '800' },
  muted: { color: C.muted, fontSize: 13 },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  qtyBtn: { width: 30, height: 30, borderRadius: 9, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  qty: { color: C.text, fontSize: 15, fontWeight: '800', minWidth: 20, textAlign: 'center' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  section: { color: C.text, fontSize: 15, fontWeight: '800' },
  option: { borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 12, gap: 2 },
  optionOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  optionTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  input: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: C.text, fontSize: 14 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: C.border },
  chipOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  chipText: { color: C.muted, fontWeight: '600' },
  primary: { backgroundColor: C.accent, borderRadius: 14, minHeight: 52, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '800' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
  emptyIcon: { width: 72, height: 72, borderRadius: 36, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { color: C.text, fontSize: 18, fontWeight: '800' },
  emptySub: { color: C.muted, fontSize: 14, textAlign: 'center', marginBottom: 8 },
});
