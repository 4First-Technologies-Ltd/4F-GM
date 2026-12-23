import React, { useCallback, useEffect, useRef } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { BottomTabBarButtonProps } from '@react-navigation/bottom-tabs';
import { HapticTab } from '@/components/haptic-tab';
import { useTour } from './TourProvider';
import { TourId } from './tours';

/**
 * Marks part of a screen that a tour step can highlight. Renders a plain View around its children
 * (pass `style` when the wrapper must keep the child's layout, e.g. flex: 1).
 */
export function TourTarget({ id, style, children }: { id: string; style?: StyleProp<ViewStyle>; children?: React.ReactNode }) {
  const ref = useRef<View>(null);
  const { register } = useTour();
  useEffect(() => register(id, ref), [id, register]);
  return (
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  );
}

const tabButtons = new Map<string, (props: BottomTabBarButtonProps) => React.JSX.Element>();

/**
 * `tabBarButton` for a tab that a tour step can highlight:
 *   <Tabs.Screen name="history" options={{ tabBarButton: tourTab('consumer.tab.history') }} />
 * The same function is returned for the same id so React never remounts the tab buttons.
 */
export function tourTab(id: string) {
  let fn = tabButtons.get(id);
  if (!fn) {
    fn = (props) => (
      <TourTarget id={id} style={{ flex: 1 }}>
        <HapticTab {...props} />
      </TourTarget>
    );
    tabButtons.set(id, fn);
  }
  return fn;
}

/**
 * Starts a screen's tour when the screen comes into view, if it has not been seen on this account
 * or a replay was asked for. Pass `enabled: false` while the screen is still loading.
 */
export function useAutoTour(tourId: TourId, enabled = true) {
  const { maybeAutoStart } = useTour();
  useFocusEffect(useCallback(() => {
    if (!enabled) return undefined;
    // Let the screen finish laying out so the highlights land on the right places.
    const t = setTimeout(() => maybeAutoStart(tourId), 900);
    return () => clearTimeout(t);
  }, [enabled, tourId, maybeAutoStart]));
}
