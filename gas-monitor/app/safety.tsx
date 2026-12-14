import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { OptionPicker } from '@/components/option-picker';
import { safetyApi, type SafetyCategory, type SafetyReport, type SafetySeverity, type SafetyStatus } from '@/lib/api';
import { NIGERIAN_STATES, stateLabel } from '@/constants/nigeria-states';

const C = { bg: '#EDF7ED', card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F', redLight: '#FDECEA' };

const CATEGORY: Record<SafetyCategory, string> = {
  LEAK_SUSPECTED: 'I smell gas / suspect a leak', FIRE: 'Fire', EXPLOSION: 'Explosion', CYLINDER_DAMAGE: 'Damaged cylinder',
  REGULATOR_FAULT: 'Regulator problem', HOSE_FAULT: 'Hose or pipe problem', APPLIANCE_FAULT: 'Cooker or appliance problem',
  INJURY: 'Someone was hurt', NEAR_MISS: 'A near miss', OTHER: 'Something else',
};
const SEVERITY: Record<SafetySeverity, string> = {
  LOW: 'Low: no danger now', MEDIUM: 'Medium: needs looking at soon', HIGH: 'High: could be dangerous', CRITICAL: 'Critical: danger right now',
};
const STATUS: Record<SafetyStatus, string> = {
  REPORTED: 'Received', UNDER_INVESTIGATION: 'Being looked into', INSPECTED: 'Inspected', CONFIRMED: 'Confirmed', UNCONFIRMED: 'Checked: not confirmed', RESOLVED: 'Resolved',
};
const opts = <T extends string>(labels: Record<T, string>) => (Object.keys(labels) as T[]).map((v) => ({ value: v, label: labels[v] }));

/**
 * Report a safety concern (data framework §16): any signed-in account. 4FG checks every report;
 * nothing is treated as a confirmed incident until someone has inspected it. Website twin:
 * /dashboard/safety.
 */
export default function SafetyScreen() {
  const [category, setCategory] = useState<SafetyCategory | null>('LEAK_SUSPECTED');
  const [severity, setSeverity] = useState<SafetySeverity | null>('MEDIUM');
  const [description, setDescription] = useState('');
  const [equipment, setEquipment] = useState('');
  const [location, setLocation] = useState('');
  const [state, setState] = useState<string | null>(null);
  const [city, setCity] = useState('');
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<SafetyReport[] | null>(null);

  useFocusEffect(useCallback(() => {
    safetyApi.mine().then(setMine).catch(() => setMine([]));
  }, []));

  async function send() {
    if (!category || !severity) return;
    if (description.trim().length < 10) return Alert.alert('Describe it', 'Tell us what happened in a sentence or two.');
    setBusy(true);
    try {
      const r = await safetyApi.report({
        category, severity, description: description.trim(),
        ...(equipment.trim() ? { equipment: equipment.trim() } : {}),
        ...(location.trim() ? { location: location.trim() } : {}),
        ...(state ? { state } : {}),
        ...(city.trim() ? { city: city.trim() } : {}),
      });
      setMine((m) => [r, ...(m ?? [])]);
      setDescription(''); setEquipment(''); setLocation('');
      Alert.alert(`Report #${r.number} sent`, '4FG will look into it and contact you.');
    } catch (err) {
      Alert.alert('Could not send', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const urgent = category === 'LEAK_SUSPECTED' || category === 'FIRE' || category === 'EXPLOSION' || severity === 'CRITICAL';
  const field = (value: string, set: (v: string) => void, label: string, placeholder?: string, multiline = false) => (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput style={[s.input, multiline && { minHeight: 96, textAlignVertical: 'top' }]} value={value} onChangeText={set} placeholder={placeholder} placeholderTextColor={C.muted + '99'} multiline={multiline} maxLength={multiline ? 2000 : 300} />
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()} accessibilityLabel="Back">
          <IconSymbol name="chevron.left" size={20} color={C.accent} />
        </TouchableOpacity>
        <Text style={s.title}>Report a safety concern</Text>
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          {urgent && (
            <View style={s.urgent}>
              <Text style={s.urgentTitle}>If gas is leaking or there is a fire now:</Text>
              <Text style={s.urgentText}>Turn off the cylinder valve if it is safe to. Do not switch lights or appliances on or off, or light anything. Open doors and windows, get everyone out, and call the fire service.</Text>
              <TouchableOpacity onPress={() => Linking.openURL('tel:112')} activeOpacity={0.8}>
                <Text style={s.urgentCall}>Call 112 (emergency)</Text>
              </TouchableOpacity>
            </View>
          )}
          <View style={s.card}>
            <OptionPicker label="What happened" value={category} options={opts(CATEGORY)} onChange={setCategory} />
            <OptionPicker label="How serious" value={severity} options={opts(SEVERITY)} onChange={setSeverity} />
            {field(description, setDescription, 'Describe it', 'What you noticed, when, and what you have done so far', true)}
            {field(equipment, setEquipment, 'Equipment involved (optional)', 'e.g. 12.5 kg cylinder, regulator')}
            {field(location, setLocation, 'Where (optional)', 'Address or landmark')}
            <OptionPicker label="State" value={state} options={NIGERIAN_STATES.map((x) => ({ value: x, label: stateLabel(x) }))} onChange={setState} allowNone="Not sure" />
            {field(city, setCity, 'City or town (optional)')}
            <TouchableOpacity style={[s.btn, busy && { opacity: 0.6 }]} onPress={send} disabled={busy} activeOpacity={0.85}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Send report</Text>}
            </TouchableOpacity>
          </View>

          <Text style={s.section}>Your reports</Text>
          {mine === null && <ActivityIndicator color={C.accent} />}
          {mine?.length === 0 && <Text style={s.muted}>You have not reported anything.</Text>}
          {mine?.map((r) => (
            <View key={r.id} style={s.card}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={s.reportTitle}>#{r.number} · {CATEGORY[r.category]}</Text>
                <Text style={s.badge}>{STATUS[r.status]}</Text>
              </View>
              <Text style={s.muted}>{r.description}</Text>
              {!!r.correctiveAction && <Text style={[s.muted, { color: C.text }]}>What was done: {r.correctiveAction}</Text>}
              <Text style={[s.muted, { fontSize: 11 }]}>{new Date(r.createdAt).toLocaleString()}</Text>
            </View>
          ))}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 20, fontWeight: '800', flexShrink: 1 },
  body: { paddingHorizontal: 20, gap: 12, paddingBottom: 32 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 4 },
  field: { marginBottom: 14 },
  label: { color: C.muted, fontSize: 12, fontWeight: '600', marginBottom: 6 },
  input: { borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, color: C.text, fontSize: 15 },
  btn: { backgroundColor: C.accent, borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  urgent: { backgroundColor: C.redLight, borderRadius: 16, padding: 14, gap: 6 },
  urgentTitle: { color: C.red, fontWeight: '800', fontSize: 14 },
  urgentText: { color: C.red, fontSize: 13, lineHeight: 19 },
  urgentCall: { color: C.red, fontWeight: '800', fontSize: 15, textDecorationLine: 'underline' },
  section: { color: C.text, fontSize: 16, fontWeight: '800', marginTop: 8 },
  muted: { color: C.muted, fontSize: 13, lineHeight: 18 },
  reportTitle: { color: C.text, fontWeight: '700', fontSize: 14, flexShrink: 1 },
  badge: { color: C.accent, backgroundColor: C.accentLight, fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
});
