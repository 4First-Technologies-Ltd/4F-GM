import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { MAX_BODY, MAX_TITLE, TOURS, findTour, effectiveSteps, readOverrides } from '../../lib/tours';

/**
 * In-app tours, mounted at /api/admin/tours. Reads are every admin; changes are OPERATIONS
 * (`tours.manage`) and audited as TOUR_CHANGED.
 */
const router = Router();

/** How many people started, finished, skipped or are part-way through, and where they left. */
router.get(
  '/',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const configs = await prisma.tourConfig.findMany();
    const tours = await Promise.all(
      TOURS.map(async (def) => {
        const cfg = configs.find((c) => c.tourId === def.id);
        const since = cfg?.restartAt ?? undefined;
        const where = { tourId: def.id, ...(since ? { startedAt: { gte: since } } : {}) };
        const [byStatus, byStep] = await Promise.all([
          prisma.tourProgress.groupBy({ by: ['status'], where, _count: { _all: true } }),
          prisma.tourProgress.groupBy({ by: ['status', 'step'], where: { ...where, status: { in: ['SKIPPED', 'IN_PROGRESS'] } }, _count: { _all: true } })
        ]);
        const count = (s: string) => byStatus.find((g) => g.status === s)?._count._all ?? 0;
        const completed = count('COMPLETED');
        const skipped = count('SKIPPED');
        const inProgress = count('IN_PROGRESS');
        const started = completed + skipped + inProgress;
        const overrides = readOverrides(cfg?.steps, def.steps.length);
        const live = effectiveSteps(def, cfg?.steps);
        return {
          id: def.id,
          label: def.label,
          audience: def.audience,
          enabled: cfg?.enabled ?? true,
          restartAt: cfg?.restartAt ?? null,
          updatedAt: cfg?.updatedAt ?? null,
          stats: { started, completed, skipped, inProgress, completionRate: started ? Math.round((completed / started) * 100) : null },
          steps: def.steps.map((s, i) => ({
            index: i,
            target: s.target ?? null,
            defaultTitle: s.title,
            defaultBody: s.body,
            title: live[i].title,
            body: live[i].body,
            customised: overrides[i] !== null,
            // People who left (skipped) or are still stuck on this step.
            leftHere: byStep.filter((g) => g.step === i && g.status === 'SKIPPED').reduce((n, g) => n + g._count._all, 0),
            stillHere: byStep.filter((g) => g.step === i && g.status === 'IN_PROGRESS').reduce((n, g) => n + g._count._all, 0)
          }))
        };
      })
    );
    return res.json({ tours, limits: { title: MAX_TITLE, body: MAX_BODY } });
  })
);

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  /** One entry per step; null puts a step back to the default wording. */
  steps: z.array(z.object({ title: z.string().trim().min(1).max(MAX_TITLE), body: z.string().trim().min(1).max(MAX_BODY) }).nullable()).optional(),
  /** Show the tour again to everyone, even people who finished it. */
  restartForEveryone: z.boolean().optional()
});

router.patch(
  '/:tourId',
  requireOperations,
  asyncHandler(async (req, res) => {
    const def = findTour(req.params.tourId);
    if (!def) return res.status(404).json({ error: 'Unknown tour', code: 'TOUR_NOT_FOUND' });
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request', code: 'VALIDATION', issues: parsed.error.issues });
    const { enabled, steps, restartForEveryone } = parsed.data;
    if (steps && steps.length !== def.steps.length) {
      return res.status(400).json({ error: `Send one entry for each of the ${def.steps.length} steps`, code: 'VALIDATION' });
    }

    const data = {
      ...(enabled !== undefined ? { enabled } : {}),
      ...(steps ? { steps: steps as unknown as object } : {}),
      ...(restartForEveryone ? { restartAt: new Date() } : {}),
      updatedBy: req.admin?.name ?? null
    };
    await prisma.tourConfig.upsert({ where: { tourId: def.id }, create: { tourId: def.id, ...data }, update: data });

    const what = [
      enabled !== undefined ? (enabled ? 'switched on' : 'switched off') : null,
      steps ? 'wording changed' : null,
      restartForEveryone ? 'shown again to everyone' : null
    ].filter(Boolean);
    await writeAuditLog(req, { action: 'TOUR_CHANGED', resource: 'tour', resourceId: def.id, summary: `${def.label}: ${what.join(', ') || 'saved'}` });
    return res.json({ ok: true });
  })
);

/** Show the tour again to one person (support: "I skipped it by mistake"). */
router.post(
  '/:tourId/reset',
  requireOperations,
  asyncHandler(async (req, res) => {
    const def = findTour(req.params.tourId);
    if (!def) return res.status(404).json({ error: 'Unknown tour', code: 'TOUR_NOT_FOUND' });
    const email = z.string().trim().toLowerCase().email().safeParse(req.body?.email);
    if (!email.success) return res.status(400).json({ error: 'Enter the email address of the account', code: 'VALIDATION' });
    const user = await prisma.user.findUnique({ where: { email: email.data }, select: { id: true } });
    if (!user) return res.status(404).json({ error: 'No account with that email', code: 'USER_NOT_FOUND' });
    const { count } = await prisma.tourProgress.deleteMany({ where: { userId: user.id, tourId: def.id } });
    await writeAuditLog(req, { action: 'TOUR_CHANGED', resource: 'tour', resourceId: def.id, summary: `${def.label}: reset for ${email.data}` });
    return res.json({ ok: true, reset: count > 0 });
  })
);

export default router;
