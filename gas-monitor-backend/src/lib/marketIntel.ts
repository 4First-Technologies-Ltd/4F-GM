/**
 * Market intelligence (Data Collation Framework phase 3: §18–21, §17 acquisition cost).
 *
 * Two kinds of figures, never mixed up:
 *  - EXTERNAL: what Operations record from published datasets (external_datasets,
 *    market_data_points) and the TAM/SAM/SOM models built on them (market_models). A model
 *    input must cite a data point or carry a written assumption; without one there is no figure.
 *  - ACTUAL / MEASURED: what we compute from our own records (penetration, per-state picture,
 *    prices, affordability, consumption, signals, CAC). Nothing here infers anyone's income.
 */
import type { CustomerCategory, MarketModel, MarketSegment, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { kgFromSize } from './cylinderSizes';

const DAY = 864e5;
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ── Models ─────────────────────────────────────────────────────────────────────

export interface ModelInput {
  units?: number;
  unitsPointId?: string | null;
  unitsAssumption?: string | null;
  valuePerUnit?: number;
  valuePointId?: string | null;
  valueAssumption?: string | null;
  serviceableShare?: number;
  serviceableReason?: string;
  obtainableShare?: number;
  obtainableReason?: string;
}

/** Why a model cannot be saved, or null. Every figure needs its source or its reason. */
export function modelProblem(m: ModelInput): string | null {
  if (!m.unitsPointId && !m.unitsAssumption?.trim()) return 'Say where the number of units comes from: pick a recorded data point, or write the assumption.';
  if (!m.valuePointId && !m.valueAssumption?.trim()) return 'Say where the value per unit comes from: pick a recorded data point, or write the assumption.';
  if (!m.serviceableReason?.trim()) return 'Explain the serviceable share (which places, products, logistics, suppliers or rules limit it).';
  if (!m.obtainableReason?.trim()) return 'Explain the obtainable share (sales and marketing capacity, partners, installation capacity…).';
  for (const [k, v] of [['serviceable', m.serviceableShare], ['obtainable', m.obtainableShare]] as const) {
    if (v == null || !(v >= 0 && v <= 1)) return `The ${k} share must be between 0 and 1 (0 % to 100 %).`;
  }
  return null;
}

/** TAM, SAM and SOM in naira a year, and whether each input rests on data or on an assumption. */
export function modelFigures(m: Pick<MarketModel, 'units' | 'valuePerUnit' | 'serviceableShare' | 'obtainableShare' | 'unitsPointId' | 'valuePointId'>) {
  const tam = m.units * m.valuePerUnit;
  const sam = tam * m.serviceableShare;
  const som = sam * m.obtainableShare;
  const basis = m.unitsPointId && m.valuePointId ? 'EXTERNAL' : m.unitsPointId || m.valuePointId ? 'PARTLY_ASSUMED' : 'ASSUMED';
  return { tam: Math.round(tam), sam: Math.round(sam), som: Math.round(som), basis };
}

// Which of our customers a segment counts (by the category they told us).
const SEGMENT_CATEGORIES: Partial<Record<MarketSegment, CustomerCategory[] | 'ALL'>> = {
  LPG_HOUSEHOLDS: ['HOUSEHOLD', 'INDIVIDUAL', 'STUDENT_HOSTEL'],
  COMMERCIAL_LPG: ['RESTAURANT', 'HOTEL', 'COMMERCIAL_KITCHEN', 'HEALTHCARE', 'INDUSTRIAL', 'EDUCATION', 'GOVERNMENT', 'OTHER_BUSINESS', 'GAS_RETAILER', 'GAS_DISTRIBUTOR'],
  RESTAURANTS_HOTELS: ['RESTAURANT', 'HOTEL', 'COMMERCIAL_KITCHEN'],
  HOSPITALS_INSTITUTIONS: ['HEALTHCARE', 'EDUCATION', 'GOVERNMENT'],
  INDUSTRIAL: ['INDUSTRIAL'],
  GAS_RETAILERS: ['GAS_RETAILER'],
  DISTRIBUTORS: ['GAS_DISTRIBUTOR'],
  ACCESSORIES_CUSTOMERS: 'ALL',
  SERVICE_CUSTOMERS: 'ALL',
  LOGISTICS_CUSTOMERS: 'ALL',
  DEVICE_CUSTOMERS: 'ALL'
};

/**
 * Market penetration for a model's segment and place: how many of the addressable units
 * already transact with us (paid in the last 365 days). Customers who did not tell us their
 * category count only towards "all customers" segments, so a segment figure is a floor.
 */
export async function penetration(m: Pick<MarketModel, 'segment' | 'geoLevel' | 'geography' | 'units'>) {
  const since = new Date(Date.now() - 365 * DAY);
  const place = m.geoLevel === 'COUNTRY' ? null : m.geography.split('/')[0].trim();
  if (m.segment === 'GAS_STATIONS') {
    const n = await prisma.branch.count({ where: { isActive: true, ...(place ? { state: { equals: place, mode: 'insensitive' } } : {}) } });
    return { ours: n, ourLabel: 'open supplier branches on 4FG', penetration: m.units ? round((n / m.units) * 100, 2) : null, note: 'Counts branches, not customers.' };
  }
  if (m.segment === 'DEVICE_CUSTOMERS') {
    const n = await prisma.device.count({ where: { claimedAt: { not: null }, revokedAt: null, ...(place ? { owner: { state: { equals: place, mode: 'insensitive' } } } : {}) } });
    return { ours: n, ourLabel: 'monitors in use', penetration: m.units ? round((n / m.units) * 100, 2) : null, note: place ? 'Monitors whose owner gave this state.' : undefined };
  }
  const cats = SEGMENT_CATEGORIES[m.segment] ?? 'ALL';
  const consumer: Prisma.UserWhereInput = {
    ...(cats === 'ALL' ? {} : { customerCategory: { in: cats } }),
    ...(place ? { state: { equals: place, mode: 'insensitive' } } : {})
  };
  const rows = await prisma.order.groupBy({ by: ['consumerId'], where: { confirmedAt: { gte: since }, consumer } });
  return {
    ours: rows.length,
    ourLabel: 'customers who paid in the last 365 days',
    penetration: m.units ? round((rows.length / m.units) * 100, 3) : null,
    note:
      (cats === 'ALL' ? '' : 'Only customers who told us their category; the true figure may be higher. ') +
      (place ? 'Only customers who gave this state.' : '')
  };
}

// ── Our own picture by state ───────────────────────────────────────────────────

const gasLine = (o: { cylinderSize: string; quantity: number; items: { kind: string; label: string; quantity: number; lineTotal: number }[]; totalAmount: number; deliveryFee: number }) => {
  const lines = (o.items.length ? o.items : [{ kind: 'GAS', label: o.cylinderSize, quantity: o.quantity, lineTotal: o.totalAmount - o.deliveryFee }]).filter((l) => l.kind === 'GAS');
  const kg = lines.reduce((s, l) => s + (kgFromSize(String(l.label).replace(/\((?:loose|swap)\)/i, '').trim()) ?? 0) * l.quantity, 0);
  const spend = lines.reduce((s, l) => s + l.lineTotal, 0);
  return { kg, spend, loose: lines.some((l) => /\(loose\)/i.test(l.label)) };
};

/** Herfindahl–Hirschman index (0–10,000) of order shares; above 2,500 = one or two suppliers dominate. */
export function hhi(counts: number[]): number | null {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return null;
  return Math.round(counts.reduce((s, c) => s + ((c / total) * 100) ** 2, 0));
}

export async function geography(days = 90) {
  const since = new Date(Date.now() - days * DAY);
  const [customers, branches, listings, orders, services, monitors, safety] = await Promise.all([
    prisma.user.groupBy({ by: ['state'], where: { role: 'CONSUMER', isSuspended: false }, _count: true }),
    prisma.branch.findMany({ where: { isActive: true, suspendedAt: null }, select: { id: true, state: true, vendorId: true } }),
    prisma.gasListing.findMany({ where: { kind: 'GAS', branch: { isActive: true } }, select: { inStock: true, pricePerKg: true, branch: { select: { state: true } } } }),
    prisma.order.findMany({ where: { confirmedAt: { gte: since }, vendorId: { not: null } }, select: { consumerId: true, vendorId: true, branch: { select: { state: true } } }, take: 100000 }),
    prisma.serviceListingBranch.findMany({ where: { service: { isActive: true } }, select: { serviceId: true, branch: { select: { state: true } } } }),
    prisma.device.findMany({ where: { claimedAt: { not: null }, revokedAt: null }, select: { owner: { select: { state: true } } } }),
    prisma.safetyIncident.groupBy({ by: ['state'], where: { status: { not: 'RESOLVED' } }, _count: true })
  ]);
  const key = (s: string | null | undefined) => (s?.trim() ? s.trim() : 'Not given');
  type Row = {
    state: string; customers: number; businesses: Set<string>; branches: number; gasListings: number; inStock: number; prices: number[];
    paidOrders: number; buyers: Set<string>; byVendor: Map<string, number>; services: Set<string>; monitors: number; openSafety: number;
  };
  const rows = new Map<string, Row>();
  const row = (s: string | null | undefined) => {
    const k = key(s);
    if (!rows.has(k)) rows.set(k, { state: k, customers: 0, businesses: new Set(), branches: 0, gasListings: 0, inStock: 0, prices: [], paidOrders: 0, buyers: new Set(), byVendor: new Map(), services: new Set(), monitors: 0, openSafety: 0 });
    return rows.get(k)!;
  };
  for (const c of customers) row(c.state).customers += c._count;
  for (const b of branches) { const r = row(b.state); r.branches++; r.businesses.add(b.vendorId); }
  for (const l of listings) {
    const r = row(l.branch?.state);
    r.gasListings++;
    if (l.inStock) { r.inStock++; if (l.pricePerKg > 0) r.prices.push(l.pricePerKg); }
  }
  for (const o of orders) {
    const r = row(o.branch?.state);
    r.paidOrders++;
    r.buyers.add(o.consumerId);
    r.byVendor.set(o.vendorId!, (r.byVendor.get(o.vendorId!) ?? 0) + 1);
  }
  for (const s of services) row(s.branch.state).services.add(s.serviceId);
  for (const d of monitors) row(d.owner?.state).monitors++;
  for (const s of safety) row(s.state).openSafety += s._count;

  return [...rows.values()]
    .map((r) => {
      const shares = [...r.byVendor.values()];
      const top = shares.length ? Math.max(...shares) : 0;
      return {
        state: r.state,
        customers: r.customers,
        businesses: r.businesses.size,
        branches: r.branches,
        gasListings: r.gasListings,
        inStockShare: r.gasListings ? round((r.inStock / r.gasListings) * 100) : null,
        avgPricePerKg: r.prices.length ? Math.round(r.prices.reduce((a, b) => a + b, 0) / r.prices.length) : null,
        paidOrders: r.paidOrders,
        buyers: r.buyers.size,
        suppliersSelling: r.byVendor.size,
        topSupplierShare: r.paidOrders ? round((top / r.paidOrders) * 100) : null,
        hhi: hhi(shares),
        services: r.services.size,
        monitors: r.monitors,
        openSafety: r.openSafety
      };
    })
    .sort((a, b) => b.customers + b.paidOrders - (a.customers + a.paidOrders));
}

// ── Prices by state over time ──────────────────────────────────────────────────

/**
 * Average listed ₦/kg of gas by state, now and week by week, rebuilt from the price history
 * (listing_changes). Listed prices, as vendors set them (REPORTED), not what customers paid.
 */
export async function priceIntel(weeks = 12, gasType?: string) {
  const listings = await prisma.gasListing.findMany({
    where: { kind: 'GAS', ...(gasType ? { gasType: gasType as never } : {}) },
    select: { id: true, gasType: true, inStock: true, pricePerKg: true, createdAt: true, branch: { select: { state: true, isActive: true } } }
  });
  const ids = listings.map((l) => l.id);
  const changes = ids.length
    ? await prisma.listingChange.findMany({ where: { listingId: { in: ids }, kind: { in: ['created', 'price', 'deleted'] } }, orderBy: { changedAt: 'asc' }, select: { listingId: true, kind: true, oldValue: true, newValue: true, changedAt: true } })
    : [];
  const byListing = new Map<string, { kind: string; oldValue: number | null; newValue: number | null; at: number }[]>();
  for (const c of changes) (byListing.get(c.listingId) ?? byListing.set(c.listingId, []).get(c.listingId)!).push({ kind: c.kind, oldValue: c.oldValue, newValue: c.newValue, at: c.changedAt.getTime() });

  const now = Date.now();
  const weekEnds = Array.from({ length: weeks }, (_, i) => now - (weeks - 1 - i) * 7 * DAY);
  const stateOf = (l: (typeof listings)[number]) => l.branch?.state?.trim() || 'Not given';
  const series = new Map<string, (number[] | null)[]>();
  const current = new Map<string, number[]>();

  for (const l of listings) {
    const st = stateOf(l);
    if (l.inStock && l.branch?.isActive && l.pricePerKg > 0) (current.get(st) ?? current.set(st, []).get(st)!).push(l.pricePerKg);
    const hist = byListing.get(l.id) ?? [];
    const s = series.get(st) ?? series.set(st, weekEnds.map(() => [])).get(st)!;
    weekEnds.forEach((t, i) => {
      if (l.createdAt.getTime() > t) return;
      let price: number | null = null;
      let gone = false;
      for (const h of hist) {
        if (h.at > t) break;
        if (h.kind === 'deleted') gone = true;
        else if (h.newValue != null) price = h.newValue;
      }
      // Before the first recorded change: that change's old price, or (no history at all) today's price.
      if (price == null) {
        const first = hist.find((h) => h.at > t);
        price = first ? (first.kind === 'price' ? first.oldValue : null) : hist.length ? null : l.pricePerKg;
      }
      if (!gone && price && price > 0) s[i]!.push(price);
    });
  }
  const national = [...current.values()].flat();
  const nationalAvg = national.length ? national.reduce((a, b) => a + b, 0) / national.length : null;
  return {
    weeks: weekEnds.map((t) => new Date(t).toISOString().slice(0, 10)),
    national: { listings: national.length, avg: nationalAvg ? Math.round(nationalAvg) : null, median: median(national) },
    states: [...series.entries()]
      .map(([state, pts]) => {
        const cur = current.get(state) ?? [];
        const avg = cur.length ? cur.reduce((a, b) => a + b, 0) / cur.length : null;
        return {
          state,
          listings: cur.length,
          min: cur.length ? Math.min(...cur) : null,
          median: median(cur),
          avg: avg ? Math.round(avg) : null,
          max: cur.length ? Math.max(...cur) : null,
          vsNational: avg && nationalAvg ? round(((avg - nationalAvg) / nationalAvg) * 100) : null,
          series: pts.map((p) => (p && p.length ? Math.round(p.reduce((a, b) => a + b, 0) / p.length) : null))
        };
      })
      .sort((a, b) => b.listings - a.listings)
  };
}

// ── Affordability and price sensitivity (§20) ──────────────────────────────────

/**
 * Month by month, from delivered gas orders: how much people buy, how often, what they pay,
 * how many buy small or loose amounts, and how often they switch supplier. Then how order
 * volume moved around listing price changes. Behaviour only: no income is inferred.
 */
export async function affordability(months = 6) {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCMonth(start.getUTCMonth() - (months - 1));
  const orders = await prisma.order.findMany({
    where: { vendorId: { not: null }, deliveredAt: { gte: new Date(start.getTime() - 180 * DAY) } },
    orderBy: { deliveredAt: 'asc' },
    select: {
      consumerId: true, vendorId: true, listingId: true, deliveredAt: true, cylinderSize: true, quantity: true, totalAmount: true, deliveryFee: true,
      items: { select: { kind: true, label: true, quantity: true, lineTotal: true } }
    },
    take: 100000
  });
  const gas = orders.map((o) => ({ ...o, ...gasLine(o) })).filter((o) => o.kg > 0);
  const last = new Map<string, { at: number; vendorId: string | null }>();
  const monthsOut = new Map<string, { refills: number; kg: number; spend: number; loose: number; small: number; gaps: number[]; repeat: number; switched: number }>();
  for (const o of gas) {
    const at = o.deliveredAt!.getTime();
    const prev = last.get(o.consumerId);
    last.set(o.consumerId, { at, vendorId: o.vendorId });
    if (at < start.getTime()) continue;
    const m = o.deliveredAt!.toISOString().slice(0, 7);
    const r = monthsOut.get(m) ?? monthsOut.set(m, { refills: 0, kg: 0, spend: 0, loose: 0, small: 0, gaps: [], repeat: 0, switched: 0 }).get(m)!;
    r.refills++;
    r.kg += o.kg;
    r.spend += o.spend;
    if (o.loose) r.loose++;
    if (o.kg < 6) r.small++;
    if (prev) {
      r.gaps.push((at - prev.at) / DAY);
      r.repeat++;
      if (prev.vendorId !== o.vendorId) r.switched++;
    }
  }
  const monthly = [...monthsOut.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, r]) => ({
    month,
    refills: r.refills,
    avgKg: round(r.kg / r.refills, 2),
    avgSpend: Math.round(r.spend / r.refills),
    paidPerKg: r.kg ? Math.round(r.spend / r.kg) : null,
    looseShare: round((r.loose / r.refills) * 100),
    smallShare: round((r.small / r.refills) * 100),
    medianDaysBetween: r.gaps.length ? round(median(r.gaps)!, 1) : null,
    switchShare: r.repeat ? round((r.switched / r.repeat) * 100) : null
  }));

  // Order volume four weeks before and after each price change (listing level).
  const changes = await prisma.listingChange.findMany({
    where: { kind: 'price', changedAt: { gte: new Date(start.getTime()), lte: new Date(Date.now() - 28 * DAY) }, oldValue: { gt: 0 } },
    select: { listingId: true, oldValue: true, newValue: true, changedAt: true },
    take: 2000
  });
  const sens = { increases: { changes: 0, ordersBefore: 0, ordersAfter: 0 }, decreases: { changes: 0, ordersBefore: 0, ordersAfter: 0 } };
  for (const c of changes) {
    if (c.newValue == null || c.oldValue == null || c.newValue === c.oldValue) continue;
    const t = c.changedAt.getTime();
    const [before, after] = await Promise.all([
      prisma.order.count({ where: { listingId: c.listingId, confirmedAt: { gte: new Date(t - 28 * DAY), lt: c.changedAt } } }),
      prisma.order.count({ where: { listingId: c.listingId, confirmedAt: { gte: c.changedAt, lt: new Date(t + 28 * DAY) } } })
    ]);
    const b = c.newValue > c.oldValue ? sens.increases : sens.decreases;
    b.changes++;
    b.ordersBefore += before;
    b.ordersAfter += after;
  }
  const pct = (x: { ordersBefore: number; ordersAfter: number }) => (x.ordersBefore ? round(((x.ordersAfter - x.ordersBefore) / x.ordersBefore) * 100) : null);
  return {
    monthly,
    priceResponse: {
      increases: { ...sens.increases, volumeChange: pct(sens.increases) },
      decreases: { ...sens.decreases, volumeChange: pct(sens.decreases) },
      note: 'Orders on the same listing in the 4 weeks before and after its price changed. A ratio, not proof of cause: season, stock and promotions also move orders.'
    }
  };
}

// ── Consumption by customer type and place (monitors only) ─────────────────────

export async function consumptionBySegment(days = 30) {
  const since = new Date(Date.now() - days * DAY);
  const rows = await prisma.deviceReadingDaily.findMany({
    where: { day: { gte: since }, readings: { gt: 0 } },
    select: { deviceId: true, consumedKg: true, device: { select: { owner: { select: { customerCategory: true, state: true } } } } },
    take: 200000
  });
  const agg = (pick: (r: (typeof rows)[number]) => string) => {
    const m = new Map<string, { kg: number; days: number; monitors: Set<string> }>();
    for (const r of rows) {
      const k = pick(r);
      const x = m.get(k) ?? m.set(k, { kg: 0, days: 0, monitors: new Set() }).get(k)!;
      x.kg += r.consumedKg;
      x.days++;
      x.monitors.add(r.deviceId);
    }
    return [...m.entries()].map(([group, x]) => ({ group, monitors: x.monitors.size, kg: round(x.kg, 2), perMonitorDay: round(x.kg / x.days, 3) })).sort((a, b) => b.kg - a.kg);
  };
  return {
    days,
    byCategory: agg((r) => r.device.owner?.customerCategory ?? 'NOT_GIVEN'),
    byState: agg((r) => r.device.owner?.state?.trim() || 'Not given')
  };
}

// ── Opportunity signals (rule-based, computed live) ────────────────────────────

export interface Signal {
  key: string;
  type: string;
  state: string | null;
  title: string;
  evidence: string;
  action: string;
  strength: number;
}

export async function signals(): Promise<Signal[]> {
  const [geo, prices] = await Promise.all([geography(90), priceIntel(1)]);
  const out: Signal[] = [];
  for (const g of geo) {
    if (g.state === 'Not given') continue;
    if (g.customers >= 5 && g.inStockShare == null) {
      out.push({ key: `no_supply:${g.state}`, type: 'SUPPLY_GAP', state: g.state, title: `No gas supplier in ${g.state}`, evidence: `${g.customers} customers say they are in ${g.state}; no open branch there lists gas.`, action: `Recruit gas suppliers in ${g.state} (Lead finder).`, strength: g.customers });
    } else if (g.gasListings >= 3 && g.inStockShare != null && g.inStockShare < 60) {
      out.push({ key: `stock:${g.state}`, type: 'SUPPLY_GAP', state: g.state, title: `Gas often out of stock in ${g.state}`, evidence: `Only ${g.inStockShare} % of ${g.gasListings} gas listings there are in stock.`, action: 'Ask suppliers about stock, or recruit more.', strength: 100 - g.inStockShare });
    }
    if (g.paidOrders >= 10 && g.hhi != null && g.hhi > 2500) {
      out.push({ key: `concentration:${g.state}`, type: 'SUPPLIER_CONCENTRATION', state: g.state, title: `One supplier dominates ${g.state}`, evidence: `Top supplier has ${g.topSupplierShare} % of ${g.paidOrders} paid orders (HHI ${g.hhi}).`, action: 'Recruit competing suppliers to protect customers and prices.', strength: g.hhi / 100 });
    }
    if (g.customers >= 10 && g.services === 0) {
      out.push({ key: `no_services:${g.state}`, type: 'SERVICE_GAP', state: g.state, title: `No service providers in ${g.state}`, evidence: `${g.customers} customers there and no gas installation or repair service offered.`, action: `Recruit service providers in ${g.state}.`, strength: g.customers / 2 });
    }
  }
  for (const p of prices.states) {
    if (p.state === 'Not given' || p.listings < 3 || p.vsNational == null) continue;
    if (p.vsNational >= 15) {
      out.push({ key: `price_high:${p.state}`, type: 'PRICE', state: p.state, title: `Gas costs more in ${p.state}`, evidence: `Average listed ₦${p.avg}/kg, ${p.vsNational} % above the national average across ${p.listings} listings.`, action: 'A new supplier with a better price could win share; check supply costs.', strength: p.vsNational });
    }
  }
  // Searches that found nothing (website and app, last 30 days).
  const empty = await prisma.appEvent.findMany({
    where: { name: { in: ['gas_searched', 'accessory_searched'] }, occurredAt: { gte: new Date(Date.now() - 30 * DAY) }, properties: { path: ['results'], equals: 0 } },
    select: { properties: true },
    take: 5000
  });
  const terms = new Map<string, number>();
  for (const e of empty) {
    const q = String((e.properties as Record<string, unknown>)?.q ?? '').trim().toLowerCase();
    if (q.length >= 3) terms.set(q, (terms.get(q) ?? 0) + 1);
  }
  for (const [q, n] of [...terms.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 10)) {
    out.push({ key: `unmet_search:${q}`, type: 'UNMET_SEARCH', state: null, title: `“${q}” finds nothing`, evidence: `Searched ${n} times in 30 days with no results.`, action: 'Find suppliers or merchants who sell it.', strength: n });
  }
  return out.sort((a, b) => b.strength - a.strength);
}

// ── Acquisition cost (§17) ─────────────────────────────────────────────────────

/** Spend in a period (each entry prorated by how many of its days fall in it) and the new paying customers it bought. */
export async function acquisition(from: Date, to: Date) {
  const spend = await prisma.marketingSpend.findMany({ where: { periodStart: { lt: to }, periodEnd: { gte: from } } });
  const prorate = (s: (typeof spend)[number]) => {
    const len = Math.max(1, s.periodEnd.getTime() - s.periodStart.getTime() + DAY);
    const overlap = Math.max(0, Math.min(to.getTime(), s.periodEnd.getTime() + DAY) - Math.max(from.getTime(), s.periodStart.getTime()));
    return s.amountNaira * Math.min(1, overlap / len);
  };
  // New paying customers: first ever paid order inside the period.
  const firsts = await prisma.order.groupBy({ by: ['consumerId'], where: { confirmedAt: { not: null } }, _min: { confirmedAt: true } });
  const newPayers = firsts.filter((f) => f._min.confirmedAt && f._min.confirmedAt >= from && f._min.confirmedAt < to).map((f) => f.consumerId);
  const sources = newPayers.length
    ? await prisma.user.groupBy({ by: ['signupSource'], where: { id: { in: newPayers } }, _count: true })
    : [];
  const total = spend.reduce((s, x) => s + prorate(x), 0);
  const bySource = new Map<string, number>();
  for (const s of spend) if (s.sourceKey) bySource.set(s.sourceKey.toLowerCase(), (bySource.get(s.sourceKey.toLowerCase()) ?? 0) + prorate(s));
  return {
    spend: Math.round(total),
    newPayingCustomers: newPayers.length,
    cac: newPayers.length && total ? Math.round(total / newPayers.length) : null,
    bySource: [...new Set([...bySource.keys(), ...sources.map((s) => (s.signupSource ?? '').toLowerCase()).filter(Boolean)])].map((k) => {
      const n = sources.filter((s) => (s.signupSource ?? '').toLowerCase() === k).reduce((a, s) => a + s._count, 0);
      const amount = bySource.get(k) ?? 0;
      return { source: k, spend: Math.round(amount), newPayingCustomers: n, cac: n && amount ? Math.round(amount / n) : null };
    }),
    unattributed: sources.find((s) => !s.signupSource)?._count ?? 0
  };
}
