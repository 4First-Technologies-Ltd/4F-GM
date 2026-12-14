/**
 * Data intelligence (Data Collation Framework): the admin page's API at /api/admin/data.
 * Reads are open to every admin role (figures and definitions, ids only, no personal
 * details); starting a collection is OPERATIONS; exports are SUPER_ADMIN and audited.
 */
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations, requireSuperAdmin } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { EVENT_CATALOG } from '../../lib/dataEvents';
import { collectorStatus, runCollector } from '../../lib/dataCollector';
import { computeKpis } from '../../lib/dataKpis';
import { coverage, dictionary } from '../../lib/dataRegister';
import { qualityChecks } from '../../lib/dataQuality';

const router = Router();

/** ?days=N (1–365, default 30) → [now − N days, now). */
function period(q: unknown): { from: Date; to: Date; days: number } {
  const days = Math.min(365, Math.max(1, Math.round(Number(q) || 30)));
  const to = new Date();
  return { from: new Date(to.getTime() - days * 864e5), to, days };
}

router.get(
  '/overview',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const since = new Date(Date.now() - 864e5);
    const [total, lastDay, backfilled, cov, quality] = await Promise.all([
      prisma.dataEvent.count(),
      prisma.dataEvent.count({ where: { recordedAt: { gte: since } } }),
      prisma.dataEvent.count({ where: { backfilled: true } }),
      coverage(),
      qualityChecks()
    ]);
    const items = cov.flatMap((d) => d.items);
    const scored = quality.filter((q) => q.score != null);
    return res.json({
      collector: collectorStatus(),
      events: { total, lastDay, backfilled, catalogue: EVENT_CATALOG.length, collected: EVENT_CATALOG.filter((e) => e.source !== 'not_collected').length },
      coverage: {
        domains: cov.length,
        collected: items.filter((i) => i.status === 'COLLECTED').length,
        partial: items.filter((i) => i.status === 'PARTIAL').length,
        missing: items.filter((i) => i.status === 'MISSING').length
      },
      quality: { checks: quality.length, average: scored.length ? Math.round((scored.reduce((s, q) => s + (q.score ?? 0), 0) / scored.length) * 10) / 10 : null }
    });
  })
);

router.get('/coverage', requireAdmin, asyncHandler(async (_req, res) => res.json({ domains: await coverage() })));

router.get(
  '/events/catalog',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { from, days } = period(req.query.days);
    const [all, recent, last, readingsAll, readingsRecent, lastReading] = await Promise.all([
      prisma.dataEvent.groupBy({ by: ['name'], _count: true }),
      prisma.dataEvent.groupBy({ by: ['name'], where: { occurredAt: { gte: from } }, _count: true }),
      prisma.dataEvent.groupBy({ by: ['name'], _max: { occurredAt: true } }),
      prisma.deviceReading.count(),
      prisma.deviceReading.count({ where: { t: { gte: from } } }),
      prisma.deviceReading.findFirst({ orderBy: { t: 'desc' }, select: { t: true } })
    ]);
    const n = (rows: { name: string; _count: number }[], name: string) => rows.find((r) => r.name === name)?._count ?? 0;
    return res.json({
      days,
      events: EVENT_CATALOG.map((e) =>
        e.source === 'device_readings'
          ? { ...e, total: readingsAll, inPeriod: readingsRecent, lastAt: lastReading?.t ?? null }
          : { ...e, total: n(all, e.name), inPeriod: n(recent, e.name), lastAt: last.find((r) => r.name === e.name)?._max.occurredAt ?? null }
      )
    });
  })
);

const eventsQuery = z.object({
  name: z.string().max(60).optional(),
  entityId: z.string().max(80).optional(),
  customerId: z.string().max(80).optional(),
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50)
});

/** The log itself, newest first, paged by time. Ids only. */
router.get(
  '/events',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const q = eventsQuery.safeParse(req.query);
    if (!q.success) return res.status(400).json({ error: q.error.issues[0].message });
    const { name, entityId, customerId, before, limit } = q.data;
    const rows = await prisma.dataEvent.findMany({
      where: { ...(name ? { name } : {}), ...(entityId ? { entityId } : {}), ...(customerId ? { customerId } : {}), ...(before ? { occurredAt: { lt: before } } : {}) },
      orderBy: { occurredAt: 'desc' },
      take: limit
    });
    return res.json({ events: rows, next: rows.length === limit ? rows[rows.length - 1].occurredAt : null });
  })
);

router.get(
  '/kpis',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { from, to, days } = period(req.query.days);
    return res.json({ days, from, to, kpis: await computeKpis(from, to) });
  })
);

router.get('/quality', requireAdmin, asyncHandler(async (_req, res) => res.json({ checks: await qualityChecks() })));

router.get('/dictionary', requireAdmin, asyncHandler(async (_req, res) => res.json({ models: dictionary() })));

const collectSchema = z.object({ mode: z.enum(['live', 'full']).default('live') });

/** Starts a pass in the background; the Overview tab polls /overview for its progress. */
router.post(
  '/collect',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = collectSchema.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    if (collectorStatus().running) return res.status(409).json({ error: 'A collection is already running', code: 'RUNNING' });
    void runCollector(body.data.mode);
    await writeAuditLog(req, {
      action: 'DATA_COLLECTED',
      resource: 'dataEvents',
      summary: body.data.mode === 'full' ? 'Started a full event collection (backfill)' : 'Started an event collection'
    });
    return res.status(202).json({ started: true, collector: collectorStatus() });
  })
);

// ── Refill checks (lib/refillVerification.ts) ─────────────────────────────────
const refillQuery = z.object({
  outcome: z.enum(['MATCHED', 'SHORT', 'OVER', 'NO_READINGS', 'NOT_COMPARABLE']).optional(),
  dispute: z.enum(['NONE', 'OPEN', 'RESOLVED']).optional(),
  page: z.coerce.number().int().min(1).default(1)
});

router.get(
  '/refill-checks',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const q = refillQuery.safeParse(req.query);
    if (!q.success) return res.status(400).json({ error: q.error.issues[0].message });
    const where = { ...(q.data.outcome ? { outcome: q.data.outcome } : {}), ...(q.data.dispute ? { disputeStatus: q.data.dispute } : {}) };
    const [rows, total, byOutcome] = await Promise.all([
      prisma.refillVerification.findMany({ where, orderBy: { computedAt: 'desc' }, skip: (q.data.page - 1) * 25, take: 25 }),
      prisma.refillVerification.count({ where }),
      prisma.refillVerification.groupBy({ by: ['outcome'], _count: true })
    ]);
    const vendors = await prisma.vendorProfile.findMany({ where: { id: { in: rows.map((r) => r.vendorId).filter(Boolean) as string[] } }, select: { id: true, businessName: true } });
    return res.json({
      data: rows.map((r) => ({ ...r, business: vendors.find((v) => v.id === r.vendorId)?.businessName ?? null })),
      total,
      page: q.data.page,
      pageSize: 25,
      summary: Object.fromEntries(byOutcome.map((o) => [o.outcome, o._count]))
    });
  })
);

const disputeSchema = z.object({
  disputeStatus: z.enum(['NONE', 'OPEN', 'RESOLVED']),
  disputeNote: z.string().trim().max(2000).nullable().optional(),
  resolution: z.string().trim().max(2000).nullable().optional()
});

/** Open, note or resolve a dispute about a refill's quantity. OPERATIONS, audited. */
router.patch(
  '/refill-checks/:orderId',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = disputeSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    if (body.data.disputeStatus === 'RESOLVED' && !body.data.resolution) return res.status(400).json({ error: 'Say how the dispute was resolved' });
    const current = await prisma.refillVerification.findUnique({ where: { orderId: req.params.orderId } });
    if (!current) return res.status(404).json({ error: 'No refill check for that order' });
    const check = await prisma.refillVerification.update({
      where: { orderId: current.orderId },
      data: { ...body.data, ...(body.data.disputeStatus === 'RESOLVED' ? { resolvedByName: req.admin!.name } : {}) }
    });
    await writeAuditLog(req, {
      action: 'REFILL_DISPUTE_CHANGED',
      resource: 'refillVerification',
      resourceId: current.orderId,
      summary: `Refill check for order ${current.orderId.slice(0, 8)}: dispute ${current.disputeStatus} → ${body.data.disputeStatus}`
    });
    return res.json({ check });
  })
);

// ── Price and stock history (listing_changes, written by a database trigger) ──────
router.get(
  '/listing-changes',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const kind = typeof req.query.kind === 'string' && ['created', 'price', 'stock', 'stock_qty', 'deleted'].includes(req.query.kind) ? req.query.kind : undefined;
    const listingId = typeof req.query.listingId === 'string' ? req.query.listingId : undefined;
    const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : undefined;
    const rows = await prisma.listingChange.findMany({
      where: { ...(kind ? { kind } : {}), ...(listingId ? { listingId } : {}), ...(before ? { changedAt: { lt: before } } : {}) },
      orderBy: { changedAt: 'desc' },
      take: 50
    });
    const [listings, vendors, branches] = await Promise.all([
      prisma.gasListing.findMany({ where: { id: { in: rows.map((r) => r.listingId) } }, select: { id: true, kind: true, customName: true, title: true, gasType: true } }),
      prisma.vendorProfile.findMany({ where: { id: { in: rows.map((r) => r.vendorId) } }, select: { id: true, businessName: true } }),
      prisma.branch.findMany({ where: { id: { in: rows.map((r) => r.branchId).filter(Boolean) as string[] } }, select: { id: true, name: true, state: true } })
    ]);
    return res.json({
      changes: rows.map((r) => {
        const l = listings.find((x) => x.id === r.listingId);
        const b = branches.find((x) => x.id === r.branchId);
        return {
          ...r,
          id: String(r.id),
          listing: l ? (l.kind === 'ACCESSORY' ? l.title : l.customName || l.gasType) : 'Removed listing',
          listingKind: l?.kind ?? null,
          business: vendors.find((v) => v.id === r.vendorId)?.businessName ?? null,
          branch: b ? `${b.name}${b.state ? `, ${b.state}` : ''}` : null
        };
      }),
      next: rows.length === 50 ? rows[rows.length - 1].changedAt : null
    });
  })
);

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
};

/** KPIs as CSV: aggregated figures only. Super admin, audited. */
router.get(
  '/export/kpis.csv',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const { from, to, days } = period(req.query.days);
    const kpis = await computeKpis(from, to);
    const head = ['group', 'kpi', 'value', 'unit', 'period_from', 'period_to', 'formula', 'denominator', 'source', 'classification', 'note'];
    const lines = [head.join(',')].concat(
      kpis.map((k) => [k.group, k.label, k.value, k.unit, from.toISOString(), to.toISOString(), k.formula, k.denominator, k.source, k.classification, k.note].map(csvCell).join(','))
    );
    await writeAuditLog(req, { action: 'DATA_EXPORTED', resource: 'kpis', summary: `Exported KPIs for the last ${days} days` });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="4fg-kpis-${days}d-${to.toISOString().slice(0, 10)}.csv"`);
    return res.send(lines.join('\n'));
  })
);

/** Data dictionary as CSV (definitions only, no records). Super admin, audited. */
router.get(
  '/export/dictionary.csv',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const head = ['table', 'model', 'field', 'type', 'required', 'unique', 'sensitivity', 'description'];
    const lines = [head.join(',')].concat(
      dictionary().flatMap((m) => m.fields.map((f) => [m.table, m.model, f.name, f.type, f.required, f.unique, f.sensitivity, f.description].map(csvCell).join(',')))
    );
    await writeAuditLog(req, { action: 'DATA_EXPORTED', resource: 'dictionary', summary: 'Exported the data dictionary' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="4fg-data-dictionary.csv"');
    return res.send(lines.join('\n'));
  })
);

export default router;
