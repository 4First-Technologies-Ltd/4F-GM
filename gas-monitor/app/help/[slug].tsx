import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useLocalSearchParams } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { HelpArticleFull, HelpCard, helpApi } from '@/lib/api';
import { HelpBody } from '@/components/help-body';

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A',
  accent: '#2D7450', red: '#D32F2F',
};

/** One help guide (backend GET /api/help/:slug), with "did this help?" and neighbouring guides. */
export default function HelpArticleScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const [data, setData] = useState<{ article: HelpArticleFull; related: HelpCard[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vote, setVote] = useState<'ask' | 'yes' | 'no'>('ask');

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    setVote('ask');
    helpApi.article(String(slug)).then((r) => alive && setData(r)).catch((e) => alive && setError(e instanceof Error ? e.message : 'Could not load this guide.'));
    return () => { alive = false; };
  }, [slug]);

  async function sendVote(helpful: boolean) {
    setVote(helpful ? 'yes' : 'no');
    try { await helpApi.feedback(String(slug), helpful); } catch { /* a lost vote is not worth an error */ }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()} accessibilityLabel="Back">
          <IconSymbol name="chevron.left" size={20} color={C.accent} />
        </TouchableOpacity>
        <Text style={s.crumb} numberOfLines={1}>{data?.article.category ?? 'Help centre'}</Text>
      </View>

      {error ? (
        <View style={s.center}><Text style={{ color: C.red, textAlign: 'center' }}>{error}</Text></View>
      ) : !data ? (
        <View style={s.center}><ActivityIndicator color={C.accent} /></View>
      ) : (
        <ScrollView contentContainerStyle={s.body}>
          <Text style={s.title}>{data.article.title}</Text>
          <Text style={s.summary}>{data.article.summary}</Text>
          <View style={{ height: 14 }} />
          <HelpBody body={data.article.body} />

          <View style={s.card}>
            {vote === 'ask' && (
              <>
                <Text style={s.cardTitle}>Did this answer your question?</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
                  <TouchableOpacity style={s.vote} onPress={() => sendVote(true)} accessibilityRole="button"><Text style={s.voteText}>Yes</Text></TouchableOpacity>
                  <TouchableOpacity style={s.vote} onPress={() => sendVote(false)} accessibilityRole="button"><Text style={s.voteText}>No</Text></TouchableOpacity>
                </View>
              </>
            )}
            {vote === 'yes' && <Text style={s.cardTitle}>Thanks, glad it helped.</Text>}
            {vote === 'no' && (
              <>
                <Text style={s.cardTitle}>Sorry about that.</Text>
                <Text style={s.muted}>Go back and ask the assistant in your own words, or contact support and a person will help.</Text>
                <TouchableOpacity onPress={() => openBrowserAsync('https://4fgmonitor.com/contact').catch(() => {})} accessibilityRole="link">
                  <Text style={s.link}>Contact support</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {data.related.length > 0 && (
            <View style={{ marginTop: 18 }}>
              <Text style={s.cardTitle}>More in {data.article.category}</Text>
              {data.related.map((r) => (
                <TouchableOpacity key={r.slug} style={s.rel} onPress={() => router.replace({ pathname: '/help/[slug]', params: { slug: r.slug } } as never)} accessibilityRole="button">
                  <Text style={s.relText}>{r.title}</Text>
                  <IconSymbol name="chevron.right" size={16} color={C.muted} />
                </TouchableOpacity>
              ))}
            </View>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  crumb: { flex: 1, fontSize: 13, fontWeight: '600', color: C.muted },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  body: { padding: 20, paddingBottom: 48 },
  title: { fontSize: 24, fontWeight: '700', color: C.text },
  summary: { fontSize: 15, color: C.muted, marginTop: 6, lineHeight: 21 },
  card: { marginTop: 24, backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: C.text },
  muted: { fontSize: 13, color: C.muted, marginTop: 4 },
  vote: { paddingHorizontal: 22, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: C.border, backgroundColor: C.bg },
  voteText: { fontWeight: '600', color: C.text },
  link: { color: C.accent, fontWeight: '700', marginTop: 10 },
  rel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
  relText: { fontSize: 14, color: C.accent, fontWeight: '600', flex: 1 },
});
