import { track } from '@/lib/analytics';
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Image, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useLocalSearchParams } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { ordersApi, type PaymentProviderOption } from '@/lib/api';
import { getAccessToken } from '@/lib/storage';
import { useAddresses } from '@/hooks/use-addresses';
import { servicesApi, type PublicService } from '@/lib/services';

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
const naira = (n: number) => '₦' + Math.round(n).toLocaleString();

/**
 * A service and its booking form. Paying the call-out fee opens the usual Paystack screen
 * (kind=service), which confirms the booking and opens it. Mirrors the website's /services/[id].
 */
export default function ServiceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { addresses } = useAddresses();
  const [service, setService] = useState<PublicService | null | undefined>(undefined);
  const [signedIn, setSignedIn] = useState(false);
  const [addressId, setAddressId] = useState<string | null>(null);
  const [typedAddress, setTypedAddress] = useState('');
  const [when, setWhen] = useState('');
  const [notes, setNotes] = useState('');
  const [providers, setProviders] = useState<PaymentProviderOption[]>([]);
  const [provider, setProvider] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    servicesApi.get(id).then(setService).catch(() => setService(null));
    track('service_provider_viewed', { serviceId: id });
    getAccessToken().then((t) => setSignedIn(!!t));
    ordersApi.paymentProviders().then((r) => { setProviders(r.providers); setProvider(r.default); }).catch(() => {});
  }, [id]);

  useEffect(() => {
    if (!addressId && addresses.length) setAddressId((addresses.find((a) => a.isDefault) ?? addresses[0]).id);
  }, [addresses, addressId]);

  const address = addresses.find((a) => a.id === addressId)?.fullAddress ?? typedAddress.trim();

  async function book() {
    if (!service) return;
    if (address.length < 5) return Alert.alert('Address needed', 'Choose or type the address for the visit.');
    if (when.trim().length < 2) return Alert.alert('When suits you?', 'Say when you would like the visit.');
    setBusy(true);
    try {
      const r = await servicesApi.book(service.id, { address, preferredTime: when.trim(), notes: notes.trim() || undefined, ...(provider ? { paymentProvider: provider } : {}) });
      router.push({
        pathname: '/order/payment',
        params: { authorizationUrl: r.authorizationUrl, reference: r.reference, orderId: r.requestId, amount: String(r.amount), supplierName: service.vendor.businessName, kind: 'service' },
      });
    } catch (e) {
      Alert.alert('Could not book', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => router.back()} accessibilityLabel="Back" hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <IconSymbol name="chevron.left" size={22} color={C.accent} />
        </TouchableOpacity>
        <Text style={s.headerTitle} numberOfLines={1}>{service?.title ?? 'Service'}</Text>
      </View>
      {service === undefined ? (
        <ActivityIndicator color={C.accent} style={{ marginTop: 40 }} />
      ) : service === null ? (
        <Text style={[s.muted, { padding: 20 }]}>This service is not available.</Text>
      ) : (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            {service.imageUrl ? <Image source={{ uri: service.imageUrl }} style={s.image} /> : null}
            <View style={s.card}>
              <Text style={s.badge}>{service.categoryLabel}</Text>
              <Text style={s.title}>{service.title}</Text>
              <Text style={s.muted}>{service.vendor.businessName}{service.vendor.verified ? ' ✓ Verified' : ''} · {service.rating.count ? `★ ${service.rating.average.toFixed(1)} (${service.rating.count})` : 'New on 4FG'}</Text>
              {!!service.description && <Text style={s.body14}>{service.description}</Text>}
              <Text style={s.muted}>Price of the work: {service.pricingNote ?? 'agreed on site'}</Text>
              {!!service.areas.length && <Text style={s.muted}>Covers {service.areas.join(', ')}{service.radiusKm ? ` (up to ${service.radiusKm} km)` : ''}</Text>}
            </View>

            <View style={s.card}>
              <Text style={s.section}>Call-out fee</Text>
              <Text style={s.price}>{naira(service.calloutFee)}</Text>
              <Text style={s.muted}>Paid now to book the visit. If the provider declines or cancels, it is refunded.</Text>
            </View>

            {!signedIn ? (
              <TouchableOpacity style={s.primary} onPress={() => router.push('/sign-in')} activeOpacity={0.85}>
                <Text style={s.primaryText}>Sign in to book</Text>
              </TouchableOpacity>
            ) : (
              <View style={s.card}>
                <Text style={s.section}>Where</Text>
                {addresses.map((a) => (
                  <TouchableOpacity key={a.id} style={[s.option, addressId === a.id && s.optionOn]} onPress={() => setAddressId(a.id)} activeOpacity={0.8}>
                    <Text style={[s.optionTitle, addressId === a.id && { color: C.accent }]}>{a.label}</Text>
                    <Text style={s.muted} numberOfLines={2}>{a.fullAddress}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity style={[s.option, addressId === null && s.optionOn]} onPress={() => setAddressId(null)} activeOpacity={0.8}>
                  <Text style={s.optionTitle}>Another address</Text>
                  {addressId === null && (
                    <TextInput style={s.input} value={typedAddress} onChangeText={setTypedAddress} placeholder="House number, street, area" placeholderTextColor={C.dim} />
                  )}
                </TouchableOpacity>
                <Text style={s.section}>When suits you</Text>
                <TextInput style={s.input} value={when} onChangeText={setWhen} placeholder="e.g. Saturday morning" placeholderTextColor={C.dim} maxLength={120} />
                <Text style={s.section}>What needs doing (optional)</Text>
                <TextInput style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]} value={notes} onChangeText={setNotes} multiline maxLength={500} placeholderTextColor={C.dim} />
                {providers.length > 1 && (
                  <>
                    <Text style={s.section}>Pay with</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {providers.map((p) => (
                        <TouchableOpacity key={p.id} style={[s.chip, provider === p.id && s.chipOn]} onPress={() => setProvider(p.id)}>
                          <Text style={[s.chipText, provider === p.id && { color: C.accent }]}>{p.label}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                )}
                <TouchableOpacity style={[s.primary, busy && { opacity: 0.6 }]} onPress={book} disabled={busy} activeOpacity={0.85}>
                  {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Book and pay {naira(service.calloutFee)}</Text>}
                </TouchableOpacity>
              </View>
            )}
            <View style={{ height: 32 }} />
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 },
  backBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: C.text, fontSize: 18, fontWeight: '800', flex: 1 },
  body: { paddingHorizontal: 16, gap: 12 },
  image: { width: '100%', height: 180, borderRadius: 18 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 8 },
  badge: { alignSelf: 'flex-start', color: C.accent, fontSize: 11, fontWeight: '800', backgroundColor: C.accentLight, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden' },
  title: { color: C.text, fontSize: 20, fontWeight: '800' },
  section: { color: C.text, fontSize: 14, fontWeight: '800', marginTop: 4 },
  price: { color: C.accent, fontSize: 24, fontWeight: '800' },
  muted: { color: C.muted, fontSize: 13, lineHeight: 18 },
  body14: { color: C.text, fontSize: 14, lineHeight: 20 },
  option: { borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 12, gap: 4 },
  optionOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  optionTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  input: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: C.text, fontSize: 14 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: C.border },
  chipOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  chipText: { color: C.muted, fontWeight: '600' },
  primary: { backgroundColor: C.accent, borderRadius: 14, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '800' },
});
