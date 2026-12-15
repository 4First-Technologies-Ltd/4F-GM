import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { authApi, type ReferralInfo } from '@/lib/api';

const C = { bg: '#EDF7ED', card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8' };

/**
 * Invite friends (referrals): share your code; when a friend who signed up with it
 * pays for their first order, they get a free delivery; you earn one for every 10 friends who order.
 */
export default function InviteScreen() {
  const [info, setInfo] = useState<ReferralInfo | null>(null);
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    authApi.referral().then(setInfo).catch((e) => setError(e instanceof Error ? e.message : 'Could not load your invite code.'));
  }, []));

  async function share() {
    if (!info) return;
    try {
      await Share.share({ message: info.shareText });
    } catch {
      Alert.alert('Could not open sharing', `Your code is ${info.code}`);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()} accessibilityLabel="Back">
          <IconSymbol name="chevron.left" size={20} color={C.accent} />
        </TouchableOpacity>
        <Text style={s.title}>Invite friends</Text>
      </View>
      <ScrollView contentContainerStyle={s.body}>
        <View style={s.card}>
          <Text style={s.big}>Invite friends, earn free deliveries</Text>
          <Text style={s.sub}>
            Your friend gets a free delivery on their first order. For every 10 friends who sign up with your code and pay for their first order, you get a free delivery too.
          </Text>
          {!info && !error && <ActivityIndicator color={C.accent} />}
          {!!error && <Text style={{ color: '#D32F2F' }}>{error}</Text>}
          {info && (
            <>
              <View style={s.codeBox}>
                <Text style={s.code} selectable>{info.code}</Text>
              </View>
              <TouchableOpacity style={s.btn} onPress={share}>
                <Text style={s.btnText}>Share my code</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
        {info && (
          <View style={s.card}>
            <Row label="Free deliveries waiting" value={String(info.freeDeliveryCredits)} />
            <Row label="Friends who joined" value={String(info.invited)} />
            <Row label="Friends who ordered" value={String(info.rewarded)} />
            {!!info.untilNextCredit && <Row label="Friends to your next free delivery" value={String(info.untilNextCredit)} />}
            <Text style={s.sub}>Use a free delivery by ticking it on the order screen.</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <Text style={{ color: C.muted, fontSize: 14 }}>{label}</Text>
      <Text style={{ color: C.text, fontSize: 14, fontWeight: '700' }}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  back: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 20, fontWeight: '800' },
  body: { paddingHorizontal: 20, gap: 12, paddingBottom: 32 },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 10 },
  big: { color: C.text, fontSize: 17, fontWeight: '800' },
  sub: { color: C.muted, fontSize: 13, lineHeight: 18 },
  codeBox: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.accent, borderRadius: 14, paddingVertical: 14, alignItems: 'center', backgroundColor: C.accentLight },
  code: { color: C.accent, fontSize: 24, fontWeight: '800', letterSpacing: 3 },
  btn: { backgroundColor: C.accent, borderRadius: 14, paddingVertical: 13, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});
