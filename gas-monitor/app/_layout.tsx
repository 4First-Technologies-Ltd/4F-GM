import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { Stack, router, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import 'react-native-reanimated';

import { useAppFonts } from '@/hooks/use-app-fonts';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { Sentry } from '@/lib/sentry';
import { track, trackScreen } from '@/lib/analytics';
import { UpdateGate } from '@/components/update-gate';
import { PushRegistrar } from '@/components/push-registrar';
import { onSessionExpired } from '@/lib/api';
import { LocationProvider } from '@/lib/location';
import { TourProvider } from '@/components/tour/TourProvider';
import { LocationPrompt } from '@/components/location-prompt';

/** Screens a signed-out user can be on: a session ending there needs no redirect. */
const SIGNED_OUT_SCREENS = ['splash', 'onboarding', 'sign-in', 'sign-up', 'vendor-sign-up', 'rider-sign-up', 'company-sign-up', 'verify-email', 'forgot-password', 'legal'];

SplashScreen.preventAutoHideAsync();

export const unstable_settings = {
  anchor: 'splash',
};

function RootLayout() {
  const colorScheme = useColorScheme();
  const [fontsLoaded] = useAppFonts();
  // Route PATTERN (e.g. "rider-order/[id]"), never the URL, so no ids are recorded.
  const segments = useSegments().join('/');

  // The server ended the session (signed out elsewhere, password changed, suspended, or 90
  // days unused): go to sign-in instead of leaving screens failing without a session.
  const firstSegment = useSegments()[0] ?? '';
  useEffect(
    () =>
      onSessionExpired(() => {
        if (!SIGNED_OUT_SCREENS.includes(firstSegment)) router.replace('/sign-in');
      }),
    [firstSegment],
  );

  useEffect(() => {
    track('app_opened');
  }, []);

  useEffect(() => {
    if (segments) trackScreen(segments);
  }, [segments]);

  useEffect(() => {
    if (fontsLoaded) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded]);

  if (!fontsLoaded) return null;

  return (
    <LocationProvider>
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}><TourProvider>
      <Stack>
        <Stack.Screen name="splash" options={{ headerShown: false, animation: 'none' }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="sign-up" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="vendor-sign-up" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="legal/[doc]" options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        <Stack.Screen name="notifications" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="monitors" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="profile" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="privacy" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="about-you" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="safety" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="help/index" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="help/[slug]" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="invite" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="analytics"options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="verify-email" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="forgot-password" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="rider-sign-up" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="vendor-pending" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="rider-pending" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="(vendor)" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="company-sign-up" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="company-pending" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="(company)" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="(manager)" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="(rider)" options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="rider-order/[id]" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="order" options={{ headerShown: false, animation: 'slide_from_bottom', gestureEnabled: false }} />
        <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
      </Stack>
      <UpdateGate />
      {/* First open: ask for location so suppliers can be shown nearest first. */}
      <LocationPrompt />
      <PushRegistrar />
      <StatusBar style="auto" />
    </TourProvider></ThemeProvider>
    </LocationProvider>
  );
}

export default Sentry.wrap(RootLayout);
