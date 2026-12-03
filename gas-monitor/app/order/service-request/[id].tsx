import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator, Alert, Linking, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { REQUEST_STATUS_LABEL, servicesApi, type CustomerServiceRequest } from '@/lib/services';

const C = { bg: '#EDF7ED', card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F' };
const naira = (n: number) => '₦' + Math.round(n).toLocaleString();

/** One service booking: status, the completion PIN once accepted, call the provider, cancel while new. */
export default function ServiceRequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [r, setR] = useState<CustomerServiceRequest | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setR(await servicesApi.request(id));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the booking.');
    }
  }, [id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function cancel() {
    Alert.alert('Cancel this booking?', 'If you have paid, the call-out fee is refunded.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Cancel booking',
        style: 'destructive',
        onPress: async () => {
          try {
            await servicesApi.cancel(id);
            await load();
          } catch (e) {
            Alert.alert('Could not cancel', e instanceof Error ? e.message : 'Please try again.');
          }
        },
      },
    ]);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => (router.canGoBack() ? router.back() : router.replace('/order/services' as never))} accessibilityLabel="Back">
          <IconSymbol name="chevron.left" size={22} color={C.accent} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>Service booking</Text>
      </View>
      <ScrollView contentContainerStyle={s.body} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor={C.accent} />}>
        {!!error && <Text style={{ color: C.red }}>{error}</Text>}
        {!r && !error && <ActivityIndicator color={C.accent} style={{ marginTop: 40 }} />}
        {r && (
          <>
            <View style={s.card}>
              <Text style={s.muted}>{r.vendor.businessName}</Text>
              <Text style={s.title}>{r.service.title}</Text>
              <Text style={s.badge}>{REQUEST_STATUS_LABEL[r.status]}</Text>
            </View>
            {['ACCEPTED', 'IN_PROGRESS'].includes(r.status) && (
              <View style={[s.card, { borderColor: C.accent, backgroundColor: C.accentLight }]}>
                <Text style={s.section}>Your completion PIN</Text>
                <Text style={s.pin}>{r.completionPin}</Text>
                <Text style={s.muted}>Give it to the provider only when the visit is done.</Text>
              </View>
            )}
            <View style={s.card}>
              <Row label="When" value={r.preferredTime} />
              <Row label="Where" value={r.address} />
              <Row label="Call-out fee" value={naira(r.calloutFee)} />
              <Row label="Price of the work" value={r.service.pricingNote ?? 'Agreed on site'} />
              {!!r.closeReason && <Row label="Note" value={r.closeReason} />}
            </View>
            {!!r.vendor.phone && (
              <TouchableOpacity style={s.secondary} onPress={() => Linking.openURL(`tel:${r.vendor.phone!.replace(/\s/g, '')}`)} activeOpacity={0.85}>
                <IconSymbol name="phone.fill" size={16} color={C.accent} />
                <Text style={s.secondaryText}>Call {r.vendor.businessName}</Text>
              </TouchableOpacity>
            )}
            {['PENDING_PAYMENT', 'REQUESTED'].includes(r.status) && (
              <TouchableOpacity onPress={cancel} activeOpacity={0.7} style={{ alignSelf: 'center', padding: 10 }}>
                <Text style={{ color: C.red, fontWeight: '700' }}>Cancel booking</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 3 }}>
      <Text style={s.muted}>{label}</Text>
      <Text style={{ color: C.text, fontSize: 13, fontWeight: '600', flex: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 },
  backBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: C.text, fontSize: 18, fontWeight: '800' },
  body: { padding: 16, gap: 12 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 6 },
  title: { color: C.text, fontSize: 20, fontWeight: '800' },
  section: { color: C.text, fontSize: 14, fontWeight: '800' },
  muted: { color: C.muted, fontSize: 13 },
  badge: { alignSelf: 'flex-start', color: C.accent, fontSize: 12, fontWeight: '800', backgroundColor: C.accentLight, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' },
  pin: { color: C.text, fontSize: 34, fontWeight: '800', letterSpacing: 10 },
  secondary: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentLight, borderRadius: 14, minHeight: 48 },
  secondaryText: { color: C.accent, fontSize: 15, fontWeight: '700' },
});
