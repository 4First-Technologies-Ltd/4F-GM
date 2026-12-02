import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { authApi, ApiRequestError, type ApiUser, type SocialSignInResult, type UserRole } from '@/lib/api';
import { homeRouteFor } from '@/lib/homeRoute';
import { useLegalConsent } from '@/lib/legal-consent';
import { appleAvailable, getAppleCredential, getGoogleIdToken, googleAvailable, SignInCancelled, type AppleCredential } from '@/lib/socialAuth';
import { LegalConsent } from '@/components/legal-consent';

const C = { accent: '#2D7450', text: '#1A2E1A', muted: '#7A9A7A', border: '#E0EEE0', red: '#D32F2F', surface: '#F8FCF8' };

/** The sign-in tab chosen. Managers sign in on Vendor, logistics companies on Rider. */
type Tab = Extract<UserRole, 'CONSUMER' | 'VENDOR' | 'RIDER'>;
const TAB_ROLES: Record<Tab, UserRole[]> = {
  CONSUMER: ['CONSUMER'],
  VENDOR: ['VENDOR', 'BRANCH_MANAGER'],
  RIDER: ['RIDER', 'LOGISTICS_COMPANY'],
};

/**
 * After Google/Apple sign-in, open the experience the person chose on the tab:
 * the account's own role if it matches, a role it already holds (switch to it),
 * or the form that adds that role to the account (vendor / rider).
 */
async function routeFor(user: ApiUser, tab: Tab) {
  const wanted = TAB_ROLES[tab];
  if (wanted.includes(user.role)) return router.replace(homeRouteFor(user));
  const held = wanted.find((r) => user.roles?.some((x) => x.role === r && x.canSwitch));
  if (held) {
    try {
      return router.replace(homeRouteFor(await authApi.switchRole(held)));
    } catch {
      return router.replace(homeRouteFor(user));
    }
  }
  if (tab === 'VENDOR' || tab === 'RIDER') return router.replace({ pathname: '/become-role', params: { role: tab } });
  return router.replace(homeRouteFor(user));
}

type Pending = { kind: 'google'; idToken: string } | { kind: 'apple'; cred: AppleCredential };

/**
 * "Continue with Apple" / "Continue with Google" for the sign-in and sign-up
 * screens. A first-time person must accept the Terms before an account is made:
 * the server says TERMS_REQUIRED, and the read-to-accept rows appear here, then
 * the same token is sent again.
 */
export function SocialSignIn({ tab, onError }: { tab: Tab; onError: (message: string) => void }) {
  const consent = useLegalConsent();
  const [server, setServer] = useState<{ google: boolean; apple: boolean } | null>(null);
  const [apple, setApple] = useState(false);
  const [busy, setBusy] = useState<'google' | 'apple' | null>(null);
  const [needsTerms, setNeedsTerms] = useState(false);
  const [termsInvalid, setTermsInvalid] = useState(false);
  const pending = useRef<Pending | null>(null);

  useEffect(() => {
    let live = true;
    authApi.socialConfig().then((c) => live && setServer(c)).catch(() => live && setServer({ google: false, apple: false }));
    appleAvailable().then((ok) => live && setApple(ok));
    return () => { live = false; };
  }, []);

  const showGoogle = !!server?.google && googleAvailable();
  const showApple = !!server?.apple && apple;
  if (!showGoogle && !showApple) return null;

  async function send(p: Pending, acceptedTerms: boolean): Promise<SocialSignInResult> {
    return p.kind === 'google'
      ? authApi.signInWithGoogle(p.idToken, acceptedTerms)
      : authApi.signInWithApple(p.cred, acceptedTerms);
  }

  async function finish(p: Pending, acceptedTerms: boolean) {
    try {
      const res = await send(p, acceptedTerms);
      pending.current = null;
      setNeedsTerms(false);
      await routeFor(res.user, tab);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.code === 'TERMS_REQUIRED' || err.code === 'TERMS_OUTDATED')) {
        pending.current = p;
        setNeedsTerms(true);
        return;
      }
      onError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    }
  }

  async function start(kind: 'google' | 'apple') {
    onError('');
    setBusy(kind);
    try {
      const p: Pending = kind === 'google'
        ? { kind, idToken: await getGoogleIdToken() }
        : { kind, cred: await getAppleCredential() };
      // On the sign-up screen the Terms may already be accepted.
      await finish(p, consent.all);
    } catch (err) {
      if (!(err instanceof SignInCancelled)) onError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  async function agree() {
    if (!consent.all) return setTermsInvalid(true);
    const p = pending.current;
    if (!p) return setNeedsTerms(false);
    setBusy(p.kind);
    try {
      await finish(p, true);
    } finally {
      setBusy(null);
    }
  }

  if (needsTerms) {
    return (
      <View style={s.terms}>
        <Text style={s.termsTitle}>One more step</Text>
        <Text style={s.termsBody}>
          There is no 4FG account for this {pending.current?.kind === 'apple' ? 'Apple ID' : 'Google account'} yet.
          Read and accept the Terms and Privacy Policy to create one.
        </Text>
        <LegalConsent invalid={termsInvalid} />
        <TouchableOpacity style={[s.agree, (!consent.all || !!busy) && { opacity: 0.6 }]} onPress={agree} disabled={!!busy} activeOpacity={0.85}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.agreeText}>Agree and create account</Text>}
        </TouchableOpacity>
        <TouchableOpacity onPress={() => { pending.current = null; setNeedsTerms(false); }} style={s.cancel} activeOpacity={0.7}>
          <Text style={s.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const AppleButton = showApple ? loadAppleButton() : null;

  return (
    <View style={s.wrap}>
      {showApple && AppleButton && (
        <View style={busy ? { opacity: 0.6 } : undefined} pointerEvents={busy ? 'none' : 'auto'}>
          <AppleButton.AppleAuthenticationButton
            buttonType={AppleButton.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={AppleButton.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={28}
            style={s.appleBtn}
            onPress={() => start('apple')}
          />
        </View>
      )}
      {showGoogle && (
        <TouchableOpacity
          style={[s.googleBtn, !!busy && { opacity: 0.6 }]}
          onPress={() => start('google')}
          disabled={!!busy}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Continue with Google"
        >
          {busy === 'google'
            ? <ActivityIndicator color={C.text} />
            : (
              <>
                <FontAwesome name="google" size={18} color="#4285F4" />
                <Text style={s.googleText}>Continue with Google</Text>
              </>
            )}
        </TouchableOpacity>
      )}
    </View>
  );
}

function loadAppleButton(): typeof import('expo-apple-authentication') | null {
  if (Platform.OS !== 'ios') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-apple-authentication');
  } catch {
    return null;
  }
}

const s = StyleSheet.create({
  wrap: { gap: 12 },
  appleBtn: { width: '100%', height: 52 },
  googleBtn: {
    height: 52, borderRadius: 28, borderWidth: 1.5, borderColor: C.border, backgroundColor: '#FFFFFF',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
  },
  googleText: { color: C.text, fontSize: 15, fontWeight: '600' },
  terms: { borderWidth: 1.5, borderColor: C.border, borderRadius: 16, padding: 16, backgroundColor: C.surface },
  termsTitle: { color: C.text, fontSize: 16, fontWeight: '800' },
  termsBody: { color: C.muted, fontSize: 13, lineHeight: 19, marginTop: 6 },
  agree: { marginTop: 16, backgroundColor: C.accent, borderRadius: 28, paddingVertical: 14, alignItems: 'center' },
  agreeText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  cancel: { alignItems: 'center', paddingTop: 12 },
  cancelText: { color: C.muted, fontSize: 14, fontWeight: '600' },
});
