import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { SupportInbox } from '@/components/support-inbox';
import { useVendorAccess } from '@/lib/vendorAccess';

/** Staff with "Contact 4FG support": the business's tickets with the 4FG team. */
export default function StaffSupportScreen() {
  const { can, loading } = useVendorAccess();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#EDF7ED' }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <Text style={s.title}>4FG support</Text>
      </View>
      {loading ? null : can('support.tickets') ? (
        <SupportInbox />
      ) : (
        <Text style={s.muted}>Your role does not include 4FG support. Ask the business owner if you need it.</Text>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  title: { fontSize: 22, fontWeight: '700', color: '#1A2E1A' },
  muted: { fontSize: 13, color: '#7A9A7A', padding: 16 },
});
