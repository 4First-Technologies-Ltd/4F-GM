import React, { useEffect, useState } from 'react';
import { Image, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { apiRequest } from '@/lib/api';

interface Banner {
  id: string;
  title: string;
  body: string | null;
  imageUrl: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
}

const C = { accent: '#2D7450', accentLight: '#E8F5E8', text: '#1A2E1A', muted: '#7A9A7A', border: '#E0EEE0' };

/**
 * Banners set by 4FG admins (GET /api/marketplace/banners). Website paths open the matching app
 * screen where there is one (/marketplace → Suppliers, /services → Services), else the website.
 * Hidden when there are none. Mirrors the website's components/marketplace/Banners.tsx.
 */
export function Banners({ placement }: { placement: 'MARKETPLACE' | 'SERVICES' }) {
  const [banners, setBanners] = useState<Banner[]>([]);
  useEffect(() => {
    apiRequest<{ banners: Banner[] }>(`/api/marketplace/banners?placement=${placement}`)
      .then((d) => setBanners(d.banners ?? []))
      .catch(() => {});
  }, [placement]);
  if (banners.length === 0) return null;

  function open(url: string) {
    if (url.startsWith('/marketplace')) router.push('/order' as never);
    else if (url.startsWith('/services')) router.push('/order/services' as never);
    else if (url.startsWith('/')) Linking.openURL(`https://4fgmonitor.com${url}`).catch(() => {});
    else Linking.openURL(url).catch(() => {});
  }

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
      {banners.map((b) => (
        <TouchableOpacity key={b.id} activeOpacity={b.linkUrl ? 0.85 : 1} disabled={!b.linkUrl} onPress={() => b.linkUrl && open(b.linkUrl)}
          style={s.card} accessibilityRole={b.linkUrl ? 'link' : undefined}>
          {b.imageUrl ? <Image source={{ uri: b.imageUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
          <View style={[s.inner, b.imageUrl ? s.overlay : null]}>
            <Text style={[s.title, b.imageUrl ? { color: '#fff' } : null]} numberOfLines={2}>{b.title}</Text>
            {!!b.body && <Text style={[s.body, b.imageUrl ? { color: '#ffffffd9' } : null]} numberOfLines={2}>{b.body}</Text>}
            {!!b.linkUrl && <Text style={[s.link, b.imageUrl ? { color: '#fff' } : null]}>{b.linkLabel || 'See more'} →</Text>}
          </View>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  card: { width: 290, minHeight: 120, borderRadius: 18, overflow: 'hidden', backgroundColor: C.accentLight, borderWidth: 1, borderColor: C.border },
  inner: { flex: 1, justifyContent: 'flex-end', padding: 14, gap: 3 },
  overlay: { backgroundColor: 'rgba(0,0,0,0.38)' },
  title: { color: C.text, fontSize: 16, fontWeight: '800' },
  body: { color: C.muted, fontSize: 12 },
  link: { color: C.accent, fontSize: 13, fontWeight: '800', marginTop: 2 },
});
