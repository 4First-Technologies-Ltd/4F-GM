'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, CheckCircle2, CreditCard, Loader2, Receipt } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { billingApi, type BillingView, type SubscriptionPlan } from '@/lib/api';
import { formatNaira } from '@/lib/format';
import { Button } from '@/components/motion/button/base';

const STATUS_COPY: Record<string, { text: string; className: string }> = {
  TRIALING: { text: 'Free trial', className: 'bg-blue-100/60 text-blue-800' },
  ACTIVE: { text: 'Active', className: 'bg-green-100/60 text-green-800' },
  PAST_DUE: { text: 'Payment due', className: 'bg-amber-100/70 text-amber-900' },
  CANCELLED: { text: 'Ended', className: 'bg-muted text-muted-foreground' },
  EXPIRED: { text: 'Ended', className: 'bg-muted text-muted-foreground' }
};

const date = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const per = (p: SubscriptionPlan) => (p.interval === 'YEARLY' ? 'year' : 'month');

export default function BillingPage() {
  return (
    <Suspense fallback={null}>
      <BillingContent />
    </Suspense>
  );
}

/**
 * A business's subscription (accessory and service businesses). Paystack returns the browser here
 * with `?reference=SUB-…` after checkout; the page confirms that payment, then clears the URL.
 */
function BillingContent() {
  const { user, refreshUser } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [data, setData] = useState<BillingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const verified = useRef(false);

  useEffect(() => {
    if (user && user.role !== 'VENDOR') router.replace('/dashboard');
  }, [user, router]);

  const load = useCallback(() => {
    billingApi
      .get()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load billing.'));
  }, []);

  useEffect(() => {
    const reference = params.get('reference') ?? params.get('trxref');
    if (reference && !verified.current) {
      verified.current = true;
      setBusy('verify');
      billingApi
        .verify(reference)
        .then(async (r) => {
          setData(r.billing);
          if (r.state === 'paid') {
            setNotice('Payment received. Thank you!');
            await refreshUser?.();
          } else if (r.state === 'pending') {
            setNotice('Your payment is still being confirmed. This page will show it once Paystack confirms.');
          } else {
            setError('That payment did not go through. You have not been charged for it.');
          }
        })
        .catch((e) => setError(e instanceof Error ? e.message : 'Could not confirm the payment.'))
        .finally(() => {
          setBusy(null);
          router.replace('/dashboard/billing');
        });
      return;
    }
    load();
  }, [params, load, router, refreshUser]);

  async function act(key: string, fn: () => Promise<BillingView>, message: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      setData(await fn());
      setNotice(message);
      await refreshUser?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  async function pay(planId?: string) {
    setBusy(`pay:${planId ?? 'current'}`);
    setError(null);
    try {
      const { authorizationUrl } = await billingApi.checkout(planId);
      window.location.assign(authorizationUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the payment.');
      setBusy(null);
    }
  }

  if (!data) {
    return (
      <div className="max-w-3xl space-y-4">
        <h2 className="text-2xl font-bold text-foreground">Billing</h2>
        {error ? <ErrorBox text={error} /> : <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      </div>
    );
  }

  if (data.billingModel === 'COMMISSION') {
    return (
      <div className="max-w-3xl space-y-4">
        <h2 className="text-2xl font-bold text-foreground">Billing</h2>
        <div className="rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground">
          Your business sells gas, so you pay commission on completed orders instead of a subscription. Accessories and
          services you list are covered by the same commission. See what each order paid you under{' '}
          <a href="/dashboard/earnings" className="font-semibold text-primary">
            Earnings
          </a>
          .
        </div>
      </div>
    );
  }

  const sub = data.subscription;
  const status = sub ? STATUS_COPY[sub.status] : null;
  const pendingPay = busy?.startsWith('pay:');

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="mb-1 text-2xl font-bold text-foreground">Billing</h2>
        <p className="text-sm text-muted-foreground">
          Your subscription keeps your listings visible to customers. You keep the full price of everything you sell.
        </p>
      </div>

      {busy === 'verify' && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Confirming your payment…
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-3 rounded-lg border border-green-300/60 bg-green-100/50 p-4 text-sm text-green-800" role="status">
          <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <div>{notice}</div>
        </div>
      )}
      {error && <ErrorBox text={error} />}

      {!data.billingOk && (
        <div className="rounded-lg border border-amber-300/60 bg-amber-100/50 p-4 text-sm text-amber-900">
          Customers cannot see your listings right now.{' '}
          {data.trialAvailable ? `Start your ${data.trialDays}-day free trial or choose a plan below.` : 'Choose a plan below to bring them back.'}
        </div>
      )}

      {sub && (
        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Current plan</p>
              <p className="mt-1 text-lg font-bold text-foreground">{sub.plan.name}</p>
              <p className="text-sm text-muted-foreground">
                {formatNaira(sub.plan.price)} / {per(sub.plan)}
              </p>
            </div>
            {status && <span className={`rounded-full px-3 py-1 text-xs font-semibold ${status.className}`}>{status.text}</span>}
          </div>

          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">
                {sub.status === 'TRIALING' ? 'Trial ends' : sub.cancelAtPeriodEnd || !sub.live ? 'Ends' : 'Renews'}
              </dt>
              <dd className="font-semibold text-foreground">{date(sub.currentPeriodEnd)}</dd>
            </div>
            {sub.status === 'PAST_DUE' && (
              <div>
                <dt className="text-muted-foreground">Listings hidden after</dt>
                <dd className="font-semibold text-amber-800">{date(sub.accessUntil)}</dd>
              </div>
            )}
            <div>
              <dt className="text-muted-foreground">Card</dt>
              <dd className="flex items-center gap-2 font-semibold text-foreground">
                <CreditCard className="h-4 w-4 text-muted-foreground" />
                {sub.hasCard ? `${sub.cardBrand ?? 'Card'} •••• ${sub.cardLast4}${sub.cardExpiry ? ` · ${sub.cardExpiry}` : ''}` : 'None saved'}
              </dd>
            </div>
            {sub.pendingPlan && (
              <div>
                <dt className="text-muted-foreground">From next renewal</dt>
                <dd className="font-semibold text-foreground">{sub.pendingPlan.name}</dd>
              </div>
            )}
          </dl>

          <div className="mt-5 flex flex-wrap gap-2">
            {(sub.status === 'PAST_DUE' || !sub.live || (sub.status === 'TRIALING' && !sub.hasCard)) && (
              <Button type="button" variant="primary" size="sm" onClick={() => pay()} disabled={!!busy}>
                {pendingPay ? 'Opening Paystack…' : sub.status === 'TRIALING' ? 'Add card and subscribe' : `Pay ${formatNaira((sub.pendingPlan ?? sub.plan).price)} now`}
              </Button>
            )}
            {sub.live && sub.status !== 'PAST_DUE' && !sub.cancelAtPeriodEnd && sub.hasCard && (
              <Button type="button" variant="secondary" size="sm" onClick={() => pay()} disabled={!!busy}>
                Use a different card
              </Button>
            )}
            {sub.live && !sub.cancelAtPeriodEnd && (
              <Button type="button" variant="secondary" size="sm" onClick={() => act('cancel', billingApi.cancel, 'Renewal turned off. Your listings stay visible until the period ends.')} disabled={!!busy}>
                Turn off renewal
              </Button>
            )}
            {sub.live && sub.cancelAtPeriodEnd && (
              <Button type="button" variant="primary" size="sm" onClick={() => act('resume', billingApi.resume, 'Renewal turned back on.')} disabled={!!busy}>
                Turn renewal back on
              </Button>
            )}
            {sub.hasCard && (
              <Button type="button" variant="ghost" size="sm" onClick={() => act('card', billingApi.removeCard, 'Card removed. You will need to pay by hand at renewal.')} disabled={!!busy}>
                Remove card
              </Button>
            )}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-3 text-base font-bold text-foreground">{sub?.live ? 'Change plan' : 'Choose a plan'}</h3>
        {sub?.live && <p className="-mt-2 mb-3 text-xs text-muted-foreground">A new plan starts at your next renewal.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {data.plans.map((p) => {
            const current = sub?.plan.id === p.id;
            const queued = sub?.pendingPlan?.id === p.id;
            return (
              <div key={p.id} className={`flex flex-col rounded-2xl border p-4 ${current ? 'border-primary bg-primary/[0.04]' : 'border-border bg-card'}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-bold text-foreground">{p.name}</p>
                  {p.featured && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">Featured</span>}
                </div>
                <p className="mt-1 font-mono text-xl font-semibold text-primary">
                  {formatNaira(p.price)}
                  <span className="font-sans text-sm font-normal text-muted-foreground"> / {per(p)}</span>
                </p>
                {p.description && <p className="mt-1 text-xs text-muted-foreground">{p.description}</p>}
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  <li>{p.maxListings == null ? 'Unlimited listings' : `Up to ${p.maxListings} listings`}</li>
                  <li>
                    Up to {p.maxBranches} branch{p.maxBranches === 1 ? '' : 'es'}
                  </li>
                  {p.featured && <li>Featured placement in the marketplace</li>}
                </ul>
                <div className="mt-auto flex flex-wrap gap-2 pt-3">
                  {current ? (
                    <span className="text-xs font-semibold text-primary">Your plan</span>
                  ) : sub?.live ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => act(`plan:${p.id}`, () => billingApi.changePlan(p.id), queued ? 'Plan change kept.' : `${p.name} starts at your next renewal.`)}
                      disabled={!!busy || queued}
                    >
                      {queued ? 'Starts at renewal' : 'Switch at renewal'}
                    </Button>
                  ) : (
                    <>
                      <Button type="button" variant="primary" size="sm" onClick={() => pay(p.id)} disabled={!!busy}>
                        {busy === `pay:${p.id}` ? 'Opening Paystack…' : 'Pay and start'}
                      </Button>
                      {data.trialAvailable && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => act(`trial:${p.id}`, () => billingApi.startTrial(p.id), `Your ${data.trialDays}-day free trial has started.`)}
                          disabled={!!busy}
                        >
                          Free {data.trialDays}-day trial
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Payments are made by card through Paystack and renew automatically. If a renewal fails, your listings stay visible for{' '}
          {data.graceDays} days while you update your card.
        </p>
      </section>

      <section>
        <h3 className="mb-3 flex items-center gap-2 text-base font-bold text-foreground">
          <Receipt className="h-4 w-4" /> Payments
        </h3>
        {data.invoices.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payments yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {data.invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <div>
                  <p className="font-semibold text-foreground">
                    {i.plan.name} · {formatNaira(i.amount)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {i.status === 'PAID'
                      ? `Paid ${date(i.paidAt)} · covers ${date(i.periodStart)} – ${date(i.periodEnd)}`
                      : `Failed ${date(i.createdAt)}${i.failureReason ? ` · ${i.failureReason}` : ''}`}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${i.status === 'PAID' ? 'bg-green-100/60 text-green-800' : 'bg-red-100/60 text-red-800'}`}
                >
                  {i.status === 'PAID' ? 'Paid' : 'Failed'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive" role="alert">
      <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />
      <div>{text}</div>
    </div>
  );
}
