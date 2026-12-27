import { useCallback } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect } from 'expo-router';

/**
 * For a view that lives in screen state instead of its own route (an order form, an edit form):
 * makes Android's back button close that view. Without it, back skips the view and leaves the
 * whole screen. Only listens while `active` and while the screen is the one in front.
 */
export function useBackStep(active: boolean, onBack: () => void) {
  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        onBack();
        return true;
      });
      return () => sub.remove();
    }, [active, onBack]),
  );
}
