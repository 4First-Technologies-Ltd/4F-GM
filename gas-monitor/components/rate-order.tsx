import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ordersApi, type OrderReview } from '@/lib/api';

const C = { card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', accent: '#2D7450', star: '#F5A623', red: '#D32F2F', surface: '#F5FBF5' };

function Stars({ value, onChange, label }: { value: number; onChange?: (n: number) => void; label: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }} accessibilityLabel={`${label}: ${value} of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <TouchableOpacity key={n} disabled={!onChange} onPress={() => onChange?.(n)} hitSlop={6} accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`}>
          <Text style={{ fontSize: 28, color: n <= value ? C.star : C.border }}>★</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

/**
 * "Rate this order" on a delivered order: the supplier (required), the rider (when
 * there was one) and an optional comment. Once rated it shows what was given.
 */
export function RateOrder({
  orderId,
  hasRider,
  review,
  onRated,
}: {
  orderId: string;
  hasRider: boolean;
  review?: OrderReview | null;
  onRated: (r: OrderReview) => void;
}) {
  const [vendor, setVendor] = useState(0);
  const [rider, setRider] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (review) {
    return (
      <View style={s.card}>
        <Text style={s.title}>Your rating</Text>
        <Text style={s.label}>Supplier</Text>
        <Stars value={review.vendorRating} label="Supplier" />
        {review.riderRating ? (
          <>
            <Text style={s.label}>Rider</Text>
            <Stars value={review.riderRating} label="Rider" />
          </>
        ) : null}
        {review.comment ? <Text style={s.comment}>“{review.comment}”</Text> : null}
      </View>
    );
  }

  async function submit() {
    if (!vendor) { setErr('Tap the stars to rate the supplier.'); return; }
    setBusy(true);
    setErr('');
    try {
      onRated(await ordersApi.review(orderId, {
        vendorRating: vendor,
        ...(hasRider && rider ? { riderRating: rider } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send your rating.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.card}>
      <Text style={s.title}>Rate this order</Text>
      <Text style={s.label}>How was the supplier?</Text>
      <Stars value={vendor} onChange={setVendor} label="Supplier" />
      {hasRider && (
        <>
          <Text style={s.label}>And the rider? (optional)</Text>
          <Stars value={rider} onChange={setRider} label="Rider" />
        </>
      )}
      <TextInput
        style={s.input}
        value={comment}
        onChangeText={setComment}
        placeholder="Anything to add? (optional)"
        placeholderTextColor={C.muted}
        multiline
        maxLength={500}
      />
      {!!err && <Text style={{ color: C.red, fontSize: 12 }}>{err}</Text>}
      <TouchableOpacity style={[s.btn, busy && { opacity: 0.7 }]} onPress={submit} disabled={busy}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Send rating</Text>}
      </TouchableOpacity>
      <Text style={s.hint}>Your first name and rating may be shown on the supplier page.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 8, marginBottom: 12 },
  title: { color: C.text, fontSize: 16, fontWeight: '800' },
  label: { color: C.muted, fontSize: 13, fontWeight: '600', marginTop: 4 },
  comment: { color: C.text, fontSize: 14, fontStyle: 'italic' },
  input: { borderWidth: 1.5, borderColor: C.border, borderRadius: 12, padding: 12, minHeight: 70, color: C.text, backgroundColor: C.surface, textAlignVertical: 'top' },
  btn: { backgroundColor: C.accent, borderRadius: 14, paddingVertical: 13, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  hint: { color: C.muted, fontSize: 11 },
});
