import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations, requireSuperAdmin } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { PlacesError, placesProvider } from '../../lib/prospecting/places';
import { buildDrafts } from '../../lib/prospecting/rules';
import { callsUsedToday, dailyCap, ProspectingError, runProspectSearch } from '../../lib/prospecting/run';
import { LIMITS, messageProblem, previewBroadcast, startBroadcast, type Audience } from '../../lib/leadBroadcast';
import { smsConfigured } from '../../lib/sms';
import { getClient } from '../../lib/email';

/**
 * Lead finder and lead broadcasts (GoBuyMe's CRM prospecting, adapted). Mounted at
 * /api/admin/leads.
 *  - Reading prospects and broadcast history: every admin.
 *  - Running a search, adding to the pipeline, dismissing: OPERATIONS (crm.manage).
 *  - Sending a lead broadcast: SUPER_ADMIN, after a preview; audited.
 */
const router = Router();

router.get(
  '/finder/status',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    res.json({ provider: placesProvider(), usedToday: await callsUsedToday(), dailyCap: dailyCap() });
  })
);

const searchSchema = z.object({
  query: z.string().trim().min(3, 'Describe what to look for').max(120),
  maxResults: z.number().int().min(1).max(60).default(20)
});

router.post(
  '/finder/search',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = searchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      return res.json(await runProspectSearch(parsed.data.query, parsed.data.maxResults, req.admin!.name));
    } catch (err) {
      if (err instanceof ProspectingError) return res.status(err.status).json({ error: err.message });
      if (err instanceof PlacesError) return res.status(502).json({ error: err.message });
      throw err;
    }
  })
);

router.get(
  '/finder/prospects',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const status = String(req.query.status ?? 'NEW');
    const prospects = await prisma.prospect.findMany({
      where: { status: status as 'NEW' | 'ADDED' | 'DISMISSED' | 'ALREADY_VENDOR' },
      orderBy: [{ score: 'desc' }, { createdAt: 'desc' }],
      take: 300
    });
    const staff = req.admin!.name;
    return res.json({ prospects: prospects.map((p) => ({ ...p, drafts: buildDrafts(p, staff) })) });
  })
);

router.post(
  '/finder/prospects/:id/add',
  requireOperations,
  asyncHandler(async (req, res) => {
    const p = await prisma.prospect.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: 'Not found' });
    if (p.status === 'ADDED' && p.leadId) return res.status(409).json({ error: 'Already in the pipeline', leadId: p.leadId });
    const lead = await prisma.lead.create({
      data: {
        name: p.name,
        type: 'VENDOR',
        source: 'PROSPECTING',
        phone: p.phone ?? p.whatsapp,
        email: p.emails[0] ?? null,
        city: p.city,
        address: p.address,
        website: p.website,
        whatsapp: p.whatsapp,
        instagram: p.instagram,
        facebook: p.facebook,
        ownerId: req.admin!.adminId,
        ownerName: req.admin!.name,
        activities: {
          create: {
            type: 'NOTE',
            body: `Found by the lead finder ("${p.searchQuery}"), fit ${p.score}/100.`,
            authorName: req.admin!.name
          }
        }
      }
    });
    await prisma.prospect.update({ where: { id: p.id }, data: { status: 'ADDED', leadId: lead.id } });
    return res.status(201).json({ lead });
  })
);

router.post(
  '/finder/prospects/:id/dismiss',
  requireOperations,
  asyncHandler(async (req, res) => {
    const { count } = await prisma.prospect.updateMany({ where: { id: req.params.id, status: { not: 'ADDED' } }, data: { status: 'DISMISSED' } });
    if (!count) return res.status(404).json({ error: 'Not found or already added' });
    return res.json({ ok: true });
  })
);

// ── Lead broadcasts ──────────────────────────────────────────────────────────

const audienceSchema = z.object({
  stages: z.array(z.enum(['NEW', 'CONTACTED', 'ONBOARDING'])).optional(),
  types: z.array(z.enum(['VENDOR', 'RIDER'])).optional(),
  leadIds: z.array(z.string().uuid()).max(2000).optional()
});
const broadcastSchema = z.object({
  channel: z.enum(['SMS', 'EMAIL']),
  subject: z.string().trim().max(LIMITS.emailSubject).optional().nullable(),
  body: z.string().trim().min(1).max(LIMITS.emailBody),
  audience: audienceSchema
});

router.get(
  '/broadcasts',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const broadcasts = await prisma.leadBroadcast.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    return res.json({ broadcasts, channels: { SMS: smsConfigured(), EMAIL: !!getClient() } });
  })
);

router.post(
  '/broadcasts/preview',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = broadcastSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const problem = messageProblem(parsed.data.channel, parsed.data.body, parsed.data.subject);
    const p = await previewBroadcast(parsed.data.channel, parsed.data.audience as Audience);
    return res.json({
      problem,
      matched: p.matched,
      eligible: p.eligible.length,
      skipReasons: p.skipReasons,
      dailyRoom: p.dailyRoom,
      sample: p.eligible.slice(0, 10).map((l) => ({ id: l.id, name: l.name, phone: l.phone, email: l.email }))
    });
  })
);

router.post(
  '/broadcasts',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const parsed = broadcastSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const problem = messageProblem(parsed.data.channel, parsed.data.body, parsed.data.subject);
    if (problem) return res.status(400).json({ error: problem });
    try {
      const b = await startBroadcast({ ...parsed.data, audience: parsed.data.audience as Audience, createdById: req.admin!.adminId, createdByName: req.admin!.name });
      await writeAuditLog(req, {
        action: 'LEAD_BROADCAST_SENT',
        resource: 'leadBroadcast',
        resourceId: b.id,
        summary: `Sent a lead ${b.channel.toLowerCase()} to ${b.total} lead(s)`,
        metadata: { audience: parsed.data.audience, skipped: b.skipped }
      });
      return res.status(201).json({ broadcast: b });
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
  })
);

export default router;
