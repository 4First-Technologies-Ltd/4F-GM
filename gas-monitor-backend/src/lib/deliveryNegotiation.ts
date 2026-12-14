import { randomUUID } from 'crypto';
// Types only: importing @prisma/client as a value loads .env (and this module sits under lib/dispatch.ts).
import type { DeliveryOfferKind, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { getOrCreateSettings } from './settings';
import { GatewayError, getGateway, resolveGateway } from './gateways';
import { CALLBACK_URL } from './paystack';
import { createTicket } from './tickets';
import { riderRating } from './reviews';
import { riderJobFilter } from './reviewAccess';
import { ASSIGNABLE_RIDER } from './fleet';
import { RIDER_ACTIVE_STATUSES, haversineKm, notifyUsers, riderPayFor, shortId } from './dispatch';

/**
 * Open bidding (phase 2 of the PRD, inDrive-style). Decisions 2026-12-06:
 *
 *  - **Pay first.** At checkout the customer pays gas + their fare (`paidFare`). Negotiation happens
 *    in the job pool after the vendor accepts. A fare agreed above `paidFare` is paid as a top-up
 *    (`DeliveryTopUp`, reference `DLV-…`), so a delivery fee is never refunded.
 *  - Riders bid on the **customer price**: accept it, or counter higher (up to the quote's maximum).
 *    The customer accepts, declines or counters (never below what they paid).
 *  - A free-delivery credit covers the **whole** fare: a higher agreed fare is added to the discount
 *    (paid by 4FG) instead of a top-up.
 *  - Platform (4FG Monitor) orders and orders placed while bidding is off are FIXED: the first rider
 *    to accept takes them at the paid fee, exactly as before.
 *
 * Order fare states: NEGOTIATING (in the pool, offers open) → AWAITING_TOPUP (rider held, customer
 * paying the difference) → LOCKED. NEGOTIATING past the window → EXPIRED (any rider may then take it
 * at the paid fare). A lapsed top-up releases the rider back to NEGOTIATING.
 *
 * Every step is a compare-and-set; locking also takes the rider row `FOR UPDATE` so a rider can never
 * end up with two jobs (same rule as the pool claim in routes/rider.ts).
 */

export class NegotiationError extends Error {
  constructor(message: string, readonly status = 409, readonly code = 'NEGOTIATION') {
    super(message);
  }
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;
const webBase = () => (process.env.WEB_APP_URL ?? 'https://4fgmonitor.com').replace(/\/+$/, '');

// ── Pure rules (tested) ──────────────────────────────────────────────────────

/** The highest fare allowed on an order: the quote's maximum frozen at checkout, else 3 × the paid fare. */
export function maxFareOf(order: { deliveryPricing: unknown; paidFare: number | null; deliveryFee: number }): number {
  const snap = order.deliveryPricing as { maxFare?: unknown } | null;
  const fromQuote = typeof snap?.maxFare === 'number' ? snap.maxFare : null;
  return fromQuote ?? (order.paidFare ?? order.deliveryFee) * 3;
}

function wholeNaira(amount: number) {
  if (!Number.isInteger(amount) || amount <= 0) throw new NegotiationError('Fares are whole naira', 400, 'BAD_AMOUNT');
}

/** A rider's counter: above the customer's fare, at most the maximum. */
export function checkRiderCounter(amount: number, f: { customerFare: number; maxFare: number }) {
  wholeNaira(amount);
  if (amount <= f.customerFare) throw new NegotiationError(`Offer more than the customer's ${naira(f.customerFare)}, or accept their fare`, 400, 'TOO_LOW');
  if (amount > f.maxFare) throw new NegotiationError(`The most this trip can cost is ${naira(f.maxFare)}`, 400, 'TOO_HIGH');
}

/** A customer's counter to a rider: no less than they already paid, below what the rider asked. */
export function checkCustomerCounter(amount: number, f: { paidFare: number; riderAmount: number }) {
  wholeNaira(amount);
  if (amount < f.paidFare) throw new NegotiationError(`You have already paid ${naira(f.paidFare)}: offer at least that`, 400, 'TOO_LOW');
  if (amount >= f.riderAmount) throw new NegotiationError(`Offer less than the rider's ${naira(f.riderAmount)}, or accept it`, 400, 'TOO_HIGH');
}

/** The customer raising the fare offered to every rider. */
export function checkRaise(amount: number, f: { customerFare: number; maxFare: number }) {
  wholeNaira(amount);
  if (amount <= f.customerFare) throw new NegotiationError(`Your fare is already ${naira(f.customerFare)}`, 400, 'TOO_LOW');
  if (amount > f.maxFare) throw new NegotiationError(`The most this trip can cost is ${naira(f.maxFare)}`, 400, 'TOO_HIGH');
}

/** What the customer still has to pay once a fare is agreed (0 when a free delivery covers it). */
export function topUpFor(agreed: number, paid: number, freeDelivery: boolean): number {
  if (freeDelivery || agreed <= paid) return 0;
  return Math.round((agreed - paid) * 100) / 100;
}

/** Whether a rider may take an order straight from the pool (no offer needed). */
export function claimableDirectly(o: { fareMode?: string | null; fareStatus?: string | null; autoAcceptFare?: boolean | null }): 'CLAIM' | 'AUTO_LOCK' | 'OFFER_REQUIRED' {
  if (o.fareMode === 'FIXED' || !o.fareStatus || o.fareStatus === 'EXPIRED') return 'CLAIM';
  if (o.fareStatus === 'NEGOTIATING' && o.fareMode === 'OFFER' && o.autoAcceptFare) return 'AUTO_LOCK';
  return 'OFFER_REQUIRED';
}

/** Pool orders a rider may claim directly with the old compare-and-set (FIXED or a closed negotiation). */
export const DIRECT_CLAIM_WHERE: Prisma.OrderWhereInput = { OR: [{ fareStatus: null }, { fareStatus: 'EXPIRED' }] };

// ── Shared steps ─────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;

async function event(
  db: Tx | typeof prisma,
  orderId: string,
  actor: 'CUSTOMER' | 'RIDER' | 'SYSTEM' | 'ADMIN',
  type: string,
  extra: { riderId?: string | null; amount?: number | null; note?: string | null } = {}
) {
  await db.deliveryNegotiationEvent.create({
    data: { orderId, actor, type, riderId: extra.riderId ?? null, amount: extra.amount ?? null, note: extra.note?.slice(0, 300) ?? null }
  });
}

async function settings() {
  const s = await getOrCreateSettings();
  return {
    enabled: s.deliveryBiddingEnabled,
    offerTtlMs: Math.max(30, s.deliveryOfferTtlSec) * 1000,
    windowMs: Math.max(1, s.deliveryNegotiationWindowMin) * 60_000,
    maxRounds: Math.max(0, s.deliveryMaxCounterRounds),
    topUpMs: Math.max(60, s.deliveryTopUpWindowSec) * 1000,
    riderSharePercent: s.riderSharePercent,
    radiusKm: s.dispatchRadiusKm
  };
}

const riderUserId = async (riderId: string) =>
  (await prisma.riderProfile.findUnique({ where: { id: riderId }, select: { userId: true } }))?.userId ?? null;

/**
 * Opens (or reopens) negotiation on an order that just entered the pool: after the vendor accepts,
 * after a rider gives the job back, after a lapsed top-up, after an admin takes the rider off.
 * FIXED orders are left alone. Never throws.
 */
export async function startNegotiation(orderId: string, reason: 'ACCEPTED' | 'RELEASED' = 'ACCEPTED'): Promise<void> {
  try {
    const s = await settings();
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { fareMode: true, customerFare: true, paidFare: true, deliveryFee: true, status: true, riderId: true }
    });
    if (!order || order.fareMode === 'FIXED' || order.status !== 'ACCEPTED' || order.riderId) return;
    const paid = order.paidFare ?? order.deliveryFee;
    const now = new Date();
    const { count } = await prisma.order.updateMany({
      where: { id: orderId, status: 'ACCEPTED', riderId: null },
      data: {
        fareStatus: 'NEGOTIATING',
        negotiationExpiresAt: new Date(now.getTime() + s.windowMs),
        agreedFare: null,
        topUpDueAt: null,
        fareLockedAt: null,
        paidFare: paid,
        customerFare: Math.max(order.customerFare ?? paid, paid)
      }
    });
    if (count === 0) return;
    if (reason === 'RELEASED') await event(prisma, orderId, 'SYSTEM', 'REOPENED');
    await alertRidersNear(orderId);
  } catch (err) {
    console.error('[bidding] could not open negotiation', { orderId, err });
  }
}

/** Pushes a negotiating job to idle online riders near the pickup right away (the watcher re-alerts later). */
export async function alertRidersNear(orderId: string): Promise<number> {
  const s = await settings();
  const order = await prisma.order.findFirst({
    where: { id: orderId, AND: [riderJobFilter(false)] },
    select: {
      consumerId: true, customerFare: true, deliveryFee: true, fareMode: true, supplierName: true,
      vendor: { select: { businessName: true, userId: true } },
      branch: { select: { lat: true, lng: true } }
    }
  });
  if (!order) return 0;
  const pickup = order.branch?.lat != null && order.branch?.lng != null ? { lat: order.branch.lat, lng: order.branch.lng } : null;
  const riders = await prisma.riderProfile.findMany({
    where: {
      ...ASSIGNABLE_RIDER,
      isOnline: true,
      lastSeenAt: { gte: new Date(Date.now() - 2 * 60 * 60_000) },
      user: { isSuspended: false },
      userId: { notIn: [order.consumerId, order.vendor?.userId].filter((x): x is string => !!x) },
      orders: { none: { status: { in: RIDER_ACTIVE_STATUSES } } }
    },
    select: { userId: true, lat: true, lng: true },
    take: 300
  });
  const near = riders
    .map((r) => ({ ...r, km: pickup && r.lat != null && r.lng != null ? haversineKm(pickup, { lat: r.lat, lng: r.lng }) : null }))
    .filter((r) => r.km == null || r.km <= s.radiusKm)
    .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity))
    .slice(0, 20);
  if (!near.length) return 0;
  const fare = order.customerFare ?? order.deliveryFee;
  const where = order.vendor?.businessName ?? order.supplierName ?? '4FG';
  await notifyUsers(
    near.map((r) => r.userId),
    order.fareMode === 'OPEN' ? 'Name your price' : 'New job near you',
    order.fareMode === 'OPEN'
      ? `Pickup at ${where}. The customer is waiting for offers: open Jobs to name your fare.`
      : `Pickup at ${where}. Customer offers ${naira(fare)} (you earn ${naira(riderPayFor(fare, s.riderSharePercent))}). Accept or make an offer.`,
    orderId
  );
  return near.length;
}

/** A negotiating order a rider can bid on, or a clear error. */
async function biddableOrder(orderId: string, riderUserIdValue: string, reviewer: boolean) {
  const order = await prisma.order.findFirst({
    where: {
      id: orderId,
      consumerId: { not: riderUserIdValue },
      OR: [{ vendorId: null }, { vendor: { userId: { not: riderUserIdValue } } }],
      AND: [riderJobFilter(reviewer)]
    },
    select: {
      id: true, status: true, riderId: true, consumerId: true, fareMode: true, fareStatus: true, autoAcceptFare: true,
      customerFare: true, paidFare: true, deliveryFee: true, deliveryPricing: true, negotiationExpiresAt: true
    }
  });
  if (!order) throw new NegotiationError('Job not found', 404, 'NOT_FOUND');
  if (order.status !== 'ACCEPTED' || order.riderId) throw new NegotiationError('This job has already been taken', 409, 'JOB_TAKEN');
  if (order.fareStatus !== 'NEGOTIATING' || (order.negotiationExpiresAt && order.negotiationExpiresAt <= new Date())) {
    throw new NegotiationError('This job is no longer taking offers. Take it at the listed fare instead', 409, 'NOT_NEGOTIATING');
  }
  return order;
}

async function riderIsBusy(riderId: string) {
  return (await prisma.order.count({ where: { riderId, status: { in: RIDER_ACTIVE_STATUSES } } })) > 0;
}

/**
 * Locks an offer: the order gets this rider at this fare. Runs in one transaction with the rider row
 * locked (one job at a time), compare-and-set on the offer (still OPEN, not expired) and on the order
 * (still negotiating, no rider). If the fare is above what the customer paid the order waits for a
 * top-up (rider held, `topUpDueAt`); a free delivery absorbs the difference instead.
 */
export async function lockOffer(offerId: string, by: 'CUSTOMER' | 'RIDER') {
  const s = await settings();
  const offer = await prisma.deliveryOffer.findUnique({ where: { id: offerId }, select: { id: true, orderId: true, riderId: true, amount: true } });
  if (!offer) throw new NegotiationError('Offer not found', 404, 'NOT_FOUND');
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM rider_profiles WHERE id = ${offer.riderId} FOR UPDATE`;
    const busy = await tx.order.count({ where: { riderId: offer.riderId, status: { in: RIDER_ACTIVE_STATUSES } } });
    if (busy > 0) throw new NegotiationError('That rider has just taken another job', 409, 'RIDER_BUSY');

    const took = await tx.deliveryOffer.updateMany({
      where: { id: offer.id, status: 'OPEN', expiresAt: { gt: now } },
      data: { status: 'ACCEPTED', respondedAt: now }
    });
    if (took.count === 0) throw new NegotiationError('This offer is no longer open', 409, 'OFFER_GONE');

    const order = await tx.order.findUnique({
      where: { id: offer.orderId },
      select: { paidFare: true, deliveryFee: true, freeDeliveryUsed: true }
    });
    if (!order) throw new NegotiationError('Order not found', 404, 'NOT_FOUND');
    const paid = order.paidFare ?? order.deliveryFee;
    const due = topUpFor(offer.amount, paid, order.freeDeliveryUsed);
    const covered = order.freeDeliveryUsed && offer.amount > paid ? Math.round((offer.amount - paid) * 100) / 100 : 0;

    const moved = await tx.order.updateMany({
      where: { id: offer.orderId, status: 'ACCEPTED', riderId: null, fareStatus: 'NEGOTIATING' },
      data: {
        riderId: offer.riderId,
        assignedAt: now,
        agreedFare: offer.amount,
        ...(due > 0
          ? { fareStatus: 'AWAITING_TOPUP', topUpDueAt: new Date(now.getTime() + s.topUpMs) }
          : {
              fareStatus: 'LOCKED',
              fareLockedAt: now,
              topUpDueAt: null,
              // A free delivery pays the whole fare: the difference is 4FG's, inside the discount.
              ...(covered > 0
                ? { paidFare: offer.amount, deliveryFee: offer.amount, discountAmount: { increment: covered } }
                : {})
            })
      }
    });
    if (moved.count === 0) throw new NegotiationError('This job has already been taken', 409, 'JOB_TAKEN');

    const others = await tx.deliveryOffer.findMany({
      where: { orderId: offer.orderId, status: 'OPEN', id: { not: offer.id } },
      select: { riderId: true }
    });
    await tx.deliveryOffer.updateMany({
      where: { orderId: offer.orderId, status: 'OPEN', id: { not: offer.id } },
      data: { status: 'SUPERSEDED', respondedAt: now }
    });
    await event(tx, offer.orderId, by, due > 0 ? 'ACCEPTED' : 'LOCKED', { riderId: offer.riderId, amount: offer.amount, note: covered > 0 ? `Free delivery covers ${naira(covered)}` : null });
    return { due, others: [...new Set(others.map((o) => o.riderId))] };
  });

  // Notices after the commit.
  const order = await prisma.order.findUnique({ where: { id: offer.orderId }, select: { id: true, consumerId: true } });
  const ref = shortId(offer.orderId);
  const winner = await riderUserId(offer.riderId);
  const riderName = (await prisma.riderProfile.findUnique({ where: { id: offer.riderId }, select: { user: { select: { name: true } } } }))?.user.name ?? 'A rider';
  if (order) {
    if (result.due > 0) {
      await notifyUsers([order.consumerId], 'Pay the fare difference',
        `${firstName(riderName)} will deliver order ${ref} for ${naira(offer.amount)}. Pay the ${naira(result.due)} difference within ${Math.round(s.topUpMs / 60_000)} min to confirm.`, order.id);
      if (winner) await notifyUsers([winner], 'Fare agreed', `Order ${ref} at ${naira(offer.amount)}. Wait for the customer to pay the difference before you collect.`, order.id);
    } else {
      await notifyUsers([order.consumerId], 'Rider on the way', `${firstName(riderName)} is collecting order ${ref} for ${naira(offer.amount)}.`, order.id);
      if (winner) await notifyUsers([winner], 'Job confirmed', `Order ${ref} is yours at ${naira(offer.amount)}. Go to the pickup.`, order.id);
    }
  }
  const losers = (await prisma.riderProfile.findMany({ where: { id: { in: result.others } }, select: { userId: true } })).map((r) => r.userId);
  if (losers.length) await notifyUsers(losers, 'Job taken', `The customer chose another rider for order ${ref}.`, offer.orderId);
  return { orderId: offer.orderId, topUpDue: result.due, agreedFare: offer.amount };
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'Your rider';

// ── Rider side ───────────────────────────────────────────────────────────────

type RiderCtx = { id: string; userId: string; reviewer: boolean };

/**
 * A rider answers a job: no amount = accept the customer's fare; an amount = a counter. On an order
 * where the customer turned on auto-accept, accepting their fare takes the job at once.
 */
export async function riderOffer(orderId: string, rider: RiderCtx, amount?: number) {
  const s = await settings();
  const order = await biddableOrder(orderId, rider.userId, rider.reviewer);
  if (await riderIsBusy(rider.id)) throw new NegotiationError('Finish your current delivery before taking another job', 409, 'HAS_ACTIVE_JOB');
  const customerFare = order.customerFare ?? order.paidFare ?? order.deliveryFee;
  const maxFare = maxFareOf(order);

  let kind: DeliveryOfferKind = 'ACCEPT_CUSTOMER_FARE';
  let value = customerFare;
  if (amount != null && amount !== customerFare) {
    checkRiderCounter(amount, { customerFare, maxFare });
    const used = await prisma.deliveryOffer.count({ where: { orderId, riderId: rider.id, kind: 'RIDER_COUNTER' } });
    if (used >= s.maxRounds) throw new NegotiationError('You have no counteroffers left on this job. Accept the fare or leave it', 409, 'COUNTER_LIMIT');
    kind = 'RIDER_COUNTER';
    value = amount;
  }

  const now = new Date();
  const offer = await prisma.$transaction(async (tx) => {
    const previous = await tx.deliveryOffer.findFirst({ where: { orderId, riderId: rider.id, status: 'OPEN' }, select: { id: true, round: true } });
    if (previous) await tx.deliveryOffer.update({ where: { id: previous.id }, data: { status: 'SUPERSEDED', respondedAt: now } });
    const created = await tx.deliveryOffer.create({
      data: { orderId, riderId: rider.id, kind, amount: value, round: (previous?.round ?? 0) + 1, expiresAt: new Date(now.getTime() + s.offerTtlMs) }
    });
    await event(tx, orderId, 'RIDER', kind === 'RIDER_COUNTER' ? (previous ? 'COUNTERED' : 'OFFERED') : 'ACCEPTED_FARE', { riderId: rider.id, amount: value });
    return created;
  }).catch((err) => {
    if ((err as { code?: string } | null)?.code === 'P2002') {
      throw new NegotiationError('You already have an offer on this job', 409, 'OFFER_EXISTS');
    }
    throw err;
  });

  if (kind === 'ACCEPT_CUSTOMER_FARE' && order.fareMode === 'OFFER' && order.autoAcceptFare) {
    const locked = await lockOffer(offer.id, 'RIDER');
    return { offer: { ...offer, status: 'ACCEPTED' as const }, locked };
  }

  const name = (await prisma.user.findUnique({ where: { id: rider.userId }, select: { name: true } }))?.name ?? 'A rider';
  await notifyUsers(
    [order.consumerId],
    kind === 'RIDER_COUNTER' ? 'A rider made an offer' : 'A rider accepted your fare',
    `${firstName(name)} ${kind === 'RIDER_COUNTER' ? `offers to deliver order ${shortId(orderId)} for ${naira(value)}` : `will deliver order ${shortId(orderId)} for ${naira(value)}`}. Open the order to choose your rider.`,
    orderId
  );
  return { offer, locked: null };
}

/** The rider answers a customer's counter addressed to them. */
export async function riderRespond(offerId: string, rider: RiderCtx, action: 'accept' | 'decline') {
  const offer = await prisma.deliveryOffer.findFirst({
    where: { id: offerId, riderId: rider.id, kind: 'CUSTOMER_COUNTER' },
    select: { id: true, orderId: true, status: true, amount: true, expiresAt: true, order: { select: { consumerId: true } } }
  });
  if (!offer) throw new NegotiationError('Offer not found', 404, 'NOT_FOUND');
  if (offer.status !== 'OPEN' || offer.expiresAt <= new Date()) throw new NegotiationError('This offer is no longer open', 409, 'OFFER_GONE');
  if (action === 'accept') return { locked: await lockOffer(offer.id, 'RIDER') };

  const { count } = await prisma.deliveryOffer.updateMany({ where: { id: offer.id, status: 'OPEN' }, data: { status: 'DECLINED', respondedAt: new Date() } });
  if (count === 0) throw new NegotiationError('This offer is no longer open', 409, 'OFFER_GONE');
  await event(prisma, offer.orderId, 'RIDER', 'DECLINED', { riderId: rider.id, amount: offer.amount });
  await notifyUsers([offer.order.consumerId], 'Offer declined', `The rider declined ${naira(offer.amount)} for order ${shortId(offer.orderId)}.`, offer.orderId);
  return { locked: null };
}

/** The rider takes back their open offer. */
export async function riderWithdraw(offerId: string, rider: RiderCtx) {
  const offer = await prisma.deliveryOffer.findFirst({
    where: { id: offerId, riderId: rider.id, kind: { in: ['ACCEPT_CUSTOMER_FARE', 'RIDER_COUNTER'] } },
    select: { id: true, orderId: true, amount: true }
  });
  if (!offer) throw new NegotiationError('Offer not found', 404, 'NOT_FOUND');
  const { count } = await prisma.deliveryOffer.updateMany({ where: { id: offer.id, status: 'OPEN' }, data: { status: 'WITHDRAWN', respondedAt: new Date() } });
  if (count === 0) throw new NegotiationError('This offer is no longer open', 409, 'OFFER_GONE');
  await event(prisma, offer.orderId, 'RIDER', 'WITHDRAWN', { riderId: rider.id, amount: offer.amount });
}

/** The rider's recent offers and their outcomes (last 24 h). */
export async function riderOffers(riderId: string) {
  const rows = await prisma.deliveryOffer.findMany({
    where: { riderId, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) } },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: { id: true, orderId: true, kind: true, status: true, amount: true, round: true, expiresAt: true, createdAt: true }
  });
  return rows.map((r) => ({ ...r, ref: shortId(r.orderId), fromCustomer: r.kind === 'CUSTOMER_COUNTER' }));
}

/** Bidding details the job pool adds to each job, for one rider. */
export async function poolBidding(orderIds: string[], riderId: string) {
  if (!orderIds.length) return new Map<string, { myOffer: unknown; countersLeft: number }>();
  const s = await settings();
  const [open, counters] = await Promise.all([
    prisma.deliveryOffer.findMany({
      where: { orderId: { in: orderIds }, riderId, status: 'OPEN' },
      select: { id: true, orderId: true, kind: true, amount: true, round: true, expiresAt: true }
    }),
    prisma.deliveryOffer.groupBy({ by: ['orderId'], where: { orderId: { in: orderIds }, riderId, kind: 'RIDER_COUNTER' }, _count: { _all: true } })
  ]);
  const used = new Map(counters.map((c) => [c.orderId, c._count._all]));
  const out = new Map<string, { myOffer: unknown; countersLeft: number }>();
  for (const id of orderIds) {
    const mine = open.find((o) => o.orderId === id);
    out.set(id, {
      myOffer: mine ? { id: mine.id, kind: mine.kind, amount: mine.amount, round: mine.round, expiresAt: mine.expiresAt, fromCustomer: mine.kind === 'CUSTOMER_COUNTER' } : null,
      countersLeft: Math.max(0, s.maxRounds - (used.get(id) ?? 0))
    });
  }
  return out;
}

// ── Customer side ────────────────────────────────────────────────────────────

async function customerOrder(orderId: string, userId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, consumerId: userId },
    select: {
      id: true, status: true, riderId: true, consumerId: true, fareMode: true, fareStatus: true, autoAcceptFare: true,
      customerFare: true, paidFare: true, agreedFare: true, deliveryFee: true, deliveryPricing: true, freeDeliveryUsed: true,
      negotiationExpiresAt: true, topUpDueAt: true, fareLockedAt: true, deliveryMinFare: true,
      branch: { select: { lat: true, lng: true } }
    }
  });
  if (!order) throw new NegotiationError('Order not found', 404, 'NOT_FOUND');
  return order;
}

function assertNegotiating(order: { status: string; riderId: string | null; fareStatus: string | null }) {
  if (order.status !== 'ACCEPTED' || order.riderId || order.fareStatus !== 'NEGOTIATING') {
    throw new NegotiationError('This order is not taking offers right now', 409, 'NOT_NEGOTIATING');
  }
}

/** Everything the "Choose a rider" screen needs: the fare, open offers (with rider details), the history. */
export async function negotiationView(orderId: string, userId: string) {
  const order = await customerOrder(orderId, userId);
  const now = new Date();
  const [offers, events, topUp, s] = await Promise.all([
    prisma.deliveryOffer.findMany({
      where: { orderId, status: 'OPEN', expiresAt: { gt: now } },
      orderBy: [{ amount: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true, kind: true, amount: true, round: true, expiresAt: true, createdAt: true,
        rider: { select: { id: true, vehicleType: true, lat: true, lng: true, user: { select: { name: true } }, _count: { select: { orders: { where: { status: 'DELIVERED' } } } } } }
      }
    }),
    prisma.deliveryNegotiationEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' }, take: 100, select: { actor: true, type: true, amount: true, note: true, createdAt: true } }),
    prisma.deliveryTopUp.findFirst({ where: { orderId, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, select: { id: true, amount: true, reference: true, createdAt: true } }),
    settings()
  ]);
  const pickup = order.branch?.lat != null && order.branch?.lng != null ? { lat: order.branch.lat, lng: order.branch.lng } : null;
  const ratings = await Promise.all(offers.map((o) => riderRating(o.rider.id)));
  const snap = (order.deliveryPricing as { minFare?: number; recommendedFare?: number } | null) ?? null;
  const paid = order.paidFare ?? order.deliveryFee;
  return {
    fare: {
      mode: order.fareMode,
      status: order.fareStatus,
      customerFare: order.customerFare ?? paid,
      paidFare: paid,
      agreedFare: order.agreedFare,
      minFare: snap?.minFare ?? order.deliveryMinFare ?? paid,
      recommendedFare: snap?.recommendedFare ?? null,
      maxFare: maxFareOf(order),
      autoAccept: order.autoAcceptFare,
      freeDelivery: order.freeDeliveryUsed,
      negotiationExpiresAt: order.negotiationExpiresAt,
      topUpDueAt: order.topUpDueAt,
      topUpDue: order.fareStatus === 'AWAITING_TOPUP' && order.agreedFare != null ? topUpFor(order.agreedFare, paid, order.freeDeliveryUsed) : 0,
      lockedAt: order.fareLockedAt,
      maxCounterRounds: s.maxRounds
    },
    offers: offers.map((o, i) => ({
      id: o.id,
      kind: o.kind,
      fromCustomer: o.kind === 'CUSTOMER_COUNTER',
      amount: o.amount,
      round: o.round,
      expiresAt: o.expiresAt,
      rider: {
        id: o.rider.id,
        name: firstName(o.rider.user.name),
        vehicleType: o.rider.vehicleType,
        rating: ratings[i],
        deliveries: o.rider._count.orders,
        distanceKm: pickup && o.rider.lat != null && o.rider.lng != null ? Math.round(haversineKm(pickup, { lat: o.rider.lat, lng: o.rider.lng }) * 10) / 10 : null
      }
    })),
    pendingTopUp: topUp,
    history: events
  };
}

/** The customer picks a rider's offer. */
export async function customerAccept(orderId: string, offerId: string, userId: string) {
  const order = await customerOrder(orderId, userId);
  assertNegotiating(order);
  const offer = await prisma.deliveryOffer.findFirst({ where: { id: offerId, orderId, kind: { in: ['ACCEPT_CUSTOMER_FARE', 'RIDER_COUNTER'] } }, select: { id: true } });
  if (!offer) throw new NegotiationError('Offer not found', 404, 'NOT_FOUND');
  return lockOffer(offer.id, 'CUSTOMER');
}

export async function customerDecline(orderId: string, offerId: string, userId: string) {
  await customerOrder(orderId, userId);
  const offer = await prisma.deliveryOffer.findFirst({ where: { id: offerId, orderId, kind: { in: ['ACCEPT_CUSTOMER_FARE', 'RIDER_COUNTER'] } }, select: { id: true, riderId: true, amount: true } });
  if (!offer) throw new NegotiationError('Offer not found', 404, 'NOT_FOUND');
  const { count } = await prisma.deliveryOffer.updateMany({ where: { id: offer.id, status: 'OPEN' }, data: { status: 'DECLINED', respondedAt: new Date() } });
  if (count === 0) throw new NegotiationError('This offer is no longer open', 409, 'OFFER_GONE');
  await event(prisma, orderId, 'CUSTOMER', 'DECLINED', { riderId: offer.riderId, amount: offer.amount });
  const uid = await riderUserId(offer.riderId);
  if (uid) await notifyUsers([uid], 'Offer declined', `The customer declined your ${naira(offer.amount)} offer for order ${shortId(orderId)}.`, orderId);
}

/** The customer answers a rider's counter with their own figure (sent to that rider only). */
export async function customerCounter(orderId: string, offerId: string, userId: string, amount: number) {
  const s = await settings();
  const order = await customerOrder(orderId, userId);
  assertNegotiating(order);
  const riderOffer = await prisma.deliveryOffer.findFirst({
    where: { id: offerId, orderId, kind: 'RIDER_COUNTER', status: 'OPEN', expiresAt: { gt: new Date() } },
    select: { id: true, riderId: true, amount: true, round: true }
  });
  if (!riderOffer) throw new NegotiationError('This offer is no longer open', 409, 'OFFER_GONE');
  checkCustomerCounter(amount, { paidFare: order.paidFare ?? order.deliveryFee, riderAmount: riderOffer.amount });
  const used = await prisma.deliveryOffer.count({ where: { orderId, riderId: riderOffer.riderId, kind: 'CUSTOMER_COUNTER' } });
  if (used >= s.maxRounds) throw new NegotiationError('No counteroffers left with this rider. Accept or decline their offer', 409, 'COUNTER_LIMIT');

  const now = new Date();
  const counter = await prisma.$transaction(async (tx) => {
    const { count } = await tx.deliveryOffer.updateMany({ where: { id: riderOffer.id, status: 'OPEN' }, data: { status: 'SUPERSEDED', respondedAt: now } });
    if (count === 0) throw new NegotiationError('This offer is no longer open', 409, 'OFFER_GONE');
    const created = await tx.deliveryOffer.create({
      data: { orderId, riderId: riderOffer.riderId, kind: 'CUSTOMER_COUNTER', amount, round: riderOffer.round + 1, expiresAt: new Date(now.getTime() + s.offerTtlMs) }
    });
    await event(tx, orderId, 'CUSTOMER', 'COUNTERED', { riderId: riderOffer.riderId, amount });
    return created;
  });
  const uid = await riderUserId(riderOffer.riderId);
  if (uid) await notifyUsers([uid], 'Customer counteroffer', `The customer offers ${naira(amount)} for order ${shortId(orderId)}. Accept, decline or counter.`, orderId);
  return counter;
}

/** The customer raises the fare every rider sees, and/or switches auto-accept. Nothing is charged until a fare is agreed. */
export async function updateCustomerFare(orderId: string, userId: string, input: { amount?: number; autoAccept?: boolean }) {
  const order = await customerOrder(orderId, userId);
  assertNegotiating(order);
  const data: Prisma.OrderUpdateManyMutationInput = {};
  if (input.amount != null) {
    checkRaise(input.amount, { customerFare: order.customerFare ?? order.paidFare ?? order.deliveryFee, maxFare: maxFareOf(order) });
    data.customerFare = input.amount;
  }
  // Riders name the price in OPEN mode: there is no fare to auto-accept.
  if (input.autoAccept != null && order.fareMode === 'OFFER') data.autoAcceptFare = input.autoAccept;
  if (!Object.keys(data).length) return negotiationView(orderId, userId);
  const { count } = await prisma.order.updateMany({ where: { id: orderId, status: 'ACCEPTED', riderId: null, fareStatus: 'NEGOTIATING' }, data });
  if (count === 0) throw new NegotiationError('This order is not taking offers right now', 409, 'NOT_NEGOTIATING');
  if (input.amount != null) {
    await event(prisma, orderId, 'CUSTOMER', 'FARE_RAISED', { amount: input.amount });
    await alertRidersNear(orderId).catch(() => 0);
  }
  return negotiationView(orderId, userId);
}

// ── Top-ups ──────────────────────────────────────────────────────────────────

/** Opens the payment for the difference between the agreed fare and what the customer paid. */
export async function startTopUp(orderId: string, userId: string, opts: { paymentProvider?: string; platform: 'app' | 'web' }) {
  const order = await customerOrder(orderId, userId);
  if (order.fareStatus !== 'AWAITING_TOPUP' || order.agreedFare == null) throw new NegotiationError('Nothing to pay on this order', 409, 'NO_TOPUP');
  if (order.topUpDueAt && order.topUpDueAt <= new Date()) throw new NegotiationError('The time to pay has run out. The order is looking for a rider again', 409, 'TOPUP_LAPSED');

  // A payment already made but not yet confirmed counts first.
  const pending = await prisma.deliveryTopUp.findMany({ where: { orderId, status: 'PENDING' }, select: { reference: true } });
  for (const p of pending) {
    if ((await verifyTopUp(p.reference).catch(() => 'pending')) === 'paid') return { paid: true as const };
  }
  const fresh = await customerOrder(orderId, userId);
  const due = fresh.agreedFare != null ? topUpFor(fresh.agreedFare, fresh.paidFare ?? fresh.deliveryFee, fresh.freeDeliveryUsed) : 0;
  if (fresh.fareStatus !== 'AWAITING_TOPUP' || due <= 0) return { paid: true as const };

  const gateway = resolveGateway(opts.paymentProvider);
  if (!gateway) throw new NegotiationError('That payment method is not available', 400, 'GATEWAY');
  const customer = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true, phone: true } });
  if (!customer) throw new NegotiationError('Account not found', 404, 'NOT_FOUND');

  const reference = `DLV-${randomUUID()}`;
  const accepted = await prisma.deliveryOffer.findFirst({ where: { orderId, status: 'ACCEPTED' }, orderBy: { respondedAt: 'desc' }, select: { id: true } });
  const topUp = await prisma.deliveryTopUp.create({
    data: { orderId, offerId: accepted?.id ?? null, amount: due, paymentProvider: gateway.id, reference }
  });
  try {
    const started = await gateway.initialize({
      reference,
      amountNaira: due,
      customer: { email: customer.email, name: customer.name, phone: customer.phone },
      callbackUrl: opts.platform === 'app' ? CALLBACK_URL : `${webBase()}/dashboard/orders?order=${orderId}&topup=${topUp.id}`,
      meta: { orderId, supplierName: '4FG delivery', cylinderSize: `Delivery fare top-up ${shortId(orderId)}` }
    });
    if (started.reference !== reference) await prisma.deliveryTopUp.update({ where: { id: topUp.id }, data: { reference: started.reference } });
    await event(prisma, orderId, 'CUSTOMER', 'TOPUP_STARTED', { amount: due });
    return { paid: false as const, topUpId: topUp.id, reference: started.reference, authorizationUrl: started.authorizationUrl, amount: due };
  } catch (err) {
    await prisma.deliveryTopUp.delete({ where: { id: topUp.id } }).catch(() => {});
    throw new NegotiationError(err instanceof GatewayError ? err.message : 'Could not start the payment', 502, 'GATEWAY');
  }
}

/** Checks a top-up with its own gateway (amount included) and applies it once. */
export async function verifyTopUp(reference: string, customerId?: string): Promise<'paid' | 'pending' | 'failed'> {
  const t = await prisma.deliveryTopUp.findFirst({
    where: { reference, ...(customerId ? { order: { consumerId: customerId } } : {}) },
    select: { id: true, status: true, amount: true, paymentProvider: true }
  });
  if (!t) throw new NegotiationError('Payment not found', 404, 'NOT_FOUND');
  if (t.status === 'PAID') return 'paid';
  const gateway = getGateway(t.paymentProvider);
  if (!gateway) throw new NegotiationError('Verification failed', 502, 'GATEWAY');
  const result = await gateway.verify(reference, t.amount);
  if (result.state === 'pending') return 'pending';
  if (result.state !== 'paid') {
    if (result.state === 'amount_mismatch') console.error('[bidding] top-up amount mismatch', { topUpId: t.id });
    await prisma.deliveryTopUp.updateMany({ where: { id: t.id, status: 'PENDING' }, data: { status: 'FAILED', gatewayStatus: result.status ?? result.state } });
    return 'failed';
  }
  await applyTopUp(t.id, result.status ?? 'success');
  return 'paid';
}

/**
 * Applies a paid top-up exactly once. While the order is still in the pool the money raises what the
 * customer has paid (fee and total), and an order waiting for it is locked. If it lands after the
 * order moved on (cancelled, collected, already fully paid) nothing on the order changes and a refund
 * ticket is opened instead, so no payment is ever lost or silently kept.
 */
export async function applyTopUp(topUpId: string, gatewayStatus = 'success') {
  const now = new Date();
  const outcome = await prisma.$transaction(async (tx) => {
    const took = await tx.deliveryTopUp.updateMany({
      where: { id: topUpId, status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'PAID', paidAt: now, gatewayStatus }
    });
    if (took.count === 0) return null;
    const t = (await tx.deliveryTopUp.findUnique({ where: { id: topUpId }, select: { orderId: true, amount: true, reference: true } }))!;
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${t.orderId} FOR UPDATE`;
    const o = (await tx.order.findUnique({
      where: { id: t.orderId },
      select: { status: true, fareStatus: true, paidFare: true, deliveryFee: true, customerFare: true, agreedFare: true, riderId: true, consumerId: true }
    }))!;
    const paid = o.paidFare ?? o.deliveryFee;
    const stillOpen = o.status === 'ACCEPTED' && (o.fareStatus === 'NEGOTIATING' || o.fareStatus === 'AWAITING_TOPUP' || o.fareStatus === 'EXPIRED');
    const alreadyCovered = o.fareStatus === 'AWAITING_TOPUP' && o.agreedFare != null && paid >= o.agreedFare;
    if (!stillOpen || alreadyCovered) return { kind: 'REFUND' as const, ...t, consumerId: o.consumerId };

    const newPaid = Math.round((paid + t.amount) * 100) / 100;
    const locks = o.fareStatus === 'AWAITING_TOPUP' && o.agreedFare != null && newPaid >= o.agreedFare;
    await tx.order.update({
      where: { id: t.orderId },
      data: {
        paidFare: newPaid,
        deliveryFee: { increment: t.amount },
        totalAmount: { increment: t.amount },
        customerFare: Math.max(o.customerFare ?? newPaid, newPaid),
        ...(locks ? { fareStatus: 'LOCKED', fareLockedAt: now, topUpDueAt: null } : {})
      }
    });
    await event(tx, t.orderId, 'CUSTOMER', 'TOPUP_PAID', { amount: t.amount, note: locks ? 'Fare confirmed' : null });
    return { kind: locks ? ('LOCKED' as const) : ('CREDITED' as const), ...t, consumerId: o.consumerId, riderId: o.riderId };
  });
  if (!outcome) return;

  const ref = shortId(outcome.orderId);
  if (outcome.kind === 'LOCKED') {
    const uid = outcome.riderId ? await riderUserId(outcome.riderId) : null;
    if (uid) await notifyUsers([uid], 'Fare paid: go to pickup', `The customer paid for order ${ref}. Collect it now.`, outcome.orderId);
    await notifyUsers([outcome.consumerId], 'Fare confirmed', `Thanks. Your rider is on the way to collect order ${ref}.`, outcome.orderId);
  } else if (outcome.kind === 'REFUND') {
    const customer = await prisma.user.findUnique({ where: { id: outcome.consumerId }, select: { name: true, email: true } });
    try {
      await createTicket({
        subject: `Refund needed: delivery top-up for order ${ref}`,
        message: [
          `A delivery fare top-up of ${naira(outcome.amount)} (ref ${outcome.reference}) was paid after order ${outcome.orderId} had moved on (cancelled, collected, or already paid in full).`,
          'Nothing on the order was changed. Refund the customer this amount, then reply to them on this ticket and resolve it.'
        ].join('\n\n'),
        requesterName: customer?.name ?? 'Customer',
        requesterEmail: customer?.email ?? 'unknown@4fgmonitor.com',
        channel: 'ADMIN',
        category: 'PAYMENT',
        priority: 'HIGH',
        orderId: outcome.orderId,
        author: 'SYSTEM'
      });
    } catch (err) {
      console.error('[bidding] refund ticket for a late top-up could not be opened', { orderId: outcome.orderId, err });
    }
  }
}

// ── Pool claim hooks (routes/rider.ts, lib/dispatch.ts) ─────────────────────

/** After a direct claim of a closed negotiation: the fare is the one paid. */
export async function lockAfterDirectClaim(orderId: string) {
  const { count } = await prisma.order.updateMany({
    where: { id: orderId, fareStatus: 'EXPIRED' },
    data: { fareStatus: 'LOCKED', fareLockedAt: new Date() }
  });
  if (count) {
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { paidFare: true, deliveryFee: true, riderId: true } });
    await prisma.order.update({ where: { id: orderId }, data: { agreedFare: o?.paidFare ?? o?.deliveryFee ?? null } });
    await event(prisma, orderId, 'RIDER', 'LOCKED', { riderId: o?.riderId, amount: o?.paidFare ?? o?.deliveryFee });
  }
}

/** An admin put a rider on the order: whatever was being negotiated ends at the fare paid. */
export async function lockForAdmin(orderId: string, riderId: string) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { fareMode: true, paidFare: true, deliveryFee: true } });
  if (!o || o.fareMode === 'FIXED') return;
  const now = new Date();
  await prisma.order.update({
    where: { id: orderId },
    data: { fareStatus: 'LOCKED', fareLockedAt: now, topUpDueAt: null, agreedFare: o.paidFare ?? o.deliveryFee }
  });
  await prisma.deliveryOffer.updateMany({ where: { orderId, status: 'OPEN' }, data: { status: 'SUPERSEDED', respondedAt: now } });
  await event(prisma, orderId, 'ADMIN', 'LOCKED', { riderId, amount: o.paidFare ?? o.deliveryFee, note: 'Assigned by 4FG at the fare paid' });
}

/** Closes the negotiation of a cancelled order and returns its paid top-ups (for the refund ticket). Never throws. */
export async function closeOffersOnCancel(orderId: string): Promise<{ amount: number; reference: string; paymentProvider: string }[]> {
  try {
    await prisma.deliveryOffer.updateMany({ where: { orderId, status: 'OPEN' }, data: { status: 'EXPIRED', respondedAt: new Date() } });
    return await prisma.deliveryTopUp.findMany({ where: { orderId, status: 'PAID' }, select: { amount: true, reference: true, paymentProvider: true } });
  } catch (err) {
    console.error('[bidding] could not close offers on cancel', { orderId, err });
    return [];
  }
}

// ── Background ───────────────────────────────────────────────────────────────

let tickCount = 0;

/** One pass: expire offers, lapse unpaid top-ups, close negotiation windows, verify pending top-ups. */
export async function runNegotiationTick(now = new Date()) {
  tickCount++;
  const s = await settings();

  // Offers past their time, or left open on an order that is no longer negotiating.
  await prisma.deliveryOffer.updateMany({ where: { status: 'OPEN', expiresAt: { lte: now } }, data: { status: 'EXPIRED', respondedAt: now } });
  await prisma.deliveryOffer.updateMany({
    where: { status: 'OPEN', order: { OR: [{ fareStatus: { not: 'NEGOTIATING' } }, { fareStatus: null }, { riderId: { not: null } }] } },
    data: { status: 'SUPERSEDED', respondedAt: now }
  });

  // Top-ups not paid in time: the rider is released and the order is negotiated again.
  const lapsed = await prisma.order.findMany({
    where: { fareStatus: 'AWAITING_TOPUP', topUpDueAt: { lte: now } },
    select: { id: true, riderId: true, consumerId: true },
    take: 50
  });
  for (const o of lapsed) {
    // A payment that went through but was never confirmed counts before anything is undone.
    const pending = await prisma.deliveryTopUp.findMany({ where: { orderId: o.id, status: 'PENDING' }, select: { reference: true } });
    for (const p of pending) await verifyTopUp(p.reference).catch(() => 'pending');
    const { count } = await prisma.order.updateMany({
      where: { id: o.id, fareStatus: 'AWAITING_TOPUP', topUpDueAt: { lte: now }, status: 'ACCEPTED' },
      data: { riderId: null, assignedAt: null, poolEnteredAt: now, fareStatus: 'NEGOTIATING', agreedFare: null, topUpDueAt: null, negotiationExpiresAt: new Date(now.getTime() + s.windowMs) }
    });
    if (!count) continue;
    await event(prisma, o.id, 'SYSTEM', 'TOPUP_LAPSED', { riderId: o.riderId });
    const uid = o.riderId ? await riderUserId(o.riderId) : null;
    if (uid) await notifyUsers([uid], 'Job released', `The customer did not pay the fare difference for order ${shortId(o.id)} in time. You're free to take another job.`, o.id);
    await notifyUsers([o.consumerId], 'Fare not confirmed', `The fare difference for order ${shortId(o.id)} was not paid in time, so we're finding you a rider again.`, o.id);
    await alertRidersNear(o.id).catch(() => 0);
  }

  // Negotiation windows that ran out: any rider may now take the job at the fare paid.
  const closing = await prisma.order.findMany({
    where: { fareStatus: 'NEGOTIATING', negotiationExpiresAt: { lte: now }, riderId: null },
    select: { id: true, consumerId: true, paidFare: true, deliveryFee: true },
    take: 100
  });
  for (const o of closing) {
    const { count } = await prisma.order.updateMany({
      where: { id: o.id, fareStatus: 'NEGOTIATING', negotiationExpiresAt: { lte: now }, riderId: null },
      data: { fareStatus: 'EXPIRED' }
    });
    if (!count) continue;
    await prisma.deliveryOffer.updateMany({ where: { orderId: o.id, status: 'OPEN' }, data: { status: 'EXPIRED', respondedAt: now } });
    await event(prisma, o.id, 'SYSTEM', 'WINDOW_CLOSED', { amount: o.paidFare ?? o.deliveryFee });
    await notifyUsers([o.consumerId], 'Still finding a rider',
      `No fare was agreed for order ${shortId(o.id)} yet. The first rider to accept ${naira(o.paidFare ?? o.deliveryFee)} will deliver it.`, o.id);
  }

  // Top-ups the customer paid but never came back to confirm (every fifth pass; the webhook usually wins).
  if (tickCount % 5 === 0) {
    const stale = await prisma.deliveryTopUp.findMany({
      where: { status: 'PENDING', createdAt: { lte: new Date(now.getTime() - 60_000), gte: new Date(now.getTime() - 48 * 60 * 60_000) } },
      select: { reference: true },
      take: 30
    });
    for (const t of stale) await verifyTopUp(t.reference).catch(() => 'pending');
    await prisma.deliveryTopUp.updateMany({
      where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - 48 * 60 * 60_000) } },
      data: { status: 'FAILED', gatewayStatus: 'abandoned' }
    });
  }
}

let running = false;

/** Every 20 seconds (offers live for minutes). `DELIVERY_BIDDING_WATCHER_ENABLED=false` disables. */
export function startNegotiationWatcher(): void {
  if (process.env.DELIVERY_BIDDING_WATCHER_ENABLED === 'false') return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runNegotiationTick();
    } catch (err) {
      console.error('[bidding] watcher pass failed', err);
    } finally {
      running = false;
    }
  };
  setInterval(tick, 20_000).unref();
}

/** Columns for a new order (routes/orders.ts). */
export function fareColumns(opts: { bidding: boolean; fee: number; guest: boolean; fareMode?: 'OFFER' | 'OPEN'; autoAccept?: boolean }) {
  if (!opts.bidding) return { fareMode: 'FIXED' as const, customerFare: opts.fee, paidFare: opts.fee };
  // Guests have no screen to choose a rider on: the first rider to accept their fare takes it.
  const mode = opts.fareMode === 'OPEN' && !opts.guest ? ('OPEN' as const) : ('OFFER' as const);
  return {
    fareMode: mode,
    customerFare: opts.fee,
    paidFare: opts.fee,
    autoAcceptFare: mode === 'OPEN' ? false : opts.guest ? true : (opts.autoAccept ?? true)
  };
}
