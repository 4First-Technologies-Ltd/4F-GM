import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import {
  NegotiationError,
  customerAccept,
  customerCounter,
  customerDecline,
  negotiationView,
  startTopUp,
  updateCustomerFare,
  verifyTopUp
} from '../lib/deliveryNegotiation';

/**
 * The customer's side of open bidding, mounted at /api/orders (lib/deliveryNegotiation.ts).
 * Every route is scoped to the signed-in customer's own order.
 */
const router = Router();

function fail(res: Response, err: unknown) {
  if (err instanceof NegotiationError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

/** The fare, open rider offers and the negotiation history. Clients poll it while choosing a rider. */
router.get(
  '/:id/negotiation',
  requireAuth,
  asyncHandler(async (req, res) => {
    try {
      return res.json(await negotiationView(req.params.id, req.user!.sub));
    } catch (err) {
      return fail(res, err);
    }
  })
);

const fareSchema = z
  .object({ amount: z.number().int().positive().optional(), autoAccept: z.boolean().optional() })
  .refine((v) => v.amount != null || v.autoAccept != null, 'Send a new fare or the auto-accept choice');

/** Raise the fare every rider sees (nothing is charged until a rider is agreed), or switch auto-accept. */
router.patch(
  '/:id/fare',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = fareSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      return res.json(await updateCustomerFare(req.params.id, req.user!.sub, parsed.data));
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/:id/offers/:offerId/accept',
  requireAuth,
  asyncHandler(async (req, res) => {
    try {
      return res.json(await customerAccept(req.params.id, req.params.offerId, req.user!.sub));
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/:id/offers/:offerId/decline',
  requireAuth,
  asyncHandler(async (req, res) => {
    try {
      await customerDecline(req.params.id, req.params.offerId, req.user!.sub);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

const counterSchema = z.object({ amount: z.number().int().positive() });

router.post(
  '/:id/offers/:offerId/counter',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = counterSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      return res.status(201).json({ offer: await customerCounter(req.params.id, req.params.offerId, req.user!.sub, parsed.data.amount) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

const topUpSchema = z.object({ paymentProvider: z.string().optional(), platform: z.enum(['app', 'web']).default('web') });

/** Pay the difference after agreeing a fare above what was paid at checkout. */
router.post(
  '/:id/topups',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = topUpSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      return res.status(201).json(await startTopUp(req.params.id, req.user!.sub, parsed.data));
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/:id/topups/verify',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = z.object({ reference: z.string().min(5).max(120) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      const state = await verifyTopUp(parsed.data.reference, req.user!.sub);
      return res.json({ state, ...(await negotiationView(req.params.id, req.user!.sub)) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

export default router;
