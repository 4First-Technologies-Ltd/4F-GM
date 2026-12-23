import { StyleSheet, Switch, Text, View } from 'react-native';
import { SWAP_TERMS } from '@/lib/swap';

const GREEN = '#2D7450';

/**
 * The confirmation a customer gives before paying for a cylinder swap. With no deposit, the empty
 * cylinder handed to the rider is the supplier's only protection (backend lib/swap.ts), so the
 * terms are shown plainly and the order cannot be placed until they are accepted.
 */
export function SwapTerms({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={s.box}>
      <View style={{ flex: 1 }}>
        <Text style={s.title}>Cylinder swap</Text>
        <Text style={s.body}>{SWAP_TERMS}</Text>
      </View>
      <Switch value={checked} onValueChange={onChange} trackColor={{ true: GREEN, false: '#CBD5C8' }} accessibilityLabel="I will hand back an empty cylinder" />
    </View>
  );
}

const s = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: '#C9DDC9', backgroundColor: '#F4FAF4', borderRadius: 12, padding: 12, marginTop: 12 },
  title: { fontSize: 14, fontWeight: '700', color: '#1A2E1A' },
  body: { fontSize: 12, color: '#4B5F4B', marginTop: 2, lineHeight: 17 },
});
