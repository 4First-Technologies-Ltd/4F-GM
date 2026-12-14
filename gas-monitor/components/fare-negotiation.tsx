import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { fareApi, type ConsumerOrder, type FareOffer, type Negotiation } from '@/lib/api';
import { clock, useSecondsLeft } from '@/components/rider-fare-actions';

const C = {
  card: '#FFFFFF',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  border: '#E0EEE0',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  soft: '#F4FAF4',
  amber: '#B45309',
  amberLight: '#FEF3E2',
  red: '#D32F2F',
};

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;
const POLL_MS = 5_000;

/** Orders that are choosing a rider or waiting for the fare difference. */
export const isNegotiating = (o: Pick<ConsumerOrder, 'status' | 'fareStatus'>) =>
  o.status === 'ACCEPTED' && (o.fareStatus === 'NEGOTIATING' || o.fareStatus === 'AWAITING_TOPUP');

/**
 * The customer's side of open bidding (backend lib/deliveryNegotiation.ts), on the order
 * screen. Mirrors the website's components/orders/FareNegotiation.tsx: choose, counter or
 * decline a rider's offer, raise the fare, switch first-come, pay the difference.
 */
export function FareNegotiation({ order, onSettled }: { order: ConsumerOrder; onSettled: () => void | Promise<void> }) {
  const orderId = order.id;
  const [view, setView] = useState<Negotiation | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [raise, setRaise] = useState('');
  const settled = useRef(false);

  const load = useCallback(async () => {
    try {
      const v = await fareApi.view(orderId);
      setView(v);
      setError('');
      if (v.fare.status !== 'NEGOTIATING' && v.fare.status !== 'AWAITING_TOPUP' && !settled.current) {
        settled.current = true;
        await onSettled();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the offers.');
    }
  }, [orderId, onSettled]);

  // Poll only while the screen is in front.
  useFocusEffect(
    useCallback(() => {
      load();
      const id = setInterval(load, POLL_MS);
      return () => clearInterval(id);
    }, [load]),
  );

  async function act(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError('');
    setNotice('');
    try {
      await fn();
      if (done) setNotice(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
      await load();
    }
  }

  async function pay() {
    setBusy('pay');
    setError('');
    try {
      const r = await fareApi.startTopUp(orderId, { platform: 'app' });
      if (r.paid) {
        setNotice('Already paid. Your rider is on the way to collect your order.');
        await load();
      } else {
        router.push({
          pathname: '/order/payment',
          params: {
            authorizationUrl: r.authorizationUrl,
            reference: r.reference,
            orderId,
            amount: String(r.amount),
            supplierName: order.supplierName ?? order.vendor?.businessName ?? '',
            kind: 'topup',
          },
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the payment.');
    } finally {
      setBusy(null);
    }
  }

  const windowLeft = useSecondsLeft(view?.fare.status === 'NEGOTIATING' ? view.fare.negotiationExpiresAt : null);
  const payLeft = useSecondsLeft(view?.fare.status === 'AWAITING_TOPUP' ? view.fare.topUpDueAt : null);

  if (!view) {
    return error ? <Text style={s.error}>{error}</Text> : <ActivityIndicator color={C.accent} style={{ marginVertical: 12 }} />;
  }
  const f = view.fare;
  const messages = (
    <>
      {!!notice && <Text style={s.notice}>{notice}</Text>}
      {!!error && <Text style={s.error}>{error}</Text>}
    </>
  );

  if (f.status === 'AWAITING_TOPUP') {
    return (
      <View style={[s.card, { backgroundColor: C.amberLight, borderColor: '#F5D9B0' }]}>
        <Text style={s.title}>Pay the fare difference</Text>
        <Text style={s.text}>
          You agreed {naira(f.agreedFare ?? 0)} for delivery and paid {naira(f.paidFare)}. Pay{' '}
          <Text style={{ fontWeight: '800' }}>{naira(f.topUpDue)}</Text> more so your rider can collect the order
          {payLeft != null && payLeft > 0 ? ` (${clock(payLeft)} left)` : ''}. If it isn&apos;t paid in time, we look for a rider again.
        </Text>
        {messages}
        <TouchableOpacity
          style={[s.btnPrimary, (busy !== null || payLeft === 0) && { opacity: 0.5 }]}
          disabled={busy !== null || payLeft === 0}
          onPress={pay}
          activeOpacity={0.85}
        >
          {busy === 'pay' ? <ActivityIndicator color="#fff" /> : <Text style={s.btnPrimaryText}>Pay {naira(f.topUpDue)}</Text>}
        </TouchableOpacity>
      </View>
    );
  }
  if (f.status !== 'NEGOTIATING') return messages;

  const riderOffers = view.offers.filter((o) => !o.fromCustomer);
  const myCounters = view.offers.filter((o) => o.fromCustomer);

  return (
    <View style={s.card}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Text style={s.title}>Choose your rider</Text>
        {windowLeft != null && windowLeft > 0 && <Text style={s.muted}>Offers close in {clock(windowLeft)}</Text>}
      </View>
      <Text style={s.muted}>
        {f.mode === 'OPEN'
          ? `Riders are naming their price. You paid ${naira(f.paidFare)}; agreeing more means paying the difference.`
          : `Your fare: ${naira(f.customerFare)}${f.customerFare > f.paidFare ? ` (you paid ${naira(f.paidFare)})` : ''}.`}
        {f.freeDelivery ? ' Your free delivery covers whichever fare you agree.' : ''}
      </Text>
      {messages}

      {riderOffers.length === 0 && myCounters.length === 0 && (
        <View style={s.empty}>
          <Text style={s.muted}>No offers yet. Riders near the supplier have been told about your order.</Text>
        </View>
      )}

      {riderOffers.map((o) => (
        <OfferRow key={o.id} offer={o} fare={f} busy={busy} act={act} orderId={orderId} />
      ))}
      {myCounters.map((o) => (
        <View key={o.id} style={[s.offer, { borderStyle: 'dashed' }]}>
          <Text style={s.muted}>
            You offered {o.rider.name} {naira(o.amount)}. Waiting for their answer.
          </Text>
        </View>
      ))}

      <View style={s.divider} />
      {f.mode === 'OFFER' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={s.text}>First rider who accepts my fare gets the job</Text>
            <Text style={s.muted}>Off: you choose from the riders who answer.</Text>
          </View>
          <Switch
            value={f.autoAccept}
            disabled={busy !== null}
            onValueChange={(v) => act('auto', () => fareApi.update(orderId, { autoAccept: v }))}
            trackColor={{ true: C.accent, false: C.border }}
          />
        </View>
      )}
      {f.customerFare < f.maxFare && (
        <View style={{ gap: 6 }}>
          <Text style={s.muted}>Raise your fare (up to {naira(f.maxFare)})</Text>
          <View style={s.row}>
            <TextInput
              value={raise}
              onChangeText={(t) => setRaise(t.replace(/[^0-9]/g, ''))}
              placeholder={String(Math.min(f.maxFare, f.customerFare + 200))}
              placeholderTextColor={C.muted}
              keyboardType="number-pad"
              style={s.input}
              accessibilityLabel="New fare in naira"
            />
            <TouchableOpacity
              style={[s.btnOutline, (busy !== null || !raise) && { opacity: 0.5 }]}
              disabled={busy !== null || !raise}
              onPress={() =>
                act('raise', () => fareApi.update(orderId, { amount: Number(raise) }), 'Fare raised. Nearby riders have been told.').then(() =>
                  setRaise(''),
                )
              }
            >
              {busy === 'raise' ? <ActivityIndicator color={C.accent} /> : <Text style={s.btnOutlineText}>Raise fare</Text>}
            </TouchableOpacity>
          </View>
          <Text style={s.muted}>Raising the fare charges nothing now: you pay any difference once a rider is agreed.</Text>
        </View>
      )}
    </View>
  );
}

function OfferRow({
  offer,
  fare,
  busy,
  act,
  orderId,
}: {
  offer: FareOffer;
  fare: Negotiation['fare'];
  busy: string | null;
  act: (key: string, fn: () => Promise<unknown>, done?: string) => Promise<void>;
  orderId: string;
}) {
  const left = useSecondsLeft(offer.expiresAt);
  const [countering, setCountering] = useState(false);
  const [amount, setAmount] = useState('');
  const extra = fare.freeDelivery ? 0 : Math.max(0, offer.amount - fare.paidFare);
  const r = offer.rider;
  const canCounter = offer.kind === 'RIDER_COUNTER' && offer.amount - 1 >= fare.paidFare;
  const blocked = busy !== null;

  return (
    <View style={s.offer}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={s.riderName}>
            {r.name}
            {r.vehicleType ? <Text style={s.muted}> · {r.vehicleType}</Text> : null}
          </Text>
          <Text style={s.muted}>
            {r.rating?.count ? `★ ${r.rating.average} (${r.rating.count}) · ` : ''}
            {r.deliveries} {r.deliveries === 1 ? 'delivery' : 'deliveries'}
            {r.distanceKm != null ? ` · ${r.distanceKm} km from the supplier` : ''}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={s.amount}>{naira(offer.amount)}</Text>
          <Text style={s.muted}>
            {offer.kind === 'ACCEPT_CUSTOMER_FARE' ? 'accepts your fare' : 'their price'}
            {left != null ? ` · ${clock(left)}` : ''}
          </Text>
        </View>
      </View>
      <View style={s.row}>
        <TouchableOpacity
          style={[s.btnPrimary, blocked && { opacity: 0.5 }]}
          disabled={blocked}
          onPress={() => act(`accept-${offer.id}`, () => fareApi.accept(orderId, offer.id))}
          activeOpacity={0.85}
        >
          {busy === `accept-${offer.id}` ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={s.btnPrimaryText}>
              Choose {r.name}
              {extra > 0 ? ` (pay ${naira(extra)} more)` : ''}
            </Text>
          )}
        </TouchableOpacity>
        {canCounter && !countering && (
          <TouchableOpacity style={[s.btnOutline, blocked && { opacity: 0.5 }]} disabled={blocked} onPress={() => setCountering(true)}>
            <Text style={s.btnOutlineText}>Counter</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          disabled={blocked}
          onPress={() => act(`decline-${offer.id}`, () => fareApi.decline(orderId, offer.id))}
          style={{ justifyContent: 'center', paddingHorizontal: 8 }}
        >
          <Text style={s.link}>Decline</Text>
        </TouchableOpacity>
      </View>
      {countering && (
        <View style={{ gap: 6 }}>
          <Text style={s.muted}>
            Your price ({naira(fare.paidFare)} to {naira(offer.amount - 1)})
          </Text>
          <View style={s.row}>
            <TextInput
              value={amount}
              onChangeText={(t) => setAmount(t.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              style={s.input}
              accessibilityLabel="Your counteroffer in naira"
            />
            <TouchableOpacity
              style={[s.btnPrimary, (blocked || !amount) && { opacity: 0.5 }]}
              disabled={blocked || !amount}
              onPress={() =>
                act(`counter-${offer.id}`, () => fareApi.counter(orderId, offer.id, Number(amount)), `Sent to ${r.name}.`).then(() =>
                  setCountering(false),
                )
              }
            >
              <Text style={s.btnPrimaryText}>Send</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setCountering(false)} style={{ justifyContent: 'center', paddingHorizontal: 8 }}>
              <Text style={s.link}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 16, gap: 10, marginBottom: 14 },
  title: { color: C.text, fontSize: 15, fontWeight: '800' },
  text: { color: C.text, fontSize: 13, lineHeight: 19 },
  muted: { color: C.muted, fontSize: 12, lineHeight: 17 },
  notice: { color: C.accent, fontSize: 13, backgroundColor: C.accentLight, borderRadius: 10, padding: 10 },
  error: { color: C.red, fontSize: 13 },
  empty: { backgroundColor: C.soft, borderRadius: 12, padding: 14, alignItems: 'center' },
  offer: { borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 12, gap: 10 },
  riderName: { color: C.text, fontSize: 14, fontWeight: '700' },
  amount: { color: C.text, fontSize: 17, fontWeight: '800' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  divider: { height: 1, backgroundColor: C.border, marginVertical: 2 },
  link: { color: C.muted, fontSize: 13, fontWeight: '600', textDecorationLine: 'underline' },
  input: {
    borderWidth: 1.5, borderColor: C.border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8,
    fontSize: 15, color: C.text, minWidth: 110, backgroundColor: '#fff',
  },
  btnPrimary: { backgroundColor: C.accent, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center', minWidth: 90 },
  btnPrimaryText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  btnOutline: { borderWidth: 1.5, borderColor: C.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center', minWidth: 90 },
  btnOutlineText: { color: C.text, fontSize: 13, fontWeight: '700' },
});
