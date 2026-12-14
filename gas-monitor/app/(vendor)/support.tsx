import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { SupportInbox } from '@/components/support-inbox';
import { useDrawer } from './_layout';

/** The owner's tickets with the 4FG team (business support inbox). */
export default function OwnerSupportScreen() {
  const { openDrawer } = useDrawer();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#EDF7ED' }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.menuBtn} onPress={openDrawer} activeOpacity={0.7}>
          <IconSymbol name="line.3.horizontal" size={22} color="#2D7450" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>4FG support</Text>
          <Text style={s.headerSub}>Talk to the 4FG Monitor team</Text>
        </View>
      </View>
      <SupportInbox />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 4 },
  menuBtn: { width: 44, height: 44, borderRadius: 13, backgroundColor: '#E8F5E8', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: '#1A2E1A', fontSize: 20, fontWeight: '800', letterSpacing: -0.4 },
  headerSub: { color: '#7A9A7A', fontSize: 12, marginTop: 1 },
});
