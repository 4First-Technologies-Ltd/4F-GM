import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { AlertError, subscribe, unsubscribe } from '../lib/listingAlerts';
import { publicSelect, toPublic } from './marketplace';

/**
 * A signed-in customer's back-in-stock and price-drop alerts, mounted at /api/alerts
 * (lib/listingAlerts.ts). Every route is scoped to the caller.
 */
const router = Router();
router.use(requireAuth);

const kindSchema = z.enum(['BACK_IN_STOCK', 'PRICE_DROP']);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = await prisma.listingAlert.findMany({
      where: { userId: req.user!.sub },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, kind: true, priceAtSubscribe: true, createdAt: true, notifiedAt: true, listingId: true, listing: { select: publicSelect } }
    });
    return res.json({ alerts: rows.map(({ listing, ...a }) => ({ ...a, listing: toPublic(listing) })) });
  })
);

/** The alerts armed on one listing, to show the state of its buttons. */
router.get(
  '/listing/:listingId',
  asyncHandler(async (req, res) => {
    const rows = await prisma.listingAlert.findMany({
      where: { userId: req.user!.sub, listingId: req.params.listingId, notifiedAt: null },
      select: { kind: true }
    });
    return res.json({ kinds: rows.map((r) => r.kind) });
  })
);

router.put(
  '/:listingId',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ kind: kindSchema }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose back in stock or price drop' });
    try {
      const alert = await subscribe(req.user!.sub, req.params.listingId, parsed.data.kind);
      return res.json({ alert: { id: alert.id, kind: alert.kind, priceAtSubscribe: alert.priceAtSubscribe } });
    } catch (err) {
      if (err instanceof AlertError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
  })
);

router.delete(
  '/:listingId/:kind',
  asyncHandler(async (req, res) => {
    const kind = kindSchema.safeParse(req.params.kind);
    if (!kind.success) return res.status(400).json({ error: 'Unknown alert' });
    await unsubscribe(req.user!.sub, req.params.listingId, kind.data);
    return res.json({ ok: true });
  })
);

export default router;
