import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';

/** "Help centre" on every role's account screen (app/help). */
export function HelpLink() {
  return (
    <TouchableOpacity style={s.link} activeOpacity={0.7} onPress={() => router.push('/help' as never)} accessibilityRole="link">
      <Text style={s.text}>Help centre</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  link: { alignItems: 'center', paddingVertical: 14 },
  text: { color: '#2D7450', fontSize: 13, fontWeight: '600' },
});
