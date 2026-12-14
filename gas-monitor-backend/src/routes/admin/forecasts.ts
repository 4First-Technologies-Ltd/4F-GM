/**
 * Forecasts for admins (Data Collation Framework phase 4, lib/forecasts.ts) at
 * /api/admin/forecasts. Reading: every admin. Running them now: OPERATIONS (audited
 * FORECASTS_RUN). CSV of checked forecasts: SUPER_ADMIN.
 */
import { Router } from 'express';
import type { PredictionKind, PredictionStatus } from '@prisma/client';
import { requireAdmin, requireOperations, requireSuperAdmin } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { VERSIONS, anomalies, forecastStatus, performance, runForecasts } from '../../lib/forecasts';

const router = Router();
const KINDS = Object.keys(VERSIONS) as PredictionKind[];

router.get('/summary', requireAdmin, asyncHandler(async (_req, res) => {
  const [perf, open] = await Promise.all([performance(), prisma.prediction.groupBy({ by: ['kind'], where: { status: 'OPEN' }, _count: true })]);
  return res.json({
    status: { ...forecastStatus, enabled: process.env.FORECASTS_ENABLED !== 'false' },
    versions: VERSIONS,
    open: Object.fromEntries(open.map((o) => [o.kind, o._count])),
    performance: perf
  });
}));

/** Forecasts, newest first, with the subject's name where there is one. */
router.get('/predictions', requireAdmin, asyncHandler(async (req, res) => {
  const kind = KINDS.includes(req.query.kind as PredictionKind) ? (req.query.kind as PredictionKind) : undefined;
  const status = ['OPEN', 'RESOLVED', 'EXPIRED'].includes(String(req.query.status)) ? (req.query.status as PredictionStatus) : undefined;
  const page = Math.max(1, Number(req.query.page) || 1);
  // Only each subject's latest open forecast is useful to act on; history is for accuracy.
  const latestOnly = req.query.latest === '1';
  const where = { ...(kind ? { kind } : {}), ...(status ? { status } : {}), ...(typeof req.query.subjectId === 'string' ? { subjectId: req.query.subjectId } : {}) };
  const rows = latestOnly
    ? await prisma.prediction.findMany({ where, orderBy: { forecastAt: 'desc' }, distinct: ['kind', 'subjectId'], take: 200 })
    : await prisma.prediction.findMany({ where, orderBy: { forecastAt: 'desc' }, skip: (page - 1) * 50, take: 50 });
  const ids = (t: string) => [...new Set(rows.filter((r) => r.subjectType === t).map((r) => r.subjectId))];
  const [users, listings] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids('customer') } }, select: { id: true, name: true } }),
    prisma.gasListing.findMany({ where: { id: { in: ids('listing') } }, select: { id: true, title: true, customName: true, gasType: true, vendor: { select: { businessName: true } } } })
  ]);
  return res.json({
    predictions: rows.map((r) => {
      const l = listings.find((x) => x.id === r.subjectId);
      const subjectName = r.subjectType === 'customer' ? users.find((u) => u.id === r.subjectId)?.name ?? null
        : r.subjectType === 'listing' ? (l ? `${l.title ?? l.customName ?? l.gasType} · ${l.vendor.businessName}` : null)
        : r.subjectType === 'state' ? (r.subjectId === 'all' ? 'All of Nigeria' : r.subjectId) : r.subjectId;
      return { ...r, subjectName };
    }),
    page
  });
}));

router.get('/anomalies', requireAdmin, asyncHandler(async (_req, res) => res.json({ anomalies: await anomalies() })));

router.post('/run', requireOperations, asyncHandler(async (req, res) => {
  const started = await runForecasts();
  if (!started) return res.status(409).json({ error: 'Forecasts are already running', code: 'RUNNING' });
  await writeAuditLog(req, { action: 'FORECASTS_RUN', resource: 'predictions', summary: `Ran forecasts: ${forecastStatus.lastMade} made, ${forecastStatus.lastResolved} checked` });
  return res.json({ status: forecastStatus });
}));

const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
};

/** Checked forecasts with their errors: ids only, for model work. */
router.get('/export/predictions.csv', requireSuperAdmin, asyncHandler(async (req, res) => {
  const rows = await prisma.prediction.findMany({ where: { status: 'RESOLVED' }, orderBy: { forecastAt: 'desc' }, take: 50000 });
  const head = ['kind', 'model_version', 'subject_type', 'subject_id', 'forecast_at', 'predicted', 'low', 'high', 'confidence', 'actual', 'error', 'resolved_at'];
  const lines = [head.join(',')].concat(rows.map((r) => [r.kind, r.modelVersion, r.subjectType, r.subjectId, r.forecastAt.toISOString(), r.predictedValue, r.lowValue, r.highValue, r.confidence, r.actualValue, r.error, r.resolvedAt?.toISOString()].map(cell).join(',')));
  await writeAuditLog(req, { action: 'DATA_EXPORTED', resource: 'predictions', summary: `Exported ${rows.length} checked forecasts` });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="4fg-forecasts-${new Date().toISOString().slice(0, 10)}.csv"`);
  return res.send(lines.join('\n'));
}));

export default router;
