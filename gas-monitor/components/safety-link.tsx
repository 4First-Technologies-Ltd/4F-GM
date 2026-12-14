import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';

/** "Report a safety concern" on every role's account screen (app/safety.tsx). */
export function SafetyLink() {
  return (
    <TouchableOpacity style={s.link} activeOpacity={0.7} onPress={() => router.push('/safety')} accessibilityRole="link">
      <Text style={s.text}>Report a safety concern</Text>
    </TouchableOpacity>
  );
}

/** "About you and your home" on the customer's account screens (app/about-you.tsx). */
export function AboutYouLink() {
  return (
    <TouchableOpacity style={s.link} activeOpacity={0.7} onPress={() => router.push('/about-you')} accessibilityRole="link">
      <Text style={s.text}>About you and your home</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  link: { alignItems: 'center', paddingVertical: 14 },
  text: { color: '#2D7450', fontSize: 13, fontWeight: '600' },
});
