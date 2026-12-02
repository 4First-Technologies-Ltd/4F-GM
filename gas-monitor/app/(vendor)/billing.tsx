import React, { useCallback, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, RefreshControl, Platform,
  ActivityIndicator, Modal, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect } from 'expo-router';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { authApi, billingApi, type BillingView, type SubscriptionPlan } from '@/lib/api';
import { useDrawer } from './_layout';

const C = {
  bg: '#EDF7ED',
  card: '#FFFFFF',
  border: '#E0EEE0',
  text: '#1A2E1A',
  muted: '#7A9A7A',
  accent: '#2D7450',
  accentLight: '#E8F5E8',
  red: '#D32F2F',
  amber: '#8A5300',
  amberBg: '#FFF4E0',
  blue: '#1565C0',
  blueBg: '#E3F0FF',
};

const cardShadow = Platform.select({
  ios: { shadowColor: '#1A2E1A', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8 },
  android: { elevation: 2 },
  default: {},
});

/** Paystack is sent here when the payment is done; the WebView never loads it (see order/payment.tsx). */
const CALLBACK_URL_PREFIX = 'https://4fgmonitor.app.local/payment-callback';

const naira = (n: number) => '₦' + Math.round(n).toLocaleString();
const date = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const per = (p: SubscriptionPlan) => (p.interval === 'YEARLY' ? 'year' : 'month');

const STATUS: Record<string, { text: string; color: string; bg: string }> = {
  TRIALING: { text: 'Free trial', color: C.blue, bg: C.blueBg },
  ACTIVE: { text: 'Active', color: C.accent, bg: C.accentLight },
  PAST_DUE: { text: 'Payment due', color: C.amber, bg: C.amberBg },
  CANCELLED: { text: 'Ended', color: C.muted, bg: '#F0F4F0' },
  EXPIRED: { text: 'Ended', color: C.muted, bg: '#F0F4F0' },
};

/**
 * A subscription business's plan, card and payments. Mirrors the website's /dashboard/billing.
 * Paying opens Paystack in a WebView and confirms the payment when Paystack hands back.
 */
export default function BillingScreen() {
  const { openDrawer } = useDrawer();
  const [data, setData] = useState<BillingView | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<{ url: string; reference: string } | null>(null);
  const handled = useRef(false);

  const load = useCallback(async () => {
    try {
      setData(await billingApi.get());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load billing.');
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function act(key: string, fn: () => Promise<BillingView>, message: string) {
    setBusy(key);
    setError('');
    try {
      setData(await fn());
      await authApi.refreshUser().catch(() => {});
      Alert.alert('Done', message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  async function pay(planId?: string) {
    setBusy(`pay:${planId ?? 'current'}`);
    setError('');
    try {
      const r = await billingApi.checkout(planId);
      handled.current = false;
      setCheckout({ url: r.authorizationUrl, reference: r.reference });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the payment.');
    } finally {
      setBusy(null);
    }
  }

  async function onPaid() {
    if (handled.current || !checkout) return;
    handled.current = true;
    const reference = checkout.reference;
    setCheckout(null);
    setBusy('verify');
    try {
      const r = await billingApi.verify(reference);
      setData(r.billing);
      await authApi.refreshUser().catch(() => {});
      if (r.state === 'paid') Alert.alert('Payment received', 'Thank you! Your listings stay visible.');
      else if (r.state === 'pending') Alert.alert('Still confirming', 'Paystack has not confirmed the payment yet. Pull down to refresh in a minute.');
      else setError('That payment did not go through. You have not been charged for it.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm the payment.');
    } finally {
      setBusy(null);
    }
  }

  function onNav(state: WebViewNavigation) {
    if (state.url.startsWith(CALLBACK_URL_PREFIX)) void onPaid();
  }

  const sub = data?.subscription ?? null;
  const status = sub ? STATUS[sub.status] : null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.menuBtn} onPress={openDrawer} activeOpacity={0.7} accessibilityLabel="Open menu">
          <IconSymbol name="line.3.horizontal" size={22} color={C.accent} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>Billing</Text>
          <Text style={s.headerSub}>Keeps your listings visible. No commission.</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={s.body}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.accent} />}
      >
        {busy === 'verify' && (
          <View style={s.infoRow}>
            <ActivityIndicator color={C.accent} />
            <Text style={s.infoText}>Confirming your payment…</Text>
          </View>
        )}
        {!!error && <View style={s.errBox}><Text style={s.errText}>{error}</Text></View>}
        {!data && !error && <ActivityIndicator color={C.accent} style={{ marginTop: 40 }} />}

        {data?.billingModel === 'COMMISSION' && (
          <View style={[s.card, cardShadow]}>
            <Text style={s.body14}>
              Your business sells gas, so you pay commission on completed orders instead of a subscription. Accessories and
              services you list are covered by the same commission.
            </Text>
          </View>
        )}

        {data?.billingModel === 'SUBSCRIPTION' && (
          <>
            {!data.billingOk && (
              <View style={s.warnBox}>
                <Text style={s.warnText}>
                  Customers cannot see your listings right now.{' '}
                  {data.trialAvailable ? `Start your ${data.trialDays}-day free trial or choose a plan below.` : 'Choose a plan below to bring them back.'}
                </Text>
              </View>
            )}

            {sub && (
              <View style={[s.card, cardShadow]}>
                <View style={s.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.kicker}>Current plan</Text>
                    <Text style={s.planName}>{sub.plan.name}</Text>
                    <Text style={s.muted13}>{naira(sub.plan.price)} / {per(sub.plan)}</Text>
                  </View>
                  {status && (
                    <View style={[s.pill, { backgroundColor: status.bg }]}>
                      <Text style={[s.pillText, { color: status.color }]}>{status.text}</Text>
                    </View>
                  )}
                </View>

                <View style={s.facts}>
                  <Fact label={sub.status === 'TRIALING' ? 'Trial ends' : sub.cancelAtPeriodEnd || !sub.live ? 'Ends' : 'Renews'} value={date(sub.currentPeriodEnd)} />
                  {sub.status === 'PAST_DUE' && <Fact label="Listings hidden after" value={date(sub.accessUntil)} warn />}
                  <Fact label="Card" value={sub.hasCard ? `${sub.cardBrand ?? 'Card'} •••• ${sub.cardLast4}` : 'None saved'} />
                  {sub.pendingPlan && <Fact label="From next renewal" value={sub.pendingPlan.name} />}
                </View>

                <View style={{ gap: 8, marginTop: 4 }}>
                  {(sub.status === 'PAST_DUE' || !sub.live || (sub.status === 'TRIALING' && !sub.hasCard)) && (
                    <Btn
                      primary
                      label={sub.status === 'TRIALING' ? 'Add card and subscribe' : `Pay ${naira((sub.pendingPlan ?? sub.plan).price)} now`}
                      loading={busy?.startsWith('pay:')}
                      disabled={!!busy}
                      onPress={() => pay()}
                    />
                  )}
                  {sub.live && sub.status !== 'PAST_DUE' && !sub.cancelAtPeriodEnd && sub.hasCard && (
                    <Btn label="Use a different card" disabled={!!busy} onPress={() => pay()} />
                  )}
                  {sub.live && !sub.cancelAtPeriodEnd && (
                    <Btn
                      label="Turn off renewal"
                      disabled={!!busy}
                      onPress={() =>
                        Alert.alert('Turn off renewal?', 'Your listings stay visible until the period ends, then they are hidden.', [
                          { text: 'Keep it', style: 'cancel' },
                          { text: 'Turn off', style: 'destructive', onPress: () => act('cancel', billingApi.cancel, 'Renewal turned off.') },
                        ])
                      }
                    />
                  )}
                  {sub.live && sub.cancelAtPeriodEnd && (
                    <Btn primary label="Turn renewal back on" disabled={!!busy} onPress={() => act('resume', billingApi.resume, 'Renewal turned back on.')} />
                  )}
                  {sub.hasCard && (
                    <Btn label="Remove card" subtle disabled={!!busy} onPress={() => act('card', billingApi.removeCard, 'Card removed. You will need to pay by hand at renewal.')} />
                  )}
                </View>
              </View>
            )}

            <Text style={s.section}>{sub?.live ? 'Change plan' : 'Choose a plan'}</Text>
            {sub?.live && <Text style={s.sectionHint}>A new plan starts at your next renewal.</Text>}
            {data.plans.map((p) => {
              const current = sub?.plan.id === p.id;
              const queued = sub?.pendingPlan?.id === p.id;
              return (
                <View key={p.id} style={[s.card, cardShadow, current && { borderColor: C.accent, borderWidth: 1.5 }]}>
                  <View style={s.rowBetween}>
                    <Text style={s.planName}>{p.name}</Text>
                    {p.featured && <View style={[s.pill, { backgroundColor: C.accentLight }]}><Text style={[s.pillText, { color: C.accent }]}>Featured</Text></View>}
                  </View>
                  <Text style={s.price}>{naira(p.price)}<Text style={s.muted13}> / {per(p)}</Text></Text>
                  {!!p.description && <Text style={s.muted13}>{p.description}</Text>}
                  <Text style={s.muted13}>
                    {p.maxListings == null ? 'Unlimited listings' : `Up to ${p.maxListings} listings`} · up to {p.maxBranches} branch{p.maxBranches === 1 ? '' : 'es'}
                    {p.featured ? ' · featured placement' : ''}
                  </Text>
                  <View style={{ gap: 8, marginTop: 6 }}>
                    {current ? (
                      <Text style={s.yourPlan}>Your plan</Text>
                    ) : sub?.live ? (
                      <Btn
                        label={queued ? 'Starts at renewal' : 'Switch at renewal'}
                        disabled={!!busy || queued}
                        onPress={() => act(`plan:${p.id}`, () => billingApi.changePlan(p.id), `${p.name} starts at your next renewal.`)}
                      />
                    ) : (
                      <>
                        <Btn primary label="Pay and start" loading={busy === `pay:${p.id}`} disabled={!!busy} onPress={() => pay(p.id)} />
                        {data.trialAvailable && (
                          <Btn
                            label={`Free ${data.trialDays}-day trial`}
                            disabled={!!busy}
                            onPress={() => act(`trial:${p.id}`, () => billingApi.startTrial(p.id), `Your ${data.trialDays}-day free trial has started.`)}
                          />
                        )}
                      </>
                    )}
                  </View>
                </View>
              );
            })}
            <Text style={s.sectionHint}>
              Card payments through Paystack, renewing automatically. If a renewal fails, your listings stay visible for {data.graceDays} days while you sort it out.
            </Text>

            <Text style={s.section}>Payments</Text>
            {data.invoices.length === 0 ? (
              <Text style={s.muted13}>No payments yet.</Text>
            ) : (
              <View style={[s.card, cardShadow, { paddingVertical: 4 }]}>
                {data.invoices.map((i, idx) => (
                  <View key={i.id} style={[s.invoice, idx > 0 && { borderTopWidth: 1, borderTopColor: C.border }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.invoiceTitle}>{i.plan.name} · {naira(i.amount)}</Text>
                      <Text style={s.muted12}>
                        {i.status === 'PAID' ? `Paid ${date(i.paidAt)} · until ${date(i.periodEnd)}` : `Failed ${date(i.createdAt)}${i.failureReason ? ` · ${i.failureReason}` : ''}`}
                      </Text>
                    </View>
                    <Text style={[s.invoiceStatus, { color: i.status === 'PAID' ? C.accent : C.red }]}>{i.status === 'PAID' ? 'Paid' : 'Failed'}</Text>
                  </View>
                ))}
              </View>
            )}
          </>
        )}
        <View style={{ height: 32 }} />
      </ScrollView>

      <Modal visible={!!checkout} animationType="slide" onRequestClose={() => setCheckout(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: C.card }}>
          <View style={s.modalHeader}>
            <TouchableOpacity onPress={() => setCheckout(null)} accessibilityLabel="Close payment" hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <IconSymbol name="xmark.circle.fill" size={26} color={C.muted} />
            </TouchableOpacity>
            <Text style={s.modalTitle}>Pay with Paystack</Text>
            <View style={{ width: 26 }} />
          </View>
          {checkout && (
            <WebView
              source={{ uri: checkout.url }}
              onNavigationStateChange={onNav}
              onShouldStartLoadWithRequest={(req) => {
                if (req.url.startsWith(CALLBACK_URL_PREFIX)) {
                  void onPaid();
                  return false;
                }
                return true;
              }}
              startInLoadingState
              renderLoading={() => <ActivityIndicator color={C.accent} style={{ marginTop: 40 }} />}
            />
          )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

function Fact({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <View style={{ width: '50%', paddingVertical: 6 }}>
      <Text style={s.muted12}>{label}</Text>
      <Text style={[s.factValue, warn && { color: C.amber }]}>{value}</Text>
    </View>
  );
}

function Btn({ label, onPress, primary, subtle, disabled, loading }: {
  label: string; onPress: () => void; primary?: boolean; subtle?: boolean; disabled?: boolean; loading?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.85}
      accessibilityRole="button"
      style={[s.btn, primary ? s.btnPrimary : subtle ? s.btnSubtle : s.btnSecondary, disabled && { opacity: 0.6 }]}
    >
      {loading ? <ActivityIndicator color={primary ? '#fff' : C.accent} /> : (
        <Text style={[s.btnText, { color: primary ? '#fff' : subtle ? C.muted : C.accent }]}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12 },
  menuBtn: { width: 44, height: 44, borderRadius: 13, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: C.text, fontSize: 20, fontWeight: '800', letterSpacing: -0.4 },
  headerSub: { color: C.muted, fontSize: 12, marginTop: 1 },
  body: { paddingHorizontal: 20, gap: 12 },

  card: { backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 16, gap: 6 },
  rowBetween: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  kicker: { color: C.muted, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  planName: { color: C.text, fontSize: 17, fontWeight: '800' },
  price: { color: C.accent, fontSize: 22, fontWeight: '800' },
  muted13: { color: C.muted, fontSize: 13, lineHeight: 18 },
  muted12: { color: C.muted, fontSize: 12 },
  body14: { color: C.text, fontSize: 14, lineHeight: 20 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  pillText: { fontSize: 12, fontWeight: '700' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 },
  factValue: { color: C.text, fontSize: 14, fontWeight: '700', marginTop: 1 },
  yourPlan: { color: C.accent, fontSize: 13, fontWeight: '700' },

  section: { color: C.text, fontSize: 16, fontWeight: '800', marginTop: 8 },
  sectionHint: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: -6 },

  btn: { minHeight: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  btnPrimary: { backgroundColor: C.accent },
  btnSecondary: { backgroundColor: C.accentLight },
  btnSubtle: { backgroundColor: 'transparent' },
  btnText: { fontSize: 14, fontWeight: '700' },

  invoice: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  invoiceTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  invoiceStatus: { fontSize: 13, fontWeight: '700' },

  warnBox: { backgroundColor: C.amberBg, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#F3D9A6' },
  warnText: { color: C.amber, fontSize: 13, lineHeight: 19 },
  errBox: { backgroundColor: '#FDECEC', borderRadius: 12, padding: 12 },
  errText: { color: C.red, fontSize: 13 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  infoText: { color: C.muted, fontSize: 13 },

  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  modalTitle: { color: C.text, fontSize: 16, fontWeight: '800' },
});
