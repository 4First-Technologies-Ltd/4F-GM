import { Router, type Response } from 'express';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { vendorAccess } from '../lib/vendorAccess';
import { SupportError, getTicket, listTickets, newTicketSchema, openTicket, replySchema, replyToTicket } from '../lib/businessSupport';
import { chatLimiter, supportTicketLimiter } from '../lib/security';

/**
 * The business support inbox at /api/vendor/support (lib/businessSupport.ts): the owner
 * and staff with "Contact 4FG support" open and follow tickets with the 4FG team.
 */
const router = Router();
router.use(requireAuth, vendorAccess({ any: ['support.tickets'] }));

function fail(res: Response, err: unknown) {
  if (err instanceof SupportError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const status = req.query.status === 'open' || req.query.status === 'closed' ? req.query.status : undefined;
    return res.json({ tickets: await listTickets(req.vendorActor!.vendorId, status) });
  })
);

router.post(
  '/',
  supportTicketLimiter,
  asyncHandler(async (req, res) => {
    const parsed = newTicketSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      return res.status(201).json({ ticket: await openTicket(req.vendorActor!, parsed.data) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    try {
      return res.json({ ticket: await getTicket(req.vendorActor!.vendorId, req.params.id) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/:id/messages',
  chatLimiter,
  asyncHandler(async (req, res) => {
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      return res.status(201).json({ ticket: await replyToTicket(req.vendorActor!, req.params.id, parsed.data.body) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

export default router;
