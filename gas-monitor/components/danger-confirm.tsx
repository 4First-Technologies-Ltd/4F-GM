import React, { useEffect, useState, type ReactNode } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Modal, TextInput, KeyboardAvoidingView, ScrollView, Switch, ActivityIndicator,
} from 'react-native';

const C = {
  card: '#FFFFFF',
  surface: '#F5FBF5',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  red: '#D32F2F',
  amberBg: '#FFF4DB',
  amber: '#8A5A00',
};

/**
 * "Are you sure" sheet for something hard to undo (closing a branch, deleting an
 * account). Lists what happens and what stays, shows anything that stops it now,
 * and only enables the button once the confirmation word is typed and "I understand"
 * is on. `extra` (a password box, say) comes last and is told whether the rest is ready.
 * Website twin: gas-monitor-web-v2/components/common/DangerConfirm.tsx.
 */
export function DangerConfirm({
  visible,
  onClose,
  title,
  intro,
  loading = false,
  blocker,
  happens,
  stays,
  confirmWord,
  acknowledge,
  confirmLabel,
  busy = false,
  error,
  onConfirm,
  extra,
  extraReady = true,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  intro?: string;
  loading?: boolean;
  blocker?: string | null;
  happens: string[];
  stays?: string[];
  confirmWord: string;
  acknowledge: string;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onConfirm?: () => void;
  extra?: (ready: boolean) => ReactNode;
  extraReady?: boolean;
}) {
  const [typed, setTyped] = useState('');
  const [ack, setAck] = useState(false);
  useEffect(() => {
    if (visible) { setTyped(''); setAck(false); }
  }, [visible]);

  const matches = typed.trim().toLowerCase() === confirmWord.trim().toLowerCase();
  const ready = !loading && !blocker && matches && ack;
  const close = () => { if (!busy) onClose(); };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={s.overlay}>
        <View style={s.sheet}>
          <View style={s.handle} />
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 8 }}>
            <Text style={s.title}>⚠️  {title}</Text>
            {!!intro && <Text style={s.intro}>{intro}</Text>}

            {loading ? (
              <View style={s.loading}><ActivityIndicator color={C.muted} /><Text style={s.muted}>Checking what this affects…</Text></View>
            ) : (
              <>
                {!!blocker && (
                  <View style={s.blocker}>
                    <Text style={s.blockerTitle}>You can&rsquo;t do this yet</Text>
                    <Text style={s.blockerText}>{blocker}</Text>
                  </View>
                )}
                {happens.length > 0 && (
                  <>
                    <Text style={s.section}>What happens</Text>
                    {happens.map((h, i) => <Text key={i} style={s.item}>•  {h}</Text>)}
                  </>
                )}
                {!!stays?.length && (
                  <>
                    <Text style={s.section}>What stays</Text>
                    {stays.map((h, i) => <Text key={i} style={[s.item, { color: C.muted }]}>•  {h}</Text>)}
                  </>
                )}
              </>
            )}

            {!loading && !blocker && (
              <View style={s.confirmBox}>
                <Text style={s.label}>Type <Text style={{ fontWeight: '800', color: C.text }}>{confirmWord}</Text> to confirm</Text>
                <TextInput
                  style={s.input}
                  value={typed}
                  onChangeText={setTyped}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!busy}
                  placeholder={confirmWord}
                  placeholderTextColor={C.muted + '66'}
                />
                <View style={s.ackRow}>
                  <Switch value={ack} onValueChange={(v: boolean) => setAck(v)} disabled={busy} trackColor={{ true: C.red }} />
                  <Text style={s.ackText}>{acknowledge}</Text>
                </View>
                {extra?.(ready)}
              </View>
            )}

            {!!error && <Text style={s.error}>{error}</Text>}
          </ScrollView>

          <View style={s.actions}>
            <TouchableOpacity style={s.cancel} onPress={close} activeOpacity={0.7}>
              <Text style={s.cancelText}>{blocker ? 'Close' : 'Keep it'}</Text>
            </TouchableOpacity>
            {!!onConfirm && !blocker && (
              <TouchableOpacity
                style={[s.danger, (!ready || !extraReady || busy) && { opacity: 0.4 }]}
                onPress={onConfirm}
                disabled={!ready || !extraReady || busy}
                activeOpacity={0.85}
              >
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.dangerText}>{confirmLabel}</Text>}
              </TouchableOpacity>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 28, maxHeight: '92%' },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.border, marginBottom: 14 },
  title: { color: C.text, fontSize: 18, fontWeight: '800', marginBottom: 6 },
  intro: { color: C.muted, fontSize: 13, lineHeight: 19, marginBottom: 10 },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 16 },
  muted: { color: C.muted, fontSize: 13 },
  blocker: { backgroundColor: C.amberBg, borderRadius: 12, padding: 12, marginBottom: 10 },
  blockerTitle: { color: C.amber, fontWeight: '700', fontSize: 13, marginBottom: 2 },
  blockerText: { color: C.amber, fontSize: 13, lineHeight: 19 },
  section: { color: C.text, fontSize: 13, fontWeight: '700', marginTop: 10, marginBottom: 4 },
  item: { color: C.text, fontSize: 13, lineHeight: 19, marginBottom: 4 },
  confirmBox: { borderWidth: 1, borderColor: C.red + '44', backgroundColor: C.red + '08', borderRadius: 12, padding: 12, marginTop: 14, gap: 8 },
  label: { color: C.muted, fontSize: 12, fontWeight: '600' },
  input: {
    borderWidth: 1, borderColor: C.border, backgroundColor: C.surface,
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, color: C.text, fontSize: 15,
  },
  ackRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ackText: { flex: 1, color: C.text, fontSize: 13, lineHeight: 18 },
  error: { color: C.red, fontSize: 13, marginTop: 10 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  cancel: {
    flex: 1, paddingVertical: 14, borderRadius: 12, alignItems: 'center',
    borderWidth: 1, borderColor: C.border, backgroundColor: C.surface,
  },
  cancelText: { color: C.muted, fontSize: 15, fontWeight: '600' },
  danger: { flex: 1, paddingVertical: 14, borderRadius: 12, alignItems: 'center', backgroundColor: C.red },
  dangerText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
