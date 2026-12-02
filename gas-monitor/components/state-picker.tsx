import React from 'react';
import { FlatList, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { NIGERIAN_STATES, stateLabel } from '@/constants/nigeria-states';
import { useUserLocation } from '@/lib/location';

const C = { bg: '#FFFFFF', text: '#1A2E1A', muted: '#7A9A7A', border: '#E0EEE0', accent: '#2D7450', accentLight: '#E8F5E8' };

/**
 * Choose which state's suppliers to see first, or go back to the phone's location.
 * Used by the first-open prompt and the "Change" link on the suppliers list.
 */
export function StatePicker({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const loc = useUserLocation();
  const current = loc.manualState;

  async function pick(state: string) {
    await loc.chooseState(state);
    loc.markPrompted();
    onClose();
  }

  async function followLocation() {
    loc.markPrompted();
    onClose();
    await loc.followMyLocation();
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.screen}>
        <View style={s.header}>
          <Text style={s.title}>Where should we look?</Text>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} accessibilityLabel="Close">
            <IconSymbol name="xmark.circle.fill" size={26} color={C.muted} />
          </TouchableOpacity>
        </View>
        <Text style={s.sub}>We show suppliers in this state first. You can change it any time.</Text>

        <TouchableOpacity style={[s.row, s.locRow]} onPress={followLocation} activeOpacity={0.8}>
          <IconSymbol name="location.fill" size={18} color={C.accent} />
          <Text style={[s.rowText, { color: C.accent, fontWeight: '700' }]}>Use my location</Text>
          {!current && loc.status === 'granted' && <IconSymbol name="checkmark.circle.fill" size={18} color={C.accent} />}
        </TouchableOpacity>

        <FlatList
          data={NIGERIAN_STATES as readonly string[]}
          keyExtractor={(s) => s}
          renderItem={({ item }) => (
            <TouchableOpacity style={s.row} onPress={() => pick(item)} activeOpacity={0.7}>
              <Text style={[s.rowText, current === item && { color: C.accent, fontWeight: '700' }]}>{stateLabel(item)}</Text>
              {current === item && <IconSymbol name="checkmark.circle.fill" size={18} color={C.accent} />}
            </TouchableOpacity>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 12 },
  title: { color: C.text, fontSize: 20, fontWeight: '800' },
  sub: { color: C.muted, fontSize: 13, paddingHorizontal: 20, marginTop: 6, marginBottom: 12 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: C.border,
  },
  locRow: { backgroundColor: C.accentLight },
  rowText: { flex: 1, color: C.text, fontSize: 15 },
});
