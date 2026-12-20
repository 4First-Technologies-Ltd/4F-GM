import React, { useEffect, useState } from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTour } from './TourProvider';
import { TourId } from './tours';

/**
 * A "?" for a screen's header that runs that screen's tour again. Hidden while the server has the
 * tour switched off (or cannot be reached), so it never offers help that is not there.
 */
export function ScreenHelpButton({ tourId, color = '#7A9A7A' }: { tourId: TourId; color?: string }) {
  const { runNow, isAvailable } = useTour();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let alive = true;
    void isAvailable(tourId).then((v) => { if (alive) setAvailable(v); });
    return () => { alive = false; };
  }, [tourId, isAvailable]);
  if (!available) return null;
  return (
    <TouchableOpacity
      onPress={() => runNow(tourId)}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel="How this screen works"
      style={s.btn}
    >
      <Ionicons name="help-circle-outline" size={22} color={color} />
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({ btn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' } });
