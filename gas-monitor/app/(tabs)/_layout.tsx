import { Tabs, router } from 'expo-router';
import React from 'react';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { tourTab } from '@/components/tour/TourTarget';
import { HapticTab } from '@/components/haptic-tab';
import { IconSymbol } from '@/components/ui/icon-symbol';

const TAB_BAR_BG = '#FFFFFF';
const TAB_BAR_BORDER = '#E0EEE0';
const ACTIVE = '#2D7450';
const INACTIVE = '#9EBA9E';

export default function TabLayout() {
  // Keep the tab labels clear of the iPhone home-indicator zone, where iOS holds back taps for its own swipe gesture.
  const bottom = Math.max(useSafeAreaInsets().bottom, 10);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarButton: HapticTab,
        tabBarActiveTintColor: ACTIVE,
        tabBarInactiveTintColor: INACTIVE,
        tabBarStyle: {
          backgroundColor: TAB_BAR_BG,
          borderTopColor: TAB_BAR_BORDER,
          borderTopWidth: 1,
          height: 54 + bottom,
          paddingBottom: bottom,
          paddingTop: 8,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          letterSpacing: 0.2,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="house.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="marketplace"
        options={{
          title: 'Marketplace',
          tabBarButton: tourTab('consumer.tab.marketplace'),
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="storefront.fill" color={color} />,
        }}
        listeners={{
          // The marketplace lives in its own stack (`/order`), so open it instead of switching tabs.
          tabPress: (e) => {
            e.preventDefault();
            router.push('/order');
          },
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'History',
          tabBarButton: tourTab('consumer.tab.history'),
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="clock.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="device"
        options={{
          title: 'Device',
          tabBarButton: tourTab('consumer.tab.device'),
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="wifi" color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarButton: tourTab('consumer.tab.settings'),
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="gearshape.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{ href: null }}
      />
    </Tabs>
  );
}
