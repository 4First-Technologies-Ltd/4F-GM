import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router, useLocalSearchParams } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { HelpAnswer, HelpAudience, HelpCard, helpApi } from '@/lib/api';
import { HELP_AUDIENCES, audienceForRole } from '@/lib/help';
import { getSavedUser } from '@/lib/storage';
import { useTour } from '@/components/tour/TourProvider';
import { TourId } from '@/components/tour/tours';

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', border: '#E0EEE0', text: '#1A2E1A', muted: '#7A9A7A',
  accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F',
};

/**
 * Help centre. Reached from every account screen, and from the ? in a screen's header (then `screen`
 * is that screen's id and its own guide comes first, with a button to watch the tour). Ask answers
 * only from the published guides (backend lib/helpAi.ts) and names the ones it used.
 */
export default function HelpScreen() {
  const { screen } = useLocalSearchParams<{ screen?: string }>();
  const { runNow, isAvailable } = useTour();
  const [audience, setAudience] = useState<HelpAudience>('CONSUMER');
  const chosen = useRef(false);

  useEffect(() => {
    getSavedUser<{ role?: Parameters<typeof audienceForRole>[0] }>()
      .then((u) => { if (!chosen.current && u?.role) setAudience(audienceForRole(u.role)); })
      .catch(() => {});
  }, []);

  const [articles, setArticles] = useState<HelpCard[] | null>(null);
  const [forScreen, setForScreen] = useState<HelpCard[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    setArticles(null);
    setError(false);
    helpApi.list(audience).then((r) => alive && setArticles(r.articles)).catch(() => alive && setError(true));
    if (screen) helpApi.list(audience, screen).then((r) => alive && setForScreen(r.articles)).catch(() => {});
    return () => { alive = false; };
  }, [audience, screen]);

  const [tourOn, setTourOn] = useState(false);
  useEffect(() => {
    if (!screen) return;
    let alive = true;
    void isAvailable(screen as TourId).then((v) => alive && setTourOn(v));
    return () => { alive = false; };
  }, [screen, isAvailable]);

  const [q, setQ] = useState('');
  const [hits, setHits] = useState<HelpCard[] | null>(null);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 3) { setHits(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      helpApi.search(text, audience).then((r) => alive && setHits(r)).catch(() => alive && setHits([]));
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [q, audience]);

  const grouped = useMemo(() => {
    const map = new Map<string, HelpCard[]>();
    for (const a of articles ?? []) map.set(a.category, [...(map.get(a.category) ?? []), a]);
    return Array.from(map.entries());
  }, [articles]);

  function watchTour() {
    // The tour points at things on the screen we came from, so go back first.
    router.back();
    setTimeout(() => runNow(screen as TourId), 600);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => router.back()} accessibilityLabel="Back">
          <IconSymbol name="chevron.left" size={20} color={C.accent} />
        </TouchableOpacity>
        <Text style={s.title}>Help centre</Text>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {HELP_AUDIENCES.map((a) => (
              <TouchableOpacity
                key={a.id}
                onPress={() => { chosen.current = true; setAudience(a.id); setQ(''); }}
                style={[s.chip, audience === a.id && s.chipOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: audience === a.id }}
              >
                <Text style={[s.chipText, audience === a.id && s.chipTextOn]}>{a.label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {screen && (forScreen.length > 0 || tourOn) ? (
            <View style={[s.card, { borderColor: C.accent }]}>
              <Text style={s.cardTitle}>About this screen</Text>
              {forScreen.map((a) => <Row key={a.slug} card={a} />)}
              {tourOn && (
                <TouchableOpacity style={s.tourBtn} onPress={watchTour} accessibilityRole="button">
                  <Ionicons name="play-circle-outline" size={18} color={C.accent} />
                  <Text style={s.tourText}>Show me around this screen</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : null}

          <AskBox audience={audience} />

          <View style={s.searchWrap}>
            <Ionicons name="search" size={18} color={C.muted} />
            <TextInput
              style={s.search}
              value={q}
              onChangeText={setQ}
              placeholder="Search the guides"
              placeholderTextColor={C.muted}
              returnKeyType="search"
              autoCorrect={false}
              accessibilityLabel="Search the guides"
            />
          </View>

          {hits ? (
            <View style={s.card}>
              <Text style={s.cardTitle}>{hits.length ? `${hits.length} guide${hits.length === 1 ? '' : 's'} found` : 'No guide matches'}</Text>
              {hits.length === 0 && <Text style={s.muted}>Try other words, ask a question above, or contact support below.</Text>}
              {hits.map((a) => <Row key={a.slug} card={a} />)}
            </View>
          ) : error ? (
            <Text style={[s.muted, { color: C.red }]}>The guides could not be loaded. Check your connection and try again.</Text>
          ) : !articles ? (
            <ActivityIndicator color={C.accent} style={{ marginTop: 16 }} />
          ) : (
            grouped.map(([category, items]) => (
              <View key={category} style={s.card}>
                <Text style={s.cardTitle}>{category}</Text>
                {items.map((a) => <Row key={a.slug} card={a} />)}
              </View>
            ))
          )}

          <View style={s.support}>
            <Text style={s.supportText}>
              <Text style={{ fontWeight: '700' }}>Still stuck? </Text>A person can help. For a gas leak or fire, leave the area and call 112 first.
            </Text>
            <TouchableOpacity onPress={() => openBrowserAsync('https://4fgmonitor.com/contact').catch(() => {})} accessibilityRole="link">
              <Text style={s.supportLink}>Contact support</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Row({ card }: { card: HelpCard }) {
  return (
    <TouchableOpacity style={s.row} activeOpacity={0.7} onPress={() => router.push({ pathname: '/help/[slug]', params: { slug: card.slug } } as never)} accessibilityRole="button">
      <View style={{ flex: 1 }}>
        <Text style={s.rowTitle}>{card.title}</Text>
        <Text style={s.rowSub} numberOfLines={2}>{card.summary}</Text>
      </View>
      <IconSymbol name="chevron.right" size={16} color={C.muted} />
    </TouchableOpacity>
  );
}

function AskBox({ audience }: { audience: HelpAudience }) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<HelpAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function ask() {
    const text = question.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await helpApi.ask(text, audience));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[s.card, { backgroundColor: C.accentLight, borderColor: C.accent }]}>
      <Text style={s.cardTitle}>Ask a question</Text>
      <TextInput
        style={s.askInput}
        value={question}
        onChangeText={setQuestion}
        maxLength={400}
        multiline
        placeholder="e.g. Why can't customers see my second branch?"
        placeholderTextColor={C.muted}
        accessibilityLabel="Your question"
      />
      <Text style={s.hint}>Please do not include passwords, PINs or card numbers.</Text>
      <TouchableOpacity style={[s.askBtn, (busy || question.trim().length < 3) && { opacity: 0.5 }]} disabled={busy || question.trim().length < 3} onPress={ask} accessibilityRole="button">
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.askBtnText}>Ask</Text>}
      </TouchableOpacity>

      {error && <Text style={[s.muted, { color: C.red, marginTop: 10 }]}>{error}</Text>}
      {result && (
        <View style={s.answer}>
          {result.answer ? (
            <Text style={s.answerText}>{result.answer}</Text>
          ) : (
            <Text style={s.answerText}>
              {result.articles.length ? 'These guides look closest to your question:' : 'We could not find a guide for that. Please contact support and a person will help.'}
            </Text>
          )}
          {result.answer && !result.answered && <Text style={[s.muted, { marginTop: 6 }]}>If this does not help, contact support below.</Text>}
          {result.articles.length > 0 && (
            <View style={{ marginTop: 8 }}>
              <Text style={s.hint}>{result.answered ? 'Read more' : 'Related guides'}</Text>
              {result.articles.map((a) => <Row key={a.slug} card={a} />)}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '700', color: C.text },
  body: { padding: 16, gap: 14, paddingBottom: 40 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { fontSize: 13, fontWeight: '600', color: C.text },
  chipTextOn: { color: '#fff' },
  card: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14, gap: 4 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: C.text, marginBottom: 4 },
  muted: { fontSize: 13, color: C.muted },
  hint: { fontSize: 12, color: C.muted, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  rowTitle: { fontSize: 14, fontWeight: '600', color: C.text },
  rowSub: { fontSize: 12, color: C.muted, marginTop: 2 },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.border, paddingHorizontal: 12 },
  search: { flex: 1, paddingVertical: 12, fontSize: 14, color: C.text },
  askInput: { backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12, fontSize: 14, color: C.text, minHeight: 64, textAlignVertical: 'top' },
  askBtn: { marginTop: 10, backgroundColor: C.accent, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  askBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  answer: { marginTop: 12, backgroundColor: C.card, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: C.border },
  answerText: { fontSize: 14, lineHeight: 21, color: C.text },
  tourBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 10 },
  tourText: { color: C.accent, fontWeight: '600', fontSize: 14 },
  support: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14, gap: 6 },
  supportText: { fontSize: 13, color: C.text, lineHeight: 19 },
  supportLink: { color: C.accent, fontWeight: '700', fontSize: 14 },
});
