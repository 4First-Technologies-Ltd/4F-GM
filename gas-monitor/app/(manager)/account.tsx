import React, { useCallback, useState } from 'react';
import { ReplayTourLink } from '@/components/tour/ReplayTourLink';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Alert, Switch, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useFocusEffect } from 'expo-router';
import { ApiUser, OpeningHours, authApi, vendorApi } from '@/lib/api';
import { getSavedUser } from '@/lib/storage';
import { DeleteAccountLink } from '@/components/delete-account';
import { ReportBugLink } from '@/components/report-bug';
import { HelpLink } from '@/components/help-link';
import { SafetyLink } from '@/components/safety-link';
import { PrivacyLink } from '@/components/privacy-link';
import { SwitchRoleLink } from '@/components/role-switcher';
import { OpeningHoursEditor, hoursError, hoursSummary } from '@/components/opening-hours-editor';
import { clearVendorAccess, useVendorAccess } from '@/lib/vendorAccess';

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A',
  accent: '#2D7450', red: '#D32F2F', amber: '#B45309',
};

/**
 * A staff member's account (vendor staff roles): their business, role and branches, with
 * the pause switch ("Pause orders") and opening hours ("Edit opening hours") when the role
 * allows them. Everything else about a branch stays with the owner.
 */
export default function StaffAccountScreen() {
  const [user, setUser] = useState<ApiUser | null>(null);
  const { access, can, refresh } = useVendorAccess();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; hours: OpeningHours | null } | null>(null);

  useFocusEffect(useCallback(() => { getSavedUser<ApiUser>().then(setUser); }, []));

  async function run(id: string, fn: () => Promise<unknown>) {
    setBusyId(id);
    try {
      await fn();
      await refresh();
      return true;
    } catch (err) {
      Alert.alert('Could not update the branch', err instanceof Error ? err.message : 'Please try again.');
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function saveHours() {
    if (!editing) return;
    const bad = hoursError(editing.hours);
    if (bad) return Alert.alert('Check the hours', bad);
    // Only the hours are sent: staff may change nothing else about a branch.
    if (await run(editing.id, () => vendorApi.updateBranch(editing.id, { openingHours: editing.hours }))) setEditing(null);
  }

  function signOut() {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          await authApi.logout();
          clearVendorAccess();
          router.replace('/sign-in');
        },
      },
    ]);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <Text style={s.title}>Account</Text>
        <Text style={s.sub}>{user ? `${user.name} · ${user.email}` : ''}</Text>
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        {access && (
          <View style={s.card}>
            <Text style={s.cardTitle}>{access.business.businessName}</Text>
            <Text style={s.muted}>Your role: {access.role?.name ?? 'Staff'}</Text>
            <Text style={s.muted}>The business owner decides what your role can do.</Text>
          </View>
        )}

        <Text style={s.section}>Your branches</Text>
        {access?.allBranches && <Text style={s.muted}>You work on every branch.</Text>}
        {access && access.branches.length === 0 && <Text style={s.muted}>No branch yet.</Text>}
        {access?.branches.map((b) => {
          const live = b.isActive && !b.suspendedAt;
          return (
            <View key={b.id} style={s.card}>
              <Text style={s.cardTitle}>{b.name}</Text>
              <Text style={s.muted}>{b.address}</Text>
              <Text style={s.muted}>{hoursSummary(b.openingHours)}</Text>
              {!live && <Text style={[s.muted, { color: C.red }]}>{b.suspendedAt ? 'Suspended by 4FG' : 'Closed by the owner'}</Text>}
              {live && can('branches.pause') && (
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                  <Text style={[s.muted, { flex: 1 }, b.acceptingOrders === false && { color: C.amber, fontWeight: '700' }]}>
                    {b.acceptingOrders === false ? 'Orders paused' : 'Taking orders'}
                  </Text>
                  <Switch
                    value={b.acceptingOrders !== false}
                    disabled={busyId === b.id}
                    onValueChange={(v) => { void run(b.id, () => vendorApi.updateBranch(b.id, { acceptingOrders: v })); }}
                    trackColor={{ true: C.accent }}
                  />
                </View>
              )}
              {can('branches.hours') &&
                (editing?.id === b.id ? (
                  <View style={{ gap: 8, marginTop: 6 }}>
                    <OpeningHoursEditor value={editing.hours} onChange={(hours) => setEditing({ id: b.id, hours })} />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity style={s.btn} onPress={saveHours} disabled={busyId === b.id}>
                        {busyId === b.id ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnText}>Save hours</Text>}
                      </TouchableOpacity>
                      <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={() => setEditing(null)}>
                        <Text style={s.btnGhostText}>Cancel</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity onPress={() => setEditing({ id: b.id, hours: b.openingHours ?? null })}>
                    <Text style={s.link}>Edit opening hours</Text>
                  </TouchableOpacity>
                ))}
            </View>
          );
        })}

        <Text style={s.muted}>Earnings, reviews and services for your role are on the 4FG website.</Text>

        <TouchableOpacity style={s.signOut} onPress={signOut} activeOpacity={0.85}>
          <Text style={s.signOutText}>Sign Out</Text>
        </TouchableOpacity>
        <SwitchRoleLink />
        <SafetyLink />
        <ReplayTourLink tourId="manager.home" />
        <HelpLink />
        <ReportBugLink />
        <PrivacyLink />
        <DeleteAccountLink />
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  title: { color: C.text, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  sub: { color: C.muted, fontSize: 12, marginTop: 2 },
  body: { paddingHorizontal: 20, gap: 12, paddingBottom: 40 },
  section: { color: C.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 3 },
  cardTitle: { color: C.text, fontSize: 15, fontWeight: '800' },
  muted: { color: C.muted, fontSize: 13 },
  link: { color: C.accent, fontSize: 13, fontWeight: '700', marginTop: 6 },
  btn: { backgroundColor: C.accent, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  btnGhost: { backgroundColor: '#F5FBF5', borderWidth: 1, borderColor: C.border },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  btnGhostText: { color: C.text, fontWeight: '600', fontSize: 13 },
  signOut: { marginTop: 16, borderWidth: 1.5, borderColor: C.red + '55', borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  signOutText: { color: C.red, fontSize: 15, fontWeight: '700' },
});
