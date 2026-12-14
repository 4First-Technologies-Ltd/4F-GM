/**
 * Master KPIs (Data Collation Framework §29). Every KPI carries its formula, denominator,
 * source and how sure it is; one we cannot compute from real records yet is listed with
 * `value: null` and the reason, never a guessed number. Period = [from, to); the previous
 * period of the same length is used for retention.
 */
import type { DataClass } from '@prisma/client';
import { prisma } from './prisma';
import { kgFromSize } from './cylinderSizes';
import { acquisition, modelFigures, penetration } from './marketIntel';
import { performanceOf } from './forecasts';

export type KpiUnit = 'count' | 'naira' | 'percent' | 'kg' | 'minutes' | 'hours' | 'days' | 'naira_per_kg';

export interface KpiValue {
  id: string;
  group: string;
  label: string;
  value: number | null;
  unit: KpiUnit;
  formula: string;
  denominator: string | null;
  source: string;
  classification: DataClass;
  /** Why there is no value, or a caveat about the one shown. */
  note?: string;
}

interface Ctx {
  from: Date;
  to: Date;
  prevFrom: Date;
}

type Def = Omit<KpiValue, 'value'> & { compute?: (c: Ctx) => Promise<number | null> };

const inP = (c: Ctx) => ({ gte: c.from, lt: c.to });
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const round = (n: number | null, d = 1) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const distinct = async (where: object, by: 'consumerId' | 'vendorId' | 'riderId' | 'customerId', model: 'order' | 'serviceRequest' = 'order') => {
  // groupBy keeps it to one row per id, so this stays cheap at our volumes.
  const rows = model === 'order'
    ? await prisma.order.groupBy({ by: [by as 'consumerId'], where })
    : await prisma.serviceRequest.groupBy({ by: [by as 'customerId'], where });
  return rows.length;
};

// A vendor order with gas in it (not a 4FG Monitor sale, not accessories only).
const GAS_ORDER = { vendorId: { not: null }, OR: [{ items: { some: { kind: 'GAS' as const } } }, { items: { none: {} }, listing: { kind: 'GAS' as const } }] };
const PAID = { confirmedAt: { not: null } };

const DEFS: Def[] = [
  // ── Customers ───────────────────────────────────────────────────────────────
  { id: 'customers_total', group: 'Customers', label: 'Registered customers', unit: 'count', formula: 'Accounts that signed up as customers', denominator: null, source: 'users (role CONSUMER)', classification: 'ACTUAL',
    compute: () => prisma.user.count({ where: { role: 'CONSUMER' } }) },
  { id: 'customers_verified', group: 'Customers', label: 'Verified customers', unit: 'count', formula: 'Customer accounts with a verified email', denominator: null, source: 'users.emailVerified', classification: 'ACTUAL',
    compute: () => prisma.user.count({ where: { role: 'CONSUMER', emailVerified: true } }) },
  { id: 'customers_new', group: 'Customers', label: 'New customers', unit: 'count', formula: 'Customer accounts created in the period', denominator: null, source: 'users.createdAt', classification: 'ACTUAL',
    compute: (c) => prisma.user.count({ where: { role: 'CONSUMER', createdAt: inP(c) } }) },
  { id: 'customers_active', group: 'Customers', label: 'Active customers', unit: 'count', formula: 'Customer accounts seen signed in during the period', denominator: null, source: 'users.lastActiveAt (stamped at most every 6 h)', classification: 'ACTUAL',
    note: 'Counts accounts whose latest visit is in the period, so a long period undercounts people who came back later.',
    compute: (c) => prisma.user.count({ where: { role: 'CONSUMER', lastActiveAt: inP(c) } }) },
  { id: 'customers_paying', group: 'Customers', label: 'Paying customers', unit: 'count', formula: 'Distinct customers with a paid order in the period', denominator: null, source: 'orders.confirmedAt', classification: 'ACTUAL',
    compute: (c) => distinct({ confirmedAt: inP(c) }, 'consumerId') },
  { id: 'customers_returning', group: 'Customers', label: 'Returning customers', unit: 'count', formula: 'Customers paying in the period who had also paid before it', denominator: null, source: 'orders.confirmedAt', classification: 'ACTUAL',
    compute: async (c) => distinct({ confirmedAt: inP(c), consumer: { orders: { some: { confirmedAt: { lt: c.from } } } } }, 'consumerId') },
  { id: 'customer_retention', group: 'Customers', label: 'Customer retention', unit: 'percent', formula: 'Customers who paid in the previous period and paid again in this one ÷ customers who paid in the previous period', denominator: 'Paying customers in the previous period', source: 'orders.confirmedAt', classification: 'ACTUAL',
    compute: async (c) => {
      const before = await distinct({ confirmedAt: { gte: c.prevFrom, lt: c.from } }, 'consumerId');
      const kept = await distinct({ confirmedAt: { gte: c.prevFrom, lt: c.from }, consumer: { orders: { some: { confirmedAt: inP(c) } } } }, 'consumerId');
      return pct(kept, before);
    } },
  { id: 'customer_churn', group: 'Customers', label: 'Customer churn', unit: 'percent', formula: '100 − retention', denominator: 'Paying customers in the previous period', source: 'orders.confirmedAt', classification: 'ESTIMATED',
    note: 'A customer who did not order this period is counted as churned, even if they will order later.' },
  { id: 'customer_ltv', group: 'Customers', label: 'Revenue per paying customer to date', unit: 'naira', formula: 'All paid order value ÷ customers who ever paid', denominator: 'Customers with at least one paid order', source: 'orders', classification: 'ACTUAL',
    note: 'Historic average, not a lifetime forecast (forecasts are phase 4).',
    compute: async () => {
      const [sum, n] = await Promise.all([prisma.order.aggregate({ where: PAID, _sum: { totalAmount: true } }), distinct(PAID, 'consumerId')]);
      return n ? Math.round((sum._sum.totalAmount ?? 0) / n) : null;
    } },
  { id: 'cac', group: 'Customers', label: 'Customer acquisition cost', unit: 'naira', formula: 'Marketing spend in the period (prorated by days) ÷ customers whose first paid order fell in the period', denominator: 'New paying customers', source: 'marketing_spend, orders', classification: 'ACTUAL',
    note: 'Only spend Operations recorded; no figure until some is.',
    compute: async (c) => {
      const a = await acquisition(c.from, c.to);
      return a.spend > 0 ? a.cac : null;
    } },

  // ── Devices ─────────────────────────────────────────────────────────────────
  { id: 'devices_sold', group: 'Devices', label: '4FG Monitors sold', unit: 'count', formula: 'Paid 4FG Monitor orders in the period', denominator: null, source: 'orders with no vendor', classification: 'ACTUAL',
    compute: (c) => prisma.order.count({ where: { vendorId: null, confirmedAt: inP(c) } }) },
  { id: 'devices_registered', group: 'Devices', label: 'Monitors registered', unit: 'count', formula: 'Monitors provisioned', denominator: null, source: 'devices', classification: 'ACTUAL',
    compute: () => prisma.device.count() },
  { id: 'devices_activated', group: 'Devices', label: 'Monitors activated', unit: 'count', formula: 'Monitors claimed by a customer', denominator: null, source: 'devices.claimedAt', classification: 'ACTUAL',
    compute: () => prisma.device.count({ where: { claimedAt: { not: null } } }) },
  { id: 'device_activation_rate', group: 'Devices', label: 'Activation rate', unit: 'percent', formula: 'Claimed monitors ÷ provisioned monitors', denominator: 'Monitors provisioned', source: 'devices', classification: 'ACTUAL',
    compute: async () => pct(await prisma.device.count({ where: { claimedAt: { not: null } } }), await prisma.device.count()) },
  { id: 'devices_active', group: 'Devices', label: 'Active monitors', unit: 'count', formula: 'Claimed monitors with a reading in the last 7 days', denominator: null, source: 'device_states.lastReadingAt', classification: 'MEASURED',
    compute: () => prisma.deviceState.count({ where: { lastReadingAt: { gte: new Date(Date.now() - 7 * 864e5) }, device: { claimedAt: { not: null }, revokedAt: null } } }) },
  { id: 'device_failure_rate', group: 'Devices', label: 'Monitors reporting a fault', unit: 'percent', formula: 'Monitors with a FAULT or TAMPER event in the period ÷ claimed monitors', denominator: 'Claimed monitors', source: 'device_events', classification: 'MEASURED',
    compute: async (c) => {
      const faulty = await prisma.deviceEvent.groupBy({ by: ['deviceId'], where: { code: { in: ['FAULT', 'TAMPER'] }, t: inP(c) } });
      return pct(faulty.length, await prisma.device.count({ where: { claimedAt: { not: null } } }));
    } },
  { id: 'device_uptime', group: 'Devices', label: 'Device uptime', unit: 'percent', formula: 'Time claimed monitors were online in the period ÷ the period', denominator: 'Claimed monitors × length of the period', source: 'device_status_changes (trigger on device_states)', classification: 'MEASURED',
    note: 'History starts when phase 2 was deployed; a monitor with no recorded change counts as in its current state.',
    compute: async (c) => {
      const devices = await prisma.device.findMany({ where: { claimedAt: { not: null, lt: c.to }, revokedAt: null }, select: { id: true, claimedAt: true, state: { select: { online: true } } }, take: 20000 });
      if (!devices.length) return null;
      const changes = await prisma.deviceStatusChange.findMany({ where: { deviceId: { in: devices.map((d) => d.id) }, at: { lt: c.to } }, orderBy: { at: 'asc' }, select: { deviceId: true, online: true, at: true } });
      const by = new Map<string, { online: boolean; at: Date }[]>();
      for (const ch of changes) (by.get(ch.deviceId) ?? by.set(ch.deviceId, []).get(ch.deviceId)!).push(ch);
      let up = 0;
      let total = 0;
      for (const d of devices) {
        const start = Math.max(c.from.getTime(), d.claimedAt!.getTime());
        const end = c.to.getTime();
        if (end <= start) continue;
        total += end - start;
        const list = by.get(d.id) ?? [];
        // State at the start: the last change before it, else the first change's opposite, else today's state.
        const prior = [...list].reverse().find((x) => x.at.getTime() <= start);
        let online = prior ? prior.online : list.length ? !list[0].online : !!d.state?.online;
        let t = start;
        for (const ch of list) {
          const at = ch.at.getTime();
          if (at <= start) continue;
          if (online) up += at - t;
          online = ch.online;
          t = at;
        }
        if (online) up += end - t;
      }
      return pct(up, total);
    } },
  { id: 'calibration_compliance', group: 'Devices', label: 'Calibration compliance', unit: 'percent', formula: 'Claimed monitors whose latest technician calibration passed and is not overdue ÷ claimed monitors', denominator: 'Claimed monitors', source: 'device_calibrations', classification: 'VERIFIED',
    compute: async () => {
      const claimed = await prisma.device.findMany({ where: { claimedAt: { not: null }, revokedAt: null }, select: { calibrations: { orderBy: { calibratedAt: 'desc' }, take: 1, select: { result: true, nextDueAt: true, calibratedAt: true } } }, take: 20000 });
      const now = Date.now();
      const ok = claimed.filter((d) => {
        const c = d.calibrations[0];
        if (!c || c.result !== 'PASS') return false;
        const due = c.nextDueAt?.getTime() ?? c.calibratedAt.getTime() + 365 * 864e5;
        return due > now;
      }).length;
      return pct(ok, claimed.length);
    } },
  { id: 'devices_installed', group: 'Devices', label: 'Monitors installed', unit: 'count', formula: 'Installations commissioned in the period', denominator: null, source: 'device_installations', classification: 'REPORTED',
    compute: (c) => prisma.deviceInstallation.count({ where: { installedAt: inP(c), result: 'COMMISSIONED' } }) },

  // ── Consumption ─────────────────────────────────────────────────────────────
  { id: 'consumption_total', group: 'Consumption', label: 'Measured gas used', unit: 'kg', formula: 'Sum of daily measured use across monitors in the period', denominator: null, source: 'device_reading_daily.consumedKg', classification: 'MEASURED',
    note: 'Only measured by monitors; refills and purchases are never counted as use.',
    compute: async (c) => round((await prisma.deviceReadingDaily.aggregate({ where: { day: inP(c) }, _sum: { consumedKg: true } }))._sum.consumedKg ?? 0, 2) },
  { id: 'consumption_daily_avg', group: 'Consumption', label: 'Average daily use per monitor', unit: 'kg', formula: 'Measured kg ÷ monitor-days with readings', denominator: 'Monitor-days with at least one reading', source: 'device_reading_daily', classification: 'MEASURED',
    compute: async (c) => {
      const a = await prisma.deviceReadingDaily.aggregate({ where: { day: inP(c), readings: { gt: 0 } }, _sum: { consumedKg: true }, _count: true });
      return a._count ? round((a._sum.consumedKg ?? 0) / a._count, 3) : null;
    } },

  // ── Refills ─────────────────────────────────────────────────────────────────
  { id: 'refills_confirmed', group: 'Refills', label: 'Confirmed refills', unit: 'count', formula: 'Gas orders delivered with the customer PIN in the period', denominator: null, source: 'orders.deliveredAt', classification: 'VERIFIED',
    compute: (c) => prisma.order.count({ where: { ...GAS_ORDER, deliveredAt: inP(c) } }) },
  { id: 'refill_avg_kg', group: 'Refills', label: 'Average refill quantity', unit: 'kg', formula: 'Gas kg in delivered gas orders ÷ those orders', denominator: 'Delivered gas orders with a readable size', source: 'order_items labels (kg from the size)', classification: 'ACTUAL',
    compute: async (c) => {
      const rows = await prisma.order.findMany({ where: { ...GAS_ORDER, deliveredAt: inP(c) }, select: { cylinderSize: true, quantity: true, items: { select: { kind: true, label: true, quantity: true } } }, take: 20000 });
      const kgs = rows.map((o) => (o.items.length ? o.items : [{ kind: 'GAS', label: o.cylinderSize, quantity: o.quantity }])
        .filter((l) => l.kind === 'GAS')
        .reduce((s, l) => s + (kgFromSize(String(l.label).replace(/\(loose\)/i, '').trim()) ?? 0) * l.quantity, 0)).filter((k) => k > 0);
      return kgs.length ? round(kgs.reduce((a, b) => a + b, 0) / kgs.length, 2) : null;
    } },
  { id: 'refill_avg_spend', group: 'Refills', label: 'Average refill spend', unit: 'naira', formula: '(Order total − delivery fee) of delivered gas orders ÷ those orders', denominator: 'Delivered gas orders', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const a = await prisma.order.aggregate({ where: { ...GAS_ORDER, deliveredAt: inP(c) }, _sum: { totalAmount: true, deliveryFee: true }, _count: true });
      return a._count ? Math.round(((a._sum.totalAmount ?? 0) - (a._sum.deliveryFee ?? 0)) / a._count) : null;
    } },
  { id: 'refill_repeat_rate', group: 'Refills', label: 'Repeat refill rate', unit: 'percent', formula: 'Customers with 2+ delivered gas orders in the period ÷ customers with 1+', denominator: 'Customers with a delivered gas order in the period', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const rows = await prisma.order.groupBy({ by: ['consumerId'], where: { ...GAS_ORDER, deliveredAt: inP(c) }, _count: true });
      return pct(rows.filter((r) => r._count >= 2).length, rows.length);
    } },
  { id: 'refill_interval', group: 'Refills', label: 'Typical days between refills', unit: 'days', formula: 'Median days between a customer\'s consecutive delivered gas orders (last 365 days)', denominator: 'Pairs of consecutive refills', source: 'orders.deliveredAt', classification: 'ACTUAL',
    compute: async () => {
      const rows = await prisma.order.findMany({ where: { ...GAS_ORDER, deliveredAt: { gte: new Date(Date.now() - 365 * 864e5) } }, select: { consumerId: true, deliveredAt: true }, orderBy: [{ consumerId: 'asc' }, { deliveredAt: 'asc' }], take: 50000 });
      const gaps: number[] = [];
      for (let i = 1; i < rows.length; i++) {
        if (rows[i].consumerId === rows[i - 1].consumerId) gaps.push((rows[i].deliveredAt!.getTime() - rows[i - 1].deliveredAt!.getTime()) / 864e5);
      }
      return round(median(gaps));
    } },

  { id: 'refills_checked', group: 'Refills', label: 'Refills checked by a monitor', unit: 'count', formula: 'Delivered refills compared with the customer\'s monitor (checked in the period)', denominator: null, source: 'refill_verifications', classification: 'MEASURED',
    compute: (c) => prisma.refillVerification.count({ where: { computedAt: inP(c), outcome: { in: ['MATCHED', 'SHORT', 'OVER'] } } }) },
  { id: 'refill_match_rate', group: 'Refills', label: 'Refills matching the order', unit: 'percent', formula: 'Matched ÷ (matched + short + over)', denominator: 'Refills the monitor could check', source: 'refill_verifications', classification: 'MEASURED',
    note: 'Within 0.3 kg or 3 %, whichever is larger.',
    compute: async (c) => {
      const g = await prisma.refillVerification.groupBy({ by: ['outcome'], where: { computedAt: inP(c), outcome: { in: ['MATCHED', 'SHORT', 'OVER'] } }, _count: true });
      const n = (o: string) => g.find((x) => x.outcome === o)?._count ?? 0;
      return pct(n('MATCHED'), n('MATCHED') + n('SHORT') + n('OVER'));
    } },
  { id: 'refills_short', group: 'Refills', label: 'Refills found short', unit: 'count', formula: 'Checked refills with less gas than ordered', denominator: null, source: 'refill_verifications', classification: 'MEASURED',
    compute: (c) => prisma.refillVerification.count({ where: { computedAt: inP(c), outcome: 'SHORT' } }) },

  // ── Suppliers ───────────────────────────────────────────────────────────────
  { id: 'suppliers_total', group: 'Suppliers', label: 'Businesses', unit: 'count', formula: 'Vendor profiles (any status)', denominator: null, source: 'vendor_profiles', classification: 'ACTUAL',
    compute: () => prisma.vendorProfile.count() },
  { id: 'suppliers_verified', group: 'Suppliers', label: 'Verified businesses', unit: 'count', formula: 'Approved businesses with a CAC RC number', denominator: null, source: 'vendor_profiles', classification: 'VERIFIED',
    compute: () => prisma.vendorProfile.count({ where: { status: 'APPROVED', rcNumber: { not: null } } }) },
  { id: 'suppliers_active', group: 'Suppliers', label: 'Active suppliers', unit: 'count', formula: 'Businesses with a delivered order or completed service in the period', denominator: null, source: 'orders, service_requests', classification: 'ACTUAL',
    compute: async (c) => {
      const [a, b] = await Promise.all([
        prisma.order.groupBy({ by: ['vendorId'], where: { vendorId: { not: null }, deliveredAt: inP(c) } }),
        prisma.serviceRequest.groupBy({ by: ['vendorId'], where: { completedAt: inP(c) } })
      ]);
      return new Set([...a.map((r) => r.vendorId), ...b.map((r) => r.vendorId)]).size;
    } },
  { id: 'gas_stock_availability', group: 'Suppliers', label: 'Gas listings in stock', unit: 'percent', formula: 'Gas listings in stock ÷ gas listings', denominator: 'Gas listings', source: 'gas_listings.inStock (now)', classification: 'REPORTED',
    note: 'As the vendor last set it; stock is not verified.',
    compute: async () => pct(await prisma.gasListing.count({ where: { kind: 'GAS', inStock: true } }), await prisma.gasListing.count({ where: { kind: 'GAS' } })) },
  { id: 'gas_avg_price', group: 'Suppliers', label: 'Average listed gas price', unit: 'naira_per_kg', formula: 'Mean price per kg of gas listings in stock', denominator: 'Gas listings in stock', source: 'gas_listings.pricePerKg (now)', classification: 'REPORTED',
    note: 'Price history by date and state comes in phase 2.',
    compute: async () => round((await prisma.gasListing.aggregate({ where: { kind: 'GAS', inStock: true, pricePerKg: { gt: 0 } }, _avg: { pricePerKg: true } }))._avg.pricePerKg, 0) },
  { id: 'order_fulfilment_rate', group: 'Suppliers', label: 'Order fulfilment rate', unit: 'percent', formula: 'Paid vendor orders delivered ÷ paid vendor orders (paid in the period)', denominator: 'Paid vendor orders', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => pct(
      await prisma.order.count({ where: { vendorId: { not: null }, confirmedAt: inP(c), deliveredAt: { not: null } } }),
      await prisma.order.count({ where: { vendorId: { not: null }, confirmedAt: inP(c) } })
    ) },
  { id: 'stockout_frequency', group: 'Suppliers', label: 'Stockouts', unit: 'count', formula: 'Times a listing went out of stock in the period', denominator: null, source: 'listing_changes (kind stock → 0)', classification: 'REPORTED',
    note: 'History starts when phase 2 was deployed.',
    compute: (c) => prisma.listingChange.count({ where: { kind: 'stock', newValue: 0, oldValue: 1, changedAt: inP(c) } }) },
  { id: 'price_changes', group: 'Suppliers', label: 'Price changes', unit: 'count', formula: 'Listing price changes in the period', denominator: null, source: 'listing_changes (kind price)', classification: 'REPORTED',
    compute: (c) => prisma.listingChange.count({ where: { kind: 'price', changedAt: inP(c) } }) },

  // ── Marketplace ─────────────────────────────────────────────────────────────
  { id: 'orders_created', group: 'Marketplace', label: 'Orders placed', unit: 'count', formula: 'Orders created in the period (paid or not)', denominator: null, source: 'orders.createdAt', classification: 'ACTUAL',
    compute: (c) => prisma.order.count({ where: { createdAt: inP(c) } }) },
  { id: 'orders_paid', group: 'Marketplace', label: 'Paid orders', unit: 'count', formula: 'Orders paid in the period', denominator: null, source: 'orders.confirmedAt', classification: 'ACTUAL',
    compute: (c) => prisma.order.count({ where: { confirmedAt: inP(c) } }) },
  { id: 'orders_completed', group: 'Marketplace', label: 'Completed orders', unit: 'count', formula: 'Orders delivered in the period', denominator: null, source: 'orders.deliveredAt', classification: 'VERIFIED',
    compute: (c) => prisma.order.count({ where: { deliveredAt: inP(c) } }) },
  { id: 'orders_cancelled', group: 'Marketplace', label: 'Cancelled after payment', unit: 'count', formula: 'Paid orders in the period now cancelled', denominator: null, source: 'orders', classification: 'ACTUAL',
    compute: (c) => prisma.order.count({ where: { confirmedAt: inP(c), status: 'CANCELLED' } }) },
  { id: 'gmv', group: 'Marketplace', label: 'Gross merchandise value', unit: 'naira', formula: 'Sum of paid order totals in the period (gas, accessories, monitors, delivery)', denominator: null, source: 'orders.totalAmount', classification: 'ACTUAL',
    note: 'Includes orders later cancelled and refunded; refunds are counted separately.',
    compute: async (c) => Math.round((await prisma.order.aggregate({ where: { confirmedAt: inP(c) }, _sum: { totalAmount: true } }))._sum.totalAmount ?? 0) },
  { id: 'aov', group: 'Marketplace', label: 'Average order value', unit: 'naira', formula: 'GMV ÷ paid orders', denominator: 'Paid orders', source: 'orders', classification: 'ACTUAL',
    compute: async (c) => {
      const a = await prisma.order.aggregate({ where: { confirmedAt: inP(c) }, _avg: { totalAmount: true } });
      return a._avg.totalAmount == null ? null : Math.round(a._avg.totalAmount);
    } },
  { id: 'searches', group: 'Marketplace', label: 'Marketplace searches', unit: 'count', formula: 'Searches made on the website and app in the period', denominator: null, source: 'app_events gas_searched, accessory_searched', classification: 'ACTUAL',
    compute: (c) => prisma.appEvent.count({ where: { name: { in: ['gas_searched', 'accessory_searched'] }, occurredAt: inP(c) } }) },
  { id: 'listing_views', group: 'Marketplace', label: 'Listing views', unit: 'count', formula: 'Gas listings and suppliers opened in the period', denominator: null, source: 'app_events supplier_viewed', classification: 'ACTUAL',
    compute: (c) => prisma.appEvent.count({ where: { name: 'supplier_viewed', occurredAt: inP(c) } }) },
  { id: 'checkout_conversion', group: 'Marketplace', label: 'Checkout conversion', unit: 'percent', formula: 'Orders created in the period that were paid ÷ orders created', denominator: 'Orders created', source: 'orders', classification: 'ACTUAL',
    note: 'From checkout to payment only; browsing-to-checkout needs the search and view log (phase 2).',
    compute: async (c) => pct(await prisma.order.count({ where: { createdAt: inP(c), confirmedAt: { not: null } } }), await prisma.order.count({ where: { createdAt: inP(c) } })) },
  { id: 'commission_revenue', group: 'Marketplace', label: 'Commission earned', unit: 'naira', formula: 'Commission on vendor earnings recorded in the period', denominator: null, source: 'earnings.commissionAmount', classification: 'ACTUAL',
    compute: async (c) => Math.round((await prisma.earning.aggregate({ where: { createdAt: inP(c) }, _sum: { commissionAmount: true } }))._sum.commissionAmount ?? 0) },

  // ── Accessories ─────────────────────────────────────────────────────────────
  { id: 'accessory_listings', group: 'Accessories', label: 'Accessory listings', unit: 'count', formula: 'Accessory listings', denominator: null, source: 'gas_listings (kind ACCESSORY)', classification: 'ACTUAL',
    compute: () => prisma.gasListing.count({ where: { kind: 'ACCESSORY' } }) },
  { id: 'accessory_merchants', group: 'Accessories', label: 'Merchants selling accessories', unit: 'count', formula: 'Businesses with an accessory listing', denominator: null, source: 'gas_listings', classification: 'ACTUAL',
    compute: async () => (await prisma.gasListing.groupBy({ by: ['vendorId'], where: { kind: 'ACCESSORY' } })).length },
  { id: 'accessory_purchases', group: 'Accessories', label: 'Accessory orders paid', unit: 'count', formula: 'Paid orders with an accessory line in the period', denominator: null, source: 'order_items', classification: 'ACTUAL',
    compute: (c) => prisma.order.count({ where: { confirmedAt: inP(c), items: { some: { kind: 'ACCESSORY' } } } }) },
  { id: 'accessory_stockout_rate', group: 'Accessories', label: 'Accessories out of stock', unit: 'percent', formula: 'Accessory listings out of stock ÷ accessory listings', denominator: 'Accessory listings', source: 'gas_listings.inStock (now)', classification: 'REPORTED',
    compute: async () => pct(await prisma.gasListing.count({ where: { kind: 'ACCESSORY', inStock: false } }), await prisma.gasListing.count({ where: { kind: 'ACCESSORY' } })) },
  { id: 'accessory_views', group: 'Accessories', label: 'Accessory views', unit: 'count', formula: 'Accessory pages opened in the period (website and app)', denominator: null, source: 'app_events accessory_viewed', classification: 'ACTUAL',
    note: 'Not counted for signed-in people who switched analytics off.',
    compute: (c) => prisma.appEvent.count({ where: { name: 'accessory_viewed', occurredAt: inP(c) } }) },
  { id: 'accessory_conversion', group: 'Accessories', label: 'Accessory view-to-purchase', unit: 'percent', formula: 'Paid orders with an accessory ÷ accessory views, in the period', denominator: 'Accessory views', source: 'app_events, order_items', classification: 'ESTIMATED',
    note: 'Views and orders are not tied to the same person, so this is a ratio, not a funnel.',
    compute: async (c) => pct(await prisma.order.count({ where: { confirmedAt: inP(c), items: { some: { kind: 'ACCESSORY' } } } }), await prisma.appEvent.count({ where: { name: 'accessory_viewed', occurredAt: inP(c) } })) },

  // ── Services ────────────────────────────────────────────────────────────────
  { id: 'service_providers', group: 'Services', label: 'Service providers', unit: 'count', formula: 'Businesses with an active service', denominator: null, source: 'service_listings', classification: 'ACTUAL',
    compute: async () => (await prisma.serviceListing.groupBy({ by: ['vendorId'], where: { isActive: true } })).length },
  { id: 'service_requests', group: 'Services', label: 'Paid service bookings', unit: 'count', formula: 'Bookings paid in the period', denominator: null, source: 'service_requests.paidAt', classification: 'ACTUAL',
    compute: (c) => prisma.serviceRequest.count({ where: { paidAt: inP(c) } }) },
  { id: 'service_completed', group: 'Services', label: 'Completed jobs', unit: 'count', formula: 'Jobs completed with the customer PIN in the period', denominator: null, source: 'service_requests.completedAt', classification: 'VERIFIED',
    compute: (c) => prisma.serviceRequest.count({ where: { completedAt: inP(c) } }) },
  { id: 'service_cancellation_rate', group: 'Services', label: 'Booking cancellation rate', unit: 'percent', formula: 'Paid bookings declined or cancelled ÷ paid bookings (paid in the period)', denominator: 'Paid bookings', source: 'service_requests', classification: 'ACTUAL',
    compute: async (c) => pct(await prisma.serviceRequest.count({ where: { paidAt: inP(c), status: { in: ['DECLINED', 'CANCELLED'] } } }), await prisma.serviceRequest.count({ where: { paidAt: inP(c) } })) },
  { id: 'service_response_minutes', group: 'Services', label: 'Provider response time', unit: 'minutes', formula: 'Median minutes from payment to acceptance', denominator: 'Accepted bookings paid in the period', source: 'service_requests.paidAt, acceptedAt', classification: 'ACTUAL',
    compute: async (c) => {
      const rows = await prisma.serviceRequest.findMany({ where: { paidAt: inP(c), acceptedAt: { not: null } }, select: { paidAt: true, acceptedAt: true }, take: 20000 });
      return round(median(rows.map((r) => (r.acceptedAt!.getTime() - r.paidAt!.getTime()) / 60000)), 0);
    } },
  { id: 'service_resolution_hours', group: 'Services', label: 'Time to complete a job', unit: 'hours', formula: 'Median hours from payment to completion', denominator: 'Jobs completed in the period', source: 'service_requests.paidAt, completedAt', classification: 'ACTUAL',
    compute: async (c) => {
      const rows = await prisma.serviceRequest.findMany({ where: { completedAt: inP(c), paidAt: { not: null } }, select: { paidAt: true, completedAt: true }, take: 20000 });
      return round(median(rows.map((r) => (r.completedAt!.getTime() - r.paidAt!.getTime()) / 36e5)));
    } },
  { id: 'service_satisfaction', group: 'Services', label: 'Customer satisfaction (services)', unit: 'percent', formula: 'Ratings of 4–5 ÷ ratings', denominator: 'Rated service visits', source: 'Service ratings (not built)', classification: 'REPORTED',
    note: 'Service visits cannot be rated yet.' },

  // ── Logistics ───────────────────────────────────────────────────────────────
  { id: 'riders_active', group: 'Logistics', label: 'Active riders', unit: 'count', formula: 'Riders who delivered at least one order in the period', denominator: null, source: 'orders.riderId, deliveredAt', classification: 'ACTUAL',
    compute: async (c) => (await prisma.order.groupBy({ by: ['riderId'], where: { riderId: { not: null }, deliveredAt: inP(c) } })).length },
  { id: 'deliveries_requested', group: 'Logistics', label: 'Delivery requests', unit: 'count', formula: 'Orders that entered the rider pool in the period', denominator: null, source: 'orders.acceptedAt', classification: 'ACTUAL',
    compute: (c) => prisma.order.count({ where: { acceptedAt: inP(c) } }) },
  { id: 'deliveries_completed', group: 'Logistics', label: 'Completed deliveries', unit: 'count', formula: 'Orders delivered with the customer PIN in the period', denominator: null, source: 'orders.deliveredAt', classification: 'VERIFIED',
    compute: (c) => prisma.order.count({ where: { deliveredAt: inP(c) } }) },
  { id: 'deliveries_failed', group: 'Logistics', label: 'Failed deliveries', unit: 'count', formula: 'Orders taken by a rider and cancelled before delivery (cancelled in the period)', denominator: null, source: 'orders', classification: 'ESTIMATED',
    note: 'Cancellation time is approximate (no cancelledAt column).',
    compute: (c) => prisma.order.count({ where: { status: 'CANCELLED', assignedAt: { not: null }, deliveredAt: null, updatedAt: inP(c) } }) },
  { id: 'delivery_minutes', group: 'Logistics', label: 'Delivery time', unit: 'minutes', formula: 'Median minutes from pickup to delivery', denominator: 'Deliveries completed in the period', source: 'orders.pickedUpAt, deliveredAt', classification: 'ACTUAL',
    compute: async (c) => {
      const rows = await prisma.order.findMany({ where: { deliveredAt: inP(c), pickedUpAt: { not: null } }, select: { pickedUpAt: true, deliveredAt: true }, take: 20000 });
      return round(median(rows.map((r) => (r.deliveredAt!.getTime() - r.pickedUpAt!.getTime()) / 60000)), 0);
    } },
  { id: 'delivery_avg_fee', group: 'Logistics', label: 'Average delivery fee', unit: 'naira', formula: 'Delivery fee of delivered orders ÷ those orders', denominator: 'Deliveries completed in the period', source: 'orders.deliveryFee', classification: 'ACTUAL',
    compute: async (c) => {
      const a = await prisma.order.aggregate({ where: { deliveredAt: inP(c), deliveryFee: { gt: 0 } }, _avg: { deliveryFee: true } });
      return a._avg.deliveryFee == null ? null : Math.round(a._avg.deliveryFee);
    } },
  { id: 'rider_utilisation', group: 'Logistics', label: 'Rider utilisation', unit: 'percent', formula: 'Time on a job ÷ time online', denominator: 'Hours riders were online', source: 'Online history (not kept yet)', classification: 'MEASURED',
    note: 'Riders\' online time is not kept as history yet.' },

  // ── Support ─────────────────────────────────────────────────────────────────
  { id: 'tickets_opened', group: 'Support', label: 'Tickets opened', unit: 'count', formula: 'Support tickets opened in the period', denominator: null, source: 'tickets.createdAt', classification: 'ACTUAL',
    compute: (c) => prisma.ticket.count({ where: { createdAt: inP(c) } }) },
  { id: 'ticket_first_response_hours', group: 'Support', label: 'First response time', unit: 'hours', formula: 'Median hours from opening to the first reply', denominator: 'Tickets opened in the period that were answered', source: 'tickets.firstResponseAt', classification: 'ACTUAL',
    compute: async (c) => {
      const rows = await prisma.ticket.findMany({ where: { createdAt: inP(c), firstResponseAt: { not: null } }, select: { createdAt: true, firstResponseAt: true }, take: 20000 });
      return round(median(rows.map((r) => (r.firstResponseAt!.getTime() - r.createdAt.getTime()) / 36e5)));
    } },
  { id: 'refunds_opened', group: 'Support', label: 'Refunds owed', unit: 'count', formula: 'Refund tickets opened in the period', denominator: null, source: 'tickets ("Refund needed")', classification: 'ACTUAL',
    compute: (c) => prisma.ticket.count({ where: { createdAt: inP(c), subject: { startsWith: 'Refund needed' } } }) },

  // ── Forecasts (phase 4: each checked against what happened) ──────────────────
  ...([
    ['DEPLETION', 'Gas-running-out forecast error', 'maeDays', 'days', 'Mean absolute error in days between the forecast and when the gas ran low or the cylinder was changed'],
    ['REFILL', 'Next-refill forecast error', 'maeDays', 'days', 'Mean absolute error in days between the forecast and the next delivered refill'],
    ['CHURN', 'Churn forecast error (Brier)', 'brier', 'count', 'Mean of (forecast probability − outcome)², outcome 1 = no paid order in 60 days; 0 is perfect, 0.25 is a coin toss'],
    ['DEMAND_ORDERS', 'Order demand forecast error', 'mape', 'percent', 'Mean absolute percentage error of next-7-day order forecasts']
  ] as const).map(([kind, label, field, unit, formula]): Def => ({
    id: `forecast_${kind.toLowerCase()}`, group: 'Forecasts', label, unit, formula, denominator: 'Forecasts whose outcome is known', source: 'predictions (all model versions)', classification: 'PREDICTED',
    note: 'Measured only once outcomes are in; none until then.',
    compute: async () => {
      const rows = await prisma.prediction.findMany({ where: { kind, status: 'RESOLVED' }, select: { status: true, predictedValue: true, actualValue: true, error: true, lowValue: true, highValue: true }, take: 50000 });
      return performanceOf(kind, rows)[field];
    }
  })),
  { id: 'churn_high_risk', group: 'Forecasts', label: 'Customers at high churn risk', unit: 'count', formula: 'Customers whose latest churn forecast is 70 % or more', denominator: null, source: 'predictions (CHURN, open)', classification: 'PREDICTED',
    compute: async () => (await prisma.prediction.findMany({ where: { kind: 'CHURN', status: 'OPEN' }, orderBy: { forecastAt: 'desc' }, distinct: ['subjectId'], select: { predictedValue: true } })).filter((p) => p.predictedValue >= 0.7).length },
  { id: 'monitors_running_low', group: 'Forecasts', label: 'Monitors forecast to run low within 3 days', unit: 'count', formula: 'Monitors whose latest gas-running-out forecast is 3 days or less', denominator: null, source: 'predictions (DEPLETION, open)', classification: 'PREDICTED',
    compute: async () => (await prisma.prediction.findMany({ where: { kind: 'DEPLETION', status: 'OPEN' }, orderBy: { forecastAt: 'desc' }, distinct: ['subjectId'], select: { predictedValue: true } })).filter((p) => p.predictedValue <= 3).length },

  // ── Safety ──────────────────────────────────────────────────────────────────
  { id: 'safety_reported', group: 'Safety', label: 'Safety reports', unit: 'count', formula: 'Safety concerns reported or recorded in the period', denominator: null, source: 'safety_incidents', classification: 'REPORTED',
    compute: (c) => prisma.safetyIncident.count({ where: { createdAt: inP(c) } }) },
  { id: 'safety_confirmed', group: 'Safety', label: 'Confirmed incidents', unit: 'count', formula: 'Reports from the period that an inspection confirmed', denominator: null, source: 'safety_incidents status CONFIRMED', classification: 'VERIFIED',
    compute: (c) => prisma.safetyIncident.count({ where: { createdAt: inP(c), status: 'CONFIRMED' } }) },
  { id: 'safety_open', group: 'Safety', label: 'Open safety reports', unit: 'count', formula: 'Reports not yet resolved (now)', denominator: null, source: 'safety_incidents', classification: 'ACTUAL',
    compute: () => prisma.safetyIncident.count({ where: { status: { not: 'RESOLVED' } } }) },

  // ── Customers: what they told us ────────────────────────────────────────────
  { id: 'customers_categorised', group: 'Customers', label: 'Customers who gave their category', unit: 'percent', formula: 'Customers with a category ÷ customers', denominator: 'Registered customers', source: 'users.customerCategory', classification: 'REPORTED',
    compute: async () => pct(await prisma.user.count({ where: { role: 'CONSUMER', customerCategory: { not: null } } }), await prisma.user.count({ where: { role: 'CONSUMER' } })) },
  { id: 'household_profiles', group: 'Customers', label: 'Household profiles', unit: 'count', formula: 'Customers who filled in the optional household profile', denominator: null, source: 'household_profiles', classification: 'REPORTED',
    compute: () => prisma.householdProfile.count() },

  // ── Market (phase 3) ────────────────────────────────────────────────────────
  ...(['tam', 'sam', 'som'] as const).map((k): Def => ({
    id: `market_${k}`,
    group: 'Market',
    label: k.toUpperCase(),
    unit: 'naira',
    formula: k === 'tam' ? 'Sum over country-level market models of units × annual value per unit' : k === 'sam' ? 'TAM × serviceable share, per model' : 'SAM × obtainable share, per model',
    denominator: null,
    source: 'market_models (latest year per stream and segment, country level)',
    classification: 'EXTERNAL',
    note: 'Only as good as its recorded sources and written assumptions (Market intelligence → Models). No models, no figure.',
    compute: async () => {
      const models = await prisma.marketModel.findMany({ where: { geoLevel: 'COUNTRY' }, orderBy: { year: 'desc' } });
      if (!models.length) return null;
      const seen = new Set<string>();
      let total = 0;
      for (const m of models) {
        const key = `${m.stream}:${m.segment}`;
        if (seen.has(key)) continue;
        seen.add(key);
        total += modelFigures(m)[k];
      }
      return Math.round(total);
    }
  })),
  { id: 'market_penetration', group: 'Market', label: 'Market penetration (LPG households)', unit: 'percent', formula: 'Household customers who paid in the last 365 days ÷ LPG-using households in the latest country-level model', denominator: 'Addressable LPG households (from the model)', source: 'market_models, orders, users.customerCategory', classification: 'ESTIMATED',
    note: 'Counts only customers who told us they are a household, so it is a floor.',
    compute: async () => {
      const m = await prisma.marketModel.findFirst({ where: { geoLevel: 'COUNTRY', segment: 'LPG_HOUSEHOLDS' }, orderBy: { year: 'desc' } });
      return m ? (await penetration(m)).penetration : null;
    } },
  { id: 'market_states_served', group: 'Market', label: 'States with an open gas supplier', unit: 'count', formula: 'States where at least one open branch lists gas', denominator: null, source: 'branches, gas_listings', classification: 'ACTUAL',
    compute: async () => (await prisma.branch.groupBy({ by: ['state'], where: { isActive: true, suspendedAt: null, state: { not: null }, listings: { some: { kind: 'GAS' } } } })).length },
  { id: 'market_opportunities_open', group: 'Market', label: 'Open opportunities', unit: 'count', formula: 'Opportunity records identified, being evaluated or pursued', denominator: null, source: 'market_opportunities', classification: 'ACTUAL',
    compute: () => prisma.marketOpportunity.count({ where: { status: { in: ['IDENTIFIED', 'EVALUATING', 'PURSUING'] } } }) }
];

export const KPI_DEFS = DEFS.map(({ compute: _c, ...d }) => d);

export async function computeKpis(from: Date, to: Date): Promise<KpiValue[]> {
  const ctx: Ctx = { from, to, prevFrom: new Date(from.getTime() - (to.getTime() - from.getTime())) };
  const values = await Promise.all(
    DEFS.map(async ({ compute, ...d }): Promise<KpiValue> => {
      if (!compute) return { ...d, value: null };
      try {
        return { ...d, value: await compute(ctx) };
      } catch (err) {
        console.error(`[data-kpis] ${d.id} failed`, err);
        return { ...d, value: null, note: 'Could not be computed just now.' };
      }
    })
  );
  // Churn mirrors retention.
  const retention = values.find((v) => v.id === 'customer_retention')?.value;
  const churn = values.find((v) => v.id === 'customer_churn');
  if (churn && retention != null) churn.value = round(100 - retention);
  return values;
}
