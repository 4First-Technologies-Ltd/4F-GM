import React, { useCallback, useState } from 'react';
import { TourTarget, useAutoTour } from '@/components/tour/TourTarget';
import { ScreenHelpButton } from '@/components/tour/ScreenHelpButton';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, RefreshControl, ActivityIndicator, Alert, TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect } from 'expo-router';
import { vendorApi, type GasListing } from '@/lib/api';
import { useVendorAccess } from '@/lib/vendorAccess';

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A',
  muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F',
};

const GAS_LABEL: Record<string, string> = {
  COOKING: 'Cooking gas', MEDICAL: 'Medical gas', INDUSTRIAL: 'Industrial gas', BULK: 'Bulk gas', OTHER: 'Other',
};

const nameOf = (l: GasListing) => (l.kind === 'ACCESSORY' ? l.title ?? 'Product' : l.customName || GAS_LABEL[l.gasType] || l.gasType);

/**
 * Products for staff (vendor staff roles): the products of their branches, with the stock
 * switch ("Update stock") and a price change ("Change prices"). Each change sends only
 * its own field, which is all the server lets that permission touch. Adding products,
 * photos and details are on the 4FG website.
 */
export default function StaffProductsScreen() {
  const { can, canAny, access, loading: accessLoading } = useVendorAccess();
  const [listings, setListings] = useState<GasListing[] | null>(null);
  useAutoTour('manager.stock', !!listings && listings.length > 0);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pricing, setPricing] = useState<{ id: string; value: string } | null>(null);
  const allowed = canAny(['stock.update', 'prices.edit', 'products.edit']);

  const load = useCallback(async () => {
    if (!allowed) return;
    try {
      setListings(await vendorApi.getListings());
    } catch (e) {
      Alert.alert('Could not load products', e instanceof Error ? e.message : 'Please try again.');
      setListings((l) => l ?? []);
    } finally {
      setRefreshing(false);
    }
  }, [allowed]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function update(l: GasListing, fn: () => Promise<GasListing>) {
    setBusyId(l.id);
    try {
      const u = await fn();
      setListings((all) => (all ?? []).map((x) => (x.id === u.id ? u : x)));
      return true;
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : 'Please try again.');
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function savePrice(l: GasListing) {
    const n = Number(pricing?.value);
    if (!Number.isFinite(n) || n <= 0) return Alert.alert('Price needed', 'Enter a price greater than zero.');
    const ok = await update(l, () =>
      l.kind === 'ACCESSORY' ? vendorApi.updateAccessory(l.id, { price: Math.round(n) }) : vendorApi.updateListing(l.id, { pricePerKg: n }),
    );
    if (ok) setPricing(null);
  }

  const multi = (access?.branches.length ?? 0) > 1;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><Text style={s.title}>Products</Text><ScreenHelpButton tourId="manager.stock" /></View>
      </View>
      {accessLoading && !access ? (
        <ActivityIndicator color={C.accent} />
      ) : !allowed ? (
        <Text style={s.note}>Your role does not include products. Ask the business owner if you need it.</Text>
      ) : (
        <ScrollView
          contentContainerStyle={s.body}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
        >
          {can('products.edit') && (
            <Text style={s.note}>To add products or change photos and details, use the 4FG website.</Text>
          )}
          {listings === null && <ActivityIndicator color={C.accent} />}
          {listings?.length === 0 && <Text style={s.note}>No products on your branches yet.</Text>}
          {listings?.map((l) => {
            const price = l.kind === 'ACCESSORY' ? `₦${(l.price ?? 0).toLocaleString('en-NG')} each` : `₦${l.pricePerKg.toLocaleString('en-NG')}/kg`;
            return (
              <TourTarget key={l.id} id={l === listings[0] ? 'stock.first' : 'stock.' + l.id} style={s.card}>
                <View style={s.rowBetween}>
                  <Text style={[s.cardTitle, { flex: 1 }]} numberOfLines={2}>{nameOf(l)}</Text>
                  <Text style={[s.badge, l.inStock ? s.in : s.out]}>{l.inStock ? 'In stock' : 'Out of stock'}</Text>
                </View>
                <Text style={s.muted}>
                  {price}
                  {l.stockQty != null ? ` · ${l.stockQty} left` : ''}
                  {multi && l.branchId ? ` · ${access?.branches.find((b) => b.id === l.branchId)?.name ?? ''}` : ''}
                </Text>

                {pricing?.id === l.id ? (
                  <View style={s.row}>
                    <TextInput
                      style={s.input}
                      value={pricing.value}
                      onChangeText={(v) => setPricing({ id: l.id, value: v.replace(/[^\d.]/g, '') })}
                      keyboardType="decimal-pad"
                      placeholder={l.kind === 'ACCESSORY' ? 'Price each (₦)' : 'Price per kg (₦)'}
                      placeholderTextColor={C.muted}
                    />
                    <TouchableOpacity style={s.btn} onPress={() => savePrice(l)} disabled={busyId === l.id}>
                      <Text style={s.btnText}>Save</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={() => setPricing(null)}>
                      <Text style={s.btnGhostText}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={s.row}>
                    {can('stock.update') && (
                      <TouchableOpacity
                        style={[s.btn, s.btnGhost, busyId === l.id && { opacity: 0.6 }]}
                        disabled={busyId === l.id || (l.kind === 'ACCESSORY' && l.stockQty === 0 && !l.inStock)}
                        onPress={() => update(l, () => vendorApi.updateListing(l.id, { inStock: !l.inStock }))}
                      >
                        <Text style={s.btnGhostText}>{l.inStock ? 'Mark out of stock' : 'Mark in stock'}</Text>
                      </TouchableOpacity>
                    )}
                    {can('prices.edit') && (
                      <TouchableOpacity
                        style={[s.btn, s.btnGhost]}
                        onPress={() => setPricing({ id: l.id, value: String(l.kind === 'ACCESSORY' ? l.price ?? '' : l.pricePerKg) })}
                      >
                        <Text style={s.btnGhostText}>Change price</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </TourTarget>
            );
          })}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  title: { fontSize: 22, fontWeight: '700', color: C.text },
  body: { padding: 16, gap: 12, paddingBottom: 40 },
  note: { fontSize: 13, color: C.muted, paddingHorizontal: 16 },
  card: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: C.text },
  muted: { fontSize: 13, color: C.muted },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  in: { backgroundColor: C.accentLight, color: C.accent },
  out: { backgroundColor: '#FFF0F0', color: C.red },
  input: { flex: 1, minWidth: 120, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: C.text, backgroundColor: C.surface },
  btn: { backgroundColor: C.accent, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  btnGhost: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  btnGhostText: { color: C.text, fontWeight: '600', fontSize: 13 },
});
