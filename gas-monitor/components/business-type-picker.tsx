import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { IconSymbol } from '@/components/ui/icon-symbol';
import type { BusinessType } from '@/lib/api';

const C = {
  card: '#FFFFFF',
  surface: '#F8FCF8',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  border: '#E0EEE0',
  red: '#D32F2F',
};

type IconName = React.ComponentProps<typeof IconSymbol>['name'];

export const BUSINESS_TYPE_OPTIONS: { id: BusinessType; label: string; hint: string; icon: IconName }[] = [
  { id: 'GAS', label: 'Gas', hint: 'Refills, loose gas, bulk LPG', icon: 'flame.fill' },
  { id: 'ACCESSORIES', label: 'Accessories', hint: 'Cylinders, regulators, hoses, burners, cookers', icon: 'cube.box.fill' },
  { id: 'SERVICES', label: 'Services', hint: 'Installation, leak checks, repairs', icon: 'wrench.and.screwdriver.fill' },
];

/**
 * "What does your business sell?" Anyone selling gas pays commission on orders; a business
 * that sells only accessories and/or services pays a subscription. Mirrors the website's
 * components/vendor/BusinessTypePicker.tsx.
 */
export function BusinessTypePicker({
  value,
  onChange,
  error,
}: {
  value: BusinessType[];
  onChange: (next: BusinessType[]) => void;
  error?: string;
}) {
  function toggle(id: BusinessType) {
    onChange(value.includes(id) ? value.filter((t) => t !== id) : [...value, id]);
  }
  return (
    <View style={s.wrap}>
      <Text style={s.label}>What does your business sell?</Text>
      <View style={{ gap: 8 }}>
        {BUSINESS_TYPE_OPTIONS.map((o) => {
          const on = value.includes(o.id);
          return (
            <TouchableOpacity
              key={o.id}
              style={[s.option, on && s.optionOn]}
              onPress={() => toggle(o.id)}
              activeOpacity={0.8}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${o.label}: ${o.hint}`}
            >
              <View style={[s.icon, on && { backgroundColor: C.accent }]}>
                <IconSymbol name={o.icon} size={18} color={on ? '#fff' : C.muted} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.optionLabel}>{o.label}</Text>
                <Text style={s.optionHint}>{o.hint}</Text>
              </View>
              <View style={[s.check, on && s.checkOn]}>
                {on && <IconSymbol name="checkmark.circle.fill" size={20} color={C.accent} />}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
      {error ? <Text style={s.error}>{error}</Text> : <Text style={s.hint}>Choose all that apply. You can change this later.</Text>}
    </View>
  );
}

/** Shown instead of the commission box when the business does not sell gas. */
export function SubscriptionPricingNote() {
  return (
    <View style={s.note}>
      <Text style={s.noteLabel}>Monthly subscription, no commission</Text>
      <Text style={s.noteBody}>
        Accessory and service businesses pay a flat subscription and keep the full price of everything they sell. Start with a
        free trial once you are approved, then choose a plan from Billing. Services also carry a small fee on the call-out
        charge customers pay in the app.
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8 },
  label: { color: C.text, fontSize: 13, fontWeight: '600' },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card,
    borderWidth: 1.5, borderColor: C.border, borderRadius: 14, padding: 12,
  },
  optionOn: { borderColor: C.accent, backgroundColor: C.surface },
  icon: { width: 36, height: 36, borderRadius: 10, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  optionLabel: { color: C.text, fontSize: 14, fontWeight: '700' },
  optionHint: { color: C.muted, fontSize: 12, marginTop: 1 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  checkOn: { borderColor: 'transparent' },
  hint: { color: C.muted, fontSize: 12 },
  error: { color: C.red, fontSize: 12 },
  note: { backgroundColor: C.accentLight, borderRadius: 14, borderWidth: 1, borderColor: C.accent + '55', padding: 14, gap: 6 },
  noteLabel: { color: C.text, fontSize: 14, fontWeight: '700' },
  noteBody: { color: '#3D6B3D', fontSize: 13, lineHeight: 19 },
});
