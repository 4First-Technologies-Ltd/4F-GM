import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { ChecklistDto, toursApi } from '@/lib/api';
import { TourTarget } from './TourTarget';

/** Where each checklist item leads. Keys come from the server (lib/tourChecklist.ts). */
const ROUTES: Record<string, string | null> = {
  'vendor.profile': '/(vendor)/profile',
  'vendor.listings': '/(vendor)/listings',
  'vendor.payout': '/(vendor)/profile',
  'rider.profile': '/(rider)/profile',
  'rider.payout': '/(rider)/profile',
  'rider.home': null, // the Online switch is on the home screen itself
};

/**
 * The "Get started" list on a vendor's or rider's home screen. The server works it out from what
 * the account has actually done, we refresh it whenever the screen comes back into view, and it
 * disappears once everything is done. A failed request just hides it.
 */
export function GettingStartedCard({ tourTargetId, inset = true }: { tourTargetId: string; inset?: boolean }) {
  const [list, setList] = useState<ChecklistDto | null>(null);

  useFocusEffect(useCallback(() => {
    let alive = true;
    toursApi.checklist().then((c) => { if (alive) setList(c); }).catch(() => {});
    return () => { alive = false; };
  }, []));

  if (!list || list.complete) return null;
  const pct = Math.round((list.doneCount / list.total) * 100);

  return (
    <TourTarget id={tourTargetId} style={inset ? { marginHorizontal: 16, marginTop: 12 } : { marginBottom: 12 }}>
      <View style={s.card}>
        <View style={s.head}>
          <Text style={s.title}>Get started</Text>
          <Text style={s.count}>{list.doneCount} of {list.total} done</Text>
        </View>
        <View style={s.track}><View style={[s.fill, { width: `${pct}%` }]} /></View>
        {list.items.map((item) => {
          const route = ROUTES[item.target] ?? null;
          const tappable = !!route && !item.done;
          return (
            <TouchableOpacity
              key={item.key}
              disabled={!tappable}
              activeOpacity={0.7}
              style={s.row}
              onPress={() => router.push(route as never)}
            >
              <Ionicons name={item.done ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={item.done ? '#2D7450' : '#9DB59D'} />
              <View style={{ flex: 1 }}>
                <Text style={[s.itemTitle, item.done && { color: '#7A9A7A', textDecorationLine: 'line-through' }]}>{item.title}</Text>
                {!item.done && <Text style={s.hint}>{item.hint}</Text>}
              </View>
              {tappable && <Ionicons name="chevron-forward" size={16} color="#9DB59D" />}
            </TouchableOpacity>
          );
        })}
      </View>
    </TourTarget>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E0EEE0', padding: 16 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 },
  title: { fontSize: 16, fontWeight: '800', color: '#1A2E1A' },
  count: { fontSize: 12, fontWeight: '600', color: '#7A9A7A' },
  track: { height: 6, borderRadius: 999, overflow: 'hidden', marginBottom: 8, backgroundColor: '#E0EEE0' },
  fill: { height: 6, borderRadius: 999, backgroundColor: '#2D7450' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E0EEE0' },
  itemTitle: { fontSize: 14, fontWeight: '700', color: '#1A2E1A' },
  hint: { fontSize: 12, marginTop: 2, color: '#4A624A' },
});
