import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, Alert, RefreshControl, ActivityIndicator, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import {
  REQUEST_STATUS_LABEL,
  SERVICE_CATEGORY_LABEL,
  vendorServicesApi,
  type ServiceCategory,
  type VendorService,
  type VendorServiceRequest,
} from '@/lib/services';
import { useDrawer } from './_layout';
import { vendorApi, type Branch } from '@/lib/api';

const C = { bg: '#EDF7ED', card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', dim: '#AECAAE', accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F' };
const cardShadow = Platform.select({
  ios: { shadowColor: '#1A2E1A', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8 },
  android: { elevation: 2 },
  default: {},
});
const naira = (n: number) => '₦' + Math.round(n).toLocaleString();
const CATEGORIES = Object.keys(SERVICE_CATEGORY_LABEL) as ServiceCategory[];

/**
 * A business's services and booking queue. Customers pay the call-out fee in the app; the
 * provider accepts, goes on site, and completes the visit with the customer's PIN, which credits
 * the call-out fee less commission. Mirrors the website's components/vendor/VendorServices.tsx.
 */
export default function VendorServicesScreen() {
  const { openDrawer } = useDrawer();
  const [view, setView] = useState<'bookings' | 'services'>('bookings');
  const [requests, setRequests] = useState<VendorServiceRequest[] | null>(null);
  const [services, setServices] = useState<VendorService[] | null>(null);
  const [editing, setEditing] = useState<VendorService | 'new' | null>(null);
  const [pins, setPins] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [branches, setBranches] = useState<Branch[]>([]);

  const load = useCallback(async () => {
    try {
      const [r, sv, b] = await Promise.all([vendorServicesApi.requests(), vendorServicesApi.list(), vendorApi.getBranches().catch(() => ({ branches: [] as Branch[] }))]);
      setBranches(b.branches.filter((x) => x.isActive && !x.suspendedAt));
      setRequests(r);
      setServices(sv);
    } catch {
      setRequests((x) => x ?? []);
      setServices((x) => x ?? []);
    }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function act(r: VendorServiceRequest, action: 'accept' | 'start' | 'decline' | 'cancel' | 'complete', body?: Record<string, unknown>) {
    setBusy(r.id);
    try {
      await vendorServicesApi.act(r.id, action, body);
      await load();
    } catch (e) {
      Alert.alert('That did not work', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(null);
    }
  }

  const open = (requests ?? []).filter((r) => ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'].includes(r.status));
  const past = (requests ?? []).filter((r) => !['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'].includes(r.status));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.menuBtn} onPress={openDrawer} activeOpacity={0.7} accessibilityLabel="Open menu">
          <IconSymbol name="line.3.horizontal" size={22} color={C.accent} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>Services</Text>
          <Text style={s.headerSub}>{open.length} booking{open.length === 1 ? '' : 's'} to handle</Text>
        </View>
      </View>
      <View style={s.segment}>
        {(['bookings', 'services'] as const).map((v) => (
          <TouchableOpacity key={v} style={[s.segBtn, view === v && s.segBtnOn]} onPress={() => setView(v)} activeOpacity={0.8}>
            <Text style={[s.segText, view === v && s.segTextOn]}>{v === 'bookings' ? 'Bookings' : 'My services'}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor={C.accent} />}>
        {requests === null ? (
          <ActivityIndicator color={C.accent} style={{ marginTop: 40 }} />
        ) : view === 'bookings' ? (
          <>
            <Text style={s.note}>You get the call-out fee less 4FG&apos;s commission when you complete a visit with the customer&apos;s PIN. Agree the price of the work with them on site.</Text>
            {open.length === 0 && <Text style={s.muted}>No bookings waiting.</Text>}
            {open.map((r) => (
              <View key={r.id} style={[s.card, cardShadow]}>
                <View style={s.rowBetween}>
                  <Text style={s.badge}>{REQUEST_STATUS_LABEL[r.status]}</Text>
                  <Text style={s.muted}>You get {naira(r.payout.net)}</Text>
                </View>
                <Text style={s.cardTitle}>{r.service.title}</Text>
                <Text style={s.muted}>{r.customer.name}{r.customer.phone ? ` · ${r.customer.phone}` : ''} · {r.preferredTime}</Text>
                <Text style={s.muted}>{r.address}</Text>
                {branches.length > 1 && !!r.branch && <Text style={s.muted}>Served by {r.branch.name}</Text>}
                {!!r.notes && <Text style={s.body14}>“{r.notes}”</Text>}
                <View style={s.actions}>
                  {r.status === 'REQUESTED' && (
                    <>
                      <Btn primary label="Accept" disabled={busy === r.id} onPress={() => act(r, 'accept')} />
                      <Btn label="Decline" disabled={busy === r.id} onPress={() =>
                        Alert.alert('Decline this booking?', 'The customer is refunded the call-out fee.', [
                          { text: 'Keep it', style: 'cancel' },
                          { text: 'Decline', style: 'destructive', onPress: () => act(r, 'decline') },
                        ])} />
                    </>
                  )}
                  {r.status === 'ACCEPTED' && <Btn primary label="I'm on site" disabled={busy === r.id} onPress={() => act(r, 'start')} />}
                  {r.status === 'IN_PROGRESS' && (
                    <>
                      <TextInput style={s.pinInput} value={pins[r.id] ?? ''} onChangeText={(t) => setPins((p) => ({ ...p, [r.id]: t.replace(/\D/g, '') }))}
                        keyboardType="number-pad" maxLength={4} placeholder="PIN" placeholderTextColor={C.dim} accessibilityLabel="Customer's 4-digit PIN" />
                      <Btn primary label="Complete visit" disabled={busy === r.id || (pins[r.id] ?? '').length !== 4} onPress={() => act(r, 'complete', { pin: pins[r.id] })} />
                    </>
                  )}
                  {['ACCEPTED', 'IN_PROGRESS'].includes(r.status) && (
                    <Btn label="Cancel" disabled={busy === r.id} onPress={() =>
                      Alert.alert('Cancel this visit?', 'The customer is refunded the call-out fee.', [
                        { text: 'Keep it', style: 'cancel' },
                        { text: 'Cancel visit', style: 'destructive', onPress: () => act(r, 'cancel', { reason: 'Cancelled by the provider in the app' }) },
                      ])} />
                  )}
                </View>
              </View>
            ))}
            {past.length > 0 && <Text style={s.section}>Past bookings</Text>}
            {past.slice(0, 30).map((r) => (
              <View key={r.id} style={s.pastRow}>
                <Text style={s.body14} numberOfLines={1}>{r.service.title} · {r.customer.name}</Text>
                <Text style={s.muted}>{REQUEST_STATUS_LABEL[r.status]}{r.status === 'COMPLETED' ? ` · ${naira(r.payout.net)}` : ''}</Text>
              </View>
            ))}
          </>
        ) : (
          <>
            {editing ? (
              <ServiceForm existing={editing === 'new' ? null : editing} branches={branches} onCancel={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} />
            ) : (
              <Btn primary label="Add a service" onPress={() => setEditing('new')} />
            )}
            {(services ?? []).map((sv) => (
              <View key={sv.id} style={[s.card, cardShadow]}>
                <Text style={s.cardTitle}>{sv.title}{sv.isActive ? '' : ' (hidden)'}</Text>
                <Text style={s.muted}>{SERVICE_CATEGORY_LABEL[sv.category]} · call-out {naira(sv.calloutFee)}{sv.pricingNote ? ` · ${sv.pricingNote}` : ''}</Text>
                {!!sv.areas.length && <Text style={s.muted}>Covers {sv.areas.join(', ')}</Text>}
                {branches.length > 1 && (
                  <Text style={s.muted}>
                    {(sv.branchIds ?? []).length === 0
                      ? 'Whole business'
                      : (sv.branchIds ?? []).map((id) => branches.find((b) => b.id === id)?.name ?? 'another branch').join(', ')}
                  </Text>
                )}
                <View style={s.actions}>
                  <Btn label="Edit" onPress={() => setEditing(sv)} />
                  <Btn label={sv.isActive ? 'Hide' : 'Show'} onPress={async () => {
                    try { await vendorServicesApi.update(sv.id, { isActive: !sv.isActive }); await load(); } catch (e) { Alert.alert('Could not save', e instanceof Error ? e.message : ''); }
                  }} />
                </View>
              </View>
            ))}
            {services?.length === 0 && !editing && <Text style={s.muted}>No services yet. Add one so customers can book you.</Text>}
          </>
        )}
        <View style={{ height: 32 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

function ServiceForm({ existing, branches, onSaved, onCancel }: { existing: VendorService | null; branches: Branch[]; onSaved: () => void; onCancel: () => void }) {
  // The branches it is offered from; empty = the whole business (a booking goes to the nearest ticked branch).
  const [branchIds, setBranchIds] = useState<string[]>(existing?.branchIds ?? []);
  const [category, setCategory] = useState<ServiceCategory>(existing?.category ?? 'INSTALLATION');
  const [title, setTitle] = useState(existing?.title ?? '');
  const [fee, setFee] = useState(existing ? String(existing.calloutFee) : '');
  const [note, setNote] = useState(existing?.pricingNote ?? '');
  const [areas, setAreas] = useState((existing?.areas ?? []).join(', '));
  const [description, setDescription] = useState(existing?.description ?? '');
  const [busy, setBusy] = useState(false);

  async function save() {
    const calloutFee = Number(fee);
    if (title.trim().length < 3) return Alert.alert('Name needed', 'Give the service a name.');
    if (!Number.isInteger(calloutFee) || calloutFee < 500) return Alert.alert('Call-out fee', 'The call-out fee is at least ₦500 (whole naira).');
    setBusy(true);
    try {
      const payload = {
        category,
        title: title.trim(),
        calloutFee,
        pricingNote: note.trim() || undefined,
        description: description.trim() || undefined,
        areas: areas.split(',').map((a) => a.trim()).filter((a) => a.length >= 2),
        branchIds,
      };
      if (existing) await vendorServicesApi.update(existing.id, payload);
      else await vendorServicesApi.create(payload);
      onSaved();
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[s.card, { gap: 10 }]}>
      <Text style={s.section}>{existing ? 'Edit service' : 'New service'}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {CATEGORIES.map((c) => (
          <TouchableOpacity key={c} style={[s.chip, category === c && s.chipOn]} onPress={() => setCategory(c)}>
            <Text style={[s.chipText, category === c && { color: C.accent }]}>{SERVICE_CATEGORY_LABEL[c]}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {branches.length > 1 && (
        <View style={{ gap: 6 }}>
          <Text style={s.muted}>Offered from (a booking goes to the ticked branch nearest the customer)</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <TouchableOpacity style={[s.chip, branchIds.length === 0 && s.chipOn]} onPress={() => setBranchIds([])}>
              <Text style={[s.chipText, branchIds.length === 0 && { color: C.accent }]}>Whole business</Text>
            </TouchableOpacity>
            {branches.map((b) => {
              const on = branchIds.includes(b.id);
              return (
                <TouchableOpacity key={b.id} style={[s.chip, on && s.chipOn]} onPress={() => setBranchIds(on ? branchIds.filter((x) => x !== b.id) : [...branchIds, b.id])}>
                  <Text style={[s.chipText, on && { color: C.accent }]}>{on ? '✓ ' : ''}{b.name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}
      <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder="Name, e.g. Gas cooker installation" placeholderTextColor={C.dim} maxLength={100} />
      <TextInput style={s.input} value={fee} onChangeText={setFee} placeholder="Call-out fee (₦, paid in the app)" placeholderTextColor={C.dim} keyboardType="number-pad" />
      <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="Price of the work, e.g. From ₦5,000" placeholderTextColor={C.dim} maxLength={120} />
      <TextInput style={s.input} value={areas} onChangeText={setAreas} placeholder="Areas covered, comma separated" placeholderTextColor={C.dim} />
      <TextInput style={[s.input, { minHeight: 70, textAlignVertical: 'top' }]} value={description} onChangeText={setDescription} placeholder="Description (optional)" placeholderTextColor={C.dim} multiline maxLength={2000} />
      <View style={s.actions}>
        <Btn label="Cancel" onPress={onCancel} />
        <Btn primary label={busy ? 'Saving…' : existing ? 'Save' : 'Add service'} disabled={busy} onPress={save} />
      </View>
    </View>
  );
}

function Btn({ label, onPress, primary, disabled }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <TouchableOpacity style={[s.btn, primary ? s.btnPrimary : s.btnSecondary, disabled && { opacity: 0.5 }]} onPress={onPress} disabled={disabled} activeOpacity={0.85} accessibilityRole="button">
      <Text style={[s.btnText, { color: primary ? '#fff' : C.accent }]}>{label}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12 },
  menuBtn: { width: 44, height: 44, borderRadius: 13, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: C.text, fontSize: 20, fontWeight: '800' },
  headerSub: { color: C.muted, fontSize: 12 },
  segment: { flexDirection: 'row', marginHorizontal: 20, backgroundColor: C.card, borderRadius: 12, padding: 4, borderWidth: 1, borderColor: C.border },
  segBtn: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  segBtnOn: { backgroundColor: C.accent },
  segText: { color: C.muted, fontSize: 13, fontWeight: '700' },
  segTextOn: { color: '#fff' },
  body: { padding: 20, gap: 12 },
  note: { color: C.muted, fontSize: 12, lineHeight: 17 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 14, gap: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  badge: { color: C.accent, fontSize: 11, fontWeight: '800', backgroundColor: C.accentLight, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden' },
  cardTitle: { color: C.text, fontSize: 16, fontWeight: '800' },
  muted: { color: C.muted, fontSize: 12 },
  body14: { color: C.text, fontSize: 13 },
  section: { color: C.text, fontSize: 15, fontWeight: '800' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8, alignItems: 'center' },
  pinInput: { width: 80, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingVertical: 9, textAlign: 'center', fontSize: 16, fontWeight: '800', letterSpacing: 4, color: C.text },
  pastRow: { borderBottomWidth: 1, borderBottomColor: C.border, paddingVertical: 8, gap: 2 },
  input: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: C.text, fontSize: 14 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: C.border },
  chipOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  chipText: { color: C.muted, fontSize: 12, fontWeight: '600' },
  btn: { minHeight: 42, borderRadius: 12, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: C.accent },
  btnSecondary: { backgroundColor: C.accentLight },
  btnText: { fontSize: 14, fontWeight: '700' },
});
