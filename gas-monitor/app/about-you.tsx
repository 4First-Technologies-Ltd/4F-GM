import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { OptionPicker } from '@/components/option-picker';
import { authApi } from '@/lib/api';
import { NIGERIAN_STATES, stateLabel } from '@/constants/nigeria-states';
import {
  CATEGORY_LABEL, DELIVERY_LABEL, FREQUENCY_LABEL, FUEL_LABEL,
  type CookingFuel, type CustomerCategory, type DeliveryPreference, type PurchaseFrequency,
} from '@/lib/customerProfile';

const C = { bg: '#EDF7ED', card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8' };
const opts = <T extends string>(labels: Record<T, string>) => (Object.keys(labels) as T[]).map((v) => ({ value: v, label: labels[v] }));
const STATES = NIGERIAN_STATES.map((s) => ({ value: s, label: stateLabel(s) }));
const num = (v: string) => (v.trim() === '' ? null : Number(v));

/**
 * About you (data framework §4): what kind of customer and where, and the optional
 * household profile. Everything is optional; mirrors the website's profile sections.
 */
export default function AboutYouScreen() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [category, setCategory] = useState<CustomerCategory | null>(null);
  const [state, setState] = useState<string | null>(null);
  const [lga, setLga] = useState('');
  const [city, setCity] = useState('');
  const [area, setArea] = useState('');
  const [hh, setHh] = useState({ householdSize: '', cylinderCount: '', cylinderSizes: '', applianceCount: '', typicalRefillKg: '', monthlySpendNaira: '' });
  const [primaryFuel, setPrimaryFuel] = useState<CookingFuel | null>(null);
  const [secondaryFuel, setSecondaryFuel] = useState<CookingFuel | null>(null);
  const [frequency, setFrequency] = useState<PurchaseFrequency | null>(null);
  const [delivery, setDelivery] = useState<DeliveryPreference | null>(null);
  const [hasHousehold, setHasHousehold] = useState(false);

  useFocusEffect(useCallback(() => {
    Promise.all([authApi.me(), authApi.getHousehold().catch(() => null)])
      .then(([u, h]) => {
        setCategory(u.customerCategory ?? null);
        setState(u.state ?? null);
        setLga(u.lga ?? '');
        setCity(u.city ?? '');
        setArea(u.area ?? '');
        if (h) {
          setHasHousehold(true);
          setHh({
            householdSize: h.householdSize?.toString() ?? '', cylinderCount: h.cylinderCount?.toString() ?? '', cylinderSizes: h.cylinderSizesKg.join(', '),
            applianceCount: h.applianceCount?.toString() ?? '', typicalRefillKg: h.typicalRefillKg?.toString() ?? '', monthlySpendNaira: h.monthlySpendNaira?.toString() ?? '',
          });
          setPrimaryFuel(h.primaryFuel);
          setSecondaryFuel(h.secondaryFuel);
          setFrequency(h.purchaseFrequency);
          setDelivery(h.preferredDelivery);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []));

  async function save() {
    const sizes = hh.cylinderSizes.split(/[,\s]+/).filter(Boolean).map(Number);
    if (sizes.some((n) => !Number.isFinite(n) || n < 0.5 || n > 1000)) return Alert.alert('Cylinder sizes', 'Write the sizes as weights in kg, like 12.5, 6');
    const numbers = [hh.householdSize, hh.cylinderCount, hh.applianceCount, hh.typicalRefillKg, hh.monthlySpendNaira].filter((v) => v.trim() !== '');
    if (numbers.some((v) => !Number.isFinite(Number(v)) || Number(v) < 0)) return Alert.alert('Check the numbers', 'Use numbers only, like 4 or 12.5');
    setBusy(true);
    try {
      await authApi.updateProfile({ customerCategory: category, state, lga: lga.trim() || null, city: city.trim() || null, area: area.trim() || null });
      const anyHousehold = numbers.length || sizes.length || primaryFuel || secondaryFuel || frequency || delivery;
      if (anyHousehold || hasHousehold) {
        await authApi.saveHousehold({
          householdSize: num(hh.householdSize), cylinderCount: num(hh.cylinderCount), cylinderSizesKg: sizes, applianceCount: num(hh.applianceCount),
          typicalRefillKg: num(hh.typicalRefillKg), monthlySpendNaira: num(hh.monthlySpendNaira) == null ? null : Math.round(num(hh.monthlySpendNaira)!),
          primaryFuel, secondaryFuel, purchaseFrequency: frequency, preferredDelivery: delivery,
        });
        setHasHousehold(true);
      }
      Alert.alert('Saved', 'Thank you.');
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function clearHousehold() {
    setBusy(true);
    try {
      await authApi.clearHousehold();
      setHasHousehold(false);
      setHh({ householdSize: '', cylinderCount: '', cylinderSizes: '', applianceCount: '', typicalRefillKg: '', monthlySpendNaira: '' });
      setPrimaryFuel(null); setSecondaryFuel(null); setFrequency(null); setDelivery(null);
    } catch (err) {
      Alert.alert('Could not clear', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const input = (key: keyof typeof hh, label: string, placeholder?: string, keyboard: 'number-pad' | 'decimal-pad' | 'default' = 'number-pad') => (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput style={s.input} value={hh[key]} onChangeText={(t) => setHh((x) => ({ ...x, [key]: t }))} keyboardType={keyboard} placeholder={placeholder} placeholderTextColor={C.muted + '99'} />
    </View>
  );
  const text = (value: string, set: (v: string) => void, label: string, placeholder?: string) => (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput style={s.input} value={value} onChangeText={set} maxLength={60} placeholder={placeholder} placeholderTextColor={C.muted + '99'} />
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()} accessibilityLabel="Back">
          <IconSymbol name="chevron.left" size={20} color={C.accent} />
        </TouchableOpacity>
        <Text style={s.title}>About you</Text>
      </View>
      {loading ? (
        <View style={s.center}><ActivityIndicator color={C.accent} /></View>
      ) : (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            <View style={s.card}>
              <Text style={s.cardTitle}>You and your area</Text>
              <Text style={s.sub}>Optional. Helps us bring the right suppliers and services to your area.</Text>
              <OptionPicker label="You are buying for" value={category} options={opts(CATEGORY_LABEL)} onChange={setCategory} allowNone="Prefer not to say" />
              <OptionPicker label="State" value={state} options={STATES} onChange={setState} allowNone="Prefer not to say" />
              {text(lga, setLga, 'Local government area', 'e.g. Ikeja')}
              {text(city, setCity, 'City or town')}
              {text(area, setArea, 'Area or community', 'e.g. Opebi')}
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Your home and gas use</Text>
              <Text style={s.sub}>Optional. Answer as much or as little as you like. We never use it to guess your income, and it is deleted with your account.</Text>
              {input('householdSize', 'People in your home')}
              {input('cylinderCount', 'Gas cylinders you have')}
              {input('cylinderSizes', 'Their sizes (kg)', 'e.g. 12.5, 6', 'default')}
              {input('applianceCount', 'Gas cookers and appliances')}
              <OptionPicker label="Main cooking fuel" value={primaryFuel} options={opts(FUEL_LABEL)} onChange={setPrimaryFuel} allowNone="Prefer not to say" />
              <OptionPicker label="Other fuel you use" value={secondaryFuel} options={opts(FUEL_LABEL)} onChange={setSecondaryFuel} allowNone="Prefer not to say" />
              <OptionPicker label="How often you buy gas" value={frequency} options={opts(FREQUENCY_LABEL)} onChange={setFrequency} allowNone="Prefer not to say" />
              {input('typicalRefillKg', 'Usual refill (kg)', 'e.g. 12.5', 'decimal-pad')}
              {input('monthlySpendNaira', 'Rough monthly spend on gas (₦)')}
              <OptionPicker label="How you prefer to get gas" value={delivery} options={opts(DELIVERY_LABEL)} onChange={setDelivery} allowNone="Prefer not to say" />
              {hasHousehold && (
                <TouchableOpacity onPress={clearHousehold} disabled={busy} style={{ alignSelf: 'flex-start' }}>
                  <Text style={s.clear}>Clear my home answers</Text>
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity style={[s.btn, busy && { opacity: 0.6 }]} onPress={save} disabled={busy} activeOpacity={0.85}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Save</Text>}
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 20, fontWeight: '800' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, gap: 12, paddingBottom: 32 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16 },
  cardTitle: { color: C.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
  sub: { color: C.muted, fontSize: 12, lineHeight: 17, marginBottom: 12 },
  field: { marginBottom: 14 },
  label: { color: C.muted, fontSize: 12, fontWeight: '600', marginBottom: 6 },
  input: { borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, color: C.text, fontSize: 15 },
  clear: { color: '#D32F2F', fontSize: 13, fontWeight: '600', paddingVertical: 6 },
  btn: { backgroundColor: C.accent, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
