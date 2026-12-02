import { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { type ApiUser } from '@/lib/api';
import { getSavedUser } from '@/lib/storage';

/**
 * Shown to a subscription business (accessories / services only) whose listings are hidden
 * because no trial or paid plan is running. Reads the saved user, which the approval banner's
 * hook refreshes on focus. Mirrors the website's components/dashboard/BillingBanner.tsx.
 */
export function BillingBanner() {
  const [user, setUser] = useState<ApiUser | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      // A moment after focus, so the approval banner's refresh has saved the latest user.
      const t = setTimeout(() => getSavedUser<ApiUser>().then((u) => live && setUser(u)), 600);
      getSavedUser<ApiUser>().then((u) => live && setUser(u));
      return () => {
        live = false;
        clearTimeout(t);
      };
    }, [])
  );
  if (!user || user.role !== 'VENDOR' || user.vendorBillingModel !== 'SUBSCRIPTION' || user.vendorBillingOk !== false) return null;
  const ended = user.vendorSubscriptionStatus === 'EXPIRED' || user.vendorSubscriptionStatus === 'CANCELLED';

  return (
    <View style={s.box} accessibilityRole="alert">
      <IconSymbol name="creditcard.fill" size={20} color={AMBER} />
      <View style={{ flex: 1 }}>
        <Text style={s.title}>{ended ? 'Your subscription has ended' : 'Choose a plan to go live'}</Text>
        <Text style={s.body}>
          {ended
            ? 'Customers cannot see your listings until you pay for a plan again.'
            : 'Customers will see your listings once you are approved and have a free trial or plan running.'}
        </Text>
        <TouchableOpacity onPress={() => router.push('/(vendor)/billing' as never)} activeOpacity={0.7}>
          <Text style={s.link}>Open Billing</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const AMBER = '#B45309';

const s = StyleSheet.create({
  box: {
    flexDirection: 'row', gap: 12, marginHorizontal: 16, marginBottom: 12, padding: 14, borderRadius: 14,
    backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D',
  },
  title: { color: AMBER, fontSize: 14, fontWeight: '800' },
  body: { color: '#78350F', fontSize: 13, lineHeight: 18, marginTop: 2 },
  link: { color: AMBER, fontSize: 13, fontWeight: '700', lineHeight: 18, marginTop: 6, textDecorationLine: 'underline' },
});
