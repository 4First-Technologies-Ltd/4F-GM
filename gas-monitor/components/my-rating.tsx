import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { riderApi, vendorApi, type PublicReview, type RatingSummary } from '@/lib/api';

const C = { card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A', star: '#F5A623' };

/**
 * "Your rating" for a vendor (average + the latest comments) or a rider (average only;
 * riders do not see individual comments). Hidden until there is at least one rating.
 */
export function MyRating({ role }: { role: 'vendor' | 'rider' }) {
  const [rating, setRating] = useState<RatingSummary | null>(null);
  const [reviews, setReviews] = useState<PublicReview[]>([]);

  useFocusEffect(useCallback(() => {
    if (role === 'vendor') {
      vendorApi.reviews().then((r) => { setRating(r.rating); setReviews(r.reviews.slice(0, 5)); }).catch(() => {});
    } else {
      riderApi.reviews().then((r) => setRating(r.rating)).catch(() => {});
    }
  }, [role]));

  if (!rating || rating.count === 0) return null;
  return (
    <View style={s.card}>
      <Text style={s.title}>Customer rating</Text>
      <Text style={s.avg}>
        <Text style={{ color: C.star }}>★</Text> {rating.average.toFixed(1)} <Text style={s.count}>from {rating.count} rating{rating.count === 1 ? '' : 's'}</Text>
      </Text>
      {reviews.filter((r) => r.comment).map((r) => (
        <View key={r.id} style={s.review}>
          <Text style={s.reviewHead}>{'★'.repeat(r.vendorRating)} · {r.reviewer}</Text>
          <Text style={s.reviewText}>{r.comment}</Text>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 6, marginBottom: 12 },
  title: { color: C.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  avg: { color: C.text, fontSize: 22, fontWeight: '800' },
  count: { color: C.muted, fontSize: 13, fontWeight: '500' },
  review: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 8, marginTop: 4, gap: 2 },
  reviewHead: { color: C.star, fontSize: 12 },
  reviewText: { color: C.text, fontSize: 13 },
});
