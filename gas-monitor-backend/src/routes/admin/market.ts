/**
 * Market intelligence for admins (Data Collation Framework phase 3, lib/marketIntel.ts) at
 * /api/admin/market. Reading: every admin. Recording datasets, figures, models, opportunities
 * and marketing spend: OPERATIONS, audited MARKET_DATA_CHANGED. CSV export: SUPER_ADMIN.
 */
import { Request, Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations, requireSuperAdmin } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { acquisition, affordability, consumptionBySegment, geography, modelFigures, modelProblem, penetration, priceIntel, signals } from '../../lib/marketIntel';

const router = Router();
const adminName = (req: Request) => req.admin!.name;
const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
const date = z.coerce.date().nullable().optional();
const GEO = z.enum(['COUNTRY', 'STATE', 'LGA', 'CITY']);
const audit = (req: Request, resource: string, id: string, summary: string) => writeAuditLog(req, { action: 'MARKET_DATA_CHANGED', resource, resourceId: id, summary });
const days = (q: unknown, d: number, max = 365) => Math.min(max, Math.max(1, Math.round(Number(q) || d)));

// ── Datasets (§18.5) ───────────────────────────────────────────────────────────
const datasetSchema = z.object({
  name: z.string().trim().min(3).max(200),
  publisher: z.string().trim().min(2).max(200),
  originalSource: text(300),
  url: z.string().url().max(500).nullable().optional(),
  publishedAt: date,
  periodStart: date,
  periodEnd: date,
  coverage: z.string().trim().min(2).max(200),
  populationCovered: text(300),
  methodology: text(4000),
  units: text(200),
  updateFrequency: text(100),
  licence: text(300),
  reliability: z.enum(['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']).optional(),
  limitations: text(4000)
});

router.get('/datasets', requireAdmin, asyncHandler(async (_req, res) => {
  const datasets = await prisma.externalDataset.findMany({ orderBy: { updatedAt: 'desc' }, include: { _count: { select: { points: true } } } });
  return res.json({ datasets });
}));

router.post('/datasets', requireOperations, asyncHandler(async (req, res) => {
  const body = datasetSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const dataset = await prisma.externalDataset.create({ data: { ...body.data, createdByName: adminName(req) } });
  await audit(req, 'externalDataset', dataset.id, `Added dataset "${dataset.name}" (${dataset.publisher})`);
  return res.status(201).json({ dataset });
}));

router.patch('/datasets/:id', requireOperations, asyncHandler(async (req, res) => {
  const body = datasetSchema.partial().safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  if (!(await prisma.externalDataset.findUnique({ where: { id: req.params.id }, select: { id: true } }))) return res.status(404).json({ error: 'Dataset not found' });
  const dataset = await prisma.externalDataset.update({ where: { id: req.params.id }, data: body.data });
  await audit(req, 'externalDataset', dataset.id, `Updated dataset "${dataset.name}"`);
  return res.json({ dataset });
}));

router.delete('/datasets/:id', requireOperations, asyncHandler(async (req, res) => {
  const d = await prisma.externalDataset.findUnique({ where: { id: req.params.id }, include: { _count: { select: { points: true } } } });
  if (!d) return res.status(404).json({ error: 'Dataset not found' });
  if (d._count.points > 0) return res.status(409).json({ error: 'Remove its figures first. A figure that models rely on cannot lose its source.', code: 'HAS_POINTS' });
  await prisma.externalDataset.delete({ where: { id: d.id } });
  await audit(req, 'externalDataset', d.id, `Removed dataset "${d.name}"`);
  return res.json({ ok: true });
}));

// ── Data points ────────────────────────────────────────────────────────────────
const pointSchema = z.object({
  datasetId: z.string().uuid(),
  metric: z.string().trim().regex(/^[a-z][a-z0-9_]{1,59}$/, 'Metric is a short lower_snake_case name, like lpg_adoption_rate'),
  geoLevel: GEO,
  geography: z.string().trim().min(2).max(120),
  value: z.number().finite(),
  unit: z.string().trim().min(1).max(40),
  period: z.string().trim().min(4).max(20),
  notes: text(2000)
});

router.get('/points', requireAdmin, asyncHandler(async (req, res) => {
  const datasetId = typeof req.query.datasetId === 'string' ? req.query.datasetId : undefined;
  const points = await prisma.marketDataPoint.findMany({
    where: datasetId ? { datasetId } : {},
    orderBy: [{ metric: 'asc' }, { geography: 'asc' }],
    include: { dataset: { select: { name: true, publisher: true, reliability: true } } },
    take: 2000
  });
  return res.json({ points });
}));

router.post('/points', requireOperations, asyncHandler(async (req, res) => {
  const body = pointSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  if (!(await prisma.externalDataset.findUnique({ where: { id: body.data.datasetId }, select: { id: true } }))) return res.status(400).json({ error: 'Pick a recorded dataset' });
  const point = await prisma.marketDataPoint.create({ data: body.data });
  await audit(req, 'marketDataPoint', point.id, `Recorded ${point.metric} for ${point.geography} (${point.period}): ${point.value} ${point.unit}`);
  return res.status(201).json({ point });
}));

router.patch('/points/:id', requireOperations, asyncHandler(async (req, res) => {
  const body = pointSchema.partial().safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  if (!(await prisma.marketDataPoint.findUnique({ where: { id: req.params.id }, select: { id: true } }))) return res.status(404).json({ error: 'Figure not found' });
  const point = await prisma.marketDataPoint.update({ where: { id: req.params.id }, data: body.data });
  await audit(req, 'marketDataPoint', point.id, `Updated ${point.metric} for ${point.geography}`);
  return res.json({ point });
}));

router.delete('/points/:id', requireOperations, asyncHandler(async (req, res) => {
  const used = await prisma.marketModel.count({ where: { OR: [{ unitsPointId: req.params.id }, { valuePointId: req.params.id }] } });
  if (used) return res.status(409).json({ error: `${used} market model${used === 1 ? ' uses' : 's use'} this figure. Change them first.`, code: 'IN_USE' });
  const p = await prisma.marketDataPoint.findUnique({ where: { id: req.params.id } });
  if (!p) return res.status(404).json({ error: 'Figure not found' });
  await prisma.marketDataPoint.delete({ where: { id: p.id } });
  await audit(req, 'marketDataPoint', p.id, `Removed ${p.metric} for ${p.geography}`);
  return res.json({ ok: true });
}));

// ── Market models (§19) ────────────────────────────────────────────────────────
const SEGMENTS = ['LPG_HOUSEHOLDS', 'COMMERCIAL_LPG', 'RESTAURANTS_HOTELS', 'GAS_RETAILERS', 'GAS_STATIONS', 'DISTRIBUTORS', 'HOSPITALS_INSTITUTIONS', 'INDUSTRIAL', 'ACCESSORIES_CUSTOMERS', 'SERVICE_CUSTOMERS', 'LOGISTICS_CUSTOMERS', 'DEVICE_CUSTOMERS'] as const;
const STREAMS = ['DEVICE_SALES', 'GAS_MARKETPLACE', 'ACCESSORIES', 'SERVICES', 'LOGISTICS', 'SUBSCRIPTIONS'] as const;
const modelSchema = z.object({
  name: z.string().trim().min(3).max(200),
  segment: z.enum(SEGMENTS),
  stream: z.enum(STREAMS),
  geoLevel: GEO,
  geography: z.string().trim().min(2).max(120),
  year: z.number().int().min(2000).max(2100),
  unitLabel: z.string().trim().min(2).max(120),
  units: z.number().min(0),
  unitsPointId: z.string().uuid().nullable().optional(),
  unitsAssumption: text(2000),
  valuePerUnit: z.number().min(0),
  valuePointId: z.string().uuid().nullable().optional(),
  valueAssumption: text(2000),
  serviceableShare: z.number().min(0).max(1),
  serviceableReason: z.string().trim().max(2000),
  obtainableShare: z.number().min(0).max(1),
  obtainableReason: z.string().trim().max(2000),
  horizonYears: z.number().int().min(1).max(20).optional(),
  methodology: text(4000),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional()
});

async function withFigures<T extends Parameters<typeof modelFigures>[0] & Parameters<typeof penetration>[0] & { unitsPointId: string | null; valuePointId: string | null }>(models: T[]) {
  const pointIds = [...new Set(models.flatMap((m) => [m.unitsPointId, m.valuePointId]).filter(Boolean) as string[])];
  const points = pointIds.length ? await prisma.marketDataPoint.findMany({ where: { id: { in: pointIds } }, include: { dataset: { select: { name: true, publisher: true, reliability: true, publishedAt: true } } } }) : [];
  return Promise.all(models.map(async (m) => ({
    ...m,
    figures: modelFigures(m),
    unitsSource: points.find((p) => p.id === m.unitsPointId) ?? null,
    valueSource: points.find((p) => p.id === m.valuePointId) ?? null,
    penetration: await penetration(m)
  })));
}

async function pointsExist(d: { unitsPointId?: string | null; valuePointId?: string | null }) {
  for (const id of [d.unitsPointId, d.valuePointId]) {
    if (id && !(await prisma.marketDataPoint.findUnique({ where: { id }, select: { id: true } }))) return false;
  }
  return true;
}

router.get('/models', requireAdmin, asyncHandler(async (_req, res) => {
  const models = await prisma.marketModel.findMany({ orderBy: [{ stream: 'asc' }, { segment: 'asc' }, { geography: 'asc' }] });
  return res.json({ models: await withFigures(models) });
}));

router.post('/models', requireOperations, asyncHandler(async (req, res) => {
  const body = modelSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const problem = modelProblem(body.data);
  if (problem) return res.status(400).json({ error: problem, code: 'NEEDS_SOURCE' });
  if (!(await pointsExist(body.data))) return res.status(400).json({ error: 'Pick figures from the dataset register' });
  const model = await prisma.marketModel.create({ data: { ...body.data, createdByName: adminName(req) } });
  await audit(req, 'marketModel', model.id, `Created market model "${model.name}"`);
  return res.status(201).json({ model: (await withFigures([model]))[0] });
}));

router.patch('/models/:id', requireOperations, asyncHandler(async (req, res) => {
  const body = modelSchema.partial().safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const current = await prisma.marketModel.findUnique({ where: { id: req.params.id } });
  if (!current) return res.status(404).json({ error: 'Model not found' });
  const merged = { ...current, ...body.data };
  const problem = modelProblem(merged);
  if (problem) return res.status(400).json({ error: problem, code: 'NEEDS_SOURCE' });
  if (!(await pointsExist(merged))) return res.status(400).json({ error: 'Pick figures from the dataset register' });
  // Any change to the numbers needs validating again.
  const model = await prisma.marketModel.update({ where: { id: current.id }, data: { ...body.data, lastValidatedAt: null, validatedByName: null } });
  await audit(req, 'marketModel', model.id, `Updated market model "${model.name}"`);
  return res.json({ model: (await withFigures([model]))[0] });
}));

/** Someone has checked the inputs and assumptions against their sources (§19.2 last validation date). */
router.post('/models/:id/validate', requireOperations, asyncHandler(async (req, res) => {
  if (!(await prisma.marketModel.findUnique({ where: { id: req.params.id }, select: { id: true } }))) return res.status(404).json({ error: 'Model not found' });
  const model = await prisma.marketModel.update({ where: { id: req.params.id }, data: { lastValidatedAt: new Date(), validatedByName: adminName(req) } });
  await audit(req, 'marketModel', model.id, `Validated market model "${model.name}"`);
  return res.json({ model: (await withFigures([model]))[0] });
}));

router.delete('/models/:id', requireOperations, asyncHandler(async (req, res) => {
  const m = await prisma.marketModel.findUnique({ where: { id: req.params.id } });
  if (!m) return res.status(404).json({ error: 'Model not found' });
  await prisma.marketModel.delete({ where: { id: m.id } });
  await audit(req, 'marketModel', m.id, `Removed market model "${m.name}"`);
  return res.json({ ok: true });
}));

/**
 * TAM/SAM/SOM by revenue stream from country-level models (state and city models would count
 * the same market twice), plus the latest year per stream and segment only.
 */
router.get('/summary', requireAdmin, asyncHandler(async (_req, res) => {
  const models = await prisma.marketModel.findMany({ where: { geoLevel: 'COUNTRY' }, orderBy: { year: 'desc' } });
  const latest = new Map<string, (typeof models)[number]>();
  for (const m of models) if (!latest.has(`${m.stream}:${m.segment}`)) latest.set(`${m.stream}:${m.segment}`, m);
  const byStream = new Map<string, { tam: number; sam: number; som: number; models: number; assumed: number; unvalidated: number }>();
  for (const m of latest.values()) {
    const f = modelFigures(m);
    const s = byStream.get(m.stream) ?? byStream.set(m.stream, { tam: 0, sam: 0, som: 0, models: 0, assumed: 0, unvalidated: 0 }).get(m.stream)!;
    s.tam += f.tam; s.sam += f.sam; s.som += f.som; s.models++;
    if (f.basis !== 'EXTERNAL') s.assumed++;
    if (!m.lastValidatedAt) s.unvalidated++;
  }
  const streams = [...byStream.entries()].map(([stream, s]) => ({ stream, ...s }));
  return res.json({
    streams,
    total: streams.reduce((t, s) => ({ tam: t.tam + s.tam, sam: t.sam + s.sam, som: t.som + s.som }), { tam: 0, sam: 0, som: 0 }),
    note: 'Country-level models only, latest year per stream and segment. Streams are different revenue, so they add up; segments within a stream must not overlap.'
  });
}));

// ── Our own picture ────────────────────────────────────────────────────────────
router.get('/geography', requireAdmin, asyncHandler(async (req, res) => res.json({ days: days(req.query.days, 90), states: await geography(days(req.query.days, 90)) })));
router.get('/prices', requireAdmin, asyncHandler(async (req, res) => {
  const gasType = typeof req.query.gasType === 'string' && ['COOKING', 'MEDICAL', 'INDUSTRIAL', 'BULK', 'OTHER'].includes(req.query.gasType) ? req.query.gasType : undefined;
  return res.json(await priceIntel(days(req.query.weeks, 12, 52), gasType));
}));
router.get('/affordability', requireAdmin, asyncHandler(async (req, res) => res.json(await affordability(days(req.query.months, 6, 24)))));
router.get('/consumption', requireAdmin, asyncHandler(async (req, res) => res.json(await consumptionBySegment(days(req.query.days, 30)))));

// ── Opportunities (§21) ────────────────────────────────────────────────────────
const oppSchema = z.object({
  type: z.string().trim().min(2).max(60),
  title: z.string().trim().min(3).max(200),
  state: text(60),
  location: text(200),
  segment: z.enum(SEGMENTS).nullable().optional(),
  supportingData: z.string().trim().min(5).max(4000),
  estimatedDemand: text(500),
  estimatedValueNaira: z.number().min(0).nullable().optional(),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  recommendedAction: z.string().trim().min(3).max(2000),
  responsibleTeam: text(120),
  status: z.enum(['IDENTIFIED', 'EVALUATING', 'PURSUING', 'WON', 'DROPPED']).optional(),
  outcome: text(4000),
  signalKey: text(200)
});

router.get('/signals', requireAdmin, asyncHandler(async (_req, res) => {
  const [list, recorded] = await Promise.all([signals(), prisma.marketOpportunity.findMany({ where: { signalKey: { not: null } }, select: { signalKey: true, id: true, status: true } })]);
  return res.json({ signals: list.map((s) => ({ ...s, opportunity: recorded.find((r) => r.signalKey === s.key) ?? null })) });
}));

router.get('/opportunities', requireAdmin, asyncHandler(async (_req, res) => {
  const opportunities = await prisma.marketOpportunity.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'desc' }] });
  return res.json({ opportunities });
}));

router.post('/opportunities', requireOperations, asyncHandler(async (req, res) => {
  const body = oppSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const opportunity = await prisma.marketOpportunity.create({ data: { ...body.data, createdByName: adminName(req) } });
  await audit(req, 'marketOpportunity', opportunity.id, `Recorded opportunity "${opportunity.title}"`);
  return res.status(201).json({ opportunity });
}));

router.patch('/opportunities/:id', requireOperations, asyncHandler(async (req, res) => {
  const body = oppSchema.partial().safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const current = await prisma.marketOpportunity.findUnique({ where: { id: req.params.id } });
  if (!current) return res.status(404).json({ error: 'Opportunity not found' });
  if ((body.data.status === 'WON' || body.data.status === 'DROPPED') && !(body.data.outcome ?? current.outcome)) {
    return res.status(400).json({ error: 'Record the outcome before closing it.' });
  }
  const opportunity = await prisma.marketOpportunity.update({ where: { id: current.id }, data: body.data });
  await audit(req, 'marketOpportunity', opportunity.id, `Updated opportunity "${opportunity.title}"${body.data.status ? ` → ${body.data.status}` : ''}`);
  return res.json({ opportunity });
}));

// ── Marketing spend and acquisition cost (§17) ─────────────────────────────────
const spendSchema = z.object({
  channel: z.string().trim().min(2).max(60),
  campaignName: z.string().trim().min(2).max(200),
  sourceKey: z.string().trim().toLowerCase().max(80).transform((v) => v || null).nullable().optional(),
  campaignKey: text(80),
  state: text(60),
  periodStart: z.coerce.date(),
  periodEnd: z.coerce.date(),
  amountNaira: z.number().min(0).max(10_000_000_000),
  leads: z.number().int().min(0).nullable().optional(),
  notes: text(2000)
}).refine((s) => s.periodEnd >= s.periodStart, { message: 'The period ends before it starts' });

router.get('/spend', requireAdmin, asyncHandler(async (_req, res) => res.json({ spend: await prisma.marketingSpend.findMany({ orderBy: { periodStart: 'desc' }, take: 500 }) })));

router.post('/spend', requireOperations, asyncHandler(async (req, res) => {
  const body = spendSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const spend = await prisma.marketingSpend.create({ data: { ...body.data, createdByName: adminName(req) } });
  await audit(req, 'marketingSpend', spend.id, `Recorded ₦${spend.amountNaira.toLocaleString()} spend on ${spend.channel} (${spend.campaignName})`);
  return res.status(201).json({ spend });
}));

router.delete('/spend/:id', requireOperations, asyncHandler(async (req, res) => {
  const s = await prisma.marketingSpend.findUnique({ where: { id: req.params.id } });
  if (!s) return res.status(404).json({ error: 'Not found' });
  await prisma.marketingSpend.delete({ where: { id: s.id } });
  await audit(req, 'marketingSpend', s.id, `Removed spend entry ${s.campaignName}`);
  return res.json({ ok: true });
}));

router.get('/acquisition', requireAdmin, asyncHandler(async (req, res) => {
  const d = days(req.query.days, 90);
  const to = new Date();
  return res.json({ days: d, ...(await acquisition(new Date(to.getTime() - d * 864e5), to)) });
}));

// ── Export ─────────────────────────────────────────────────────────────────────
const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
};

/** Every model with its figures, sources and assumptions: the methodology travels with the numbers. */
router.get('/export/models.csv', requireSuperAdmin, asyncHandler(async (req, res) => {
  const models = await withFigures(await prisma.marketModel.findMany({ orderBy: [{ stream: 'asc' }, { segment: 'asc' }] }));
  const head = ['name', 'segment', 'stream', 'geography', 'year', 'units', 'unit_label', 'units_source', 'units_assumption', 'value_per_unit', 'value_source', 'value_assumption', 'tam', 'serviceable_share', 'serviceable_reason', 'sam', 'obtainable_share', 'obtainable_reason', 'som', 'horizon_years', 'confidence', 'basis', 'validated_at', 'validated_by', 'penetration_percent'];
  const lines = [head.join(',')].concat(models.map((m) => [
    m.name, m.segment, m.stream, m.geography, m.year, m.units, m.unitLabel,
    m.unitsSource ? `${m.unitsSource.dataset.publisher}: ${m.unitsSource.dataset.name} (${m.unitsSource.period})` : '', m.unitsAssumption,
    m.valuePerUnit, m.valueSource ? `${m.valueSource.dataset.publisher}: ${m.valueSource.dataset.name} (${m.valueSource.period})` : '', m.valueAssumption,
    m.figures.tam, m.serviceableShare, m.serviceableReason, m.figures.sam, m.obtainableShare, m.obtainableReason, m.figures.som,
    m.horizonYears, m.confidence, m.figures.basis, m.lastValidatedAt?.toISOString() ?? '', m.validatedByName, m.penetration.penetration
  ].map(cell).join(',')));
  await writeAuditLog(req, { action: 'DATA_EXPORTED', resource: 'marketModels', summary: 'Exported market models' });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="4fg-market-models-${new Date().toISOString().slice(0, 10)}.csv"`);
  return res.send(lines.join('\n'));
}));

export default router;
