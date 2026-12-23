/**
 * Refill verification (Data Collation Framework §8.3): a delivered gas order compared with
 * the customer's own monitor. Weight readings are MEASURED; nothing here is guessed:
 * without a monitor, a known empty weight (net kg) or readings on both sides of the
 * cylinder change, the outcome says so instead of a number.
 *
 * Order by size ("12.5 kg"): the customer pays for a full cylinder, so the cylinder's net
 * gas after the change should be about the size. Loose order ("4.16 kg (loose)"): the gas
 * added (after − before) should be about the amount bought.
 * Tolerance: the larger of 0.3 kg and 3 % of what was bought.
 */
import type { RefillOutcome } from '@prisma/client';
import { prisma } from './prisma';
import { kgFromSize } from './cylinderSizes';

export interface Judgement {
  declaredKg: number | null;
  beforeKg: number | null;
  afterKg: number | null;
  measuredKg: number | null;
  differenceKg: number | null;
  outcome: RefillOutcome;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function judgeRefill(input: { declaredKg: number | null; loose: boolean; beforeKg: number | null; afterKg: number | null; comparable: boolean }): Judgement {
  const { declaredKg, loose, beforeKg, afterKg } = input;
  const base = { declaredKg, beforeKg, afterKg, measuredKg: null, differenceKg: null };
  if (!input.comparable || declaredKg == null) return { ...base, outcome: 'NOT_COMPARABLE' };
  if (afterKg == null || (loose && beforeKg == null)) return { ...base, outcome: 'NO_READINGS' };
  const measured = loose ? afterKg - (beforeKg as number) : afterKg;
  const difference = measured - declaredKg;
  const tolerance = Math.max(0.3, declaredKg * 0.03);
  const outcome: RefillOutcome = Math.abs(difference) <= tolerance ? 'MATCHED' : difference < 0 ? 'SHORT' : 'OVER';
  return { ...base, measuredKg: r2(measured), differenceKg: r2(difference), outcome };
}

const HOUR = 3_600_000;

/** Checks delivered gas orders since `since` (null = all). Returns how many were written. */
export async function verifyRefills(since: Date | null): Promise<{ checked: number; written: number }> {
  const orders = await prisma.order.findMany({
    where: {
      vendorId: { not: null },
      deliveredAt: since ? { gte: since } : { not: null },
      OR: [{ items: { some: { kind: 'GAS' } } }, { items: { none: {} }, listing: { kind: 'GAS' } }]
    },
    select: {
      id: true, consumerId: true, vendorId: true, deliveredAt: true, cylinderSize: true, quantity: true,
      items: { select: { kind: true, label: true, quantity: true } }
    },
    take: 5000
  });
  if (orders.length === 0) return { checked: 0, written: 0 };

  const existing = await prisma.refillVerification.findMany({ where: { orderId: { in: orders.map((o) => o.id) } }, select: { orderId: true, outcome: true, disputeStatus: true } });
  const done = new Map(existing.map((e) => [e.orderId, e]));
  let written = 0;

  for (const o of orders) {
    const prev = done.get(o.id);
    // Final once judged; NO_READINGS is retried for 3 days while readings may still arrive. A dispute freezes it.
    if (prev && (prev.outcome !== 'NO_READINGS' || prev.disputeStatus !== 'NONE' || Date.now() - o.deliveredAt!.getTime() > 72 * HOUR)) continue;

    const device = await prisma.device.findFirst({
      where: { ownerId: o.consumerId, claimedAt: { not: null, lte: o.deliveredAt! }, revokedAt: null },
      orderBy: { claimedAt: 'asc' },
      select: { id: true }
    });
    if (!device) continue; // no monitor: nothing to compare with, and no row

    const lines = (o.items.length ? o.items : [{ kind: 'GAS', label: o.cylinderSize, quantity: o.quantity }]).filter((l) => l.kind === 'GAS');
    const one = lines.length === 1 && lines[0].quantity === 1;
    const label = lines[0]?.label ?? '';
    const loose = /\(loose\)/i.test(label);
    const declaredKg = lines.length ? kgFromSize(label.replace(/\((?:loose|swap)\)/i, '').trim()) : null;

    // The swap the monitor saw nearest the delivery (from 2 h before to 24 h after).
    const delivered = o.deliveredAt!.getTime();
    const change = await prisma.deviceEvent.findFirst({
      where: { deviceId: device.id, code: 'CYLINDER_CHANGED', t: { gte: new Date(delivered - 2 * HOUR), lte: new Date(delivered + 24 * HOUR) } },
      orderBy: { t: 'asc' },
      select: { t: true }
    });
    const pivot = change?.t ?? null;
    const [before, after] = pivot
      ? await Promise.all([
          prisma.deviceReading.findFirst({ where: { deviceId: device.id, settled: true, netKg: { not: null }, t: { lt: pivot, gte: new Date(pivot.getTime() - 48 * HOUR) } }, orderBy: { t: 'desc' }, select: { netKg: true } }),
          prisma.deviceReading.findFirst({ where: { deviceId: device.id, settled: true, netKg: { not: null }, t: { gt: new Date(pivot.getTime() + 2 * 60_000), lte: new Date(pivot.getTime() + 6 * HOUR) } }, orderBy: { t: 'asc' }, select: { netKg: true } })
        ])
      : [null, null];

    const j = judgeRefill({ declaredKg, loose, beforeKg: before?.netKg ?? null, afterKg: after?.netKg ?? null, comparable: one });
    await prisma.refillVerification.upsert({
      where: { orderId: o.id },
      create: { orderId: o.id, deviceId: device.id, customerId: o.consumerId, vendorId: o.vendorId, ...j },
      update: { deviceId: device.id, ...j, computedAt: new Date() }
    });
    written++;
  }
  return { checked: orders.length, written };
}
