import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { authApi, type ApiUser } from '@/lib/api';

const C = { text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450', border: '#E0EEE0', surface: '#F5FBF5', red: '#D32F2F' };

/**
 * "Verified" badge, or a Verify link that texts a 6-digit code to the number in the
 * phone field and checks it (backend lib/phoneVerification.ts). Shown under the phone
 * field of the profile screen.
 */
export function VerifyPhone({ user, phone, onVerified }: { user: ApiUser | null; phone: string; onVerified: (u: ApiUser) => void }) {
  const [step, setStep] = useState<'idle' | 'code'>('idle');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const unchanged = phone.trim() === (user?.phone ?? '').trim();
  if (user?.phoneVerifiedAt && unchanged) return <Text style={s.ok}>✓ Verified</Text>;
  if (!phone.trim()) return null;

  async function send() {
    setBusy(true);
    setMsg('');
    try {
      const r = await authApi.sendPhoneCode(phone.trim());
      setStep('code');
      setMsg(`We sent a code to ${r.phone}.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not send the code.');
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setMsg('');
    try {
      onVerified(await authApi.verifyPhone(code.trim()));
      setStep('idle');
      setCode('');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not check the code.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 6, marginTop: 4 }}>
      {step === 'idle' ? (
        <TouchableOpacity onPress={send} disabled={busy}>
          {busy ? <ActivityIndicator color={C.accent} /> : <Text style={s.link}>Verify this number by SMS</Text>}
        </TouchableOpacity>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput
            style={s.input}
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            placeholder="6-digit code"
            placeholderTextColor={C.muted}
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
          />
          <TouchableOpacity style={[s.btn, (code.length !== 6 || busy) && { opacity: 0.5 }]} disabled={code.length !== 6 || busy} onPress={verify}>
            <Text style={s.btnText}>Confirm</Text>
          </TouchableOpacity>
        </View>
      )}
      {!!msg && <Text style={[s.hint, /could not|not right|expired|too many|wait|not available/i.test(msg) && { color: C.red }]}>{msg}</Text>}
      {step === 'code' && (
        <TouchableOpacity onPress={send} disabled={busy}>
          <Text style={s.hint}>Send a new code</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  ok: { color: C.accent, fontSize: 12, fontWeight: '700', marginTop: 4 },
  link: { color: C.accent, fontSize: 13, fontWeight: '700' },
  hint: { color: C.muted, fontSize: 12 },
  input: { flex: 1, borderWidth: 1.5, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, minHeight: 42, color: C.text, backgroundColor: C.surface, letterSpacing: 4 },
  btn: { backgroundColor: C.accent, borderRadius: 12, paddingHorizontal: 16, justifyContent: 'center' },
  btnText: { color: '#fff', fontWeight: '700' },
});
