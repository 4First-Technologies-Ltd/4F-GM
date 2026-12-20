import { NotificationBell } from '@/components/notification-bell';
import { useAutoTour } from '@/components/tour/TourTarget';
import React, { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, RefreshControl, ActivityIndicator, Platform, Linking, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect } from 'expo-router';
import { accessApi, authApi, vendorApi, type VendorOrder } from '@/lib/api';
import { AcceptRejectActions } from '@/components/accept-reject-actions';
import { orderLabel } from '@/lib/orderLabel';
import { PERMISSION_LABEL, useVendorAccess } from '@/lib/vendorAccess';

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A',
  muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F',
  amber: '#B45309', amberLight: '#FEF3E2',
};

const cardShadow = Platform.select({
  ios: { shadowColor: '#1A2E1A', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8 },
  android: { elevation: 2 },
  default: {},
});

const STATUS_LABEL: Record<string, string> = {
  CONFIRMED: 'Needs accepting',
  ACCEPTED: 'Ready for pickup',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

/**
 * Staff home (vendor staff roles): the business, the role, the branches and what the
 * role allows, then the orders of those branches when the role can see them. Accept and
 * reject only with "Accept or reject orders". Staff never see the customer's name or
 * phone; the delivery address is shown.
 */
export default function StaffHomeScreen() {
  useAutoTour('manager.home');
  const { access, loading: accessLoading, can, refresh } = useVendorAccess();
  const [orders, setOrders] = useState<VendorOrder[]>([]);
  const [filter, setFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const canSee = can('orders.view');
  const canRespond = can('orders.respond');

  const load = useCallback(async () => {
    try {
      if (canSee) setOrders(await vendorApi.getOrders());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load orders.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [canSee]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function switchTo(staffId: string, name: string) {
    try {
      await accessApi.switchBusiness(staffId);
      await authApi.refreshUser();
      await refresh();
      setFilter('all');
      void load();
    } catch (e) {
      Alert.alert(`Could not switch to ${name}`, e instanceof Error ? e.message : 'Please try again.');
    }
  }

  const branches = access?.branches ?? [];
  const multi = branches.length > 1;
  // Unpaid orders are not the business's yet.
  const visible = orders.filter((o) => o.status !== 'PENDING' && (filter === 'all' || o.branchId === filter));
  const active = visible
    .filter((o) => o.status === 'CONFIRMED' || o.status === 'ACCEPTED' || o.status === 'OUT_FOR_DELIVERY')
    .sort((a, b) => Number(b.status === 'CONFIRMED') - Number(a.status === 'CONFIRMED'));
  const done = visible.filter((o) => o.status === 'DELIVERED' || o.status === 'CANCELLED').slice(0, 20);

  function card(o: VendorOrder) {
    const open = o.status === 'CONFIRMED' || o.status === 'ACCEPTED';
    return (
      <View key={o.id} style={[s.card, cardShadow]}>
        <View style={s.rowBetween}>
          <Text style={s.cardTitle}>#{o.id.slice(0, 8).toUpperCase()}</Text>
          <View style={[s.pill, o.status === 'CANCELLED' && { backgroundColor: '#FFF0F0' }, o.status === 'CONFIRMED' && { backgroundColor: C.amberLight }]}>
            <Text style={[s.pillText, o.status === 'CANCELLED' && { color: C.red }, o.status === 'CONFIRMED' && { color: C.amber }]}>
              {STATUS_LABEL[o.status] ?? o.status}
            </Text>
          </View>
        </View>
        <Text style={s.line}>{orderLabel(o)} · ₦{o.totalAmount.toLocaleString('en-NG')}</Text>
        <Text style={s.muted}>Deliver to {o.deliveryAddress}</Text>
        {multi && !!o.branch && <Text style={s.muted}>{o.branch.name}</Text>}
        {o.rider ? (
          <TouchableOpacity onPress={() => Linking.openURL(`tel:${o.rider!.phone}`)}>
            <Text style={[s.muted, { color: C.accent }]}>Rider: {o.rider.user.name} · {o.rider.phone}</Text>
          </TouchableOpacity>
        ) : o.status === 'ACCEPTED' ? (
          <Text style={[s.muted, { color: C.amber }]}>Waiting for a rider</Text>
        ) : null}
        {open && canRespond && (
          <AcceptRejectActions orderId={o.id} api={vendorApi} onDone={load} canAccept={o.status === 'CONFIRMED'} />
        )}
      </View>
    );
  }

  const others = (access?.memberships ?? []).filter((m) => m.staffId !== access?.staffId);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <View style={{ flex: 1 }}>
          <Text style={s.kicker}>{access?.business.businessName ?? ' '}</Text>
          <Text style={s.title}>{access?.role?.name ?? 'Your team'}</Text>
        </View>
        <NotificationBell />
      </View>
      <ScrollView
        contentContainerStyle={s.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void refresh(); void load(); }} />}
      >
        {accessLoading && !access ? (
          <ActivityIndicator color={C.accent} />
        ) : !access ? (
          <View style={[s.card, cardShadow]}>
            <Text style={s.cardTitle}>You are not on a team right now</Text>
            <Text style={s.muted}>The business owner may have removed your access. Ask them to invite you again if this is a mistake.</Text>
          </View>
        ) : (
          <View style={[s.card, cardShadow]}>
            <Text style={s.muted}>{access.allBranches ? 'All branches' : branches.map((b) => b.name).join(', ') || 'No branches yet'}</Text>
            <View style={s.chips}>
              {access.permissions.map((p) => (
                <View key={p} style={s.chip}><Text style={s.chipText}>{PERMISSION_LABEL[p]}</Text></View>
              ))}
            </View>
            <Text style={s.small}>Customers&apos; names and phone numbers are never shown to staff; delivery addresses are.</Text>
            {others.length > 0 && (
              <View style={{ gap: 6, marginTop: 4 }}>
                <Text style={s.line}>You also work for</Text>
                {others.map((m) => (
                  <TouchableOpacity key={m.staffId} style={s.switchBtn} onPress={() => switchTo(m.staffId, m.businessName)}>
                    <Text style={s.switchText}>{m.businessName} · {m.roleName}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}

        {access && canSee && (
          <>
            {multi && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {[{ id: 'all', name: 'All branches' }, ...branches].map((b) => (
                  <TouchableOpacity key={b.id} onPress={() => setFilter(b.id)} style={[s.filter, filter === b.id && s.filterOn]}>
                    <Text style={[s.filterText, filter === b.id && { color: '#fff' }]}>{b.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
            {!!error && <Text style={[s.muted, { color: C.red }]}>{error}</Text>}
            {loading ? <ActivityIndicator color={C.accent} /> : null}
            <Text style={s.section}>Orders to handle</Text>
            {!loading && active.length === 0 && <Text style={s.muted}>No open orders right now.</Text>}
            {active.map(card)}
            {done.length > 0 && <Text style={s.section}>Recent</Text>}
            {done.map(card)}
          </>
        )}
        {access && !canSee && (
          <Text style={s.muted}>Use the tabs below for the work your role covers. Anything else is on the 4FG website.</Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  kicker: { fontSize: 12, color: C.muted, fontWeight: '600' },
  title: { fontSize: 22, fontWeight: '700', color: C.text },
  body: { padding: 16, gap: 12, paddingBottom: 40 },
  card: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14, gap: 6 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: C.text },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pill: { backgroundColor: C.accentLight, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700', color: C.accent },
  line: { fontSize: 14, color: C.text },
  muted: { fontSize: 13, color: C.muted },
  small: { fontSize: 11, color: C.muted },
  section: { fontSize: 13, fontWeight: '700', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { backgroundColor: C.accentLight, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { fontSize: 12, color: C.accent, fontWeight: '600' },
  switchBtn: { borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 10, backgroundColor: C.surface },
  switchText: { fontSize: 13, color: C.text },
  filter: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: C.card, borderWidth: 1, borderColor: C.border },
  filterOn: { backgroundColor: C.accent, borderColor: C.accent },
  filterText: { fontSize: 13, color: C.text, fontWeight: '600' },
});
