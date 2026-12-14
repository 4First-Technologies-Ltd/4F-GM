/**
 * Forecasts (Data Collation Framework phase 4, §22). Rule-based and explainable first: each
 * forecast is a Prediction row with its model version, inputs, a low–high range and
 * confidence. Later the real outcome is attached and the error worked out, so every model
 * version has a measured accuracy. Predictions are always PREDICTED, never shown as fact.
 *
 *  DEPLETION  per monitor: days until the cylinder runs low, from recent daily use
 *  REFILL     per customer: days until the next refill, from their own gaps (else everyone's)
 *  CHURN      per customer: chance of no paid order in the next 60 days, from how overdue they are
 *  STOCKOUT   per counted listing: days until the units run out, from the last 28 days' sales
 *  DEMAND_*   per state and nationally: orders, service bookings, deliveries in the next 7 days
 *
 * Daily from 04:00 Lagos (FORECASTS_ENABLED=false stops it); customer forecasts once a week.
 * Every row has a dedupe key, so a re-run on the same day adds nothing.
 */
import type { Confidence, Prisma, PredictionKind } from '@prisma/client';
import { prisma } from './prisma';

const DAY = 864e5;
const r1 = (n: number) => Math.round(n * 10) / 10;
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
};

export const VERSIONS: Record<PredictionKind, string> = {
  DEPLETION: 'depletion-rule-v1',
  REFILL: 'refill-interval-v1',
  CHURN: 'churn-overdue-v1',
  STOCKOUT: 'stockout-rate-v1',
  DEMAND_ORDERS: 'demand-4wk-mean-v1',
  DEMAND_SERVICES: 'demand-4wk-mean-v1',
  DEMAND_DELIVERIES: 'demand-4wk-mean-v1'
};
const CHURN_WINDOW_DAYS = 60;

// ── The rules (pure, tested) ───────────────────────────────────────────────────

/** Days of gas left from the net kg now and recent daily use (kg). Null when there is too little to go on. */
export function depletionRule(netKg: number, dailyUse: number[]) {
  if (netKg <= 0 || dailyUse.length < 3) return null;
  const mid = quantile(dailyUse, 0.5)!;
  if (mid <= 0.01) return null; // hardly used: no meaningful date
  const p25 = quantile(dailyUse, 0.25)!;
  const p75 = quantile(dailyUse, 0.75)!;
  const confidence: Confidence = dailyUse.length >= 10 ? 'HIGH' : dailyUse.length >= 5 ? 'MEDIUM' : 'LOW';
  return {
    days: r1(netKg / mid),
    low: p75 > 0 ? r1(netKg / p75) : null,
    high: p25 > 0.01 ? r1(netKg / p25) : null,
    confidence
  };
}

/** Days from the last refill to the next, from the customer's own gaps, else everyone's. */
export function refillRule(gapsDays: number[], populationMedian: number | null) {
  if (gapsDays.length >= 2) {
    return { days: r1(quantile(gapsDays, 0.5)!), low: r1(quantile(gapsDays, 0.25)!), high: r1(quantile(gapsDays, 0.75)!), confidence: (gapsDays.length >= 4 ? 'HIGH' : 'MEDIUM') as Confidence, basis: 'own' };
  }
  if (gapsDays.length === 1) return { days: r1(gapsDays[0]), low: null, high: null, confidence: 'LOW' as Confidence, basis: 'own' };
  if (populationMedian) return { days: r1(populationMedian), low: null, high: null, confidence: 'LOW' as Confidence, basis: 'everyone' };
  return null;
}

/** Chance (0–1) of no paid order in the next 60 days, from how overdue the customer is against their usual gap. */
export function churnRule(daysSinceLast: number, typicalGap: number) {
  const r = daysSinceLast / Math.max(typicalGap, 7);
  const p = r < 1 ? 0.1 : r < 1.5 ? 0.3 : r < 2 ? 0.5 : r < 3 ? 0.7 : 0.9;
  return { probability: p, overdueRatio: r1(r) };
}

/** Days until counted stock runs out at the recent selling rate. */
export function stockoutRule(stockQty: number, unitsSold28d: number) {
  if (stockQty <= 0 || unitsSold28d <= 0) return null;
  const perDay = unitsSold28d / 28;
  return { days: r1(stockQty / perDay), perDay: Math.round(perDay * 100) / 100, confidence: (unitsSold28d >= 20 ? 'MEDIUM' : 'LOW') as Confidence };
}

/** Next 7 days from the last four 7-day totals: their mean, with the lowest and highest as the range. */
export function demandRule(weekTotals: number[]) {
  if (weekTotals.length < 4) return null;
  const mean = weekTotals.reduce((a, b) => a + b, 0) / weekTotals.length;
  const spread = Math.max(...weekTotals) - Math.min(...weekTotals);
  return { value: r1(mean), low: Math.min(...weekTotals), high: Math.max(...weekTotals), confidence: (mean >= 20 && spread <= mean ? 'MEDIUM' : 'LOW') as Confidence };
}

// ── Making forecasts ───────────────────────────────────────────────────────────

/** Lagos calendar day and ISO-ish week, for dedupe keys. */
function lagosDay(d: Date) {
  return new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
}
function lagosWeek(d: Date) {
  const t = new Date(d.getTime() + 3_600_000);
  const monday = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - ((t.getUTCDay() + 6) % 7)));
  return monday.toISOString().slice(0, 10);
}

type Row = Prisma.PredictionCreateManyInput;
const add = (rows: Row[], r: Omit<Row, 'modelVersion'> & { kind: PredictionKind }) => rows.push({ ...r, modelVersion: VERSIONS[r.kind] });

async function depletion(now: Date, rows: Row[]) {
  const devices = await prisma.device.findMany({
    where: { claimedAt: { not: null, lte: now }, revokedAt: null, readings: { some: { t: { gte: new Date(now.getTime() - 3 * DAY), lte: now } } } },
    select: { id: true, ownerId: true }
  });
  for (const d of devices) {
    const [last, days] = await Promise.all([
      prisma.deviceReading.findFirst({ where: { deviceId: d.id, settled: true, netKg: { not: null }, t: { lte: now } }, orderBy: { t: 'desc' }, select: { netKg: true, t: true } }),
      prisma.deviceReadingDaily.findMany({ where: { deviceId: d.id, day: { gte: new Date(now.getTime() - 15 * DAY), lt: new Date(now.getTime() - DAY / 2) }, readings: { gt: 0 } }, select: { consumedKg: true } })
    ]);
    if (!last?.netKg) continue;
    const f = depletionRule(last.netKg, days.map((x) => x.consumedKg));
    if (!f) continue;
    const date = new Date(now.getTime() + f.days * DAY);
    add(rows, {
      kind: 'DEPLETION', subjectType: 'device', subjectId: d.id, forecastAt: now, periodStart: now,
      periodEnd: new Date(now.getTime() + ((f.high ?? f.days) + 30) * DAY), predictedValue: f.days, predictedDate: date, lowValue: f.low, highValue: f.high,
      confidence: f.confidence, inputs: { netKg: last.netKg, readingAt: last.t.toISOString(), daysOfUse: days.length, medianDailyKg: r1((last.netKg / f.days) * 100) / 100, ownerId: d.ownerId },
      dedupeKey: `DEPLETION:${d.id}:${lagosDay(now)}`
    });
  }
}

async function customers(now: Date, rows: Row[]) {
  const since = new Date(now.getTime() - 365 * DAY);
  const orders = await prisma.order.findMany({
    where: { vendorId: { not: null }, deliveredAt: { gte: since, lte: now }, OR: [{ items: { some: { kind: 'GAS' } } }, { items: { none: {} }, listing: { kind: 'GAS' } }] },
    orderBy: [{ consumerId: 'asc' }, { deliveredAt: 'asc' }],
    select: { consumerId: true, deliveredAt: true },
    take: 200000
  });
  const by = new Map<string, number[]>();
  for (const o of orders) (by.get(o.consumerId) ?? by.set(o.consumerId, []).get(o.consumerId)!).push(o.deliveredAt!.getTime());
  const allGaps: number[] = [];
  for (const ts of by.values()) for (let i = 1; i < ts.length; i++) allGaps.push((ts[i] - ts[i - 1]) / DAY);
  const popMedian = quantile(allGaps, 0.5);
  const week = lagosWeek(now);
  for (const [customerId, ts] of by) {
    const gaps = ts.slice(1).map((t, i) => (t - ts[i]) / DAY);
    const last = ts[ts.length - 1];
    const f = refillRule(gaps, popMedian);
    if (!f) continue;
    const predicted = new Date(last + f.days * DAY);
    const daysAhead = r1((predicted.getTime() - now.getTime()) / DAY);
    // Already overdue: a "next refill" in the past says nothing; the churn forecast covers them.
    if (daysAhead >= 0) add(rows, {
      kind: 'REFILL', subjectType: 'customer', subjectId: customerId, forecastAt: now, periodStart: now, periodEnd: new Date(Math.max(predicted.getTime(), now.getTime()) + 120 * DAY),
      predictedValue: daysAhead, predictedDate: predicted,
      lowValue: f.low != null ? r1((last + f.low * DAY - now.getTime()) / DAY) : null, highValue: f.high != null ? r1((last + f.high * DAY - now.getTime()) / DAY) : null,
      confidence: f.confidence, inputs: { refills: ts.length, lastRefill: new Date(last).toISOString(), typicalGapDays: f.days, basis: f.basis },
      dedupeKey: `REFILL:${customerId}:${week}`
    });
    const c = churnRule((now.getTime() - last) / DAY, f.days);
    add(rows, {
      kind: 'CHURN', subjectType: 'customer', subjectId: customerId, forecastAt: now, periodStart: now, periodEnd: new Date(now.getTime() + CHURN_WINDOW_DAYS * DAY),
      predictedValue: c.probability, confidence: f.basis === 'own' && gaps.length >= 2 ? 'MEDIUM' : 'LOW',
      inputs: { daysSinceLastRefill: r1((now.getTime() - last) / DAY), typicalGapDays: f.days, overdueRatio: c.overdueRatio, windowDays: CHURN_WINDOW_DAYS },
      dedupeKey: `CHURN:${customerId}:${week}`
    });
  }
}

async function stock(now: Date, rows: Row[]) {
  const listings = await prisma.gasListing.findMany({ where: { stockQty: { gt: 0 }, inStock: true }, select: { id: true, stockQty: true, vendorId: true } });
  for (const l of listings) {
    const sold = await prisma.orderItem.aggregate({ where: { listingId: l.id, order: { confirmedAt: { gte: new Date(now.getTime() - 28 * DAY), lte: now }, status: { not: 'CANCELLED' } } }, _sum: { quantity: true } });
    const f = stockoutRule(l.stockQty!, sold._sum.quantity ?? 0);
    if (!f) continue;
    add(rows, {
      kind: 'STOCKOUT', subjectType: 'listing', subjectId: l.id, forecastAt: now, periodStart: now, periodEnd: new Date(now.getTime() + (f.days + 60) * DAY),
      predictedValue: f.days, predictedDate: new Date(now.getTime() + f.days * DAY), confidence: f.confidence,
      inputs: { stockQty: l.stockQty, unitsSold28d: sold._sum.quantity ?? 0, perDay: f.perDay, vendorId: l.vendorId }, dedupeKey: `STOCKOUT:${l.id}:${lagosDay(now)}`
    });
  }
}

/** Counts per 7-day block (most recent last) for the last 4 weeks, by state and in total. */
async function weekly(kind: PredictionKind, now: Date) {
  const since = new Date(now.getTime() - 28 * DAY);
  const rows =
    kind === 'DEMAND_SERVICES'
      ? (await prisma.serviceRequest.findMany({ where: { paidAt: { gte: since, lt: now } }, select: { paidAt: true, branch: { select: { state: true } } } })).map((r) => ({ at: r.paidAt!, state: r.branch?.state }))
      : kind === 'DEMAND_DELIVERIES'
        ? (await prisma.order.findMany({ where: { deliveredAt: { gte: since, lt: now } }, select: { deliveredAt: true, branch: { select: { state: true } } } })).map((r) => ({ at: r.deliveredAt!, state: r.branch?.state }))
        : (await prisma.order.findMany({ where: { confirmedAt: { gte: since, lt: now } }, select: { confirmedAt: true, branch: { select: { state: true } } } })).map((r) => ({ at: r.confirmedAt!, state: r.branch?.state }));
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const week = 3 - Math.min(3, Math.floor((now.getTime() - r.at.getTime()) / (7 * DAY)));
    for (const k of ['all', r.state?.trim() || null]) {
      if (!k) continue;
      (out.get(k) ?? out.set(k, [0, 0, 0, 0]).get(k)!)[week]++;
    }
  }
  if (!out.has('all')) out.set('all', [0, 0, 0, 0]);
  return out;
}

async function demand(now: Date, rows: Row[]) {
  for (const kind of ['DEMAND_ORDERS', 'DEMAND_SERVICES', 'DEMAND_DELIVERIES'] as const) {
    // Only with 4 full weeks of history behind it: a younger platform gets no demand forecast.
    const first = kind === 'DEMAND_SERVICES' ? await prisma.serviceRequest.findFirst({ where: { paidAt: { not: null } }, orderBy: { paidAt: 'asc' }, select: { paidAt: true } }) : await prisma.order.findFirst({ where: { confirmedAt: { not: null } }, orderBy: { confirmedAt: 'asc' }, select: { confirmedAt: true } });
    const firstAt = (first as { paidAt?: Date | null; confirmedAt?: Date | null } | null);
    const start = firstAt?.paidAt ?? firstAt?.confirmedAt;
    if (!start || now.getTime() - start.getTime() < 28 * DAY) continue;
    for (const [state, totals] of await weekly(kind, now)) {
      const f = demandRule(totals);
      if (!f) continue;
      add(rows, {
        kind, subjectType: 'state', subjectId: state, forecastAt: now, periodStart: now, periodEnd: new Date(now.getTime() + 7 * DAY),
        predictedValue: f.value, lowValue: f.low, highValue: f.high, confidence: f.confidence, inputs: { lastFourWeeks: totals },
        dedupeKey: `${kind}:${state}:${lagosDay(now)}`
      });
    }
  }
}

export async function makeForecasts(now = new Date()): Promise<number> {
  const rows: Row[] = [];
  await depletion(now, rows);
  await customers(now, rows);
  await stock(now, rows);
  await demand(now, rows);
  if (!rows.length) return 0;
  return (await prisma.prediction.createMany({ data: rows, skipDuplicates: true })).count;
}

// ── Checking forecasts against what happened ───────────────────────────────────

const daysBetween = (a: Date, b: Date) => r1((b.getTime() - a.getTime()) / DAY);

export async function resolvePredictions(now = new Date()): Promise<{ resolved: number; expired: number }> {
  let resolved = 0;
  let expired = 0;
  const open = await prisma.prediction.findMany({ where: { status: 'OPEN', forecastAt: { lt: now } }, take: 20000, orderBy: { forecastAt: 'asc' } });
  const done = async (id: string, data: Prisma.PredictionUpdateInput) => {
    await prisma.prediction.update({ where: { id }, data: { ...data, status: 'RESOLVED', resolvedAt: now } });
    resolved++;
  };
  for (const p of open) {
    if (p.kind === 'DEPLETION') {
      // Ran low (≤0.5 kg) or the cylinder was changed, whichever came first.
      const [low, swap] = await Promise.all([
        prisma.deviceReading.findFirst({ where: { deviceId: p.subjectId, settled: true, netKg: { lte: 0.5 }, t: { gt: p.forecastAt } }, orderBy: { t: 'asc' }, select: { t: true } }),
        prisma.deviceEvent.findFirst({ where: { deviceId: p.subjectId, code: 'CYLINDER_CHANGED', t: { gt: p.forecastAt } }, orderBy: { t: 'asc' }, select: { t: true } })
      ]);
      const at = [low?.t, swap?.t].filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime())[0];
      if (at) {
        const actual = daysBetween(p.forecastAt, at);
        await done(p.id, { actualDate: at, actualValue: actual, error: r1(actual - p.predictedValue) });
        continue;
      }
    } else if (p.kind === 'REFILL') {
      const next = await prisma.order.findFirst({
        where: { consumerId: p.subjectId, vendorId: { not: null }, deliveredAt: { gt: p.forecastAt, lte: now }, OR: [{ items: { some: { kind: 'GAS' } } }, { items: { none: {} }, listing: { kind: 'GAS' } }] },
        orderBy: { deliveredAt: 'asc' },
        select: { deliveredAt: true }
      });
      if (next?.deliveredAt) {
        const actual = daysBetween(p.forecastAt, next.deliveredAt);
        await done(p.id, { actualDate: next.deliveredAt, actualValue: actual, error: r1(actual - p.predictedValue) });
        continue;
      }
    } else if (p.kind === 'CHURN') {
      if (now >= p.periodEnd) {
        const ordered = await prisma.order.findFirst({ where: { consumerId: p.subjectId, confirmedAt: { gt: p.forecastAt, lte: p.periodEnd } }, select: { id: true } });
        const churned = ordered ? 0 : 1;
        await done(p.id, { actualValue: churned, error: Math.round((p.predictedValue - churned) * 1000) / 1000 });
      }
      continue;
    } else if (p.kind === 'STOCKOUT') {
      const out = await prisma.listingChange.findFirst({
        where: { listingId: p.subjectId, changedAt: { gt: p.forecastAt }, OR: [{ kind: 'stock', newValue: 0 }, { kind: 'stock_qty', newValue: 0 }] },
        orderBy: { changedAt: 'asc' },
        select: { changedAt: true }
      });
      if (out) {
        const actual = daysBetween(p.forecastAt, out.changedAt);
        await done(p.id, { actualDate: out.changedAt, actualValue: actual, error: r1(actual - p.predictedValue) });
        continue;
      }
    } else if (now >= p.periodEnd) {
      // Demand: count what actually happened in the 7 days.
      const inState = p.subjectId === 'all' ? {} : { branch: { state: { equals: p.subjectId, mode: 'insensitive' as const } } };
      const win = { gt: p.periodStart, lte: p.periodEnd };
      const actual =
        p.kind === 'DEMAND_SERVICES'
          ? await prisma.serviceRequest.count({ where: { paidAt: win, ...inState } })
          : p.kind === 'DEMAND_DELIVERIES'
            ? await prisma.order.count({ where: { deliveredAt: win, ...inState } })
            : await prisma.order.count({ where: { confirmedAt: win, ...inState } });
      await done(p.id, { actualValue: actual, error: r1(actual - p.predictedValue) });
      continue;
    }
    if (now > p.periodEnd) {
      await prisma.prediction.update({ where: { id: p.id }, data: { status: 'EXPIRED', resolvedAt: now } });
      expired++;
    }
  }
  return { resolved, expired };
}

// ── Accuracy ───────────────────────────────────────────────────────────────────

export interface Performance {
  kind: PredictionKind;
  modelVersion: string;
  open: number;
  resolved: number;
  expired: number;
  /** Day forecasts: mean absolute error and mean error (bias; + = happened later than forecast). */
  maeDays: number | null;
  biasDays: number | null;
  /** Share of outcomes inside the forecast's low–high range (when it had one). */
  inRange: number | null;
  /** Churn: Brier score (0 best) and share right at a 50 % cut. */
  brier: number | null;
  hitRate: number | null;
  /** Demand: mean absolute percentage error over weeks with any actual. */
  mape: number | null;
}

export function performanceOf(kind: PredictionKind, rows: { status: string; predictedValue: number; actualValue: number | null; error: number | null; lowValue: number | null; highValue: number | null }[]): Omit<Performance, 'kind' | 'modelVersion'> {
  const res = rows.filter((r) => r.status === 'RESOLVED' && r.actualValue != null && r.error != null);
  const ranged = res.filter((r) => r.lowValue != null && r.highValue != null);
  const base = {
    open: rows.filter((r) => r.status === 'OPEN').length,
    resolved: res.length,
    expired: rows.filter((r) => r.status === 'EXPIRED').length,
    maeDays: null as number | null,
    biasDays: null as number | null,
    inRange: ranged.length ? r1((ranged.filter((r) => r.actualValue! >= r.lowValue! && r.actualValue! <= r.highValue!).length / ranged.length) * 100) : null,
    brier: null as number | null,
    hitRate: null as number | null,
    mape: null as number | null
  };
  if (!res.length) return base;
  if (kind === 'CHURN') {
    base.brier = Math.round((res.reduce((s, r) => s + r.error! ** 2, 0) / res.length) * 1000) / 1000;
    base.hitRate = r1((res.filter((r) => (r.predictedValue >= 0.5 ? 1 : 0) === r.actualValue).length / res.length) * 100);
  } else if (kind.startsWith('DEMAND')) {
    const withActual = res.filter((r) => r.actualValue! > 0);
    base.mape = withActual.length ? r1((withActual.reduce((s, r) => s + Math.abs(r.error!) / r.actualValue!, 0) / withActual.length) * 100) : null;
  } else {
    base.maeDays = r1(res.reduce((s, r) => s + Math.abs(r.error!), 0) / res.length);
    base.biasDays = r1(res.reduce((s, r) => s + r.error!, 0) / res.length);
  }
  return base;
}

export async function performance(): Promise<Performance[]> {
  const groups = await prisma.prediction.groupBy({ by: ['kind', 'modelVersion'] });
  return Promise.all(
    groups.map(async (g) => {
      const rows = await prisma.prediction.findMany({
        where: { kind: g.kind, modelVersion: g.modelVersion },
        select: { status: true, predictedValue: true, actualValue: true, error: true, lowValue: true, highValue: true },
        take: 50000,
        orderBy: { forecastAt: 'desc' }
      });
      return { kind: g.kind, modelVersion: g.modelVersion, ...performanceOf(g.kind, rows) };
    })
  );
}

// ── Anomalies (live) ───────────────────────────────────────────────────────────

export interface Anomaly { key: string; type: string; title: string; evidence: string; action: string; subjectType: string; subjectId: string }

/** Unusual things worth a look. A flag, not a finding: unusual gas use is never treated as a leak. */
export async function anomalies(now = new Date()): Promise<Anomaly[]> {
  const out: Anomaly[] = [];
  // Unusual gas use yesterday against the monitor's own last two weeks.
  const recent = await prisma.deviceReadingDaily.findMany({ where: { day: { gte: new Date(now.getTime() - 16 * DAY) }, readings: { gt: 0 } }, select: { deviceId: true, day: true, consumedKg: true }, orderBy: { day: 'asc' } });
  const byDevice = new Map<string, { day: Date; kg: number }[]>();
  for (const r of recent) (byDevice.get(r.deviceId) ?? byDevice.set(r.deviceId, []).get(r.deviceId)!).push({ day: r.day, kg: r.consumedKg });
  for (const [deviceId, days] of byDevice) {
    if (days.length < 6) continue;
    const last = days[days.length - 1];
    if (now.getTime() - last.day.getTime() > 3 * DAY) continue;
    const usual = quantile(days.slice(0, -1).map((d) => d.kg), 0.5) ?? 0;
    if (last.kg >= Math.max(1, usual * 3)) {
      out.push({ key: `use:${deviceId}:${last.day.toISOString().slice(0, 10)}`, type: 'UNUSUAL_USE', subjectType: 'device', subjectId: deviceId, title: `Unusual gas use on monitor ${deviceId}`, evidence: `${r1(last.kg)} kg on ${last.day.toISOString().slice(0, 10)} against a usual ${r1(usual)} kg a day.`, action: 'Could be heavy cooking, a reading problem or a leak: check with the customer. Do not record it as a leak unless someone has inspected it.' });
    }
  }
  // Monitors faulting again and again.
  const faults = await prisma.deviceEvent.groupBy({ by: ['deviceId'], where: { code: { in: ['FAULT', 'TAMPER'] }, t: { gte: new Date(now.getTime() - 7 * DAY) } }, _count: true });
  for (const f of faults.filter((x) => x._count >= 3)) {
    out.push({ key: `faults:${f.deviceId}`, type: 'DEVICE_FAULTS', subjectType: 'device', subjectId: f.deviceId, title: `Monitor ${f.deviceId} keeps reporting faults`, evidence: `${f._count} fault or tamper events in 7 days.`, action: 'Arrange a check or replacement (Monitor records).' });
  }
  // Sudden price jumps.
  const jumps = await prisma.listingChange.findMany({ where: { kind: 'price', changedAt: { gte: new Date(now.getTime() - 7 * DAY) }, oldValue: { gt: 0 } }, select: { id: true, listingId: true, vendorId: true, oldValue: true, newValue: true } });
  for (const j of jumps) {
    const change = ((j.newValue ?? 0) - j.oldValue!) / j.oldValue!;
    if (Math.abs(change) >= 0.3) {
      out.push({ key: `price:${j.id}`, type: 'PRICE_JUMP', subjectType: 'listing', subjectId: j.listingId, title: `Price ${change > 0 ? 'rose' : 'fell'} ${Math.round(Math.abs(change) * 100)} %`, evidence: `A listing went from ₦${j.oldValue} to ₦${j.newValue} this week.`, action: 'Check it is not a typing mistake (e.g. a missing zero) with the vendor.' });
    }
  }
  // Suppliers whose refills keep coming up short on customers' monitors.
  const checks = await prisma.refillVerification.groupBy({ by: ['vendorId', 'outcome'], where: { computedAt: { gte: new Date(now.getTime() - 90 * DAY) }, outcome: { in: ['MATCHED', 'SHORT', 'OVER'] }, vendorId: { not: null } }, _count: true });
  const vendors = new Map<string, { short: number; all: number }>();
  for (const c of checks) {
    const v = vendors.get(c.vendorId!) ?? vendors.set(c.vendorId!, { short: 0, all: 0 }).get(c.vendorId!)!;
    v.all += c._count;
    if (c.outcome === 'SHORT') v.short += c._count;
  }
  for (const [vendorId, v] of vendors) {
    if (v.short >= 2 && v.short / v.all >= 0.4) {
      out.push({ key: `short:${vendorId}`, type: 'SHORT_REFILLS', subjectType: 'vendor', subjectId: vendorId, title: 'A supplier\'s refills are often short', evidence: `${v.short} of ${v.all} refills checked by customers' monitors in 90 days came up short.`, action: 'Review with the supplier (Data intelligence → Refill checks).' });
    }
  }
  // Many paid orders cancelled at one supplier this week.
  const cancels = await prisma.order.groupBy({ by: ['vendorId'], where: { status: 'CANCELLED', confirmedAt: { not: null }, updatedAt: { gte: new Date(now.getTime() - 7 * DAY) }, vendorId: { not: null } }, _count: true });
  for (const c of cancels.filter((x) => x._count >= 3)) {
    out.push({ key: `cancels:${c.vendorId}`, type: 'CANCELLATIONS', subjectType: 'vendor', subjectId: c.vendorId!, title: 'Many paid orders cancelled at one supplier', evidence: `${c._count} paid orders cancelled in 7 days.`, action: 'Find out why (stock, staffing, payments) before customers are lost.' });
  }
  return out;
}

// ── Schedule ───────────────────────────────────────────────────────────────────

let running = false;
let lastDay: string | null = null;
export const forecastStatus = { lastRunAt: null as string | null, lastMade: 0, lastResolved: 0, lastExpired: 0, lastError: null as string | null };

export async function runForecasts(now = new Date()) {
  if (running) return false;
  running = true;
  try {
    const r = await resolvePredictions(now);
    forecastStatus.lastMade = await makeForecasts(now);
    forecastStatus.lastResolved = r.resolved;
    forecastStatus.lastExpired = r.expired;
    forecastStatus.lastRunAt = now.toISOString();
    forecastStatus.lastError = null;
  } catch (err) {
    forecastStatus.lastError = err instanceof Error ? err.message : String(err);
    console.error('[forecasts] run failed', err);
  } finally {
    running = false;
  }
  return true;
}

export function startForecasts(): void {
  if (process.env.FORECASTS_ENABLED === 'false') return;
  setInterval(() => {
    const now = new Date();
    const day = lagosDay(now);
    const lagosHour = new Date(now.getTime() + 3_600_000).getUTCHours();
    if (lagosHour >= 4 && lastDay !== day) {
      lastDay = day;
      void runForecasts(now);
    }
  }, 15 * 60_000).unref();
}
