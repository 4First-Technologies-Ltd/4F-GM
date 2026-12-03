import { prisma } from './prisma';
import { sendTelegram } from './opsBriefing';
import { shortId } from './dispatch';
import { EXPIRED_STATUS } from './orderPayment';

/**
 * Order progress posted to the ops Telegram chat (GoBuyMe's orderAlert service, adapted).
 * 4FG has no order-event table, so each minute this reads the lifecycle timestamps
 * (`confirmedAt`, `acceptedAt`, `assignedAt`, `pickedUpAt`, `deliveredAt`, and paid
 * orders that were cancelled) and announces each event once: an `OrderAlert` row per
 * (order, kind) is the guard, so restarts and a second instance never repeat a post.
 * Only events from the last 15 minutes are considered, so a deploy never replays a day.
 *
 * Posts carry the short order reference, the supplier and the amount: never the customer's
 * name, phone or address. Off unless TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are set;
 * ORDER_ALERTS_ENABLED=false turns it off.
 */

export type AlertKind = 'PAID' | 'ACCEPTED' | 'RIDER_ASSIGNED' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';

const LOOKBACK_MS = 15 * 60_000;

const LABEL: Record<AlertKind, string> = {
  PAID: '🧾 Paid, waiting for the vendor',
  ACCEPTED: '✅ Accepted, in the rider pool',
  RIDER_ASSIGNED: '🛵 Rider took the job',
  PICKED_UP: '📦 Picked up',
  DELIVERED: '🎉 Delivered',
  CANCELLED: '❌ Cancelled after payment'
};

export interface OrderEventRow {
  status: string;
  paystackStatus: string | null;
  riderId: string | null;
  confirmedAt: Date | null;
  acceptedAt: Date | null;
  assignedAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  updatedAt: Date;
}

/** Pure rule, tested: the events this order had since `since`. */
export function eventsOf(o: OrderEventRow, since: Date): AlertKind[] {
  const after = (d: Date | null) => !!d && d >= since;
  const out: AlertKind[] = [];
  if (after(o.confirmedAt)) out.push('PAID');
  if (after(o.acceptedAt)) out.push('ACCEPTED');
  if (o.riderId && after(o.assignedAt)) out.push('RIDER_ASSIGNED');
  if (after(o.pickedUpAt)) out.push('PICKED_UP');
  if (after(o.deliveredAt)) out.push('DELIVERED');
  // Only cancellations of paid orders matter to ops; an unpaid checkout expiring is noise.
  if (o.status === 'CANCELLED' && o.confirmedAt && o.paystackStatus !== EXPIRED_STATUS && after(o.updatedAt)) out.push('CANCELLED');
  return out;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

export async function runOrderAlerts(now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - LOOKBACK_MS);
  const orders = await prisma.order.findMany({
    where: {
      OR: [
        { confirmedAt: { gte: since } },
        { acceptedAt: { gte: since } },
        { assignedAt: { gte: since } },
        { pickedUpAt: { gte: since } },
        { deliveredAt: { gte: since } },
        { status: 'CANCELLED', confirmedAt: { not: null }, updatedAt: { gte: since } }
      ]
    },
    select: {
      id: true,
      status: true,
      paystackStatus: true,
      riderId: true,
      confirmedAt: true,
      acceptedAt: true,
      assignedAt: true,
      pickedUpAt: true,
      deliveredAt: true,
      updatedAt: true,
      totalAmount: true,
      supplierName: true,
      branch: { select: { name: true, isMain: true } }
    },
    take: 300
  });

  const lines: string[] = [];
  for (const o of orders) {
    for (const kind of eventsOf(o, since)) {
      try {
        await prisma.orderAlert.create({ data: { orderId: o.id, kind } });
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') continue; // already announced
        throw err;
      }
      const where = o.branch && !o.branch.isMain ? ` · ${esc(o.branch.name)}` : '';
      lines.push(`${LABEL[kind]}: <b>#${shortId(o.id)}</b> · ${esc(o.supplierName ?? '4FG')}${where} · ${naira(o.totalAmount)}`);
    }
  }
  if (lines.length) {
    const base = (process.env.ADMIN_PANEL_URL ?? 'https://4fgmpanel.4fgmonitor.com').replace(/\/$/, '');
    // One message per pass, so a busy minute is one post, not twenty.
    const shown = lines.slice(0, 30);
    if (lines.length > 30) shown.push(`…and ${lines.length - 30} more`);
    const problem = await sendTelegram([...shown, `${base}/dashboard/orders`].join('\n'));
    if (problem) console.warn('[order-alerts]', problem);
  }
  return lines.length;
}

let running = false;

export function startOrderAlerts(): void {
  if (process.env.ORDER_ALERTS_ENABLED === 'false') return;
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) return;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runOrderAlerts();
    } catch (err) {
      console.error('[order-alerts] pass failed', err);
    } finally {
      running = false;
    }
  }, 60_000).unref();
}
