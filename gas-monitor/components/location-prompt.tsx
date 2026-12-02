import React, { useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { usePathname } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { useUserLocation } from '@/lib/location';
import { StatePicker } from '@/components/state-picker';

const C = { card: '#FFFFFF', text: '#1A2E1A', muted: '#7A9A7A', border: '#E0EEE0', accent: '#2D7450', accentLight: '#E8F5E8' };

/**
 * The first thing a new install asks, right after the splash: may we use your
 * location to show the nearest gas suppliers? Explained before the system dialog,
 * so a "no" is an informed one, with "choose my state" as the alternative.
 * Asked once per install; the suppliers list keeps a "Change" link afterwards.
 */
export function LocationPrompt() {
  const loc = useUserLocation();
  const path = usePathname();
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(false);

  // Not over the animated splash, and not while a legal document is being read.
  const onSplash = path === '/' || path === '/splash' || path.startsWith('/legal');
  const visible = loc.ready && !loc.prompted && loc.status === 'undetermined' && !onSplash && !picker;

  async function allow() {
    setBusy(true);
    try {
      const ok = await loc.askForLocation();
      if (ok) loc.markPrompted();
      else setPicker(true); // Said no in the system dialog: offer the states instead.
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal visible={visible} transparent animationType="fade" onRequestClose={() => setPicker(true)}>
        <View style={s.overlay}>
          <View style={s.card}>
            <View style={s.icon}>
              <IconSymbol name="location.fill" size={28} color={C.accent} />
            </View>
            <Text style={s.title}>Find gas near you</Text>
            <Text style={s.body}>
              4FG Monitor uses your location to show the gas suppliers closest to you first, and how far away they are.
              When you browse suppliers, your location is only used to sort them and is not saved.
            </Text>
            <TouchableOpacity style={s.primary} onPress={allow} disabled={busy} activeOpacity={0.85}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Allow location</Text>}
            </TouchableOpacity>
            <TouchableOpacity style={s.secondary} onPress={() => setPicker(true)} disabled={busy} activeOpacity={0.7}>
              <Text style={s.secondaryText}>Choose my state instead</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <StatePicker
        visible={picker}
        onClose={() => {
          setPicker(false);
          loc.markPrompted();
        }}
      />
    </>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: C.card, borderRadius: 24, padding: 24, alignItems: 'center' },
  icon: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  title: { color: C.text, fontSize: 20, fontWeight: '800', marginTop: 14 },
  body: { color: C.muted, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 8 },
  primary: { alignSelf: 'stretch', backgroundColor: C.accent, borderRadius: 28, paddingVertical: 15, alignItems: 'center', marginTop: 20 },
  primaryText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  secondary: { paddingVertical: 14, alignItems: 'center' },
  secondaryText: { color: C.accent, fontSize: 14, fontWeight: '600' },
});
