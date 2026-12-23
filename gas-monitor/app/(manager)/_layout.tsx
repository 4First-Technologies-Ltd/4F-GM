import { Tabs } from 'expo-router';
import React from 'react';

import { tourTab } from '@/components/tour/TourTarget';
import { HapticTab } from '@/components/haptic-tab';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { useVendorAccess } from '@/lib/vendorAccess';

const ACTIVE = '#2D7450';
const INACTIVE = '#9EBA9E';

/**
 * The staff app (vendor staff roles; role BRANCH_MANAGER = "staff of a business"). Tabs
 * follow the person's role (lib/vendorAccess.ts): Home (orders when allowed), Products,
 * Support, Account. The server checks every request on its own.
 */
export default function ManagerLayout() {
  const { canAny, can } = useVendorAccess();
  const showProducts = canAny(['stock.update', 'prices.edit', 'products.edit']);
  const showSupport = can('support.tickets');
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarButton: HapticTab,
        tabBarActiveTintColor: ACTIVE,
        tabBarInactiveTintColor: INACTIVE,
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopColor: '#E0EEE0',
          borderTopWidth: 1,
          height: 64,
          paddingBottom: 10,
          paddingTop: 8,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600', letterSpacing: 0.2 },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarButton: tourTab('manager.tab.home'),
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="tray.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="stock"
        options={{
          title: 'Products',
          tabBarButton: tourTab('manager.tab.stock'),
          href: showProducts ? undefined : null,
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="list.bullet" color={color} />,
        }}
      />
      <Tabs.Screen
        name="support"
        options={{
          title: 'Support',
          tabBarButton: tourTab('manager.tab.support'),
          href: showSupport ? undefined : null,
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="envelope.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: 'Account',
          tabBarButton: tourTab('manager.tab.account'),
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="person.fill" color={color} />,
        }}
      />
    </Tabs>
  );
}
