import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator, Alert, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { supportApi, type SupportCategory, type SupportStatus, type SupportTicket } from '@/lib/api';

/**
 * The business's conversations with the 4FG team (business support inbox; website twin:
 * gas-monitor-web-v2 components/support/BusinessSupport.tsx). Used by the owner's drawer
 * screen and the staff Support tab. Tapping a ticket opens /support/[id].
 */

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A',
  muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F', amber: '#B45309', amberLight: '#FEF3E2',
};

export const SUPPORT_CATEGORY_LABEL: Record<SupportCategory, string> = {
  ORDER: 'An order',
  PAYMENT: 'Payments and payouts',
  DELIVERY: 'Delivery and riders',
  ACCOUNT: 'My account or team',
  VENDOR: 'Listings and my business',
  ACCESSORY: 'Accessories and equipment',
  SERVICE: 'Service visits',
  SAFETY: 'A safety concern',
  DEVICE: 'A 4FG Monitor',
  MEASUREMENT: 'Gas quantity or readings',
  OTHER: 'Something else',
};

export const SUPPORT_STATUS: Record<SupportStatus, { text: string; color: string; bg: string }> = {
  OPEN: { text: 'Waiting for 4FG', color: C.amber, bg: C.amberLight },
  PENDING: { text: '4FG replied', color: '#1D4ED8', bg: '#E0ECFF' },
  RESOLVED: { text: 'Resolved', color: C.accent, bg: C.accentLight },
  CLOSED: { text: 'Closed', color: C.muted, bg: C.surface },
};

export function SupportInbox() {
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [composing, setComposing] = useState(false);
  const [category, setCategory] = useState<SupportCategory>('OTHER');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      setTickets(await supportApi.list());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your tickets.');
      setTickets((t) => t ?? []);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function send() {
    if (subject.trim().length < 4) return Alert.alert('Subject needed', 'Give it a short subject.');
    if (message.trim().length < 10) return Alert.alert('More detail', 'Tell us a little more (at least 10 characters).');
    setSending(true);
    try {
      const t = await supportApi.open({ subject: subject.trim(), category, message: message.trim() });
      setComposing(false);
      setSubject('');
      setMessage('');
      router.push(`/support/${t.id}` as never);
    } catch (e) {
      Alert.alert('Could not send it', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={s.body}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} />}
    >
      <Text style={s.lead}>
        Ask the 4FG Monitor team about orders, payouts, deliveries or your account. Everyone on your team who handles support sees these.
      </Text>

      {composing ? (
        <View style={s.card}>
          <Text style={s.cardTitle}>What do you need help with?</Text>
          <View style={s.chips}>
            {(Object.keys(SUPPORT_CATEGORY_LABEL) as SupportCategory[]).map((c) => (
              <TouchableOpacity key={c} onPress={() => setCategory(c)} style={[s.chip, category === c && s.chipOn]}>
                <Text style={[s.chipText, category === c && s.chipTextOn]}>{SUPPORT_CATEGORY_LABEL[c]}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput style={s.input} value={subject} onChangeText={setSubject} placeholder="Subject" placeholderTextColor={C.muted} />
          <TextInput
            style={[s.input, { minHeight: 110, textAlignVertical: 'top' }]}
            value={message}
            onChangeText={setMessage}
            placeholder="What happened, and what would you like us to do?"
            placeholderTextColor={C.muted}
            multiline
            maxLength={4000}
          />
          <View style={s.row}>
            <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={() => setComposing(false)} disabled={sending}>
              <Text style={s.btnGhostText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.btn, sending && { opacity: 0.7 }]} onPress={send} disabled={sending}>
              {sending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnText}>Send to 4FG</Text>}
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <TouchableOpacity style={s.newBtn} onPress={() => setComposing(true)} activeOpacity={0.85}>
          <Text style={s.btnText}>New ticket</Text>
        </TouchableOpacity>
      )}

      {!!error && <Text style={s.err}>{error}</Text>}
      {tickets === null && <ActivityIndicator color={C.accent} style={{ marginTop: 24 }} />}
      {tickets?.length === 0 && !error && <Text style={s.muted}>No tickets yet.</Text>}

      {tickets?.map((t) => (
        <TouchableOpacity key={t.id} style={s.card} activeOpacity={0.85} onPress={() => router.push(`/support/${t.id}` as never)}>
          <View style={s.rowBetween}>
            <Text style={[s.cardTitle, { flex: 1 }]} numberOfLines={2}>
              <Text style={{ color: C.muted }}>#{t.number} </Text>
              {t.subject}
            </Text>
            <View style={[s.pill, { backgroundColor: SUPPORT_STATUS[t.status].bg }]}>
              <Text style={[s.pillText, { color: SUPPORT_STATUS[t.status].color }]}>{SUPPORT_STATUS[t.status].text}</Text>
            </View>
          </View>
          <Text style={s.muted}>
            {SUPPORT_CATEGORY_LABEL[t.category]} · {t.requesterName}
            {t.openedByRole ? ` (${t.openedByRole})` : ''}
          </Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  body: { padding: 16, gap: 12, paddingBottom: 40 },
  lead: { fontSize: 13, color: C.muted, lineHeight: 19 },
  card: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: C.text },
  muted: { fontSize: 12, color: C.muted },
  err: { fontSize: 13, color: C.red },
  row: { flexDirection: 'row', gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { fontSize: 12, color: C.text },
  chipTextOn: { color: '#fff', fontWeight: '700' },
  input: { borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 12, fontSize: 14, color: C.text, backgroundColor: C.surface },
  btn: { flex: 1, backgroundColor: C.accent, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  btnGhost: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  btnGhostText: { color: C.text, fontWeight: '600', fontSize: 14 },
  newBtn: { backgroundColor: C.accent, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
});
