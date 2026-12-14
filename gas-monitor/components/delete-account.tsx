import React, { useEffect, useState } from 'react';
import {
  Text, TouchableOpacity, StyleSheet, TextInput, Alert, Platform,
} from 'react-native';
import { router } from 'expo-router';
import { authApi, type ApiUser, type DeletionCheck } from '@/lib/api';
import { DangerConfirm } from '@/components/danger-confirm';
import { DELETION_STAYS, deletionEffects } from '@/lib/dangerText';
import { getSavedUser } from '@/lib/storage';
import { needsProviderReauth, providerReauth, SignInCancelled } from '@/lib/socialAuth';

const C = {
  card: '#FFFFFF',
  surface: '#F5FBF5',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  red: '#D32F2F',
};

/**
 * "Delete my account" for every role: a quiet link that opens a warning sheet
 * listing what would go (from GET /api/auth/me/deletion-check), then asks for the
 * word DELETE, "I understand" and the password. The backend decides whether the account can be closed
 * (open orders, unpaid earnings, deliveries in progress all block it) and its
 * message is shown as-is.
 */
export function DeleteAccountLink({ businessAccount: _businessAccount = false }: { businessAccount?: boolean }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What deleting would remove, and anything stopping it now (read before asking for the password).
  const [check, setCheck] = useState<DeletionCheck | null>(null);
  // An account made with Google or Apple has no password: it confirms by signing in again.
  const [user, setUser] = useState<ApiUser | null>(null);
  useEffect(() => {
    if (!open) return;
    getSavedUser<ApiUser>().then(setUser).catch(() => {});
    setCheck(null);
    setError(null);
    authApi.deletionCheck().then(setCheck).catch((err) => setError(err?.message ?? 'Could not check your account. Try again.'));
  }, [open]);
  const viaProvider = needsProviderReauth(user);
  const providerName = user?.signInMethods?.apple && Platform.OS === 'ios' ? 'Apple' : 'Google';

  async function confirm() {
    if (!viaProvider && !password) return;
    setBusy(true);
    setError(null);
    try {
      const proof = viaProvider && user ? await providerReauth(user) : { password };
      await authApi.deleteAccount(proof);
      setOpen(false);
      Alert.alert('Account deleted', 'Your account and personal details have been removed.');
      router.replace('/sign-in');
    } catch (err: any) {
      if (err instanceof SignInCancelled) return;
      setError(err?.message ?? 'Could not delete your account. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TouchableOpacity style={s.link} activeOpacity={0.7} onPress={() => { setPassword(''); setOpen(true); }}>
        <Text style={s.linkText}>Delete my account…</Text>
      </TouchableOpacity>

      <DangerConfirm
        visible={open}
        onClose={() => setOpen(false)}
        title="Delete your account?"
        intro="This is permanent. 4FG support cannot bring the account back afterwards."
        loading={!check && !error}
        blocker={check?.blocker?.message ?? null}
        happens={check ? deletionEffects(check) : []}
        stays={DELETION_STAYS}
        confirmWord="DELETE"
        acknowledge="I understand this account and everything listed above will be gone for good."
        confirmLabel={viaProvider ? `Sign in with ${providerName} & delete` : 'Delete my account'}
        busy={busy}
        error={error}
        onConfirm={confirm}
        extraReady={viaProvider || !!password}
        extra={() =>
          viaProvider ? (
            <Text style={s.label}>Last step: you will sign in with {providerName} to prove it is you, and the account is deleted straight after.</Text>
          ) : (
            <>
              <Text style={s.label}>Your password</Text>
              <TextInput
                style={s.input}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                placeholder="Password"
                placeholderTextColor={C.muted + '99'}
              />
            </>
          )
        }
      />
    </>
  );
}

const s = StyleSheet.create({
  link: { alignItems: 'center', paddingVertical: 14 },
  linkText: { color: C.red, fontSize: 13, fontWeight: '600' },

  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 28 },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.border, marginBottom: 14 },
  title: { color: C.text, fontSize: 18, fontWeight: '800', marginBottom: 14 },
  warn: { color: C.muted, fontSize: 13, lineHeight: 19, marginBottom: 14 },
  label: { color: C.muted, fontSize: 12, fontWeight: '600', marginBottom: 6 },
  input: {
    borderWidth: 1, borderColor: C.border, backgroundColor: C.surface,
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, color: C.text, fontSize: 15,
  },
  actions: { flexDirection: 'row', gap: 10, marginTop: 18 },
  cancel: {
    flex: 1, paddingVertical: 14, borderRadius: 12, alignItems: 'center',
    borderWidth: 1, borderColor: C.border, backgroundColor: C.surface,
  },
  cancelText: { color: C.muted, fontSize: 15, fontWeight: '600' },
  delete: { flex: 1, paddingVertical: 14, borderRadius: 12, alignItems: 'center', backgroundColor: C.red },
  deleteText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
