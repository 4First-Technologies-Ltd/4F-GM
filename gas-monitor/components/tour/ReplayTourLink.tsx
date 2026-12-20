import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { useTour } from './TourProvider';
import { HomeTourId } from './tours';

/** "Watch the app tour again" link for an account/settings screen. */
export function ReplayTourLink({ tourId }: { tourId: HomeTourId }) {
  const { replay, isAvailable } = useTour();
  const [available, setAvailable] = useState(false);
  useEffect(() => { let alive = true; void isAvailable(tourId).then((v) => { if (alive) setAvailable(v); }); return () => { alive = false; }; }, [tourId, isAvailable]);
  if (!available) return null;
  return (
    <TouchableOpacity style={s.link} activeOpacity={0.7} onPress={() => replay(tourId)} accessibilityRole="button">
      <Text style={s.text}>Watch the app tour again</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  link: { alignItems: 'center', paddingVertical: 14 },
  text: { color: '#2D7450', fontSize: 13, fontWeight: '600' },
});
