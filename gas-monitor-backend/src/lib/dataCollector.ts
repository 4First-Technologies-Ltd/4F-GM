/**
 * Fills data_events (Data Collation Framework §25) from the records' own lifecycle
 * timestamps: orders, service bookings, payouts, rider pay, accounts, devices, tickets and
 * reviews. Reading the records rather than hooking every handler means no code path can
 * forget to log, and the same pass backfills history. Every event has a deterministic
 * dedupeKey (`name:entity`), so passes overlap safely and a re-run never duplicates.
 *
 * Live: every 10 minutes over records changed in the last 3 hours (DATA_EVENTS_ENABLED=false
 * stops it). Full: an admin starts it from Data intelligence (POST /api/admin/data/collect),
 * which reads everything and marks what it adds as backfilled.
 */
import type { DataClass, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { kgFromSize } from './cylinderSizes';
import { EVENT_BY_NAME } from './dataEvents';
import { verifyRefills } from './refillVerification';

type Ev = {
  name: string;
  at: Date | null | undefined;
  key: string;
  actorType: string;
  actorId?: string | null;
  customerId?: string | null;
  deviceId?: string | null;
  entityType?: string;
  entityId?: string;
  sourceModule: string;
  status?: string | null;
  state?: string | null;
  city?: string | null;
  classification?: DataClass;
  properties?: Prisma.InputJsonValue;
};

const PAGE = 500;
const LIVE_LOOKBACK_MS = 3 * 60 * 60 * 1000;

export interface CollectResult {
  scanned: number;
  inserted: number;
  bySource: Record<string, { scanned: number; inserted: number }>;
}

async function write(events: Ev[], backfilled: boolean): Promise<number> {
  const data = events
    .filter((e) => e.at instanceof Date && !Number.isNaN(e.at.getTime()))
    .map((e) => {
      const def = EVENT_BY_NAME.get(e.name);
      if (!def) throw new Error(`data event ${e.name} is not in the catalogue (lib/dataEvents.ts)`);
      return {
        name: e.name,
        schemaVersion: def.version,
        occurredAt: e.at as Date,
        actorType: e.actorType,
        actorId: e.actorId ?? null,
        customerId: e.customerId ?? null,
        deviceId: e.deviceId ?? null,
        entityType: e.entityType ?? null,
        entityId: e.entityId ?? null,
        sourceModule: e.sourceModule,
        status: e.status ?? null,
        state: e.state ?? null,
        city: e.city ?? null,
        classification: e.classification ?? def.classification,
        properties: e.properties ?? undefined,
        backfilled,
        dedupeKey: `${e.name}:${e.key}`
      };
    });
  if (data.length === 0) return 0;
  const r = await prisma.dataEvent.createMany({ data, skipDuplicates: true });
  return r.count;
}

/** Walks a table in id order, PAGE rows at a time. */
async function eachPage<T extends { id: string | bigint }>(
  fetch: (cursor: T['id'] | undefined) => Promise<T[]>,
  handle: (rows: T[]) => Promise<void>
): Promise<number> {
  let cursor: T['id'] | undefined;
  let total = 0;
  for (;;) {
    const rows = await fetch(cursor);
    if (rows.length === 0) break;
    total += rows.length;
    await handle(rows);
    if (rows.length < PAGE) break;
    cursor = rows[rows.length - 1].id;
  }
  return total;
}
const page = <C>(cursor: C | undefined) => ({ take: PAGE, ...(cursor !== undefined ? { cursor: { id: cursor }, skip: 1 } : {}), orderBy: { id: 'asc' as const } });

// ── Orders: gas, accessories, 4FG Monitor sales, deliveries, payments ─────────────
export function orderEvents(o: {
  id: string;
  consumerId: string;
  vendorId: string | null;
  branchId: string | null;
  riderId: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  confirmedAt: Date | null;
  acceptedAt: Date | null;
  assignedAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  totalAmount: number;
  deliveryFee: number;
  discountAmount: number;
  paymentProvider: string;
  paystackRef: string | null;
  paystackStatus: string | null;
  cylinderSize: string;
  quantity: number;
  branch: { state: string | null; city: string | null } | null;
  listing: { kind: string } | null;
  items: { kind: string; label: string; quantity: number; lineTotal: number }[];
}): Ev[] {
  const lines = o.items.length
    ? o.items
    : [{ kind: o.listing?.kind ?? 'GAS', label: o.cylinderSize, quantity: o.quantity, lineTotal: o.totalAmount - o.deliveryFee }];
  const monitor = !o.vendorId;
  const hasGas = !monitor && lines.some((l) => l.kind === 'GAS');
  const hasAccessory = !monitor && lines.some((l) => l.kind === 'ACCESSORY');
  const gasKg = lines
    .filter((l) => l.kind === 'GAS')
    .reduce((sum, l) => {
      const kg = kgFromSize(String(l.label).replace(/\((?:loose|swap)\)/i, '').trim());
      return kg == null ? sum : sum + kg * l.quantity;
    }, 0);
  const base = {
    customerId: o.consumerId,
    entityType: 'order',
    entityId: o.id,
    state: o.branch?.state ?? null,
    city: o.branch?.city ?? null,
    status: o.status
  };
  const money = {
    totalAmount: o.totalAmount,
    deliveryFee: o.deliveryFee,
    discountAmount: o.discountAmount,
    gasKg: gasKg || null,
    vendorId: o.vendorId,
    branchId: o.branchId,
    riderId: o.riderId,
    gateway: o.paymentProvider,
    lines: lines.map((l) => ({ kind: l.kind, label: l.label, quantity: l.quantity, lineTotal: l.lineTotal }))
  };
  const k = o.id;
  const out: Ev[] = [];
  const customer = { actorType: 'CUSTOMER', actorId: o.consumerId };
  const system = { actorType: 'SYSTEM' };
  const vendor = { actorType: 'VENDOR' };
  const rider = { actorType: 'RIDER', actorId: o.riderId };
  const cancelled = o.status === 'CANCELLED';
  const expiredUnpaid = cancelled && !o.confirmedAt;

  if (monitor) {
    out.push({ name: 'monitor_order_created', at: o.createdAt, key: k, ...customer, ...base, sourceModule: 'device_sales', properties: money });
    out.push({ name: 'monitor_order_paid', at: o.confirmedAt, key: k, ...system, ...base, sourceModule: 'device_sales' });
    out.push({ name: 'monitor_order_delivered', at: o.deliveredAt, key: k, ...rider, ...base, sourceModule: 'device_sales' });
  }
  if (hasGas) {
    out.push({ name: 'gas_order_created', at: o.createdAt, key: k, ...customer, ...base, sourceModule: 'gas_marketplace', properties: money });
    out.push({ name: 'gas_payment_confirmed', at: o.confirmedAt, key: k, ...system, ...base, sourceModule: 'gas_marketplace' });
    out.push({ name: 'gas_order_accepted', at: o.acceptedAt, key: k, ...vendor, ...base, sourceModule: 'gas_marketplace' });
    out.push({ name: 'gas_order_dispatched', at: o.pickedUpAt, key: k, ...rider, ...base, sourceModule: 'gas_marketplace' });
    out.push({ name: 'gas_order_delivered', at: o.deliveredAt, key: k, ...rider, ...base, sourceModule: 'gas_marketplace' });
    out.push({ name: 'gas_order_completed', at: o.deliveredAt, key: k, ...customer, ...base, sourceModule: 'gas_marketplace' });
    out.push({ name: 'gas_refill_confirmed', at: o.deliveredAt, key: k, ...customer, ...base, sourceModule: 'gas_marketplace', properties: { gasKg: gasKg || null, method: 'customer_pin' } });
    if (cancelled) {
      out.push({ name: 'gas_order_cancelled', at: o.updatedAt, key: k, ...system, ...base, sourceModule: 'gas_marketplace', properties: { afterPayment: !!o.confirmedAt, reason: o.paystackStatus } });
    }
  }
  if (hasAccessory) {
    out.push({
      name: 'accessory_purchased',
      at: o.confirmedAt,
      key: k,
      ...customer,
      ...base,
      sourceModule: 'accessories',
      properties: { lines: lines.filter((l) => l.kind === 'ACCESSORY').map((l) => ({ label: l.label, quantity: l.quantity, lineTotal: l.lineTotal })) }
    });
  }
  // Deliveries (any order a rider carries)
  out.push({ name: 'delivery_assigned', at: o.assignedAt, key: k, ...rider, ...base, sourceModule: 'logistics' });
  out.push({ name: 'delivery_accepted', at: o.assignedAt, key: k, ...rider, ...base, sourceModule: 'logistics' });
  out.push({ name: 'delivery_picked_up', at: o.pickedUpAt, key: k, ...rider, ...base, sourceModule: 'logistics' });
  out.push({ name: 'delivery_in_transit', at: o.pickedUpAt, key: k, ...rider, ...base, sourceModule: 'logistics' });
  out.push({ name: 'delivery_completed', at: o.deliveredAt, key: k, ...rider, ...base, sourceModule: 'logistics', properties: { deliveryFee: o.deliveryFee } });
  if (cancelled && o.assignedAt && !o.deliveredAt) {
    out.push({ name: 'delivery_failed', at: o.updatedAt, key: k, ...rider, ...base, sourceModule: 'logistics' });
  }
  // Payments
  if (o.paystackRef) {
    out.push({ name: 'payment_initiated', at: o.createdAt, key: `order:${k}`, ...customer, ...base, sourceModule: 'payments', properties: { gateway: o.paymentProvider, amount: o.totalAmount } });
  }
  out.push({ name: 'payment_confirmed', at: o.confirmedAt, key: `order:${k}`, ...system, ...base, sourceModule: 'payments', properties: { gateway: o.paymentProvider, amount: o.totalAmount } });
  if (expiredUnpaid) {
    out.push({ name: 'payment_failed', at: o.updatedAt, key: `order:${k}`, ...system, ...base, sourceModule: 'payments', properties: { gateway: o.paymentProvider, reason: o.paystackStatus } });
  }
  return out;
}

async function collectOrders(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  const scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.order.findMany({
        where: since ? { updatedAt: { gte: since } } : {},
        ...page(cursor),
        select: {
          id: true, consumerId: true, vendorId: true, branchId: true, riderId: true, status: true,
          createdAt: true, updatedAt: true, confirmedAt: true, acceptedAt: true, assignedAt: true, pickedUpAt: true, deliveredAt: true,
          totalAmount: true, deliveryFee: true, discountAmount: true, paymentProvider: true, paystackRef: true, paystackStatus: true,
          cylinderSize: true, quantity: true,
          branch: { select: { state: true, city: true } },
          listing: { select: { kind: true } },
          items: { select: { kind: true, label: true, quantity: true, lineTotal: true } }
        }
      }),
    async (rows) => {
      inserted += await write(rows.flatMap((o) => orderEvents(o)), backfilled);
    }
  );
  return { scanned, inserted };
}

// ── Service bookings ─────────────────────────────────────────────────────────────
async function collectServices(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  const scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.serviceRequest.findMany({
        where: since ? { updatedAt: { gte: since } } : {},
        ...page(cursor),
        select: {
          id: true, customerId: true, vendorId: true, branchId: true, status: true, paymentProvider: true, calloutFee: true,
          createdAt: true, updatedAt: true, paidAt: true, acceptedAt: true, startedAt: true, completedAt: true, closedAt: true,
          service: { select: { category: true } },
          branch: { select: { state: true, city: true } }
        }
      }),
    async (rows) => {
      const evs = rows.flatMap((r): Ev[] => {
        const base = {
          customerId: r.customerId, entityType: 'service_request', entityId: r.id, status: r.status,
          state: r.branch?.state ?? null, city: r.branch?.city ?? null, sourceModule: 'services'
        };
        const props = { category: r.service.category, calloutFee: r.calloutFee, vendorId: r.vendorId, branchId: r.branchId };
        const closedBy = r.status === 'DECLINED' || r.status === 'CANCELLED';
        return [
          { name: 'service_requested', at: r.createdAt, key: r.id, actorType: 'CUSTOMER', actorId: r.customerId, ...base, properties: props },
          { name: 'service_booking_accepted', at: r.acceptedAt, key: r.id, actorType: 'VENDOR', ...base },
          { name: 'service_job_started', at: r.startedAt, key: r.id, actorType: 'VENDOR', ...base },
          { name: 'service_job_completed', at: r.completedAt, key: r.id, actorType: 'CUSTOMER', actorId: r.customerId, ...base },
          ...(closedBy ? [{ name: 'service_job_cancelled', at: r.closedAt ?? r.updatedAt, key: r.id, actorType: 'VENDOR', ...base, properties: { outcome: r.status } }] : []),
          { name: 'payment_initiated', at: r.createdAt, key: `service:${r.id}`, actorType: 'CUSTOMER', actorId: r.customerId, ...base, sourceModule: 'payments', properties: { gateway: r.paymentProvider, amount: r.calloutFee } },
          { name: 'payment_confirmed', at: r.paidAt, key: `service:${r.id}`, actorType: 'SYSTEM', ...base, sourceModule: 'payments', properties: { gateway: r.paymentProvider, amount: r.calloutFee } },
          ...(r.status === 'EXPIRED' ? [{ name: 'payment_failed', at: r.closedAt ?? r.updatedAt, key: `service:${r.id}`, actorType: 'SYSTEM', ...base, sourceModule: 'payments' }] : [])
        ];
      });
      inserted += await write(evs, backfilled);
    }
  );
  return { scanned, inserted };
}

// ── Payouts and rider pay ────────────────────────────────────────────────────────
async function collectSettlements(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  let scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.payout.findMany({ where: { status: 'PAID', ...(since ? { updatedAt: { gte: since } } : {}) }, ...page(cursor), select: { id: true, vendorId: true, amount: true, paidAt: true, updatedAt: true } }),
    async (rows) => {
      inserted += await write(
        rows.map((p) => ({
          name: 'settlement_completed', at: p.paidAt ?? p.updatedAt, key: `payout:${p.id}`, actorType: 'SYSTEM', entityType: 'payout', entityId: p.id,
          sourceModule: 'payments', status: 'PAID', properties: { payee: 'vendor', vendorId: p.vendorId, amount: p.amount }
        })),
        backfilled
      );
    }
  );
  scanned += await eachPage(
    (cursor: string | undefined) =>
      prisma.riderEarning.findMany({ where: { status: 'PAID', ...(since ? { updatedAt: { gte: since } } : {}) }, ...page(cursor), select: { id: true, riderId: true, orderId: true, amount: true, paidAt: true, updatedAt: true } }),
    async (rows) => {
      inserted += await write(
        rows.map((p) => ({
          name: 'settlement_completed', at: p.paidAt ?? p.updatedAt, key: `rider:${p.id}`, actorType: 'SYSTEM', entityType: 'rider_earning', entityId: p.id,
          sourceModule: 'payments', status: 'PAID', properties: { payee: 'rider', riderId: p.riderId, orderId: p.orderId, amount: p.amount }
        })),
        backfilled
      );
    }
  );
  return { scanned, inserted };
}

// ── Accounts ─────────────────────────────────────────────────────────────────────
const ACTOR_OF_ROLE: Record<string, string> = {
  CONSUMER: 'CUSTOMER', VENDOR: 'VENDOR', RIDER: 'RIDER', LOGISTICS_COMPANY: 'COMPANY', BRANCH_MANAGER: 'STAFF'
};
const ACTIVITY_EVENT: Record<string, string> = {
  HOUSEHOLD_UPDATED: 'customer_household_updated',
  EMAIL_VERIFIED: 'customer_verified',
  SIGNED_IN: 'customer_logged_in',
  PROFILE_UPDATED: 'customer_profile_updated',
  ACCOUNT_DELETED: 'customer_deactivated'
};

async function collectAccounts(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  let scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.user.findMany({
        where: since ? { updatedAt: { gte: since } } : {},
        ...page(cursor),
        select: { id: true, role: true, createdAt: true, isSuspended: true, suspendedAt: true, googleId: true, appleId: true, emailVerified: true }
      }),
    async (rows) => {
      const evs = rows.flatMap((u): Ev[] => {
        const base = { actorType: ACTOR_OF_ROLE[u.role] ?? 'CUSTOMER', actorId: u.id, customerId: u.id, entityType: 'user', entityId: u.id, sourceModule: 'accounts' };
        const social = !!(u.googleId || u.appleId);
        return [
          { name: 'customer_registered', at: u.createdAt, key: u.id, ...base, properties: { role: u.role, method: social ? 'social' : 'password' } },
          // A Google/Apple account is verified by the provider at creation.
          ...(social && u.emailVerified ? [{ name: 'customer_verified', at: u.createdAt, key: u.id, ...base, properties: { method: 'provider' } }] : []),
          ...(u.isSuspended && u.suspendedAt ? [{ name: 'customer_deactivated', at: u.suspendedAt, key: `suspended:${u.id}:${u.suspendedAt.getTime()}`, ...base, actorType: 'ADMIN', actorId: null, status: 'suspended' }] : [])
        ];
      });
      inserted += await write(evs, backfilled);
    }
  );
  scanned += await eachPage(
    (cursor: string | undefined) =>
      prisma.userActivityLog.findMany({
        where: { action: { in: Object.keys(ACTIVITY_EVENT) }, ...(since ? { createdAt: { gte: since } } : {}) },
        ...page(cursor),
        select: { id: true, userId: true, actorRole: true, action: true, client: true, createdAt: true }
      }),
    async (rows) => {
      inserted += await write(
        rows.map((a) => ({
          name: ACTIVITY_EVENT[a.action],
          at: a.createdAt,
          // One verification per account; sign-ins and edits each count.
          key: a.action === 'EMAIL_VERIFIED' ? a.userId : a.id,
          actorType: ACTOR_OF_ROLE[a.actorRole] ?? 'CUSTOMER',
          actorId: a.userId,
          customerId: a.userId,
          entityType: 'user',
          entityId: a.userId,
          sourceModule: 'accounts',
          status: a.action === 'ACCOUNT_DELETED' ? 'deleted' : null,
          properties: { client: a.client }
        })),
        backfilled
      );
    }
  );
  return { scanned, inserted };
}

// ── Devices ──────────────────────────────────────────────────────────────────────
// Online/offline comes from device_status_changes; NETWORK_RECOVERED would count a reconnect twice.
const DEVICE_EVENT: Record<string, string> = {
  FAULT: 'device_fault_detected',
  TAMPER: 'device_fault_detected',
  TARE_DONE: 'device_tared',
  LOW_BATTERY: 'device_battery_low',
  BOOT: 'device_booted',
  CYLINDER_CHANGED: 'cylinder_changed'
};

async function collectDevices(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  let scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.device.findMany({
        where: since ? { OR: [{ provisionedAt: { gte: since } }, { claimedAt: { gte: since } }] } : {},
        ...page(cursor),
        select: { id: true, ownerId: true, provisionedAt: true, claimedAt: true, fw: true, hwRev: true }
      }),
    async (rows) => {
      const evs = rows.flatMap((d): Ev[] => {
        const base = { deviceId: d.id, entityType: 'device', entityId: d.id, sourceModule: 'devices' };
        return [
          { name: 'device_registered', at: d.provisionedAt, key: d.id, actorType: 'SYSTEM', ...base, properties: { fw: d.fw, hwRev: d.hwRev } },
          { name: 'device_activated', at: d.claimedAt, key: d.id, actorType: 'CUSTOMER', actorId: d.ownerId, customerId: d.ownerId, ...base }
        ];
      });
      inserted += await write(evs, backfilled);
    }
  );
  scanned += await eachPage(
    (cursor: bigint | undefined) =>
      prisma.deviceEvent.findMany({
        where: { code: { in: Object.keys(DEVICE_EVENT) }, ...(since ? { receivedAt: { gte: since } } : {}) },
        ...page(cursor),
        select: { id: true, deviceId: true, t: true, code: true, payload: true, device: { select: { ownerId: true } } }
      }),
    async (rows) => {
      inserted += await write(
        rows.map((e) => ({
          name: DEVICE_EVENT[e.code],
          at: e.t,
          key: `${e.id}`,
          actorType: 'DEVICE',
          actorId: e.deviceId,
          deviceId: e.deviceId,
          customerId: e.device.ownerId,
          entityType: 'device',
          entityId: e.deviceId,
          sourceModule: 'devices',
          status: e.code,
          properties: (e.payload ?? undefined) as Prisma.InputJsonValue | undefined
        })),
        backfilled
      );
    }
  );
  return { scanned, inserted };
}

// ── Support, refunds, reviews ────────────────────────────────────────────────────
async function collectSupport(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  let scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.ticket.findMany({
        where: since ? { updatedAt: { gte: since } } : {},
        ...page(cursor),
        select: { id: true, subject: true, category: true, channel: true, priority: true, requesterId: true, orderId: true, vendorId: true, createdAt: true, resolvedAt: true, firstResponseAt: true, status: true }
      }),
    async (rows) => {
      const evs = rows.flatMap((t): Ev[] => {
        const base = { customerId: t.requesterId, entityType: 'ticket', entityId: t.id, sourceModule: 'support', status: t.status };
        const props = { category: t.category, channel: t.channel, priority: t.priority, orderId: t.orderId, vendorId: t.vendorId };
        // Refund tickets are opened by the platform itself (lib/dispatch.ts, services.ts, deliveryNegotiation.ts).
        const refund = /^Refund needed/i.test(t.subject);
        return [
          { name: 'support_ticket_opened', at: t.createdAt, key: t.id, actorType: t.requesterId ? 'CUSTOMER' : 'SYSTEM', actorId: t.requesterId, ...base, properties: props },
          { name: 'support_ticket_resolved', at: t.resolvedAt, key: t.id, actorType: 'ADMIN', ...base, properties: { firstResponseAt: t.firstResponseAt?.toISOString() ?? null } },
          ...(refund
            ? [
                { name: 'refund_initiated', at: t.createdAt, key: t.id, actorType: 'SYSTEM', ...base, sourceModule: 'payments', properties: { orderId: t.orderId } },
                { name: 'refund_completed', at: t.resolvedAt, key: t.id, actorType: 'ADMIN', ...base, sourceModule: 'payments', properties: { orderId: t.orderId } }
              ]
            : [])
        ];
      });
      inserted += await write(evs, backfilled);
    }
  );
  scanned += await eachPage(
    (cursor: string | undefined) =>
      prisma.review.findMany({
        where: since ? { createdAt: { gte: since } } : {},
        ...page(cursor),
        select: { id: true, orderId: true, consumerId: true, vendorId: true, riderId: true, vendorRating: true, riderRating: true, createdAt: true }
      }),
    async (rows) => {
      inserted += await write(
        rows.map((r) => ({
          name: 'order_review_submitted', at: r.createdAt, key: r.id, actorType: 'CUSTOMER', actorId: r.consumerId, customerId: r.consumerId,
          entityType: 'order', entityId: r.orderId, sourceModule: 'support',
          properties: { vendorId: r.vendorId, riderId: r.riderId, vendorRating: r.vendorRating, riderRating: r.riderRating }
        })),
        backfilled
      );
    }
  );
  scanned += await eachPage(
    (cursor: string | undefined) =>
      prisma.productReview.findMany({
        where: since ? { createdAt: { gte: since } } : {},
        ...page(cursor),
        select: { id: true, orderId: true, listingId: true, consumerId: true, rating: true, createdAt: true }
      }),
    async (rows) => {
      inserted += await write(
        rows.map((r) => ({
          name: 'accessory_review_submitted', at: r.createdAt, key: r.id, actorType: 'CUSTOMER', actorId: r.consumerId, customerId: r.consumerId,
          entityType: 'listing', entityId: r.listingId, sourceModule: 'accessories', properties: { orderId: r.orderId, rating: r.rating }
        })),
        backfilled
      );
    }
  );
  return { scanned, inserted };
}

// ── Phase 2: price/stock history, monitor records, cylinders, safety, refills, browsing ──
const LISTING_EVENT: Record<string, string> = { created: 'listing_created', price: 'listing_price_changed', stock: 'listing_stock_changed', deleted: 'listing_deleted' };

async function collectInventory(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  const branchPlace = new Map<string, { state: string | null; city: string | null }>();
  const scanned = await eachPage(
    (cursor: bigint | undefined) =>
      prisma.listingChange.findMany({ where: { kind: { in: Object.keys(LISTING_EVENT) }, ...(since ? { changedAt: { gte: since } } : {}) }, ...page(cursor) }),
    async (rows) => {
      const missing = [...new Set(rows.map((r) => r.branchId).filter((b): b is string => !!b && !branchPlace.has(b)))];
      if (missing.length) {
        for (const b of await prisma.branch.findMany({ where: { id: { in: missing } }, select: { id: true, state: true, city: true } })) branchPlace.set(b.id, b);
      }
      const evs = rows
        // The stock row written with a new listing is its starting point, not a change.
        .filter((r) => !(r.kind === 'stock' && r.oldValue == null))
        .map((r): Ev => ({
          name: LISTING_EVENT[r.kind],
          at: r.changedAt,
          key: `lc:${r.id}`,
          actorType: 'VENDOR',
          entityType: 'listing',
          entityId: r.listingId,
          sourceModule: 'inventory',
          status: r.kind === 'stock' ? (r.newValue ? 'back_in_stock' : 'out_of_stock') : null,
          state: r.branchId ? branchPlace.get(r.branchId)?.state ?? null : null,
          city: r.branchId ? branchPlace.get(r.branchId)?.city ?? null : null,
          properties: { vendorId: r.vendorId, branchId: r.branchId, old: r.oldValue, new: r.newValue }
        }));
      inserted += await write(evs, backfilled);
    }
  );
  return { scanned, inserted };
}

async function collectDeviceRecords(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  // Online/offline: the first row of a monitor is it coming online for the first time, not a reconnect.
  const first = new Map((await prisma.deviceStatusChange.groupBy({ by: ['deviceId'], _min: { id: true } })).map((g) => [g.deviceId, g._min.id]));
  let scanned = await eachPage(
    (cursor: bigint | undefined) => prisma.deviceStatusChange.findMany({ where: since ? { at: { gte: since } } : {}, ...page(cursor) }),
    async (rows) => {
      const evs = rows
        .filter((r) => !r.online || first.get(r.deviceId) !== r.id)
        .map((r): Ev => ({
          name: r.online ? 'device_reconnected' : 'device_disconnected', at: r.at, key: `st:${r.id}`, actorType: 'DEVICE', actorId: r.deviceId,
          deviceId: r.deviceId, entityType: 'device', entityId: r.deviceId, sourceModule: 'devices'
        }));
      inserted += await write(evs, backfilled);
    }
  );
  scanned += await eachPage(
    (cursor: string | undefined) => prisma.deviceInstallation.findMany({ where: since ? { createdAt: { gte: since } } : {}, ...page(cursor) }),
    async (rows) => {
      inserted += await write(rows.map((i) => ({
        name: 'device_installed', at: i.installedAt, key: i.id, actorType: 'ADMIN', customerId: i.customerId, deviceId: i.deviceId,
        entityType: 'device', entityId: i.deviceId, sourceModule: 'devices', status: i.result, state: i.state, city: i.city,
        properties: { installer: i.installerName, cylinderId: i.cylinderId, checklist: i.checklist as Prisma.InputJsonValue ?? null }
      })), backfilled);
    }
  );
  scanned += await eachPage(
    (cursor: string | undefined) => prisma.deviceCalibration.findMany({ where: since ? { createdAt: { gte: since } } : {}, ...page(cursor) }),
    async (rows) => {
      inserted += await write(rows.map((c) => ({
        name: 'device_calibrated', at: c.calibratedAt, key: c.id, actorType: 'ADMIN', deviceId: c.deviceId, entityType: 'device', entityId: c.deviceId,
        sourceModule: 'devices', status: c.result,
        properties: { technician: c.technician, referenceKg: c.referenceKg, measuredKg: c.measuredKg, differenceKg: c.differenceKg, toleranceKg: c.toleranceKg }
      })), backfilled);
    }
  );
  return { scanned, inserted };
}

/** Refills a monitor saw on a cylinder that is in the register become that cylinder's REFILLED events. */
async function linkMonitorRefills(since: Date | null) {
  const swaps = await prisma.deviceEvent.findMany({
    where: { code: 'CYLINDER_CHANGED', ...(since ? { receivedAt: { gte: since } } : {}), device: { cylinderId: { not: null } } },
    select: { id: true, t: true, deviceId: true, device: { select: { cylinderId: true } } },
    take: 5000
  });
  if (!swaps.length) return;
  const cylinders = await prisma.cylinder.findMany({ where: { profileId: { in: swaps.map((s) => s.device.cylinderId!) } }, select: { id: true, profileId: true } });
  const byProfile = new Map(cylinders.map((c) => [c.profileId, c.id]));
  const data = swaps
    .filter((s) => byProfile.has(s.device.cylinderId))
    .map((s) => ({
      cylinderId: byProfile.get(s.device.cylinderId)!, kind: 'REFILLED' as const, occurredAt: s.t, actorType: 'DEVICE', deviceId: s.deviceId,
      classification: 'MEASURED' as const, notes: 'Cylinder change seen by the monitor', dedupeKey: `device_event:${s.id}`
    }));
  if (data.length) await prisma.cylinderEvent.createMany({ data, skipDuplicates: true });
}

async function collectCylinders(since: Date | null, backfilled: boolean) {
  await linkMonitorRefills(since);
  let inserted = 0;
  const scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.cylinderEvent.findMany({ where: since ? { createdAt: { gte: since } } : {}, ...page(cursor), include: { cylinder: { select: { ownerId: true, capacityKg: true, serialNumber: true } } } }),
    async (rows) => {
      inserted += await write(rows.map((e) => ({
        name: `cylinder_${e.kind.toLowerCase()}`, at: e.occurredAt, key: e.id, actorType: e.actorType, customerId: e.cylinder.ownerId, deviceId: e.deviceId,
        entityType: 'cylinder', entityId: e.cylinderId, sourceModule: 'cylinders', status: e.result, classification: e.classification,
        properties: { capacityKg: e.cylinder.capacityKg, serialNumber: e.cylinder.serialNumber, orderId: e.orderId }
      })), backfilled);
    }
  );
  return { scanned, inserted };
}

async function collectSafety(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  const scanned = await eachPage(
    (cursor: string | undefined) => prisma.safetyIncident.findMany({ where: since ? { updatedAt: { gte: since } } : {}, ...page(cursor) }),
    async (rows) => {
      const evs = rows.flatMap((i): Ev[] => {
        const base = {
          customerId: i.reporterId, deviceId: i.deviceId, entityType: 'safety_incident', entityId: i.id, sourceModule: 'safety', state: i.state, city: i.city,
          properties: { number: i.number, category: i.category, severity: i.reportedSeverity, source: i.source, vendorId: i.vendorId }
        };
        return [
          { name: 'safety_incident_reported', at: i.createdAt, key: i.id, actorType: i.source === 'DEVICE_ALERT' ? 'DEVICE' : i.source === 'ADMIN' ? 'ADMIN' : 'CUSTOMER', actorId: i.reporterId, ...base, status: 'REPORTED' },
          ...(i.status === 'CONFIRMED' ? [{ name: 'safety_incident_confirmed', at: i.updatedAt, key: i.id, actorType: 'ADMIN', ...base, status: 'CONFIRMED' }] : []),
          { name: 'safety_incident_resolved', at: i.resolvedAt, key: i.id, actorType: 'ADMIN', ...base, status: 'RESOLVED' }
        ];
      });
      inserted += await write(evs, backfilled);
    }
  );
  return { scanned, inserted };
}

async function collectRefillChecks(since: Date | null, backfilled: boolean) {
  // Check new deliveries first (readings may lag, so the live pass looks back 3 days).
  await verifyRefills(since ? new Date(Math.min(since.getTime(), Date.now() - 3 * 864e5)) : null);
  let inserted = 0;
  const scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.refillVerification.findMany({ where: { outcome: { not: 'NO_READINGS' }, ...(since ? { updatedAt: { gte: since } } : {}) }, take: PAGE, ...(cursor !== undefined ? { cursor: { orderId: cursor }, skip: 1 } : {}), orderBy: { orderId: 'asc' } }).then((rows) => rows.map((r) => ({ ...r, id: r.orderId }))),
    async (rows) => {
      inserted += await write(rows.map((r) => ({
        name: 'refill_verified', at: r.computedAt, key: `${r.orderId}:${r.outcome}`, actorType: 'DEVICE', actorId: r.deviceId, customerId: r.customerId, deviceId: r.deviceId,
        entityType: 'order', entityId: r.orderId, sourceModule: 'gas_marketplace', status: r.outcome,
        properties: { declaredKg: r.declaredKg, beforeKg: r.beforeKg, afterKg: r.afterKg, measuredKg: r.measuredKg, differenceKg: r.differenceKg, vendorId: r.vendorId }
      })), backfilled);
    }
  );
  return { scanned, inserted };
}

/** Search, view and cart events sent by the website and app (POST /api/events). */
export const BROWSING_EVENTS = ['gas_searched', 'accessory_searched', 'supplier_viewed', 'accessory_viewed', 'service_provider_viewed', 'gas_added_to_cart', 'gas_removed_from_cart', 'accessory_added_to_cart', 'accessory_removed_from_cart'];

async function collectBrowsing(since: Date | null, backfilled: boolean) {
  let inserted = 0;
  const scanned = await eachPage(
    (cursor: string | undefined) =>
      prisma.appEvent.findMany({ where: { name: { in: BROWSING_EVENTS }, ...(since ? { createdAt: { gte: since } } : {}) }, ...page(cursor), select: { id: true, name: true, userId: true, anonymousId: true, platform: true, occurredAt: true, properties: true } }),
    async (rows) => {
      inserted += await write(rows.map((e) => {
        const p = (e.properties ?? {}) as Record<string, unknown>;
        const entityId = typeof p.listingId === 'string' ? p.listingId : typeof p.serviceId === 'string' ? p.serviceId : null;
        return {
          name: e.name, at: e.occurredAt, key: `ae:${e.id}`, actorType: 'CUSTOMER', actorId: e.userId, customerId: e.userId,
          entityType: entityId ? (typeof p.serviceId === 'string' ? 'service' : 'listing') : null, entityId,
          sourceModule: e.name.startsWith('accessory') ? 'accessories' : e.name.startsWith('service') ? 'services' : 'gas_marketplace',
          properties: { ...p, platform: e.platform, anonymous: !e.userId }
        } as Ev;
      }), backfilled);
    }
  );
  return { scanned, inserted };
}

const SOURCES = {
  orders: collectOrders, services: collectServices, settlements: collectSettlements, accounts: collectAccounts, devices: collectDevices, support: collectSupport,
  inventory: collectInventory, deviceRecords: collectDeviceRecords, cylinders: collectCylinders, safety: collectSafety, refills: collectRefillChecks, browsing: collectBrowsing
};

/** One pass. `since` null = everything (backfill). */
export async function collectDataEvents(since: Date | null, backfilled = false): Promise<CollectResult> {
  const result: CollectResult = { scanned: 0, inserted: 0, bySource: {} };
  for (const [name, run] of Object.entries(SOURCES)) {
    const r = await run(since, backfilled);
    result.bySource[name] = r;
    result.scanned += r.scanned;
    result.inserted += r.inserted;
  }
  return result;
}

// ── Status shown on the admin page ──────────────────────────────────────────────
export interface CollectorStatus {
  running: boolean;
  mode: 'live' | 'full' | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastResult: CollectResult | null;
  lastError: string | null;
  enabled: boolean;
}
const status: CollectorStatus = {
  running: false, mode: null, lastStartedAt: null, lastFinishedAt: null, lastResult: null, lastError: null,
  enabled: process.env.DATA_EVENTS_ENABLED !== 'false'
};
export const collectorStatus = (): CollectorStatus => ({ ...status });

/** Runs a pass unless one is already running; false when it was. */
export async function runCollector(mode: 'live' | 'full'): Promise<boolean> {
  if (status.running) return false;
  status.running = true;
  status.mode = mode;
  status.lastStartedAt = new Date().toISOString();
  status.lastError = null;
  try {
    status.lastResult = await collectDataEvents(mode === 'full' ? null : new Date(Date.now() - LIVE_LOOKBACK_MS), mode === 'full');
  } catch (err) {
    status.lastError = err instanceof Error ? err.message : String(err);
    console.error('[data-events] pass failed', err);
  } finally {
    status.running = false;
    status.lastFinishedAt = new Date().toISOString();
  }
  return true;
}

export function startDataCollector(): void {
  if (process.env.DATA_EVENTS_ENABLED === 'false') return;
  // First pass shortly after start, then every 10 minutes.
  setTimeout(() => void runCollector('live'), 30_000).unref();
  setInterval(() => void runCollector('live'), 10 * 60_000).unref();
}
