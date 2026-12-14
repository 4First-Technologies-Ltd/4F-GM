/**
 * Reporting a safety concern (Data Collation Framework §16): any signed-in customer or
 * business. The report is REPORTED until an admin inspects it (lib/safety.ts).
 */
import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { supportTicketLimiter } from '../lib/security';
import { alertOps, reportSchema } from '../lib/safety';

const router = Router();
router.use(requireAuth);

/** What the reporter sees of their own reports: never the admin's assignee or internal notes. */
const MINE = {
  id: true, number: true, category: true, reportedSeverity: true, description: true, status: true,
  location: true, state: true, city: true, correctiveAction: true, resolvedAt: true, createdAt: true
} as const;

router.post(
  '/incidents',
  supportTicketLimiter,
  asyncHandler(async (req, res) => {
    const body = reportSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const userId = req.user!.sub;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { lastActiveRole: true, role: true, vendorProfile: { select: { id: true } } } });
    if (!user) return res.status(404).json({ error: 'User not found' });
    const asBusiness = (user.lastActiveRole ?? user.role) === 'VENDOR' && !!user.vendorProfile;
    // An order or a monitor is linked only when it is the reporter's own.
    const order = body.data.orderId
      ? await prisma.order.findFirst({ where: { id: body.data.orderId, OR: [{ consumerId: userId }, ...(user.vendorProfile ? [{ vendorId: user.vendorProfile.id }] : [])] }, select: { id: true } })
      : null;
    const device = body.data.deviceId
      ? await prisma.device.findFirst({ where: { id: body.data.deviceId, OR: [{ ownerId: userId }, { members: { some: { userId } } }] }, select: { id: true } })
      : null;
    const { severity, orderId: _o, deviceId: _d, ...rest } = body.data;
    const incident = await prisma.safetyIncident.create({
      data: {
        ...rest,
        reportedSeverity: severity,
        source: asBusiness ? 'BUSINESS' : 'CUSTOMER',
        reporterId: userId,
        vendorId: asBusiness ? user.vendorProfile!.id : null,
        orderId: order?.id ?? null,
        deviceId: device?.id ?? null
      },
      select: { ...MINE, source: true }
    });
    void alertOps(incident).catch(() => {});
    const { source: _s, ...mine } = incident;
    return res.status(201).json({ incident: mine });
  })
);

router.get(
  '/incidents',
  asyncHandler(async (req, res) => {
    const incidents = await prisma.safetyIncident.findMany({ where: { reporterId: req.user!.sub }, orderBy: { createdAt: 'desc' }, take: 50, select: MINE });
    return res.json({ incidents });
  })
);

export default router;
