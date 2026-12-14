import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useLocalSearchParams } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { supportApi, type SupportThread } from '@/lib/api';
import { SUPPORT_CATEGORY_LABEL, SUPPORT_STATUS } from '@/components/support-inbox';

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A',
  muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F',
};

/** One conversation with 4FG support (owner and staff with "Contact 4FG support"). */
export default function SupportThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [ticket, setTicket] = useState<SupportThread | null>(null);
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const scroll = useRef<ScrollView>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setTicket(await supportApi.get(id));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load this ticket.');
    }
  }, [id]);

  useEffect(() => {
    void load();
    // A reply from 4FG shows up while the screen is open.
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  async function send() {
    if (!id || !reply.trim()) return;
    setSending(true);
    setError('');
    try {
      setTicket(await supportApi.reply(id, reply.trim()));
      setReply('');
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 100);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send your reply.');
    } finally {
      setSending(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <IconSymbol name="chevron.left" size={22} color={C.text} />
        </TouchableOpacity>
        <Text style={s.title} numberOfLines={1}>{ticket ? `#${ticket.number} ${ticket.subject}` : 'Support'}</Text>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroll} contentContainerStyle={s.body} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
          {!ticket && !error && <ActivityIndicator color={C.accent} />}
          {!!error && <Text style={s.err}>{error}</Text>}
          {ticket && (
            <>
              <View style={[s.pill, { backgroundColor: SUPPORT_STATUS[ticket.status].bg }]}>
                <Text style={[s.pillText, { color: SUPPORT_STATUS[ticket.status].color }]}>{SUPPORT_STATUS[ticket.status].text}</Text>
              </View>
              <Text style={s.muted}>
                {SUPPORT_CATEGORY_LABEL[ticket.category]} · opened by {ticket.requesterName}
                {ticket.openedByRole ? ` (${ticket.openedByRole})` : ''}
              </Text>
              {ticket.messages.map((m) => (
                <View key={m.id} style={[s.msg, m.fromBusiness ? s.mine : s.theirs]}>
                  <Text style={s.msgMeta}>
                    {m.fromBusiness || m.authorName === '4FG support' ? m.authorName : `${m.authorName} · 4FG support`} ·{' '}
                    {new Date(m.createdAt).toLocaleString()}
                  </Text>
                  <Text style={s.msgBody}>{m.body}</Text>
                </View>
              ))}
            </>
          )}
        </ScrollView>
        {ticket && ticket.status !== 'CLOSED' ? (
          <View style={s.composer}>
            <TextInput
              style={s.input}
              value={reply}
              onChangeText={setReply}
              placeholder={ticket.status === 'RESOLVED' ? 'Not sorted? Reply to reopen it' : 'Write a reply'}
              placeholderTextColor={C.muted}
              multiline
              maxLength={4000}
            />
            <TouchableOpacity style={[s.send, (!reply.trim() || sending) && { opacity: 0.5 }]} onPress={send} disabled={!reply.trim() || sending}>
              {sending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.sendText}>Send</Text>}
            </TouchableOpacity>
          </View>
        ) : ticket ? (
          <Text style={[s.muted, { padding: 16 }]}>This ticket is closed. Open a new one if you still need help.</Text>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  title: { flex: 1, fontSize: 17, fontWeight: '700', color: C.text },
  body: { padding: 16, gap: 10, paddingBottom: 24 },
  err: { color: C.red, fontSize: 13 },
  muted: { fontSize: 12, color: C.muted },
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pillText: { fontSize: 12, fontWeight: '700' },
  msg: { borderRadius: 14, padding: 12, borderWidth: 1 },
  mine: { marginLeft: 32, backgroundColor: C.accentLight, borderColor: '#CFE6CF' },
  theirs: { marginRight: 32, backgroundColor: C.card, borderColor: C.border },
  msgMeta: { fontSize: 11, color: C.muted, marginBottom: 4 },
  msgBody: { fontSize: 14, color: C.text, lineHeight: 20 },
  composer: { flexDirection: 'row', gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.card },
  input: { flex: 1, maxHeight: 120, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, color: C.text, backgroundColor: C.surface },
  send: { backgroundColor: C.accent, borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center' },
  sendText: { color: '#fff', fontWeight: '700' },
});
