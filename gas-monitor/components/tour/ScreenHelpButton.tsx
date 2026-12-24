import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { TourId } from './tours';

/**
 * A "?" for a screen's header. It opens the Help centre on this screen's own guide (app/help), which
 * also offers to run the screen's tour again when the server has that tour switched on. Always shown:
 * the Help centre has the answer even when there is no tour.
 */
export function ScreenHelpButton({ tourId, color = '#7A9A7A' }: { tourId: TourId; color?: string }) {
  return (
    <TouchableOpacity
      onPress={() => router.push({ pathname: '/help', params: { screen: tourId } } as never)}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel="Help for this screen"
      style={s.btn}
    >
      <Ionicons name="help-circle-outline" size={22} color={color} />
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({ btn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' } });
