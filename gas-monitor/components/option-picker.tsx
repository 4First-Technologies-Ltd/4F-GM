import React, { useState } from 'react';
import { FlatList, Modal, Pressable, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

const C = { card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8' };

/**
 * A form row that opens a full-screen list to pick one value. `allowNone` adds a
 * "Prefer not to say" row that clears it (for optional questions).
 */
export function OptionPicker<T extends string>({
  label,
  value,
  options,
  onChange,
  placeholder = 'Choose…',
  allowNone,
  disabled,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (v: T | null) => void;
  placeholder?: string;
  allowNone?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value)?.label;
  const rows: { value: T | null; label: string }[] = allowNone ? [{ value: null, label: allowNone }, ...options] : options;
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TouchableOpacity style={s.box} onPress={() => setOpen(true)} disabled={disabled} activeOpacity={0.8} accessibilityRole="button" accessibilityLabel={`${label}: ${current ?? placeholder}`}>
        <Text style={[s.value, !current && { color: C.muted }]} numberOfLines={1}>{current ?? placeholder}</Text>
        <Text style={s.chev}>▾</Text>
      </TouchableOpacity>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: C.card }}>
          <View style={s.head}>
            <Text style={s.title}>{label}</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={12}><Text style={s.close}>Close</Text></Pressable>
          </View>
          <FlatList
            data={rows}
            keyExtractor={(r) => r.value ?? '__none'}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[s.row, item.value === value && { backgroundColor: C.accentLight }]}
                onPress={() => { onChange(item.value); setOpen(false); }}
                activeOpacity={0.7}
              >
                <Text style={[s.rowText, item.value === value && { color: C.accent, fontWeight: '700' }]}>{item.label}</Text>
              </TouchableOpacity>
            )}
          />
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  field: { marginBottom: 14 },
  label: { color: C.muted, fontSize: 12, fontWeight: '600', marginBottom: 6 },
  box: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  value: { flex: 1, color: C.text, fontSize: 15 },
  chev: { color: C.muted, fontSize: 14 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: C.border },
  title: { color: C.text, fontSize: 17, fontWeight: '800' },
  close: { color: C.accent, fontSize: 15, fontWeight: '700' },
  row: { paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.border },
  rowText: { color: C.text, fontSize: 15 },
});
