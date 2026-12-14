import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  KeyboardAvoidingView, ScrollView, Platform, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { authApi } from '@/lib/api';
import { NetworkStatusDot } from '@/components/network-status-dot';
import { LegalConsent } from '@/components/legal-consent';
import { SignUpTabs } from '@/components/signup-tabs';
import { setReferralCode, useLegalConsent } from '@/lib/legal-consent';
import { OptionPicker } from '@/components/option-picker';
import { CATEGORY_LABEL, setSignupAbout, type CustomerCategory } from '@/lib/customerProfile';
import { NIGERIAN_STATES, stateLabel } from '@/constants/nigeria-states';
import { BadgeMark } from '@/components/badge-mark';
import { SocialSignIn } from '@/components/social-sign-in';

const C = {
  bg: '#FFFFFF',
  surface: '#F8FCF8',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  border: '#E0EEE0',
  borderFocus: '#2D7450',
  red: '#D32F2F',
};

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  autoCapitalize,
  secure,
  onToggleSecure,
  error,
  autoComplete,
  textContentType,
}: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'email-address';
  autoCapitalize?: 'none' | 'words' | 'characters';
  secure?: boolean;
  onToggleSecure?: () => void;
  error?: string;
  autoComplete?: 'email' | 'new-password' | 'name';
  textContentType?: 'emailAddress' | 'newPassword' | 'name';
}) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={sf.wrap}>
      <Text style={sf.label}>{label}</Text>
      <View style={[
        sf.row,
        focused && sf.rowFocused,
        !!error && sf.rowError,
      ]}>
        <TextInput
          style={sf.input}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={C.muted + '99'}
          keyboardType={keyboardType ?? 'default'}
          autoCapitalize={autoCapitalize ?? 'none'}
          autoCorrect={false}
          secureTextEntry={secure}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          autoComplete={autoComplete}
          textContentType={textContentType}
        />
        {onToggleSecure && (
          <TouchableOpacity
            onPress={onToggleSecure}
            activeOpacity={0.7}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <IconSymbol
              name={secure ? 'eye.fill' : 'eye.slash.fill'}
              size={18}
              color={C.muted}
            />
          </TouchableOpacity>
        )}
      </View>
      {!!error && <Text style={sf.error}>{error}</Text>}
    </View>
  );
}

export default function SignUpScreen() {
  const consent = useLegalConsent();
  const [aboutCategory, setAboutCategory] = useState<CustomerCategory | null>(null);
  const [aboutState, setAboutState] = useState<string | null>(null);
  const [consentInvalid, setConsentInvalid] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [nameErr, setNameErr] = useState('');
  const [emailErr, setEmailErr] = useState('');
  const [pwdErr, setPwdErr] = useState('');
  const [apiErr, setApiErr] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSignUp() {
    let valid = true;
    setApiErr('');

    if (!name.trim()) { setNameErr('Name is required'); valid = false; }
    else setNameErr('');

    if (!email.trim()) { setEmailErr('Email is required'); valid = false; }
    else if (!/\S+@\S+\.\S+/.test(email)) { setEmailErr('Enter a valid email'); valid = false; }
    else setEmailErr('');

    if (!password) { setPwdErr('Password is required'); valid = false; }
    else if (password.length < 6) { setPwdErr('At least 6 characters'); valid = false; }
    else setPwdErr('');

    if (!consent.all) { setConsentInvalid(true); setApiErr('Please read and accept the Terms and Conditions and the Privacy Policy, and confirm you are 18 or older, to continue.'); valid = false; }

    if (!valid) return;

    setLoading(true);
    try {
      const result = await authApi.register(name.trim(), email.trim(), password);
      router.replace({ pathname: '/verify-email', params: { email: result.email } });
    } catch (err) {
      setApiErr(err instanceof Error ? err.message : 'Registration failed. Try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <NetworkStatusDot />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={s.container}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View style={s.header}>
            <View style={s.badge}>
              <BadgeMark />
            </View>
            <Text style={s.title}>Create Account</Text>
            <Text style={s.subtitle}>Start monitoring your gas today</Text>
          </View>

          <SignUpTabs category="CONSUMER" />

          {/* Form */}
          <View style={s.form}>
            <Field
              label="Full name"
              value={name}
              onChangeText={setName}
              placeholder="Jane Smith"
              autoCapitalize="words"
              error={nameErr}
              autoComplete="name"
              textContentType="name"
            />
            <Field
              label="Email address"
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              keyboardType="email-address"
              error={emailErr}
              autoComplete="email"
              textContentType="emailAddress"
            />
            <Field
              label="Password"
              value={password}
              onChangeText={setPassword}
              placeholder="Min. 6 characters"
              secure={!showPwd}
              onToggleSecure={() => setShowPwd((p) => !p)}
              error={pwdErr}
              autoComplete="new-password"
              textContentType="newPassword"
            />
            <Field
              label="Referral code (optional)"
              value={consent.referral}
              onChangeText={(t) => setReferralCode(t.toUpperCase())}
              placeholder="e.g. 4FGAB12CD"
              autoCapitalize="characters"
            />
            {/* Two optional questions (data framework §4.1), sent with register(). */}
            <OptionPicker
              label="You are buying for (optional)"
              value={aboutCategory}
              options={(Object.keys(CATEGORY_LABEL) as CustomerCategory[]).map((v) => ({ value: v, label: CATEGORY_LABEL[v] }))}
              onChange={(v) => { setAboutCategory(v); setSignupAbout({ customerCategory: v }); }}
              allowNone="Prefer not to say"
            />
            <OptionPicker
              label="State (optional)"
              value={aboutState}
              options={NIGERIAN_STATES.map((x) => ({ value: x, label: stateLabel(x) }))}
              onChange={(v) => { setAboutState(v); setSignupAbout({ state: v }); }}
              allowNone="Prefer not to say"
            />
          </View>

          <LegalConsent invalid={consentInvalid} />

          {/* API error */}
          {!!apiErr && (
            <View style={s.apiErrBox}>
              <Text style={s.apiErrText}>{apiErr}</Text>
            </View>
          )}

          {/* Create Account button */}
          <TouchableOpacity
            style={[s.primaryBtn, loading && { opacity: 0.7 }]}
            activeOpacity={0.85}
            onPress={handleSignUp}
            disabled={loading}
          >
            {loading
              ? <ActivityIndicator color="#fff" />
              : <Text style={s.primaryBtnText}>Create Account</Text>}
          </TouchableOpacity>

          {/* Or sign up with Apple / Google (uses the Terms accepted above, or asks for them) */}
          <View style={{ marginTop: 16 }}>
            <SocialSignIn tab="CONSUMER" onError={setApiErr} />
          </View>

          {/* Sign in link */}
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => router.replace('/sign-in')}
            style={s.switchLink}
          >
            <Text style={s.switchText}>
              Already have an account?{'  '}
              <Text style={{ color: C.accent, fontWeight: '700' }}>Sign In</Text>
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ── Field styles ──────────────────────────────────────────────────────────────
const sf = StyleSheet.create({
  wrap: { gap: 6 },
  label: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: C.border,
    borderRadius: 14,
    backgroundColor: C.surface,
    paddingHorizontal: 16,
    height: 52,
    gap: 10,
  },
  rowFocused: {
    borderColor: C.borderFocus,
    backgroundColor: C.accentLight + '55',
  },
  rowError: {
    borderColor: C.red,
    backgroundColor: '#FFF5F5',
  },
  input: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    paddingVertical: 0,
  },
  error: {
    color: C.red,
    fontSize: 12,
    marginTop: 2,
  },
});

// ── Role tabs styles ──────────────────────────────────────────────────────────
// ── Screen styles ─────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 28,
    paddingBottom: 32,
  },

  header: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 24,
  },
  badge: {
    width: 64,
    height: 64,
    borderRadius: 18,
    backgroundColor: C.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: C.accent,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.30,
    shadowRadius: 14,
    elevation: 6,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  title: {
    color: C.text,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
    marginTop: 4,
  },
  subtitle: {
    color: C.muted,
    fontSize: 14,
  },

  form: { gap: 18 },

  terms: {
    color: C.muted,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 20,
    paddingHorizontal: 8,
  },

  apiErrBox: {
    backgroundColor: '#FFF0F0',
    borderWidth: 1,
    borderColor: '#D32F2F55',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 16,
  },
  apiErrText: {
    color: '#D32F2F',
    fontSize: 13,
    textAlign: 'center',
  },

  primaryBtn: {
    marginTop: 16,
    backgroundColor: C.accent,
    borderRadius: 28,
    paddingVertical: 16,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.2,
  },

  switchLink: {
    alignItems: 'center',
    paddingVertical: 20,
  },
  switchText: {
    color: C.muted,
    fontSize: 14,
  },
});
