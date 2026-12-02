import axios from 'axios';
import { randomUUID } from 'crypto';
// Type-only: loading @prisma/client at runtime reads .env, which this module must not do on import.
import type { Prisma, SubscriptionInterval, SubscriptionStatus } from '@prisma/client';
import { prisma } from './prisma';
import { PAYSTACK_BASE, paystackHeaders, toKobo } from './paystack';
import { getOrCreateSettings } from './settings';
import { decryptSecret, encryptSecret } from './totp';
import { sendBillingEmail } from './email';
import { sendExpoPush } from './expoPush';
import { PLANS } from './plans';

/**
 * Subscription billing for accessory and service businesses (lib/billing.ts decides who).
 *
 * Paystack is the only gateway here that can charge a saved card, so it is the only one used.
 * We do not use Paystack Plans: the first payment is an ordinary hosted checkout, which saves a
 * reusable card authorization, and each renewal is a `charge_authorization` we make ourselves
 * (runSubscriptionBilling, every 15 minutes). Every charge is a SubscriptionInvoice whose
 * reference (SUB-<uuid>) is the idempotency key, and a payment is only ever applied once,
 * by a compare-and-set on the invoice (PENDING → PAID), whichever of the client verify, the
 * webhook or the reconcile pass gets there first.
 *
 * `accessUntil` is the visibility rule (lib/billing.ts liveVendorWhere) and is recomputed on
 * every change:  trial / paid period → its end;  PAST_DUE → period end + grace days;
 * CANCELLED (by an admin) / EXPIRED → no later than now.
 */

const DAY = 86_400_000;
const REMIND_BEFORE_MS = 3 * DAY;
/** A failed renewal is retried at most once a day during the grace period. */
const RETRY_EVERY_MS = 20 * 60 * 60_000;

export class SubscriptionError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'SUBSCRIPTION_ERROR') {
    super(message);
  }
}

export function addInterval(from: Date, interval: SubscriptionInterval): Date {
  const d = new Date(from);
  if (interval === 'YEARLY') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}

/** Pure rule (tested): how long a subscription in this state keeps its listings visible. */
export function accessUntilFor(
  s: { status: SubscriptionStatus; currentPeriodEnd: Date },
  graceDays: number,
  now: Date
): Date {
  switch (s.status) {
    case 'TRIALING':
    case 'ACTIVE':
      return s.currentPeriodEnd;
    case 'PAST_DUE':
      return new Date(s.currentPeriodEnd.getTime() + Math.max(0, graceDays) * DAY);
    default:
      return new Date(Math.min(now.getTime(), s.currentPeriodEnd.getTime()));
  }
}

async function graceDays(): Promise<number> {
  return (await getOrCreateSettings()).subscriptionGraceDays;
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;
const dateLabel = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

/** In-app (kind BILLING), push and email to the business owner. Never throws. */
async function tellOwner(vendorId: string, title: string, body: string, email = true): Promise<void> {
  try {
    const vendor = await prisma.vendorProfile.findUnique({
      where: { id: vendorId },
      select: { userId: true, user: { select: { email: true, pushEnabled: true, emailNotifEnabled: true } } }
    });
    if (!vendor) return;
    await prisma.notification.create({ data: { userId: vendor.userId, title, body, kind: 'BILLING', refId: vendorId } });
    if (vendor.user.pushEnabled) {
      const tokens = await prisma.pushToken.findMany({ where: { userId: vendor.userId }, select: { token: true } });
      if (tokens.length) await sendExpoPush(tokens, title, body, { kind: 'BILLING' }, 'default');
    }
    // Billing notices are account messages, so they go even with marketing email off.
    if (email && vendor.user.email) await sendBillingEmail({ to: vendor.user.email, subject: title, heading: title, body });
  } catch (err) {
    console.warn('[subscriptions] owner notice failed', { vendorId, err: (err as Error).message });
  }
}

// ── Reading ────────────────────────────────────────────────────────────────────

export const planSelect = {
  id: true,
  name: true,
  description: true,
  price: true,
  interval: true,
  maxListings: true,
  maxBranches: true,
  featured: true,
  isActive: true,
  sortOrder: true
} satisfies Prisma.SubscriptionPlanSelect;

export async function listPlans(includeArchived = false) {
  return prisma.subscriptionPlan.findMany({
    where: includeArchived ? {} : { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
    select: planSelect
  });
}

/** What a business sees on its Billing page. */
export async function subscriptionView(vendorId: string, now = new Date()) {
  const [vendor, plans, settings] = await Promise.all([
    prisma.vendorProfile.findUnique({
      where: { id: vendorId },
      select: {
        status: true,
        billingModel: true,
        businessTypes: true,
        subscription: {
          select: {
            status: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            accessUntil: true,
            trialUsed: true,
            cancelAtPeriodEnd: true,
            pastDueSince: true,
            cardLast4: true,
            cardBrand: true,
            cardExpiry: true,
            plan: { select: planSelect },
            pendingPlan: { select: planSelect }
          }
        },
        subscriptionInvoices: {
          where: { status: { in: ['PAID', 'FAILED'] } },
          orderBy: { createdAt: 'desc' },
          take: 24,
          select: { id: true, amount: true, reference: true, kind: true, status: true, periodStart: true, periodEnd: true, paidAt: true, failureReason: true, createdAt: true, plan: { select: { name: true } } }
        }
      }
    }),
    listPlans(),
    getOrCreateSettings()
  ]);
  if (!vendor) throw new SubscriptionError('Business profile not found', 404, 'NOT_FOUND');
  const sub = vendor.subscription;
  return {
    billingModel: vendor.billingModel,
    businessTypes: vendor.businessTypes,
    /** True when customers can see this business's listings because of billing (approval aside). */
    billingOk: vendor.billingModel === 'COMMISSION' || (!!sub && sub.accessUntil.getTime() > now.getTime()),
    trialDays: settings.subscriptionTrialDays,
    graceDays: settings.subscriptionGraceDays,
    trialAvailable: vendor.billingModel === 'SUBSCRIPTION' && settings.subscriptionTrialDays > 0 && !sub?.trialUsed,
    plans,
    subscription: sub
      ? {
          ...sub,
          hasCard: !!sub.cardLast4,
          live: sub.accessUntil.getTime() > now.getTime()
        }
      : null,
    invoices: vendor.subscriptionInvoices
  };
}

/** Branch and listing caps for a business: its subscription plan's, else its commission plan's. */
export async function planLimitsFor(vendorId: string): Promise<{ maxBranches: number; maxListings: number | null }> {
  const v = await prisma.vendorProfile.findUnique({
    where: { id: vendorId },
    select: { plan: true, billingModel: true, subscription: { select: { plan: { select: { maxBranches: true, maxListings: true } } } } }
  });
  if (!v) return { maxBranches: 1, maxListings: null };
  if (v.billingModel === 'SUBSCRIPTION') {
    const p = v.subscription?.plan;
    return { maxBranches: p?.maxBranches ?? 1, maxListings: p?.maxListings ?? null };
  }
  return { maxBranches: PLANS[v.plan].maxBranches, maxListings: null };
}

async function subscriptionVendor(vendorId: string) {
  const vendor = await prisma.vendorProfile.findUnique({
    where: { id: vendorId },
    select: { id: true, billingModel: true, businessName: true, user: { select: { email: true } }, subscription: true }
  });
  if (!vendor) throw new SubscriptionError('Business profile not found', 404, 'NOT_FOUND');
  if (vendor.billingModel !== 'SUBSCRIPTION') {
    throw new SubscriptionError('Your business pays commission on orders, so it has no subscription.', 409, 'NOT_SUBSCRIPTION_BILLED');
  }
  return vendor;
}

async function activePlan(planId: string) {
  const plan = await prisma.subscriptionPlan.findFirst({ where: { id: planId, isActive: true } });
  if (!plan) throw new SubscriptionError('That plan is not available', 404, 'PLAN_NOT_FOUND');
  return plan;
}

// ── Trial ──────────────────────────────────────────────────────────────────────

/** A business's one free trial, on a plan of its choice. No card needed. */
export async function startTrial(vendorId: string, planId: string, now = new Date()) {
  const vendor = await subscriptionVendor(vendorId);
  const plan = await activePlan(planId);
  const { subscriptionTrialDays: days, subscriptionGraceDays } = await getOrCreateSettings();
  if (days <= 0) throw new SubscriptionError('Free trials are not available right now', 409, 'TRIAL_UNAVAILABLE');
  if (vendor.subscription?.trialUsed) throw new SubscriptionError('You have already used your free trial', 409, 'TRIAL_USED');
  if (vendor.subscription && vendor.subscription.accessUntil > now) {
    throw new SubscriptionError('You already have a subscription', 409, 'ALREADY_SUBSCRIBED');
  }
  const end = new Date(now.getTime() + days * DAY);
  const data = {
    planId: plan.id,
    pendingPlanId: null,
    status: 'TRIALING' as const,
    currentPeriodStart: now,
    currentPeriodEnd: end,
    accessUntil: accessUntilFor({ status: 'TRIALING', currentPeriodEnd: end }, subscriptionGraceDays, now),
    trialUsed: true,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    pastDueSince: null,
    renewalAttempts: 0,
    remindedForPeriodEnd: null
  };
  // trialUsed false is part of the match, so two taps cannot start two trials.
  if (vendor.subscription) {
    const { count } = await prisma.vendorSubscription.updateMany({ where: { vendorId, trialUsed: false }, data });
    if (count === 0) throw new SubscriptionError('You have already used your free trial', 409, 'TRIAL_USED');
  } else {
    try {
      await prisma.vendorSubscription.create({ data: { vendorId, ...data } });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        throw new SubscriptionError('You already have a subscription', 409, 'ALREADY_SUBSCRIBED');
      }
      throw err;
    }
  }
  await tellOwner(vendorId, 'Your free trial has started', `Your ${plan.name} trial runs until ${dateLabel(end)}. Your listings are visible to customers once your business is approved. Add a card before the trial ends to keep them visible.`, false);
}

// ── Checkout (first payment, paying a failed renewal, renewing early, coming back) ──────────

/**
 * Starts a hosted Paystack checkout for one period of `planId` (default: the current plan).
 * The paid period starts when the current one ends (or now), so paying early never loses days.
 */
export async function startCheckout(vendorId: string, input: { planId?: string; callbackUrl: string }) {
  const vendor = await subscriptionVendor(vendorId);
  const planId = input.planId ?? vendor.subscription?.pendingPlanId ?? vendor.subscription?.planId;
  if (!planId) throw new SubscriptionError('Choose a plan first', 400, 'PLAN_REQUIRED');
  const plan = await activePlan(planId);
  if (!vendor.user.email) throw new SubscriptionError('Your account has no email address', 409, 'EMAIL_REQUIRED');

  const reference = `SUB-${randomUUID()}`;
  await prisma.subscriptionInvoice.create({
    data: { vendorId, subscriptionId: vendor.subscription?.id ?? null, planId: plan.id, amount: plan.price, reference, kind: 'CHECKOUT' }
  });
  try {
    const { data } = await axios.post(
      `${PAYSTACK_BASE}/transaction/initialize`,
      {
        email: vendor.user.email,
        amount: toKobo(plan.price),
        reference,
        callback_url: input.callbackUrl,
        // A card, so the authorization can be charged again at renewal.
        channels: ['card'],
        metadata: {
          kind: 'subscription',
          vendorId,
          planId: plan.id,
          custom_fields: [
            { display_name: 'Business', variable_name: 'business', value: vendor.businessName },
            { display_name: 'Plan', variable_name: 'plan', value: plan.name }
          ]
        }
      },
      { headers: paystackHeaders() }
    );
    return { reference, authorizationUrl: data.data.authorization_url as string, amount: plan.price, plan: plan.name };
  } catch (err: any) {
    await prisma.subscriptionInvoice.updateMany({ where: { reference, status: 'PENDING' }, data: { status: 'VOID', failureReason: 'Checkout could not start' } });
    throw new SubscriptionError(err?.response?.data?.message ?? 'Could not start the payment. Please try again.', 502, 'GATEWAY_ERROR');
  }
}

interface PaystackTxn {
  status: string;
  amount: number;
  fees?: number;
  gateway_response?: string;
  authorization?: {
    authorization_code?: string;
    reusable?: boolean;
    last4?: string;
    exp_month?: string;
    exp_year?: string;
    card_type?: string;
    brand?: string;
  };
}

async function fetchTransaction(reference: string): Promise<PaystackTxn | null> {
  try {
    const { data } = await axios.get(`${PAYSTACK_BASE}/transaction/verify/${encodeURIComponent(reference)}`, { headers: paystackHeaders() });
    return data.data as PaystackTxn;
  } catch (err: any) {
    if (err?.response?.status === 400 || err?.response?.status === 404) return null;
    throw new SubscriptionError('Could not reach Paystack. Please try again.', 502, 'GATEWAY_UNREACHABLE');
  }
}

/** Charge equals the plan price, or the price plus the fee Paystack reports (customer-borne fee). */
const amountMatches = (txn: PaystackTxn, naira: number) => txn.amount === toKobo(naira) || txn.amount === toKobo(naira) + (Number(txn.fees) || 0);

/**
 * Applies a successful charge once: invoice PENDING → PAID (compare-and-set), then the
 * subscription gets a new period on the invoice's plan, starting when the current access
 * period ends (or now). Saves the card when Paystack says it can be charged again.
 */
async function applyPaid(invoiceId: string, txn: PaystackTxn, now = new Date()): Promise<boolean> {
  const invoice = await prisma.subscriptionInvoice.findUnique({ where: { id: invoiceId }, include: { plan: true } });
  if (!invoice) return false;
  const grace = await graceDays();

  const applied = await prisma.$transaction(async (tx) => {
    const { count } = await tx.subscriptionInvoice.updateMany({ where: { id: invoice.id, status: { in: ['PENDING', 'FAILED'] } }, data: { status: 'PAID', paidAt: now, failureReason: null } });
    if (count === 0) return null;

    const sub = await tx.vendorSubscription.findUnique({ where: { vendorId: invoice.vendorId } });
    // Paying during a trial or a paid period extends from its end; otherwise from now.
    const runningEnd = sub && (sub.status === 'TRIALING' || sub.status === 'ACTIVE') && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
    const start = runningEnd;
    const end = addInterval(start, invoice.plan.interval);
    const auth = txn.authorization;
    const card =
      auth?.reusable && auth.authorization_code
        ? {
            authorizationCode: encryptSecret(auth.authorization_code),
            cardLast4: auth.last4 ?? null,
            cardBrand: (auth.brand ?? auth.card_type ?? '').trim() || null,
            cardExpiry: auth.exp_month && auth.exp_year ? `${auth.exp_month}/${String(auth.exp_year).slice(-2)}` : null
          }
        : {};
    const data = {
      planId: invoice.planId,
      // A queued change of plan is done once the new plan is paid for.
      pendingPlanId: sub?.pendingPlanId === invoice.planId ? null : sub?.pendingPlanId ?? null,
      status: 'ACTIVE' as const,
      currentPeriodStart: start,
      currentPeriodEnd: end,
      accessUntil: accessUntilFor({ status: 'ACTIVE', currentPeriodEnd: end }, grace, now),
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      pastDueSince: null,
      renewalAttempts: 0,
      remindedForPeriodEnd: null,
      ...card
    };
    const saved = sub
      ? await tx.vendorSubscription.update({ where: { id: sub.id }, data })
      : await tx.vendorSubscription.create({ data: { vendorId: invoice.vendorId, ...data } });
    await tx.subscriptionInvoice.update({ where: { id: invoice.id }, data: { subscriptionId: saved.id, periodStart: start, periodEnd: end } });
    return { end, plan: invoice.plan.name, amount: invoice.amount, renewal: invoice.kind === 'RENEWAL' };
  });
  if (!applied) return false;
  await tellOwner(
    invoice.vendorId,
    applied.renewal ? 'Subscription renewed' : 'Payment received',
    `${naira(applied.amount)} paid for ${applied.plan}. Your listings stay visible until ${dateLabel(applied.end)}.`,
    false
  );
  return true;
}

async function markFailed(invoiceId: string, reason: string): Promise<void> {
  await prisma.subscriptionInvoice.updateMany({ where: { id: invoiceId, status: 'PENDING' }, data: { status: 'FAILED', failureReason: reason.slice(0, 300) } });
}

/**
 * Checks a subscription payment with Paystack and applies it. Called by the client after
 * checkout, by the Paystack webhook and by the reconcile pass. `vendorId` scopes a client call
 * to its own invoices. Returns the invoice's state.
 */
export async function verifySubscriptionPayment(reference: string, vendorId?: string): Promise<'paid' | 'pending' | 'failed'> {
  const invoice = await prisma.subscriptionInvoice.findFirst({ where: { reference, ...(vendorId ? { vendorId } : {}) } });
  if (!invoice) throw new SubscriptionError('Payment not found', 404, 'NOT_FOUND');
  if (invoice.status === 'PAID') return 'paid';
  if (invoice.status === 'VOID') return 'failed';
  const txn = await fetchTransaction(reference);
  if (!txn) return 'pending';
  if (txn.status === 'success') {
    if (!amountMatches(txn, invoice.amount)) {
      await markFailed(invoice.id, 'Amount paid does not match the plan price');
      console.error('[subscriptions] amount mismatch', { reference, expected: invoice.amount, paidKobo: txn.amount });
      return 'failed';
    }
    await applyPaid(invoice.id, txn);
    return 'paid';
  }
  if (txn.status === 'failed' || txn.status === 'reversed' || txn.status === 'abandoned') {
    if (invoice.kind === 'RENEWAL' || txn.status !== 'abandoned') await markFailed(invoice.id, txn.gateway_response ?? txn.status);
    return txn.status === 'abandoned' ? 'pending' : 'failed';
  }
  return 'pending';
}

// ── Self-service changes ───────────────────────────────────────────────────────

/** Stops renewal; everything stays visible until the current period ends. */
export async function cancelAtPeriodEnd(vendorId: string) {
  await subscriptionVendor(vendorId);
  const { count } = await prisma.vendorSubscription.updateMany({
    where: { vendorId, status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] }, cancelAtPeriodEnd: false },
    data: { cancelAtPeriodEnd: true, cancelledAt: new Date() }
  });
  if (count === 0) throw new SubscriptionError('There is no running subscription to cancel', 409, 'NOTHING_TO_CANCEL');
}

export async function resume(vendorId: string) {
  await subscriptionVendor(vendorId);
  const { count } = await prisma.vendorSubscription.updateMany({
    where: { vendorId, cancelAtPeriodEnd: true, status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] }, accessUntil: { gt: new Date() } },
    data: { cancelAtPeriodEnd: false, cancelledAt: null }
  });
  if (count === 0) throw new SubscriptionError('This subscription has already ended. Pay to start it again.', 409, 'ALREADY_ENDED');
}

/**
 * Change of plan while a subscription runs: takes effect at the next renewal (no proration).
 * With nothing running, the caller should send the business to checkout instead.
 */
export async function changePlan(vendorId: string, planId: string) {
  const vendor = await subscriptionVendor(vendorId);
  const plan = await activePlan(planId);
  const sub = vendor.subscription;
  if (!sub || sub.accessUntil <= new Date()) {
    throw new SubscriptionError('Nothing is running yet. Pay for the plan to start it.', 409, 'CHECKOUT_REQUIRED');
  }
  await prisma.vendorSubscription.update({
    where: { id: sub.id },
    data: { pendingPlanId: plan.id === sub.planId ? null : plan.id }
  });
}

/** Removes the saved card: renewals then need the business to pay by hand. */
export async function removeCard(vendorId: string) {
  await subscriptionVendor(vendorId);
  await prisma.vendorSubscription.updateMany({
    where: { vendorId },
    data: { authorizationCode: null, cardLast4: null, cardBrand: null, cardExpiry: null }
  });
}

// ── Admin ──────────────────────────────────────────────────────────────────────

/** Free time: the period is extended by `days` from its end (or from now if it has ended). */
export async function adminExtend(vendorId: string, days: number, planId?: string, now = new Date()) {
  const vendor = await prisma.vendorProfile.findUnique({ where: { id: vendorId }, select: { subscription: true } });
  if (!vendor) throw new SubscriptionError('Business not found', 404, 'NOT_FOUND');
  const grace = await graceDays();
  const sub = vendor.subscription;
  const pid = planId ?? sub?.planId;
  if (!pid) throw new SubscriptionError('Choose a plan for this business', 400, 'PLAN_REQUIRED');
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: pid } });
  if (!plan) throw new SubscriptionError('Plan not found', 404, 'PLAN_NOT_FOUND');
  const from = sub && sub.currentPeriodEnd > now && (sub.status === 'ACTIVE' || sub.status === 'TRIALING') ? sub.currentPeriodEnd : now;
  const end = new Date(from.getTime() + days * DAY);
  const status: SubscriptionStatus = sub?.status === 'TRIALING' && sub.currentPeriodEnd > now ? 'TRIALING' : 'ACTIVE';
  const data = {
    planId: plan.id,
    status,
    currentPeriodStart: sub && from === sub.currentPeriodEnd ? sub.currentPeriodStart : now,
    currentPeriodEnd: end,
    accessUntil: accessUntilFor({ status, currentPeriodEnd: end }, grace, now),
    pastDueSince: null,
    renewalAttempts: 0,
    remindedForPeriodEnd: null
  };
  const saved = sub
    ? await prisma.vendorSubscription.update({ where: { id: sub.id }, data })
    : await prisma.vendorSubscription.create({ data: { vendorId, ...data } });
  await tellOwner(vendorId, 'Free time added', `4FG added ${days} day${days === 1 ? '' : 's'} to your ${plan.name} subscription. It now runs until ${dateLabel(end)}.`, false);
  return saved;
}

/** Ends a subscription now: listings leave the marketplace at once. */
export async function adminCancelNow(vendorId: string, now = new Date()) {
  const { count } = await prisma.vendorSubscription.updateMany({
    where: { vendorId, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
    data: { status: 'CANCELLED', cancelAtPeriodEnd: true, cancelledAt: now, accessUntil: now }
  });
  if (count === 0) throw new SubscriptionError('This subscription has already ended', 409, 'ALREADY_ENDED');
  await tellOwner(vendorId, 'Subscription ended', 'Your subscription was ended by 4FG. Your listings are no longer visible. Contact support if you think this is a mistake.');
}

// ── Renewals, expiry, reminders (background) ───────────────────────────────────

async function chargeSavedCard(subId: string, now: Date): Promise<'paid' | 'failed' | 'pending' | 'skipped'> {
  // Compare-and-set on lastAttemptAt: one attempt per day, even with two instances running.
  const { count } = await prisma.vendorSubscription.updateMany({
    where: { id: subId, authorizationCode: { not: null }, OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: new Date(now.getTime() - RETRY_EVERY_MS) } }] },
    data: { lastAttemptAt: now, renewalAttempts: { increment: 1 } }
  });
  if (count === 0) return 'skipped';
  const sub = await prisma.vendorSubscription.findUnique({
    where: { id: subId },
    include: { plan: true, pendingPlan: true, vendor: { select: { user: { select: { email: true } } } } }
  });
  if (!sub?.authorizationCode || !sub.vendor.user.email) return 'skipped';
  const plan = sub.pendingPlan?.isActive ? sub.pendingPlan : sub.plan;
  const reference = `SUB-${randomUUID()}`;
  const invoice = await prisma.subscriptionInvoice.create({
    data: { vendorId: sub.vendorId, subscriptionId: sub.id, planId: plan.id, amount: plan.price, reference, kind: 'RENEWAL' }
  });
  try {
    const { data } = await axios.post(
      `${PAYSTACK_BASE}/transaction/charge_authorization`,
      {
        email: sub.vendor.user.email,
        amount: toKobo(plan.price),
        authorization_code: decryptSecret(sub.authorizationCode),
        reference,
        metadata: { kind: 'subscription', vendorId: sub.vendorId, planId: plan.id }
      },
      { headers: paystackHeaders() }
    );
    const txn = data.data as PaystackTxn;
    if (txn.status === 'success' && amountMatches(txn, plan.price)) {
      await applyPaid(invoice.id, txn, now);
      return 'paid';
    }
    if (txn.status === 'failed') {
      await markFailed(invoice.id, txn.gateway_response ?? 'Card declined');
      return 'failed';
    }
    return 'pending'; // e.g. the bank wants more; the reconcile pass will settle it
  } catch (err: any) {
    if (err?.response) {
      // Paystack answered and refused: nothing was charged.
      await markFailed(invoice.id, err.response.data?.message ?? 'Card charge refused');
      return 'failed';
    }
    return 'pending'; // no answer: the charge may have gone through; verify later
  }
}

async function moveToPastDue(subId: string, now: Date, grace: number): Promise<boolean> {
  const sub = await prisma.vendorSubscription.findUnique({ where: { id: subId } });
  if (!sub || (sub.status !== 'ACTIVE' && sub.status !== 'TRIALING')) return false;
  const { count } = await prisma.vendorSubscription.updateMany({
    where: { id: subId, status: sub.status, currentPeriodEnd: sub.currentPeriodEnd },
    data: { status: 'PAST_DUE', pastDueSince: now, accessUntil: accessUntilFor({ status: 'PAST_DUE', currentPeriodEnd: sub.currentPeriodEnd }, grace, now) }
  });
  return count === 1;
}

async function expire(subId: string, now: Date): Promise<boolean> {
  const { count } = await prisma.vendorSubscription.updateMany({
    where: { id: subId, status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] } },
    data: { status: 'EXPIRED', accessUntil: now }
  });
  return count === 1;
}

export async function runSubscriptionBilling(now = new Date()) {
  const out = { reminded: 0, renewed: 0, pastDue: 0, expired: 0, reconciled: 0 };
  const grace = await graceDays();

  // 1. Reminders, once per period, 3 days before it ends.
  const upcoming = await prisma.vendorSubscription.findMany({
    where: {
      status: { in: ['TRIALING', 'ACTIVE'] },
      currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + REMIND_BEFORE_MS) },
      vendor: { billingModel: 'SUBSCRIPTION' }
    },
    include: { plan: true, pendingPlan: true }
  });
  for (const s of upcoming) {
    if (s.remindedForPeriodEnd?.getTime() === s.currentPeriodEnd.getTime()) continue;
    const { count } = await prisma.vendorSubscription.updateMany({
      where: { id: s.id, currentPeriodEnd: s.currentPeriodEnd, OR: [{ remindedForPeriodEnd: null }, { remindedForPeriodEnd: { not: s.currentPeriodEnd } }] },
      data: { remindedForPeriodEnd: s.currentPeriodEnd }
    });
    if (count === 0) continue;
    out.reminded++;
    const next = s.pendingPlan?.isActive ? s.pendingPlan : s.plan;
    const when = dateLabel(s.currentPeriodEnd);
    if (s.cancelAtPeriodEnd) {
      await tellOwner(s.vendorId, 'Your subscription ends soon', `Your subscription ends on ${when} and will not renew. After that your listings are hidden. You can turn renewal back on from Billing.`);
    } else if (s.authorizationCode) {
      await tellOwner(s.vendorId, 'Subscription renews soon', `Your ${next.name} subscription renews on ${when}. We will charge ${naira(next.price)} to your card ending ${s.cardLast4 ?? '••••'}.`);
    } else {
      await tellOwner(
        s.vendorId,
        s.status === 'TRIALING' ? 'Your free trial ends soon' : 'Subscription due soon',
        `Your ${s.status === 'TRIALING' ? 'trial' : 'subscription'} ends on ${when}. Pay ${naira(next.price)} for ${next.name} from Billing to keep your listings visible.`
      );
    }
  }

  // 2. Periods that have ended: renew, or move to grace, or end.
  const due = await prisma.vendorSubscription.findMany({
    where: { status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] }, currentPeriodEnd: { lte: now } },
    select: { id: true, vendorId: true, status: true, cancelAtPeriodEnd: true, authorizationCode: true, accessUntil: true, plan: { select: { name: true } }, vendor: { select: { user: { select: { isSuspended: true } } } } }
  });
  for (const s of due) {
    if (s.cancelAtPeriodEnd) {
      if (await expire(s.id, now)) {
        out.expired++;
        await tellOwner(s.vendorId, 'Subscription ended', 'Your subscription has ended and your listings are hidden. Pay from Billing any time to bring them back.');
      }
      continue;
    }
    if (s.status === 'PAST_DUE' && s.accessUntil <= now) {
      if (await expire(s.id, now)) {
        out.expired++;
        await tellOwner(s.vendorId, 'Subscription ended', 'We could not take payment and the grace period is over, so your listings are hidden. Pay from Billing to bring them back.');
      }
      continue;
    }
    // A suspended business is never charged: its subscription just runs out.
    const canCharge = !!s.authorizationCode && !s.vendor.user.isSuspended;
    let result: Awaited<ReturnType<typeof chargeSavedCard>> = 'skipped';
    if (canCharge) result = await chargeSavedCard(s.id, now);
    if (result === 'paid') {
      out.renewed++;
      continue;
    }
    if (s.status !== 'PAST_DUE' && (result === 'failed' || !canCharge)) {
      if (await moveToPastDue(s.id, now, grace)) {
        out.pastDue++;
        await tellOwner(
          s.vendorId,
          s.authorizationCode ? 'Payment failed' : s.status === 'TRIALING' ? 'Your free trial has ended' : 'Subscription payment due',
          `${s.authorizationCode ? 'We could not charge your card for' : 'Payment is due for'} ${s.plan.name}. Your listings stay visible for ${grace} more day${grace === 1 ? '' : 's'}. Pay from Billing to keep them.`
        );
      }
    }
  }

  // 3. Charges with no clear answer yet (bank checks, timeouts): ask Paystack again.
  const pending = await prisma.subscriptionInvoice.findMany({
    where: { status: 'PENDING', createdAt: { lte: new Date(now.getTime() - 5 * 60_000), gte: new Date(now.getTime() - 2 * DAY) } },
    select: { reference: true },
    take: 50
  });
  for (const p of pending) {
    try {
      if ((await verifySubscriptionPayment(p.reference)) === 'paid') out.reconciled++;
    } catch {
      // try again next pass
    }
  }
  // Checkouts nobody finished: closed after 2 days so they do not linger.
  await prisma.subscriptionInvoice.updateMany({
    where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - 2 * DAY) } },
    data: { status: 'VOID', failureReason: 'Not completed' }
  });
  return out;
}

const TICK_MS = 15 * 60_000;

export function startSubscriptionBilling(): void {
  if (process.env.SUBSCRIPTION_BILLING_ENABLED === 'false') return;
  const run = () =>
    runSubscriptionBilling().catch((err) => console.error('[subscriptions] billing pass failed', { err: (err as Error).message }));
  setTimeout(run, 60_000).unref();
  setInterval(run, TICK_MS).unref();
}
