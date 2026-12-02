import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { AccessoryCategory } from '@/lib/api';
import {
  ACCESSORY_LABEL,
  DISTANCE_OPTIONS,
  EMPTY_FILTERS,
  SORT_LABEL,
  type MarketFilters,
  type SortKey,
} from '@/lib/marketplaceFilters';

const C = {
  card: '#FFFFFF',
  surface: '#F5FBF5',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  dim: '#AECAAE',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
};

const SIZES = ['6 kg', '12.5 kg', '25 kg', '50 kg'];
const PRICE_PRESETS: { label: string; min: number | null; max: number | null }[] = [
  { label: 'Under ₦2,000', min: null, max: 2000 },
  { label: '₦2,000 – ₦10,000', min: 2000, max: 10000 },
  { label: '₦10,000 – ₦50,000', min: 10000, max: 50000 },
  { label: 'Over ₦50,000', min: 50000, max: null },
];

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/**
 * Filters and sort for the Suppliers tab, in a bottom sheet. Edits a draft and only applies
 * on "Show results", so the list does not jump around while the customer is choosing.
 */
export function MarketFilterSheet({
  visible,
  value,
  sort,
  brands,
  hasLocation,
  showGas,
  showAccessories,
  countFor,
  onApply,
  onClose,
}: {
  visible: boolean;
  value: MarketFilters;
  sort: SortKey;
  brands: string[];
  /** Distance filters need the customer's position. */
  hasLocation: boolean;
  showGas: boolean;
  showAccessories: boolean;
  /** How many results these filters would give, for the button. */
  countFor: (f: MarketFilters) => number;
  onApply: (f: MarketFilters, sort: SortKey) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const [draftSort, setDraftSort] = useState(sort);
  const [minText, setMinText] = useState('');
  const [maxText, setMaxText] = useState('');

  useEffect(() => {
    if (!visible) return;
    setDraft(value);
    setDraftSort(sort);
    setMinText(value.minPrice != null ? String(value.minPrice) : '');
    setMaxText(value.maxPrice != null ? String(value.maxPrice) : '');
  }, [visible, value, sort]);

  const set = <K extends keyof MarketFilters>(k: K, v: MarketFilters[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const withPrice = (d: MarketFilters): MarketFilters => ({
    ...d,
    minPrice: minText.trim() ? Math.max(0, Number(minText) || 0) : null,
    maxPrice: maxText.trim() ? Math.max(0, Number(maxText) || 0) : null,
  });
  const preview = withPrice(draft);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.overlay} onPress={onClose}>
        <Pressable style={s.sheet} onPress={() => {}}>
          <View style={s.handle} />
          <View style={s.headRow}>
            <Text style={s.title}>Filter and sort</Text>
            <TouchableOpacity
              onPress={() => {
                setDraft(EMPTY_FILTERS);
                setMinText('');
                setMaxText('');
              }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Text style={s.reset}>Reset</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ gap: 18, paddingBottom: 8 }} showsVerticalScrollIndicator={false}>
            <Section title="Sort by">
              <Chips
                options={(Object.keys(SORT_LABEL) as SortKey[]).filter((k) => k !== 'nearest' || hasLocation).map((k) => [k, SORT_LABEL[k]])}
                isOn={(k) => draftSort === k}
                onPress={(k) => setDraftSort(k as SortKey)}
              />
            </Section>

            <Section title="Price" hint="Per kg for gas, each for accessories.">
              <View style={s.row}>
                <TextInput style={s.input} value={minText} onChangeText={setMinText} keyboardType="number-pad" placeholder="Min ₦" placeholderTextColor={C.dim} accessibilityLabel="Minimum price" />
                <Text style={{ color: C.muted }}>–</Text>
                <TextInput style={s.input} value={maxText} onChangeText={setMaxText} keyboardType="number-pad" placeholder="Max ₦" placeholderTextColor={C.dim} accessibilityLabel="Maximum price" />
              </View>
              <Chips
                options={PRICE_PRESETS.map((p, i) => [String(i), p.label])}
                isOn={(i) => {
                  const p = PRICE_PRESETS[Number(i)];
                  return preview.minPrice === p.min && preview.maxPrice === p.max;
                }}
                onPress={(i) => {
                  const p = PRICE_PRESETS[Number(i)];
                  setMinText(p.min != null ? String(p.min) : '');
                  setMaxText(p.max != null ? String(p.max) : '');
                }}
              />
            </Section>

            <Section title="Availability">
              <SwitchRow label="In stock" value={draft.inStockOnly} onChange={(v) => set('inStockOnly', v)} />
              <SwitchRow label="Open now" value={draft.openNow} onChange={(v) => set('openNow', v)} />
              <SwitchRow label="Verified businesses" value={draft.verifiedOnly} onChange={(v) => set('verifiedOnly', v)} />
            </Section>

            <Section title="Distance" hint={hasLocation ? undefined : 'Turn on your location to filter by distance.'}>
              {hasLocation && (
                <Chips
                  options={DISTANCE_OPTIONS.map((km) => [String(km), `Within ${km} km`])}
                  isOn={(km) => draft.withinKm === Number(km)}
                  onPress={(km) => set('withinKm', draft.withinKm === Number(km) ? null : Number(km))}
                />
              )}
            </Section>

            {showGas && (
              <Section title="Gas">
                <Chips options={SIZES.map((sz) => [sz, sz])} isOn={(sz) => draft.size === sz} onPress={(sz) => set('size', draft.size === sz ? null : sz)} />
                <SwitchRow label="Sells loose gas (by kg or amount)" value={draft.looseOnly} onChange={(v) => set('looseOnly', v)} />
              </Section>
            )}

            {showAccessories && (
              <Section title="Accessory type">
                <Chips
                  options={(Object.keys(ACCESSORY_LABEL) as AccessoryCategory[]).map((a) => [a, ACCESSORY_LABEL[a]])}
                  isOn={(a) => draft.accessoryCategories.includes(a as AccessoryCategory)}
                  onPress={(a) => set('accessoryCategories', toggle(draft.accessoryCategories, a as AccessoryCategory))}
                />
              </Section>
            )}

            {showAccessories && brands.length > 0 && (
              <Section title="Brand">
                <Chips options={brands.slice(0, 20).map((b) => [b, b])} isOn={(b) => draft.brands.includes(b)} onPress={(b) => set('brands', toggle(draft.brands, b))} />
              </Section>
            )}

            <Section title="Rating">
              <Chips
                options={[
                  ['0', 'Any'],
                  ['3', '3.0★ & up'],
                  ['4', '4.0★ & up'],
                  ['4.5', '4.5★ & up'],
                ]}
                isOn={(r) => draft.minRating === Number(r)}
                onPress={(r) => set('minRating', Number(r))}
              />
            </Section>
          </ScrollView>

          <TouchableOpacity style={s.apply} activeOpacity={0.85} onPress={() => onApply(preview, draftSort)} accessibilityRole="button">
            <Text style={s.applyText}>Show {countFor(preview)} result{countFor(preview) === 1 ? '' : 's'}</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children?: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.section}>{title}</Text>
      {hint ? <Text style={s.hint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

function Chips({ options, isOn, onPress }: { options: [string, string][]; isOn: (v: string) => boolean; onPress: (v: string) => void }) {
  return (
    <View style={s.chips}>
      {options.map(([v, label]) => {
        const on = isOn(v);
        return (
          <TouchableOpacity key={v} style={[s.chip, on && s.chipOn]} onPress={() => onPress(v)} activeOpacity={0.8} accessibilityState={{ selected: on }}>
            <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={s.switchRow}>
      <Text style={s.switchLabel}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.accent, false: C.border }} />
    </View>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 28 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: C.border, alignSelf: 'center', marginBottom: 12 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  title: { color: C.text, fontSize: 18, fontWeight: '800' },
  reset: { color: C.accent, fontSize: 14, fontWeight: '700' },
  section: { color: C.text, fontSize: 14, fontWeight: '700' },
  hint: { color: C.muted, fontSize: 12, marginTop: -4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: C.text, fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  chipOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  chipText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: C.accent },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  switchLabel: { color: C.text, fontSize: 14, flex: 1, paddingRight: 12 },
  apply: { marginTop: 14, backgroundColor: C.accent, borderRadius: 14, minHeight: 50, alignItems: 'center', justifyContent: 'center' },
  applyText: { color: '#fff', fontSize: 15, fontWeight: '800' },
});
