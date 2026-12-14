import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { riderApi, type RiderJob } from '@/lib/api';
import { fmtNaira } from '@/lib/riderOrders';

const C = {
  text: '#1A2E1A',
  muted: '#7A9A7A',
  border: '#E0EEE0',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  soft: '#F4FAF4',
  amber: '#B45309',
  amberLight: '#FEF3E2',
};

/** Same rounding as the server's riderPayFor (lib/dispatch.ts). */
export const riderShare = (fare: number, percent: number) => Math.round(((fare * percent) / 100) * 100) / 100;

/** Seconds until `iso`, ticking once a second; null when there is no deadline. */
export function useSecondsLeft(iso: string | null | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!iso) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [iso]);
  if (!iso) return null;
  return Math.max(0, Math.round((new Date(iso).getTime() - now) / 1000));
}

export const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

/**
 * Open bidding on one pool job: accept the customer's fare, ask for more, or
 * answer the customer's counter. Mirrors the website's components/rider/JobFareActions.tsx.
 */
export function RiderFareActions({
  job,
  disabled,
  onChanged,
  onTaken,
  onError,
}: {
  job: RiderJob;
  disabled: boolean;
  onChanged: () => void | Promise<void>;
  onTaken: () => void | Promise<void>;
  onError: (message: string) => void;
}) {
  const fare = job.fare ?? 0;
  const pct = job.riderSharePercent ?? 0;
  const max = job.maxFare ?? fare;
  const mine = job.myOffer ?? null;
  const offerLeft = useSecondsLeft(mine?.expiresAt);
  const windowLeft = useSecondsLeft(job.negotiationEndsAt);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState('');

  const canCounter = (job.countersLeft ?? 0) > 0 && max > fare;
  const suggested = Math.min(max, fare + Math.max(100, Math.round((fare * 0.1) / 50) * 50));
  const block = disabled || busy !== null;

  async function run(key: string, fn: () => Promise<{ locked?: unknown | null } | void>) {
    setBusy(key);
    onError('');
    try {
      const out = await fn();
      if (out && out.locked) await onTaken();
      else await onChanged();
      setAsking(false);
      setAmount('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
      await onChanged();
    } finally {
      setBusy(null);
    }
  }

  function sendCounter() {
    const value = Math.round(Number(amount));
    if (!Number.isFinite(value) || value <= fare) return onError(`Ask for more than ${fmtNaira(fare)}, or accept the fare.`);
    if (value > max) return onError(`The most this trip can cost is ${fmtNaira(max)}.`);
    run('counter', () => riderApi.makeOffer(job.id, value));
  }

  // A render helper, not a component: a component declared here would remount every second with the countdown.
  const btn = ({ k, label, onPress, outline }: { k: string; label: string; onPress: () => void; outline?: boolean }) => (
    <TouchableOpacity
      key={k}
      style={[outline ? s.btnOutline : s.btnPrimary, block && { opacity: 0.5 }]}
      disabled={block}
      onPress={onPress}
      activeOpacity={0.85}
    >
      {busy === k ? (
        <ActivityIndicator color={outline ? C.accent : '#fff'} size="small" />
      ) : (
        <Text style={outline ? s.btnOutlineText : s.btnPrimaryText}>{label}</Text>
      )}
    </TouchableOpacity>
  );

  // The customer answered with their own figure.
  if (mine?.fromCustomer) {
    return (
      <View style={[s.box, { borderColor: C.accent, backgroundColor: C.accentLight }]}>
        <Text style={s.text}>
          The customer offers <Text style={s.strong}>{fmtNaira(mine.amount)}</Text>
          <Text style={s.muted}> · you earn {fmtNaira(riderShare(mine.amount, pct))}</Text>
        </Text>
        {offerLeft != null && <Text style={s.muted}>Answer within {clock(offerLeft)}</Text>}
        <View style={s.row}>
          {btn({ k: 'accept', label: `Accept ${fmtNaira(mine.amount)}`, onPress: () => run('accept', () => riderApi.respondToOffer(mine.id, 'accept')) })}
          {btn({ k: 'decline', label: 'Decline', outline: true, onPress: () => run('decline', () => riderApi.respondToOffer(mine.id, 'decline')) })}
        </View>
      </View>
    );
  }

  // The rider's own offer is with the customer.
  if (mine) {
    return (
      <View style={s.box}>
        <Text style={s.text}>
          {mine.kind === 'ACCEPT_CUSTOMER_FARE' ? 'You accepted ' : 'You asked for '}
          <Text style={s.strong}>{fmtNaira(mine.amount)}</Text>. Waiting for the customer to choose
          {offerLeft != null ? <Text style={s.muted}> ({clock(offerLeft)} left)</Text> : null}.
        </Text>
        <View style={s.row}>
          {btn({ k: 'withdraw', label: 'Withdraw offer', outline: true, onPress: () => run('withdraw', () => riderApi.withdrawOffer(mine.id)) })}
        </View>
      </View>
    );
  }

  const takesIt = job.takeMode === 'AUTO_LOCK';
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.muted}>
        {takesIt ? 'First rider to accept the fare gets the job.' : 'The customer chooses their rider.'}
        {windowLeft != null && windowLeft > 0 ? ` Offers close in ${clock(windowLeft)}.` : ''}
      </Text>
      <View style={s.row}>
        {btn({ k: 'fare', label: takesIt ? `Take job for ${fmtNaira(fare)}` : `Accept ${fmtNaira(fare)}`, onPress: () => run('fare', () => riderApi.makeOffer(job.id)) })}
        {canCounter && !asking &&
          btn({ k: 'ask', label: 'Ask for more', outline: true, onPress: () => { setAsking(true); setAmount(String(suggested)); } })}
      </View>
      {asking && (
        <View style={s.box}>
          <Text style={s.muted}>
            Your fare (up to {fmtNaira(max)}) · {job.countersLeft} {job.countersLeft === 1 ? 'offer' : 'offers'} left
          </Text>
          <TextInput
            value={amount}
            onChangeText={(t) => setAmount(t.replace(/[^0-9]/g, ''))}
            keyboardType="number-pad"
            style={s.input}
            accessibilityLabel="Your fare in naira"
          />
          {Number(amount) > 0 && pct > 0 && (
            <Text style={s.muted}>You would earn {fmtNaira(riderShare(Number(amount), pct))}.</Text>
          )}
          <View style={s.row}>
            {btn({ k: 'counter', label: 'Send offer', onPress: sendCounter })}
            <TouchableOpacity onPress={() => setAsking(false)} disabled={busy !== null} style={{ justifyContent: 'center', paddingHorizontal: 8 }}>
              <Text style={s.link}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderWidth: 1, borderColor: C.border, backgroundColor: C.soft, borderRadius: 12, padding: 12, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  text: { color: C.text, fontSize: 13, lineHeight: 19 },
  strong: { fontWeight: '800', color: C.text },
  muted: { color: C.muted, fontSize: 12, lineHeight: 17 },
  link: { color: C.muted, fontSize: 13, fontWeight: '600', textDecorationLine: 'underline' },
  input: {
    borderWidth: 1.5, borderColor: C.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8,
    fontSize: 16, color: C.text, backgroundColor: '#fff', maxWidth: 160,
  },
  btnPrimary: { backgroundColor: C.accent, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, minWidth: 96, alignItems: 'center' },
  btnPrimaryText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  btnOutline: { borderWidth: 1.5, borderColor: C.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, minWidth: 96, alignItems: 'center', backgroundColor: '#fff' },
  btnOutlineText: { color: C.text, fontSize: 13, fontWeight: '700' },
});

/** Shown on the rider's current job while the customer pays the rest of the agreed fare. */
export function TopUpWaitBanner({ agreedFare, dueAt }: { agreedFare?: number | null; dueAt?: string | null }) {
  const left = useSecondsLeft(dueAt);
  return (
    <View style={{ backgroundColor: C.amberLight, borderRadius: 12, padding: 12 }}>
      <Text style={{ color: C.amber, fontSize: 13, lineHeight: 19 }}>
        The job is yours{agreedFare != null ? ` at ${fmtNaira(agreedFare)}` : ''}. The customer is paying the difference
        {left != null && left > 0 ? ` (${clock(left)} left)` : ''}. Do not collect yet: if they do not pay in time, the job goes back to the pool.
      </Text>
    </View>
  );
}
