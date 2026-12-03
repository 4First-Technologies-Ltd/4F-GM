import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Share, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { ApiUser, authApi } from '@/lib/api';
import { setAnalyticsEnabled } from '@/lib/analytics';

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A',
  accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F',
};

/**
 * Privacy & data (NDPA): marketing consent, usage analytics, and a copy of
 * everything held about the account. Reached from every role's account screen.
 */
export default function PrivacyScreen() {
  const [user, setUser] = useState<ApiUser | null>(null);
  const [busy, setBusy] = useState<'marketing' | 'analytics' | 'export' | null>(null);

  useFocusEffect(useCallback(() => {
    authApi.me().then(setUser).catch(() => {});
  }, []));

  async function toggle(field: 'marketingOptIn' | 'analyticsOptIn', value: boolean) {
    setBusy(field === 'marketingOptIn' ? 'marketing' : 'analytics');
    try {
      const updated = await authApi.updateProfile({ [field]: value });
      setUser(updated);
      if (field === 'analyticsOptIn') await setAnalyticsEnabled(value);
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(null);
    }
  }

  async function exportData() {
    setBusy('export');
    try {
      const json = await authApi.exportMyData();
      await Share.share({ title: 'My 4FG data', message: json });
    } catch (err) {
      Alert.alert(
        'Could not get your data',
        err instanceof Error ? `${err.message}\n\nYou can also download it on 4fgmonitor.com under Settings.` : 'Please try again.',
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()} accessibilityLabel="Back">
          <IconSymbol name="chevron.left" size={20} color={C.accent} />
        </TouchableOpacity>
        <Text style={s.title}>Privacy & data</Text>
      </View>

      {!user ? (
        <View style={s.center}><ActivityIndicator color={C.accent} /></View>
      ) : (
        <ScrollView contentContainerStyle={s.body}>
          <View style={s.card}>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>Offers and gas-saving tips</Text>
                <Text style={s.sub}>Occasional emails from 4FG. Order, account and safety messages come either way.</Text>
              </View>
              {busy === 'marketing' ? <ActivityIndicator color={C.accent} /> : (
                <Switch value={!!user.marketingOptIn} onValueChange={(v) => toggle('marketingOptIn', v)} trackColor={{ true: C.accent }} />
              )}
            </View>
          </View>

          <View style={s.card}>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>Help improve the app</Text>
                <Text style={s.sub}>Records which screens are opened, never what you type. Helps us find what is confusing.</Text>
              </View>
              {busy === 'analytics' ? <ActivityIndicator color={C.accent} /> : (
                <Switch value={user.analyticsOptIn !== false} onValueChange={(v) => toggle('analyticsOptIn', v)} trackColor={{ true: C.accent }} />
              )}
            </View>
          </View>

          <View style={s.card}>
            <Text style={s.label}>Download my data</Text>
            <Text style={s.sub}>
              A copy of everything 4FG holds about you: account, addresses, orders, messages and settings. Passwords and
              codes are never included, and bank account numbers are shortened.
            </Text>
            <TouchableOpacity style={[s.btn, busy === 'export' && { opacity: 0.7 }]} onPress={exportData} disabled={busy === 'export'}>
              {busy === 'export' ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Get a copy</Text>}
            </TouchableOpacity>
          </View>

          <TouchableOpacity onPress={() => router.push('/legal/privacy' as never)} style={{ alignItems: 'center', paddingVertical: 10 }}>
            <Text style={{ color: C.accent, fontWeight: '700' }}>Read the Privacy Policy</Text>
          </TouchableOpacity>
          <Text style={[s.sub, { textAlign: 'center' }]}>
            To correct something, contact support. To delete your account, use Delete account on your account screen.
          </Text>
        </ScrollView>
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
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  label: { color: C.text, fontSize: 15, fontWeight: '700' },
  sub: { color: C.muted, fontSize: 12, lineHeight: 17 },
  btn: { marginTop: 6, backgroundColor: C.accent, borderRadius: 14, paddingVertical: 13, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
