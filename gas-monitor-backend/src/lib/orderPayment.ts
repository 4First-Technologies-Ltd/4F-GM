import { prisma } from './prisma';
import { GatewayError, getGateway } from './gateways';
import { afterOrderPaid } from './dispatch';
import { refundFreeDeliveryCredit, rewardReferralOnFirstPaidOrder } from './referrals';

/**
 * Moves a paid order PENDING → CONFIRMED. Only a PENDING order moves (a later
 * verify call can no longer drag a delivered or cancelled order backwards), so
 * it is safe to call from the client verify route, a webhook and the reconcile
 * job at the same time. Only the call that wins runs the after-payment step
 * (PIN email, vendor alert, platform orders into the job pool).
 */
export async function confirmOrder(orderId: string, paystackStatus = 'success') {
  const data = { status: 'CONFIRMED' as const, paystackStatus, confirmedAt: new Date() };
  let { count } = await prisma.order.updateMany({ where: { id: orderId, status: 'PENDING' }, data });
  let revived = false;
  if (count === 0) {
    // An order we expired as unpaid is brought back if the payment turns out to have gone through.
    ({ count } = await prisma.order.updateMany({ where: { id: orderId, status: 'CANCELLED', paystackStatus: EXPIRED_STATUS }, data }));
    revived = count > 0;
  }
  if (count > 0) await afterOrderPaid(orderId);
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (count > 0 && order?.consumerId) {
    // The expiry gave a free delivery back: take it again now that the order is paid after all.
    if (revived && order.freeDeliveryUsed) {
      await prisma.user
        .updateMany({ where: { id: order.consumerId, freeDeliveryCredits: { gt: 0 } }, data: { freeDeliveryCredits: { decrement: 1 } } })
        .catch(() => {});
    }
    await rewardReferralOnFirstPaidOrder(order.consumerId, orderId);
  }
  return order;
}

/** `paystackStatus` of an order cancelled because it was never paid (see expireUnpaidOrders). */
export const EXPIRED_STATUS = 'expired_unpaid';

/**
 * Asks the order's own gateway whether it is paid (amount included) and confirms
 * it if so. Returns true only when the order is paid in full. Never trusts a
 * webhook body or redirect: this is the check that counts.
 */
export async function verifyAndConfirm(order: {
  id: string;
  paymentProvider: string;
  paystackRef: string | null;
  totalAmount: number;
}): Promise<boolean> {
  if (!order.paystackRef) return false;
  const gateway = getGateway(order.paymentProvider);
  if (!gateway) return false;
  const result = await gateway.verify(order.paystackRef, order.totalAmount);
  if (result.state === 'amount_mismatch') {
    console.error('[payments] amount mismatch, order not confirmed', { orderId: order.id, gateway: gateway.id });
    return false;
  }
  if (result.state !== 'paid') return false;
  await confirmOrder(order.id);
  return true;
}

/** Gateways with no (or optional) server-to-server confirmation: a paid-and-closed-app order is picked up here. */
const RECONCILED = ['PAYFONTE', 'MYIMO'];
const MIN_AGE_MS = 2 * 60_000; // the customer may still be on the payment page
const MAX_AGE_MS = 48 * 60 * 60_000; // older than this is abandoned
const BATCH = 50;

/** One pass over stale PENDING orders. Returns how many were confirmed. */
export async function reconcilePendingOrders(now = new Date()): Promise<number> {
  const orders = await prisma.order.findMany({
    where: {
      // Expired-unpaid orders too, so a payment that landed after the expiry still confirms.
      OR: [{ status: 'PENDING' }, { status: 'CANCELLED', paystackStatus: EXPIRED_STATUS }],
      paymentProvider: { in: RECONCILED },
      paystackRef: { not: null },
      createdAt: { lt: new Date(now.getTime() - MIN_AGE_MS), gt: new Date(now.getTime() - MAX_AGE_MS) }
    },
    orderBy: { createdAt: 'desc' },
    take: BATCH,
    select: { id: true, paymentProvider: true, paystackRef: true, totalAmount: true }
  });

  let confirmed = 0;
  for (const order of orders) {
    try {
      if (await verifyAndConfirm(order)) confirmed++;
    } catch (err) {
      // An outage on one gateway must not stop the rest; the next pass retries.
      if (!(err instanceof GatewayError)) console.error('[reconcile] unexpected error', { orderId: order.id, err });
    }
  }
  if (confirmed) console.warn(`[reconcile] confirmed ${confirmed} paid order(s) the app never verified`);
  return confirmed;
}

/**
 * How long an unpaid order may wait (GoBuyMe's staleOrderJob). Env ORDER_PENDING_TTL_MIN,
 * default 60; anything under 30 is ignored so a typo cannot cancel people mid-payment.
 */
export function pendingTtlMs(): number {
  const n = Number(process.env.ORDER_PENDING_TTL_MIN);
  return (Number.isFinite(n) && n >= 30 ? n : 60) * 60_000;
}

/**
 * Cancels orders still unpaid after the TTL, so an abandoned checkout stops
 * showing as an open order (and stops blocking account deletion and branch
 * closing). Every gateway is asked first: a paid one is confirmed instead.
 * Cancelled ones get `paystackStatus = expired_unpaid`, and confirmOrder still
 * accepts them, so a payment that lands later revives the order.
 * Returns how many were cancelled.
 */
export async function expireUnpaidOrders(now = new Date()): Promise<number> {
  const orders = await prisma.order.findMany({
    where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - pendingTtlMs()) } },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
    select: { id: true, paymentProvider: true, paystackRef: true, totalAmount: true, createdAt: true, freeDeliveryUsed: true, consumerId: true }
  });

  let expired = 0;
  for (const order of orders) {
    try {
      if (order.paystackRef && (await verifyAndConfirm(order))) continue;
    } catch (err) {
      // The gateway could not answer: leave the order for the next pass rather than cancel a payment
      // we could not check, up to MAX_AGE (a late payment still revives it after that).
      if (!(err instanceof GatewayError)) console.error('[expire] unexpected error', { orderId: order.id, err });
      if (now.getTime() - order.createdAt.getTime() < MAX_AGE_MS) continue;
    }
    const { count } = await prisma.order.updateMany({
      where: { id: order.id, status: 'PENDING' },
      data: { status: 'CANCELLED', paystackStatus: EXPIRED_STATUS }
    });
    expired += count;
    // The free delivery it would have used goes back to the customer.
    if (count > 0 && order.freeDeliveryUsed) await refundFreeDeliveryCredit(order.consumerId).catch(() => {});
  }
  if (expired) console.warn(`[expire] cancelled ${expired} order(s) that were never paid`);
  return expired;
}

let running = false;

/** Runs the reconcile pass (then the unpaid-order expiry) every 5 minutes. Assumes a single backend instance (confirmation is idempotent either way). */
export function startOrderReconciler(): void {
  if (process.env.ORDER_RECONCILE_ENABLED === 'false') return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await reconcilePendingOrders();
      if (process.env.ORDER_EXPIRY_ENABLED !== 'false') await expireUnpaidOrders();
    } catch (err) {
      console.error('[reconcile] pass failed', err);
    } finally {
      running = false;
    }
  };
  setInterval(tick, 5 * 60_000).unref();
}
