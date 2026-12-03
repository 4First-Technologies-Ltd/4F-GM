import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSuperAdmin } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { getClient } from '../../lib/email';
import { automationAudience, RUN_HOUR, runAutomation, TRIGGERS } from '../../lib/automations';

/**
 * Lifecycle automations (lib/automations.ts), mounted at /api/admin/marketing/automations.
 * Reads are open to every admin. Creating, changing, switching on and running are SUPER_ADMIN,
 * as in GoBuyMe: an automation emails people every day without anyone pressing Send.
 */
const router = Router();

const TRIGGER_IDS = Object.keys(TRIGGERS) as [keyof typeof TRIGGERS, ...(keyof typeof TRIGGERS)[]];

const automationSchema = z.object({
  name: z.string().trim().min(2).max(80),
  trigger: z.enum(TRIGGER_IDS),
  days: z.number().int().min(1).max(365),
  cooldownDays: z.number().int().min(1).max(365).default(30),
  subject: z.string().trim().min(2).max(150),
  body: z.string().trim().min(10).max(5000),
  enabled: z.boolean().default(false)
});

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const automations = await prisma.crmAutomation.findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        campaigns: {
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, name: true, status: true, audienceSize: true, sentCount: true, failedCount: true, createdAt: true }
        }
      }
    });
    const totals = await prisma.campaign.groupBy({
      by: ['automationId'],
      where: { automationId: { not: null } },
      _sum: { sentCount: true },
      _count: { _all: true }
    });
    const byId = new Map(totals.map((t) => [t.automationId, { runs: t._count._all, sent: t._sum.sentCount ?? 0 }]));
    return res.json({
      triggers: Object.entries(TRIGGERS).map(([id, t]) => ({ id, label: t.label, example: t.describe(30) })),
      runHour: RUN_HOUR,
      emailConfigured: !!getClient(),
      automations: automations.map((a) => ({
        ...a,
        describe: TRIGGERS[a.trigger].describe(a.days),
        totals: byId.get(a.id) ?? { runs: 0, sent: 0 }
      }))
    });
  })
);

/** How many people a run would email right now (with a few names), without sending. */
router.post(
  '/preview',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const parsed = automationSchema.pick({ trigger: true, days: true, cooldownDays: true }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const id = typeof req.body?.id === 'string' ? req.body.id : '00000000-0000-0000-0000-000000000000';
    const audience = await automationAudience({ id, ...parsed.data });
    return res.json({
      count: audience.length,
      describe: TRIGGERS[parsed.data.trigger].describe(parsed.data.days),
      sample: audience.slice(0, 5).map((a) => ({ name: a.name, email: a.email }))
    });
  })
);

router.post(
  '/',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const parsed = automationSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const automation = await prisma.crmAutomation.create({ data: { ...parsed.data, createdByName: req.admin!.name } });
    await writeAuditLog(req, {
      action: 'AUTOMATION_CHANGED',
      resource: 'automation',
      resourceId: automation.id,
      summary: `Created automation "${automation.name}" (${automation.enabled ? 'on' : 'off'})`
    });
    return res.status(201).json({ automation });
  })
);

router.patch(
  '/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const parsed = automationSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const existing = await prisma.crmAutomation.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'Automation not found' });
    const automation = await prisma.crmAutomation.update({ where: { id: existing.id }, data: parsed.data });
    const switched = parsed.data.enabled !== undefined && parsed.data.enabled !== existing.enabled;
    await writeAuditLog(req, {
      action: 'AUTOMATION_CHANGED',
      resource: 'automation',
      resourceId: automation.id,
      summary: switched ? `Switched automation "${automation.name}" ${automation.enabled ? 'on' : 'off'}` : `Edited automation "${automation.name}"`
    });
    return res.json({ automation });
  })
);

router.delete(
  '/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const existing = await prisma.crmAutomation.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'Automation not found' });
    // Its campaigns stay as history (automationId is set to null).
    await prisma.crmAutomation.delete({ where: { id: existing.id } });
    await writeAuditLog(req, { action: 'AUTOMATION_CHANGED', resource: 'automation', resourceId: existing.id, summary: `Deleted automation "${existing.name}"` });
    return res.json({ ok: true });
  })
);

/** Run now, outside the daily schedule. Still honours the cooldown, so nobody is emailed twice. */
router.post(
  '/:id/run',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    if (!getClient()) return res.status(503).json({ error: 'Email is not configured (RESEND_API_KEY is missing)' });
    const automation = await prisma.crmAutomation.findUnique({ where: { id: req.params.id } });
    if (!automation) return res.status(404).json({ error: 'Automation not found' });
    const { queued, campaignId } = await runAutomation(automation);
    await writeAuditLog(req, {
      action: 'AUTOMATION_CHANGED',
      resource: 'automation',
      resourceId: automation.id,
      summary: `Ran automation "${automation.name}" by hand: ${queued} recipient${queued === 1 ? '' : 's'}`,
      metadata: { queued, campaignId }
    });
    return res.json({ queued, campaignId });
  })
);

export default router;
