import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Platform, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { useUserLocation } from '@/lib/location';
import { getAccessToken } from '@/lib/storage';
import { Banners } from '@/components/banners';
import {
  REQUEST_STATUS_LABEL,
  SERVICE_CATEGORY_LABEL,
  servicesApi,
  type CustomerServiceRequest,
  type PublicService,
  type ServiceCategory,
} from '@/lib/services';

const C = {
  bg: '#EDF7ED',
  card: '#FFFFFF',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  dim: '#AECAAE',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  amber: '#D4A017',
  red: '#D32F2F',
};
const cardShadow = Platform.select({
  ios: { shadowColor: '#1A2E1A', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8 },
  android: { elevation: 2 },
  default: {},
});
const naira = (n: number) => '₦' + Math.round(n).toLocaleString();

/**
 * Service providers (installation, leak checks, repairs), apart from the product suppliers.
 * Booking costs a call-out fee; the work is priced and paid on site. "My bookings" lists the
 * visits this customer booked. Mirrors the website's /services and /dashboard/services.
 */
export default function ServicesTab() {
  const loc = useUserLocation();
  const [view, setView] = useState<'browse' | 'mine'>('browse');
  const [category, setCategory] = useState<ServiceCategory | ''>('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [services, setServices] = useState<PublicService[] | null>(null);
  const [mine, setMine] = useState<CustomerServiceRequest[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const nearKey = JSON.stringify(loc.near);

  const load = useCallback(async () => {
    try {
      const r = await servicesApi.list({ category: category || undefined, q: query, near: loc.near });
      setServices(r.services);
      setError('');
    } catch {
      setError('Could not load services. Pull down to try again.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, query, nearKey]);

  useEffect(() => { void load(); }, [load]);

  useFocusEffect(useCallback(() => {
    getAccessToken().then((t) => { if (t) servicesApi.mine().then(setMine).catch(() => {}); });
  }, []));

  async function onRefresh() {
    setRefreshing(true);
    await load();
    const t = await getAccessToken();
    if (t) await servicesApi.mine().then(setMine).catch(() => {});
    setRefreshing(false);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top']}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.backBtn} onPress={() => router.back()} activeOpacity={0.7} accessibilityLabel="Back"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <IconSymbol name="chevron.left" size={22} color={C.accent} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>Services</Text>
          <Text style={s.sub}>Installation, leak checks and repairs</Text>
        </View>
      </View>

      <View style={s.segment}>
        {(['browse', 'mine'] as const).map((v) => (
          <TouchableOpacity key={v} style={[s.segBtn, view === v && s.segBtnOn]} onPress={() => setView(v)} activeOpacity={0.8}>
            <Text style={[s.segText, view === v && s.segTextOn]}>{v === 'browse' ? 'Find a provider' : `My bookings${mine?.length ? ` (${mine.length})` : ''}`}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.accent} />}>
        {view === 'browse' ? (
          <>
            <View style={s.searchBox}>
              <IconSymbol name="magnifyingglass" size={16} color={C.muted} />
              <TextInput style={s.searchInput} value={q} onChangeText={setQ} onSubmitEditing={() => setQuery(q)} onBlur={() => setQuery(q)}
                placeholder="Search a service, provider or area" placeholderTextColor={C.dim} returnKeyType="search" accessibilityLabel="Search services" />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {(['', ...Object.keys(SERVICE_CATEGORY_LABEL)] as (ServiceCategory | '')[]).map((c) => (
                <TouchableOpacity key={c || 'all'} style={[s.chip, category === c && s.chipOn]} onPress={() => setCategory(c)} activeOpacity={0.8}>
                  <Text style={[s.chipText, category === c && s.chipTextOn]}>{c ? SERVICE_CATEGORY_LABEL[c] : 'All'}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={s.note}>You pay a call-out fee to book. The price of the work is agreed with the provider on site.</Text>
            <Banners placement="SERVICES" />

            {!!error && <Text style={{ color: C.red }}>{error}</Text>}
            {!services && !error && <ActivityIndicator color={C.accent} style={{ marginTop: 30 }} />}
            {services?.length === 0 && (
              <View style={s.empty}>
                <IconSymbol name="wrench.and.screwdriver.fill" size={28} color={C.dim} />
                <Text style={s.emptyTitle}>No services match</Text>
                <Text style={s.muted}>Try another kind of service or a wider search.</Text>
              </View>
            )}
            {services?.map((sv) => (
              <TouchableOpacity key={sv.id} style={[s.card, cardShadow]} activeOpacity={0.85}
                onPress={() => router.push({ pathname: '/order/service/[id]', params: { id: sv.id } } as never)}>
                <View style={s.rowBetween}>
                  <Text style={s.badge}>{sv.categoryLabel}{sv.featured ? '  ★ Featured' : ''}</Text>
                  {sv.distanceKm != null && <Text style={s.muted}>{sv.distanceKm < 1 ? `${Math.round(sv.distanceKm * 1000)} m` : `${sv.distanceKm.toFixed(1)} km`}</Text>}
                </View>
                <Text style={s.cardTitle}>{sv.title}</Text>
                <Text style={s.muted}>
                  {sv.vendor.businessName}{sv.vendor.verified ? ' ✓' : ''} · {sv.rating.count ? `★ ${sv.rating.average.toFixed(1)} (${sv.rating.count})` : 'New'}
                </Text>
                {!!sv.areas.length && <Text style={s.muted} numberOfLines={1}>Covers {sv.areas.join(', ')}</Text>}
                <View style={[s.rowBetween, { marginTop: 6 }]}>
                  <View>
                    <Text style={s.price}>{naira(sv.calloutFee)} <Text style={s.muted}>call-out</Text></Text>
                    {!!sv.pricingNote && <Text style={s.muted}>Work: {sv.pricingNote}</Text>}
                  </View>
                  <Text style={s.link}>Book →</Text>
                </View>
              </TouchableOpacity>
            ))}
          </>
        ) : !mine ? (
          <Text style={s.muted}>Sign in to see your bookings.</Text>
        ) : mine.length === 0 ? (
          <Text style={s.muted}>You have not booked a service yet.</Text>
        ) : (
          mine.map((r) => (
            <TouchableOpacity key={r.id} style={[s.card, cardShadow]} activeOpacity={0.85}
              onPress={() => router.push({ pathname: '/order/service-request/[id]', params: { id: r.id } } as never)}>
              <Text style={s.cardTitle}>{r.service.title}</Text>
              <Text style={s.muted}>{r.vendor.businessName} · {r.preferredTime}</Text>
              <View style={[s.rowBetween, { marginTop: 4 }]}>
                <Text style={s.badge}>{REQUEST_STATUS_LABEL[r.status]}</Text>
                <Text style={s.muted}>{naira(r.calloutFee)} call-out</Text>
              </View>
            </TouchableOpacity>
          ))
        )}
        <View style={{ height: 32 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 },
  backBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 20, fontWeight: '800' },
  sub: { color: C.muted, fontSize: 12 },
  segment: { flexDirection: 'row', marginHorizontal: 16, backgroundColor: C.card, borderRadius: 12, padding: 4, borderWidth: 1, borderColor: C.border },
  segBtn: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  segBtnOn: { backgroundColor: C.accent },
  segText: { color: C.muted, fontSize: 13, fontWeight: '700' },
  segTextOn: { color: '#fff' },
  body: { padding: 16, gap: 12 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, minHeight: 46 },
  searchInput: { flex: 1, color: C.text, fontSize: 14, paddingVertical: 10 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: '#fff' },
  note: { color: C.muted, fontSize: 12, lineHeight: 17 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 14, gap: 3 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  badge: { color: C.accent, fontSize: 11, fontWeight: '800', backgroundColor: C.accentLight, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden' },
  cardTitle: { color: C.text, fontSize: 16, fontWeight: '800', marginTop: 4 },
  muted: { color: C.muted, fontSize: 12 },
  price: { color: C.text, fontSize: 16, fontWeight: '800' },
  link: { color: C.accent, fontSize: 14, fontWeight: '700' },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 30 },
  emptyTitle: { color: C.text, fontSize: 16, fontWeight: '800' },
});
