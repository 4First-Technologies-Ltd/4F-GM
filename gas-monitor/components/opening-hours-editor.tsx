import React from 'react';
import { StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { DayKey, OpeningHours } from '@/lib/api';

const C = { text: '#1A2E1A', muted: '#7A9A7A', border: '#E0EEE0', surface: '#F5FBF5', accent: '#2D7450', red: '#D32F2F' };

/** Mon first. Keys match the backend (gas-monitor-backend/src/lib/openingHours.ts). */
export const WEEK: { key: DayKey; label: string }[] = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' },
];

export function defaultHours(): OpeningHours {
  const h: OpeningHours = {};
  for (const { key } of WEEK) h[key] = key === 'sun' ? null : { open: '08:00', close: '18:00' };
  return h;
}

export const isTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/** First problem with the hours, in words, or null. The server checks again. */
export function hoursError(h: OpeningHours | null | undefined): string | null {
  if (!h) return null;
  for (const { key, label } of WEEK) {
    const d = h[key];
    if (!d) continue;
    if (!isTime(d.open) || !isTime(d.close)) return `${label}: use 24-hour times like 08:00 and 18:00.`;
    if (d.open === d.close) return `${label}: opening and closing times must differ.`;
  }
  return null;
}

/** "08:00–18:00 · closed Sun", or "Open all day, every day". */
export function hoursSummary(h?: OpeningHours | null): string {
  if (!h) return 'Open all day, every day';
  const closed = WEEK.filter(({ key }) => h[key] === null).map((d) => d.label);
  const open = WEEK.filter(({ key }) => h[key]);
  const first = open[0] && h[open[0].key];
  const same = !!first && open.length + closed.length === 7 && open.every(({ key }) => h[key]?.open === first.open && h[key]?.close === first.close);
  if (open.length === 0) return 'Closed every day';
  if (same && first) return `${first.open}–${first.close}${closed.length ? ` · closed ${closed.join(', ')}` : ''}`;
  return `Open ${7 - closed.length} days a week`;
}

/**
 * Branch opening hours. `null` = no hours: orders at any time. Customers cannot
 * order outside these hours (checked on the server, in Lagos time).
 */
export function OpeningHoursEditor({ value, onChange }: { value: OpeningHours | null; onChange: (v: OpeningHours | null) => void }) {
  const on = value !== null;
  const set = (key: DayKey, day: OpeningHours[DayKey]) => onChange({ ...(value ?? {}), [key]: day });

  return (
    <View style={{ gap: 8 }}>
      <View style={s.row}>
        <Text style={[s.label, { flex: 1 }]}>Only take orders during set hours</Text>
        <Switch value={on} onValueChange={(v) => onChange(v ? defaultHours() : null)} trackColor={{ true: C.accent }} />
      </View>
      {!on && <Text style={s.hint}>Customers can order from this branch at any time.</Text>}
      {on &&
        WEEK.map(({ key, label }) => {
          const day = value?.[key];
          const open = day !== null;
          const hours = day ?? { open: '08:00', close: '18:00' };
          return (
            <View key={key} style={s.row}>
              <Text style={s.day}>{label}</Text>
              <TouchableOpacity
                onPress={() => set(key, open ? null : { open: '08:00', close: '18:00' })}
                style={[s.chip, !open && { borderColor: C.red }]}
                accessibilityLabel={`${label}: ${open ? 'open' : 'closed'}. Tap to change`}
              >
                <Text style={[s.chipText, !open && { color: C.red }]}>{open ? 'Open' : 'Closed'}</Text>
              </TouchableOpacity>
              {open && (
                <>
                  <TextInput
                    style={s.time}
                    value={hours.open}
                    onChangeText={(t) => set(key, { ...hours, open: t })}
                    placeholder="08:00"
                    maxLength={5}
                    keyboardType="numbers-and-punctuation"
                    accessibilityLabel={`${label} opens`}
                  />
                  <Text style={s.hint}>to</Text>
                  <TextInput
                    style={s.time}
                    value={hours.close}
                    onChangeText={(t) => set(key, { ...hours, close: t })}
                    placeholder="18:00"
                    maxLength={5}
                    keyboardType="numbers-and-punctuation"
                    accessibilityLabel={`${label} closes`}
                  />
                </>
              )}
            </View>
          );
        })}
      {on && <Text style={s.hint}>24-hour Lagos time. A closing time earlier than the opening runs past midnight.</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { color: C.text, fontSize: 13, fontWeight: '600' },
  hint: { color: C.muted, fontSize: 12 },
  day: { width: 36, color: C.text, fontSize: 13, fontWeight: '700' },
  chip: { borderWidth: 1, borderColor: C.accent, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  chipText: { color: C.accent, fontSize: 12, fontWeight: '700' },
  time: {
    borderWidth: 1.5, borderColor: C.border, borderRadius: 10, backgroundColor: C.surface,
    paddingHorizontal: 10, minHeight: 38, width: 70, color: C.text, fontSize: 14, textAlign: 'center',
  },
});
