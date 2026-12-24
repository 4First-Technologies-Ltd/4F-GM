import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { boldParts, parseHelpBody } from '@/lib/help';

const C = { text: '#1A2E1A', muted: '#5C7A5C', accent: '#2D7450' };

function Inline({ text, style }: { text: string; style?: object }) {
  return (
    <Text style={[s.p, style]}>
      {boldParts(text).map((p, i) => (p.bold ? <Text key={i} style={s.bold}>{p.text}</Text> : <Text key={i}>{p.text}</Text>))}
    </Text>
  );
}

/** Renders the help body format with native text (never HTML), so what an admin types cannot inject anything. */
export function HelpBody({ body }: { body: string }) {
  return (
    <View style={{ gap: 12 }}>
      {parseHelpBody(body).map((b, i) => {
        if (b.type === 'h') return <Text key={i} style={s.h}>{b.text}</Text>;
        if (b.type === 'p') return <Inline key={i} text={b.text} />;
        return (
          <View key={i} style={{ gap: 6 }}>
            {b.items.map((t, j) => (
              <View key={j} style={s.row}>
                <Text style={s.marker}>{b.type === 'ul' ? '•' : `${j + 1}.`}</Text>
                <View style={{ flex: 1 }}><Inline text={t} /></View>
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  h: { fontSize: 16, fontWeight: '700', color: C.text, marginTop: 6 },
  p: { fontSize: 15, lineHeight: 22, color: C.text },
  bold: { fontWeight: '700' },
  row: { flexDirection: 'row', gap: 8 },
  marker: { width: 22, fontSize: 15, lineHeight: 22, color: C.accent, fontWeight: '700' },
});
