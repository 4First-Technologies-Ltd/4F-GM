import React, { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { DeliveryQuote } from '@/lib/api';

const C = {
  text: '#1A2E1A',
  muted: '#7A9A7A',
  border: '#E0EEE0',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
};

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

export type FareMode = 'OFFER' | 'OPEN';

export interface FareChoiceValue {
  mode: FareMode;
  /** OFFER: the fare offered to riders (whole naira); null = the minimum. */
  offer: number | null;
  /** OFFER: the first rider to accept takes the job. */
  autoAccept: boolean;
}

export const DEFAULT_FARE_CHOICE: FareChoiceValue = { mode: 'OFFER', offer: null, autoAccept: true };

/** What is paid for delivery at checkout for this choice. */
export function fareToPay(quote: DeliveryQuote, v: FareChoiceValue): number {
  if (v.mode === 'OPEN' || v.offer == null) return quote.minFare;
  return Math.min(quote.maxFare, Math.max(quote.minFare, Math.round(v.offer)));
}

/** The order fields for this choice (sent only while bidding is switched on). */
export function fareFields(quote: DeliveryQuote | null | undefined, v: FareChoiceValue) {
  if (!quote?.bidding) return {};
  if (v.mode === 'OPEN') return { fareMode: 'OPEN' as const };
  return {
    fareMode: 'OFFER' as const,
    ...(v.offer != null ? { deliveryOffer: fareToPay(quote, v) } : {}),
    autoAcceptRider: v.autoAccept,
  };
}

/**
 * Open bidding at checkout (only while it is switched on). Mirrors the website's
 * components/checkout/FareChoice.tsx: offer a fare between the trip's minimum and
 * highest, or let riders name their price.
 */
export function FareChoice({ quote, value, onChange }: { quote: DeliveryQuote; value: FareChoiceValue; onChange: (v: FareChoiceValue) => void }) {
  const pay = fareToPay(quote, value);
  const [text, setText] = useState(String(pay));
  const chips = Array.from(new Set([quote.minFare, quote.recommendedFare])).filter((n) => n <= quote.maxFare);

  function setOffer(n: number) {
    const clamped = Math.min(quote.maxFare, Math.max(quote.minFare, Math.round(n)));
    setText(String(clamped));
    onChange({ ...value, mode: 'OFFER', offer: clamped });
  }

  const radio = (mode: FareMode, title: string, sub: string) => (
    <Pressable
      style={s.option}
      onPress={() => onChange({ ...value, mode })}
      accessibilityRole="radio"
      accessibilityState={{ selected: value.mode === mode }}
    >
      <View style={[s.radio, value.mode === mode && s.radioOn]}>{value.mode === mode && <View style={s.radioDot} />}</View>
      <View style={{ flex: 1 }}>
        <Text style={s.title}>{title}</Text>
        <Text style={s.muted}>{sub}</Text>
      </View>
    </Pressable>
  );

  return (
    <View style={s.box}>
      <Text style={s.heading}>Delivery fare</Text>
      {radio('OFFER', 'Offer your fare', 'Riders see your offer. A higher fare usually finds a rider faster.')}
      {value.mode === 'OFFER' && (
        <View style={s.indent}>
          <View style={s.row}>
            {chips.map((n) => (
              <Pressable key={n} onPress={() => setOffer(n)} style={[s.chip, pay === n && s.chipOn]}>
                <Text style={[s.chipText, pay === n && { color: C.accent }]}>
                  {naira(n)} · {n === quote.minFare ? 'minimum' : 'recommended'}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={[s.row, { alignItems: 'center' }]}>
            <Text style={s.muted}>Or your own (₦)</Text>
            <TextInput
              value={text}
              onChangeText={(t) => setText(t.replace(/[^0-9]/g, ''))}
              onEndEditing={() => setOffer(Number(text) || quote.minFare)}
              onBlur={() => setOffer(Number(text) || quote.minFare)}
              keyboardType="number-pad"
              style={s.input}
              accessibilityLabel="Your delivery fare in naira"
            />
          </View>
          <Text style={s.muted}>
            {naira(quote.minFare)} to {naira(quote.maxFare)}
          </Text>
          <View style={[s.row, { alignItems: 'center', justifyContent: 'space-between' }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.text}>First rider who accepts my fare gets the job</Text>
              <Text style={s.muted}>Turn this off to see the riders who answer and choose one yourself.</Text>
            </View>
            <Switch
              value={value.autoAccept}
              onValueChange={(v) => onChange({ ...value, autoAccept: v })}
              trackColor={{ true: C.accent, false: C.border }}
            />
          </View>
        </View>
      )}
      {radio(
        'OPEN',
        'Let riders name their price',
        `Pay the minimum (${naira(quote.minFare)}) now. Riders send offers and you choose one; if it is more, you pay the difference then (at most ${naira(quote.maxFare)}).`,
      )}
      <Text style={s.muted}>You pay {naira(pay)} for delivery now. Nothing more is charged unless you agree a higher fare with a rider.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderWidth: 1, borderColor: C.border, borderRadius: 14, padding: 14, gap: 10, backgroundColor: '#fff' },
  heading: { color: C.text, fontSize: 14, fontWeight: '800' },
  option: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: C.border, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  radioOn: { borderColor: C.accent },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent },
  indent: { paddingLeft: 30, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: C.border, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  chipOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  chipText: { color: C.text, fontSize: 12, fontWeight: '600' },
  input: {
    borderWidth: 1.5, borderColor: C.border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6,
    fontSize: 15, color: C.text, minWidth: 100,
  },
  title: { color: C.text, fontSize: 14, fontWeight: '700' },
  text: { color: C.text, fontSize: 13 },
  muted: { color: C.muted, fontSize: 12, lineHeight: 17 },
});
