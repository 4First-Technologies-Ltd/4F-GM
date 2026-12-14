import { prisma } from './prisma';

/**
 * Admin views of open bidding (lib/deliveryNegotiation.ts): one order's whole negotiation,
 * and figures over a period. Read-only. No customer contact details; riders by name only.
 */

const LOCK_TYPES = new Set(['LOCKED', 'ACCEPTED']);

/** How an order's fare was settled, read from its events. */
export type BiddingOutcome =
  | 'OPEN' // still negotiating or waiting for the top-up
  | 'CUSTOMER_CHOSE' // the customer picked a rider's offer
  | 'RIDER_TOOK' // first-come on the customer's fare, or the rider accepted the customer's counter
  | 'WINDOW_CLOSED' // nobody agreed in time; a rider took it at the fare paid
  | 'ADMIN' // an admin assigned a rider
  | 'CANCELLED' // cancelled before a fare was agreed
  | 'OTHER';

export function outcomeOf(
  order: { status: string; fareStatus: string | null },
  events: { actor: string; type: string }[]
): BiddingOutcome {
  if (order.fareStatus === 'NEGOTIATING' || order.fareStatus === 'AWAITING_TOPUP') {
    return order.status === 'CANCELLED' ? 'CANCELLED' : 'OPEN';
  }
  const lock = [...events].reverse().find((e) => LOCK_TYPES.has(e.type) && e.actor !== 'SYSTEM');
  if (!lock) return order.status === 'CANCELLED' ? 'CANCELLED' : 'OTHER';
  if (lock.actor === 'ADMIN') return 'ADMIN';
  if (lock.actor === 'CUSTOMER') return 'CUSTOMER_CHOSE';
  return events.some((e) => e.type === 'WINDOW_CLOSED') && lock.type === 'LOCKED' ? 'WINDOW_CLOSED' : 'RIDER_TOOK';
}

/** Everything about one order's negotiation, for the order drawer. */
export async function adminNegotiation(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true, status: true, fareMode: true, fareStatus: true, autoAcceptFare: true, paidFare: true, customerFare: true,
      agreedFare: true, deliveryFee: true, deliveryMinFare: true, deliveryDistanceKm: true, freeDeliveryUsed: true,
      negotiationExpiresAt: true, topUpDueAt: true, fareLockedAt: true, acceptedAt: true
    }
  });
  if (!order) return null;
  const [events, offers, topUps] = await Promise.all([
    prisma.deliveryNegotiationEvent.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
      take: 300,
      select: { id: true, actor: true, type: true, riderId: true, amount: true, note: true, createdAt: true }
    }),
    prisma.deliveryOffer.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
      take: 300,
      select: { id: true, riderId: true, kind: true, amount: true, round: true, status: true, expiresAt: true, respondedAt: true, createdAt: true }
    }),
    prisma.deliveryTopUp.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, amount: true, status: true, paymentProvider: true, reference: true, gatewayStatus: true, paidAt: true, createdAt: true }
    })
  ]);
  const riderIds = [...new Set([...events.map((e) => e.riderId), ...offers.map((o) => o.riderId)].filter((x): x is string => !!x))];
  const riders = await prisma.riderProfile.findMany({ where: { id: { in: riderIds } }, select: { id: true, user: { select: { name: true } } } });
  const names = new Map(riders.map((r) => [r.id, r.user.name]));
  const name = (id: string | null) => (id ? (names.get(id) ?? 'Unknown rider') : null);

  return {
    fare: { ...order, outcome: order.fareMode && order.fareMode !== 'FIXED' ? outcomeOf(order, events) : null },
    events: events.map((e) => ({ ...e, riderName: name(e.riderId) })),
    offers: offers.map((o) => ({ ...o, riderName: name(o.riderId) })),
    topUps
  };
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round = (n: number | null, dp = 0) => (n == null ? null : Math.round(n * 10 ** dp) / 10 ** dp);

/** Bidding figures for negotiated orders placed in the last `days` days. */
export async function biddingStats(days: number, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const orders = await prisma.order.findMany({
    where: { fareMode: { in: ['OFFER', 'OPEN'] }, createdAt: { gte: since } },
    select: {
      id: true, status: true, fareMode: true, fareStatus: true, autoAcceptFare: true, paidFare: true, agreedFare: true,
      deliveryFee: true, freeDeliveryUsed: true, acceptedAt: true, fareLockedAt: true
    },
    take: 5000,
    orderBy: { createdAt: 'desc' }
  });
  const ids = orders.map((o) => o.id);
  const [events, offers, topUps] = ids.length
    ? await Promise.all([
        prisma.deliveryNegotiationEvent.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, actor: true, type: true } }),
        prisma.deliveryOffer.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, riderId: true, kind: true } }),
        prisma.deliveryTopUp.findMany({ where: { orderId: { in: ids } }, select: { status: true, amount: true } })
      ])
    : [[], [], []];

  const byOrder = new Map<string, { actor: string; type: string }[]>();
  for (const e of events) byOrder.set(e.orderId, [...(byOrder.get(e.orderId) ?? []), e]);

  const outcomes: Record<BiddingOutcome, number> = { OPEN: 0, CUSTOMER_CHOSE: 0, RIDER_TOOK: 0, WINDOW_CLOSED: 0, ADMIN: 0, CANCELLED: 0, OTHER: 0 };
  const paid: number[] = [];
  const agreed: number[] = [];
  const uplifts: number[] = [];
  const minutesToRider: number[] = [];
  let aboveAsked = 0;
  let freeAbsorbed = 0;
  for (const o of orders) {
    outcomes[outcomeOf(o, byOrder.get(o.id) ?? [])]++;
    if (o.agreedFare == null || !o.fareLockedAt) continue;
    const p = o.paidFare ?? o.deliveryFee;
    paid.push(p);
    agreed.push(o.agreedFare);
    if (o.agreedFare > p) {
      aboveAsked++;
      uplifts.push(((o.agreedFare - p) / p) * 100);
      if (o.freeDeliveryUsed) freeAbsorbed += o.agreedFare - p;
    }
    if (o.acceptedAt) minutesToRider.push((o.fareLockedAt.getTime() - o.acceptedAt.getTime()) / 60_000);
  }

  const riderOffers = offers.filter((o) => o.kind !== 'CUSTOMER_COUNTER');
  const settled = agreed.length;
  return {
    days,
    since,
    orders: orders.length,
    capped: orders.length === 5000,
    modes: { OFFER: orders.filter((o) => o.fareMode === 'OFFER').length, OPEN: orders.filter((o) => o.fareMode === 'OPEN').length },
    firstComeShare: orders.length ? round((orders.filter((o) => o.fareMode === 'OFFER' && o.autoAcceptFare).length / orders.length) * 100) : null,
    outcomes,
    settled,
    avgPaidFare: round(avg(paid)),
    avgAgreedFare: round(avg(agreed)),
    /** Of the settled orders, the share agreed above what was paid at checkout, and by how much on average. */
    aboveAskedShare: settled ? round((aboveAsked / settled) * 100) : null,
    avgUpliftPercent: round(avg(uplifts), 1),
    medianMinutesToRider: round(median(minutesToRider), 1),
    offersPerOrder: orders.length ? round(riderOffers.length / orders.length, 1) : null,
    ridersBidding: new Set(riderOffers.map((o) => o.riderId)).size,
    riderCounters: offers.filter((o) => o.kind === 'RIDER_COUNTER').length,
    customerCounters: offers.filter((o) => o.kind === 'CUSTOMER_COUNTER').length,
    topUps: {
      started: topUps.length,
      paid: topUps.filter((t) => t.status === 'PAID').length,
      failed: topUps.filter((t) => t.status === 'FAILED').length,
      lapsed: events.filter((e) => e.type === 'TOPUP_LAPSED').length,
      paidAmount: topUps.filter((t) => t.status === 'PAID').reduce((a, t) => a + t.amount, 0)
    },
    /** Extra fare 4FG covered for free-delivery customers who agreed above what their credit was booked at. */
    freeDeliveryAbsorbed: freeAbsorbed
  };
}
