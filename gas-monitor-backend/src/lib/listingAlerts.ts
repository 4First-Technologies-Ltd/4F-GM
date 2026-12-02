// Type-only: loading @prisma/client at runtime reads .env, which this module must not do on import.
import type { ListingAlertKind } from '@prisma/client';
import { prisma } from './prisma';
import { liveVendorWhere } from './billing';
import { sendExpoPush } from './expoPush';

/**
 * Back-in-stock and price-drop alerts on marketplace listings.
 *
 * A customer asks on a listing they can see. BACK_IN_STOCK only makes sense while it is out of
 * stock; PRICE_DROP remembers the headline price then (₦/kg gas, ₦ each accessory). A pass every
 * 10 minutes (runListingAlerts) finds alerts whose condition now holds on a listing customers can
 * see and order from, tells the customer once (in-app, kind LISTING with the listing id, plus push)
 * and marks the alert sent. A pass, rather than hooks on every write, catches every way a listing
 * changes: vendor edit, manager stock switch, admin, an order cancellation putting stock back.
 */

export class AlertError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'ALERT_ERROR') {
    super(message);
  }
}

export const MAX_ALERTS_PER_USER = 50;

const headline = (l: { kind: string; pricePerKg: number; price: number | null }) => (l.kind === 'ACCESSORY' ? l.price ?? 0 : l.pricePerKg);

const visible = (now = new Date()) => ({
  vendor: liveVendorWhere(now),
  OR: [{ branchId: null }, { branch: { isActive: true, suspendedAt: null } }]
});

/** Arms (or re-arms) an alert. Returns the alert. */
export async function subscribe(userId: string, listingId: string, kind: ListingAlertKind) {
  const listing = await prisma.gasListing.findFirst({
    where: { id: listingId, ...visible() },
    select: { id: true, kind: true, inStock: true, stockQty: true, pricePerKg: true, price: true }
  });
  if (!listing) throw new AlertError('This listing is no longer available', 404, 'NOT_FOUND');
  const soldOut = !listing.inStock || (listing.stockQty != null && listing.stockQty <= 0);
  if (kind === 'BACK_IN_STOCK' && !soldOut) throw new AlertError('This is in stock now', 409, 'IN_STOCK');
  const count = await prisma.listingAlert.count({ where: { userId, notifiedAt: null } });
  if (count >= MAX_ALERTS_PER_USER) throw new AlertError(`You can have up to ${MAX_ALERTS_PER_USER} alerts at once`, 409, 'ALERT_LIMIT');
  const price = headline(listing);
  return prisma.listingAlert.upsert({
    where: { userId_listingId_kind: { userId, listingId, kind } },
    create: { userId, listingId, kind, priceAtSubscribe: price },
    update: { priceAtSubscribe: price, notifiedAt: null, createdAt: new Date() }
  });
}

export async function unsubscribe(userId: string, listingId: string, kind: ListingAlertKind) {
  await prisma.listingAlert.deleteMany({ where: { userId, listingId, kind } });
}

/** Pure rule (tested): is this alert due now? */
export function alertDue(
  alert: { kind: ListingAlertKind; priceAtSubscribe: number },
  listing: { kind: string; inStock: boolean; stockQty: number | null; pricePerKg: number; price: number | null }
): boolean {
  const inStock = listing.inStock && (listing.stockQty == null || listing.stockQty > 0);
  if (alert.kind === 'BACK_IN_STOCK') return inStock;
  const now = headline(listing);
  return inStock && now > 0 && now < alert.priceAtSubscribe;
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

export async function runListingAlerts(now = new Date()): Promise<number> {
  const pending = await prisma.listingAlert.findMany({
    where: { notifiedAt: null, listing: visible(now) },
    take: 500,
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      userId: true,
      kind: true,
      priceAtSubscribe: true,
      listing: {
        select: {
          id: true,
          kind: true,
          inStock: true,
          stockQty: true,
          pricePerKg: true,
          price: true,
          title: true,
          customName: true,
          gasType: true,
          vendor: { select: { businessName: true } }
        }
      }
    }
  });
  let sent = 0;
  for (const a of pending) {
    if (!alertDue(a, a.listing)) continue;
    // Compare-and-set: one message per alert, even with two instances.
    const { count } = await prisma.listingAlert.updateMany({ where: { id: a.id, notifiedAt: null }, data: { notifiedAt: now } });
    if (count === 0) continue;
    const l = a.listing;
    const name = l.kind === 'ACCESSORY' ? l.title ?? 'An item' : l.customName ?? `${l.gasType.charAt(0)}${l.gasType.slice(1).toLowerCase()} gas`;
    const title = a.kind === 'BACK_IN_STOCK' ? 'Back in stock' : 'Price drop';
    const body =
      a.kind === 'BACK_IN_STOCK'
        ? `${name} from ${l.vendor.businessName} is back in stock.`
        : `${name} from ${l.vendor.businessName} is now ${naira(headline(l))}${l.kind === 'ACCESSORY' ? '' : ' per kg'} (was ${naira(a.priceAtSubscribe)}).`;
    try {
      await prisma.notification.create({ data: { userId: a.userId, title, body, kind: 'LISTING', refId: l.id } });
      const tokens = await prisma.pushToken.findMany({ where: { userId: a.userId, user: { pushEnabled: true } }, select: { token: true } });
      if (tokens.length) await sendExpoPush(tokens, title, body, { kind: 'LISTING', listingId: l.id }, 'listing-alert');
      sent++;
    } catch (err) {
      console.warn('[listing-alerts] notice failed', { alertId: a.id, err: (err as Error).message });
    }
  }
  return sent;
}

export function startListingAlerts(): void {
  if (process.env.LISTING_ALERTS_ENABLED === 'false') return;
  const run = () => runListingAlerts().catch((err) => console.error('[listing-alerts] pass failed', { err: (err as Error).message }));
  setTimeout(run, 90_000).unref();
  setInterval(run, 10 * 60_000).unref();
}
