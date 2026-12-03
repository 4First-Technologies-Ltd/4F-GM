import React, { useEffect, useState } from 'react';
import { Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { alertsApi, productReviewsApi, type ListingAlertKind } from '@/lib/api';
import { getAccessToken } from '@/lib/storage';

const C = {
  card: '#FFFFFF',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  amber: '#D4A017',
  red: '#D32F2F',
};

/** The website's product page for this listing, for sharing. */
const productUrl = (id: string) => `https://4fgmonitor.com/marketplace/${id}`;

/**
 * Under the order form: an accessory's product rating and newest reviews, price-drop and
 * back-in-stock alerts (signed-in customers), and share. Mirrors the website's ProductExtras.
 */
export function ProductExtras({
  listingId,
  title,
  supplier,
  isAccessory,
  soldOut,
}: {
  listingId: string;
  title: string;
  supplier: string;
  isAccessory: boolean;
  soldOut: boolean;
}) {
  const [kinds, setKinds] = useState<ListingAlertKind[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reviews, setReviews] = useState<Awaited<ReturnType<typeof productReviewsApi.forListing>> | null>(null);

  useEffect(() => {
    let live = true;
    getAccessToken().then((t) => {
      if (!live || !t) return;
      setSignedIn(true);
      alertsApi.forListing(listingId).then((k) => live && setKinds(k)).catch(() => {});
    });
    if (isAccessory) productReviewsApi.forListing(listingId).then((r) => live && setReviews(r)).catch(() => {});
    return () => { live = false; };
  }, [listingId, isAccessory]);

  async function toggle(kind: ListingAlertKind) {
    setBusy(true);
    setError('');
    try {
      if (kinds.includes(kind)) {
        await alertsApi.remove(listingId, kind);
        setKinds((k) => k.filter((x) => x !== kind));
      } else {
        await alertsApi.add(listingId, kind);
        setKinds((k) => [...k, kind]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the alert.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.card}>
      {isAccessory && (
        <View style={{ gap: 6 }}>
          <Text style={s.title}>Product reviews</Text>
          {!reviews || reviews.rating.count === 0 ? (
            <Text style={s.muted}>No reviews of this product yet.</Text>
          ) : (
            <>
              <Text style={s.muted}>
                <Text style={{ color: C.amber }}>★ </Text>
                <Text style={{ color: C.text, fontWeight: '800' }}>{reviews.rating.average.toFixed(1)}</Text> from {reviews.rating.count} review{reviews.rating.count === 1 ? '' : 's'}
              </Text>
              {reviews.reviews.slice(0, 3).map((r) => (
                <View key={r.id} style={s.review}>
                  <Text style={{ color: C.amber }}>{'★'.repeat(r.rating)}<Text style={{ color: C.border }}>{'★'.repeat(5 - r.rating)}</Text></Text>
                  {!!r.comment && <Text style={s.body}>{r.comment}</Text>}
                  <Text style={s.small}>{r.reviewer}</Text>
                </View>
              ))}
            </>
          )}
        </View>
      )}

      {signedIn && (
        <View style={{ gap: 8 }}>
          {soldOut && (
            <Toggle on={kinds.includes('BACK_IN_STOCK')} disabled={busy} icon="bell.fill"
              label={kinds.includes('BACK_IN_STOCK') ? "We'll tell you when it's back" : 'Tell me when it is back'}
              onPress={() => toggle('BACK_IN_STOCK')} />
          )}
          <Toggle on={kinds.includes('PRICE_DROP')} disabled={busy} icon="tag.fill"
            label={kinds.includes('PRICE_DROP') ? "We'll tell you if the price drops" : 'Alert me if the price drops'}
            onPress={() => toggle('PRICE_DROP')} />
          {!!error && <Text style={{ color: C.red, fontSize: 12 }}>{error}</Text>}
        </View>
      )}

      <TouchableOpacity
        style={s.share}
        activeOpacity={0.7}
        onPress={() => Share.share({ message: `${title} from ${supplier} on 4FG: ${productUrl(listingId)}` }).catch(() => {})}
        accessibilityRole="button"
      >
        <IconSymbol name="arrow.right" size={14} color={C.accent} />
        <Text style={s.shareText}>Share</Text>
      </TouchableOpacity>
    </View>
  );
}

function Toggle({ on, label, icon, onPress, disabled }: { on: boolean; label: string; icon: React.ComponentProps<typeof IconSymbol>['name']; onPress: () => void; disabled: boolean }) {
  return (
    <TouchableOpacity style={[s.toggle, on && s.toggleOn, disabled && { opacity: 0.6 }]} onPress={onPress} disabled={disabled} activeOpacity={0.8}
      accessibilityRole="switch" accessibilityState={{ checked: on }}>
      <IconSymbol name={icon} size={16} color={on ? C.accent : C.muted} />
      <Text style={[s.toggleText, on && { color: C.accent }]}>{label}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 14 },
  title: { color: C.text, fontSize: 15, fontWeight: '800' },
  muted: { color: C.muted, fontSize: 13 },
  body: { color: C.text, fontSize: 13, lineHeight: 18 },
  small: { color: C.muted, fontSize: 11 },
  review: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 8, gap: 2 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: C.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  toggleOn: { borderColor: C.accent, backgroundColor: C.accentLight },
  toggleText: { color: C.text, fontSize: 13, fontWeight: '600', flex: 1 },
  share: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  shareText: { color: C.accent, fontSize: 13, fontWeight: '700' },
});
