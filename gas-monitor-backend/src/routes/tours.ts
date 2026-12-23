import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { findTour, toursForUser } from '../lib/tours';
import { checklistFor } from '../lib/tourChecklist';

/**
 * In-app tours at /api/tours (signed in). Everything is scoped to the caller. A tour must never get
 * in the way of the app, so the clients ignore failures here.
 */
const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => res.json({ tours: await toursForUser(req.user!.sub) }))
);

router.get(
  '/checklist',
  asyncHandler(async (req, res) => res.json({ checklist: await checklistFor(req.user!.sub) }))
);

const progressSchema = z.object({
  status: z.enum(['IN_PROGRESS', 'COMPLETED', 'SKIPPED']),
  step: z.number().int().min(0).max(50).optional()
});

router.patch(
  '/:tourId',
  asyncHandler(async (req, res) => {
    const def = findTour(req.params.tourId);
    if (!def) return res.status(404).json({ error: 'Unknown tour', code: 'TOUR_NOT_FOUND' });
    const parsed = progressSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request', code: 'VALIDATION' });

    const userId = req.user!.sub;
    const { status } = parsed.data;
    const step = Math.min(parsed.data.step ?? 0, def.steps.length - 1);
    const now = new Date();
    const finished = status !== 'IN_PROGRESS';

    // Starting (or replaying) a tour from the first step starts a fresh run.
    const restarting = status === 'IN_PROGRESS' && step === 0;
    await prisma.tourProgress.upsert({
      where: { userId_tourId: { userId, tourId: def.id } },
      create: { userId, tourId: def.id, status, step, completedAt: finished ? now : null },
      update: {
        status,
        // A finished tour keeps the step it ended on unless the client says otherwise.
        ...(parsed.data.step !== undefined || status === 'IN_PROGRESS' ? { step } : {}),
        completedAt: finished ? now : null,
        ...(restarting ? { startedAt: now } : {})
      }
    });
    return res.json({ ok: true });
  })
);

export default router;
