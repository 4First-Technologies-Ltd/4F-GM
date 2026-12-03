import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { CALLBACK_URL } from '../lib/paystack';
import {
  SubscriptionError,
  cancelAtPeriodEnd,
  changePlan,
  removeCard,
  resume,
  startCheckout,
  startTrial,
  subscriptionView,
  verifySubscriptionPayment
} from '../lib/subscriptions';

/**
 * A business's own subscription, mounted at /api/vendor/billing. Every route is scoped to
 * the signed-in owner's vendor profile; branch managers have no access to billing.
 */
const router = Router();
router.use(requireAuth);

async function vendorIdOf(userId: string): Promise<string | null> {
  const v = await prisma.vendorProfile.findUnique({ where: { userId }, select: { id: true } });
  return v?.id ?? null;
}

function fail(res: Response, err: unknown) {
  if (err instanceof SubscriptionError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

const webBase = () => (process.env.WEB_APP_URL ?? 'https://4fgmonitor.com').replace(/\/+$/, '');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const vendorId = await vendorIdOf(req.user!.sub);
    if (!vendorId) return res.status(404).json({ error: 'Business profile not found' });
    try {
      return res.json(await subscriptionView(vendorId));
    } catch (err) {
      return fail(res, err);
    }
  })
);

const planIdSchema = z.object({ planId: z.string().uuid('Choose a plan') });

router.post(
  '/trial',
  asyncHandler(async (req, res) => {
    const parsed = planIdSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const vendorId = await vendorIdOf(req.user!.sub);
    if (!vendorId) return res.status(404).json({ error: 'Business profile not found' });
    try {
      await startTrial(vendorId, parsed.data.planId);
      return res.json(await subscriptionView(vendorId));
    } catch (err) {
      return fail(res, err);
    }
  })
);

const checkoutSchema = z.object({
  planId: z.string().uuid().optional(),
  // The app intercepts the fake callback in its WebView; the website comes back to Billing,
  // which verifies the `reference` Paystack adds to the URL.
  platform: z.enum(['app', 'web']).default('web')
});

router.post(
  '/checkout',
  asyncHandler(async (req, res) => {
    const parsed = checkoutSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const vendorId = await vendorIdOf(req.user!.sub);
    if (!vendorId) return res.status(404).json({ error: 'Business profile not found' });
    try {
      const callbackUrl = parsed.data.platform === 'app' ? CALLBACK_URL : `${webBase()}/dashboard/billing`;
      return res.json(await startCheckout(vendorId, { planId: parsed.data.planId, callbackUrl }));
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/verify',
  asyncHandler(async (req, res) => {
    const parsed = z.object({ reference: z.string().regex(/^SUB-[0-9a-f-]{36}$/i, 'Unknown payment') }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const vendorId = await vendorIdOf(req.user!.sub);
    if (!vendorId) return res.status(404).json({ error: 'Business profile not found' });
    try {
      const state = await verifySubscriptionPayment(parsed.data.reference, vendorId);
      return res.json({ state, billing: await subscriptionView(vendorId) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/plan',
  asyncHandler(async (req, res) => {
    const parsed = planIdSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const vendorId = await vendorIdOf(req.user!.sub);
    if (!vendorId) return res.status(404).json({ error: 'Business profile not found' });
    try {
      await changePlan(vendorId, parsed.data.planId);
      return res.json(await subscriptionView(vendorId));
    } catch (err) {
      return fail(res, err);
    }
  })
);

for (const [path, action] of [
  ['/cancel', cancelAtPeriodEnd],
  ['/resume', resume],
  ['/remove-card', removeCard]
] as const) {
  router.post(
    path,
    asyncHandler(async (req, res) => {
      const vendorId = await vendorIdOf(req.user!.sub);
      if (!vendorId) return res.status(404).json({ error: 'Business profile not found' });
      try {
        await action(vendorId);
        return res.json(await subscriptionView(vendorId));
      } catch (err) {
        return fail(res, err);
      }
    })
  );
}

export default router;
