import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { riderApi, type RiderOrder } from '@/lib/api';

const C = {
  card: '#FFFFFF',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  accent: '#2D7450',
  red: '#D32F2F',
};

/**
 * Completing a delivery needs the 4-digit PIN the customer gives the rider at
 * the door. Five wrong tries lock the order for 15 minutes (the server says so).
 */
export function DeliveryPinModal({
  order,
  onClose,
  onDelivered,
}: {
  order: RiderOrder | null;
  onClose: () => void;
  onDelivered: () => void | Promise<void>;
}) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Cylinder swap: the empty must be in hand before the full cylinder is left (backend lib/swap.ts).
  const [emptyCollected, setEmptyCollected] = useState(false);
  const swap = !!order?.hasSwap;

  useEffect(() => {
    if (order) {
      setPin('');
      setError('');
      setEmptyCollected(false);
    }
  }, [order]);

  /** The customer has no empty to hand back: nothing is left, the order is cancelled and the gas refunded. */
  function reportNoEmpty() {
    if (!order) return;
    Alert.alert(
      'Cancel this swap?',
      "Do not leave the full cylinder. Take it back to the supplier. The order is cancelled and the customer's gas is refunded; the delivery fee is not.",
      [
        { text: 'Go back', style: 'cancel' },
        {
          text: 'Cancel the swap',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            setError('');
            try {
              await riderApi.swapFailed(order.id);
              onClose();
              await onDelivered();
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not update this order.');
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  }

  async function submit() {
    if (!order) return;
    if (swap && !emptyCollected) {
      setError("Collect the customer's empty cylinder first, then switch it on.");
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setError('Enter the 4-digit PIN from the customer.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await riderApi.updateOrderStatus(order.id, 'DELIVERED', pin, swap ? emptyCollected : undefined);
      onClose();
      await onDelivered();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete the delivery.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={!!order} transparent animationType="fade" onRequestClose={() => !busy && onClose()}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.scrim}>
        <View style={s.sheet}>
          <Text style={s.title}>Complete this delivery</Text>
          <Text style={s.body}>
            Once the customer has their cylinder(s), ask for their 4-digit delivery PIN and enter it here.
          </Text>
          {swap && (
            <View style={s.swapBox}>
              <View style={{ flex: 1 }}>
                <Text style={s.swapTitle}>Cylinder swap: I have the customer's empty cylinder</Text>
                <Text style={s.swapBody}>Take the empty first, then hand over the full one. Return the empty to the supplier.</Text>
              </View>
              <Switch value={emptyCollected} onValueChange={setEmptyCollected} trackColor={{ true: C.accent, false: '#CBD5C8' }} />
            </View>
          )}
          <TextInput
            value={pin}
            onChangeText={(t) => setPin(t.replace(/\D/g, '').slice(0, 4))}
            keyboardType="number-pad"
            maxLength={4}
            autoFocus
            textContentType="oneTimeCode"
            placeholder="••••"
            placeholderTextColor={C.muted}
            style={s.input}
            onSubmitEditing={submit}
            accessibilityLabel="Delivery PIN"
          />
          {!!error && <Text style={s.error}>{error}</Text>}
          {swap && (
            <TouchableOpacity disabled={busy} onPress={reportNoEmpty} activeOpacity={0.7}>
              <Text style={s.noEmpty}>The customer has no empty cylinder</Text>
            </TouchableOpacity>
          )}
          <View style={s.row}>
            <TouchableOpacity style={s.secondary} disabled={busy} onPress={onClose} activeOpacity={0.8}>
              <Text style={s.secondaryText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.primary, busy && { opacity: 0.7 }]} disabled={busy} onPress={submit} activeOpacity={0.85}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Complete delivery</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', padding: 24 },
  sheet: { backgroundColor: C.card, borderRadius: 20, padding: 20, gap: 10 },
  title: { color: C.text, fontSize: 18, fontWeight: '800' },
  body: { color: C.muted, fontSize: 14, lineHeight: 20 },
  input: {
    borderWidth: 1.5, borderColor: C.border, borderRadius: 14, paddingVertical: 12,
    textAlign: 'center', fontSize: 30, fontWeight: '800', letterSpacing: 14, color: C.text,
  },
  error: { color: C.red, fontSize: 13 },
  swapBox: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: C.border, backgroundColor: '#F4FAF4', borderRadius: 12, padding: 12 },
  swapTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  swapBody: { color: C.muted, fontSize: 12, marginTop: 2, lineHeight: 17 },
  noEmpty: { color: C.red, fontSize: 14, fontWeight: '700', textAlign: 'center', paddingVertical: 4 },
  row: { flexDirection: 'row', gap: 10, marginTop: 4 },
  primary: { flex: 1, backgroundColor: C.accent, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  primaryText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  secondary: { flex: 1, borderRadius: 12, paddingVertical: 13, alignItems: 'center', borderWidth: 1.5, borderColor: C.border },
  secondaryText: { color: C.text, fontSize: 14, fontWeight: '700' },
});
