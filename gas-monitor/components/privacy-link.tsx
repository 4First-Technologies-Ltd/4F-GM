import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';

/** Opens Privacy & data (app/privacy.tsx). On every role's account screen, next to Report a bug. */
export function PrivacyLink() {
  return (
    <TouchableOpacity style={s.link} activeOpacity={0.7} onPress={() => router.push('/privacy' as never)} accessibilityRole="link">
      <Text style={s.text}>Privacy & data</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  link: { alignItems: 'center', paddingVertical: 14 },
  text: { color: '#2D7450', fontSize: 13, fontWeight: '600' },
});
