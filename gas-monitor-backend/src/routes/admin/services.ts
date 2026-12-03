import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { createTicket } from '../../lib/tickets';
import { SERVICE_CATEGORY_LABEL, splitCallout } from '../../lib/services';

/**
 * Services oversight, mounted at /api/admin/services (lib/services.ts). Reading is every admin;
 * cancelling a booking (with a refund ticket when it was paid) is OPERATIONS and audited.
 */
const router = Router();

const STATUSES = ['PENDING_PAYMENT', 'REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'DECLINED', 'CANCELLED', 'EXPIRED'] as const;

router.get(
  '/requests',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' && (STATUSES as readonly string[]).includes(req.query.status) ? req.query.status : undefined;
    const rows = await prisma.serviceRequest.findMany({
      where: status ? { status: status as (typeof STATUSES)[number] } : { status: { not: 'PENDING_PAYMENT' } },
      orderBy: { createdAt: 'desc' },
      take: 300,
      select: {
        id: true,
        status: true,
        address: true,
        preferredTime: true,
        calloutFee: true,
        commissionPercent: true,
        paymentProvider: true,
        paymentRef: true,
        paidAt: true,
        completedAt: true,
        closedAt: true,
        closeReason: true,
        createdAt: true,
        service: { select: { title: true, category: true } },
        vendor: { select: { id: true, businessName: true } },
        customer: { select: { id: true, name: true, email: true } }
      }
    });
    const counts = await prisma.serviceRequest.groupBy({ by: ['status'], _count: true });
    const providers = await prisma.serviceListing.groupBy({ by: ['vendorId'], where: { isActive: true }, _count: true });
    return res.json({
      summary: { byStatus: Object.fromEntries(counts.map((c) => [c.status, c._count])), activeProviders: providers.length },
      requests: rows.map((r) => ({ ...r, categoryLabel: SERVICE_CATEGORY_LABEL[r.service.category], split: splitCallout(r.calloutFee, r.commissionPercent) }))
    });
  })
);

router.post(
  '/requests/:id/cancel',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(300) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const r = await prisma.serviceRequest.findUnique({
      where: { id: req.params.id },
      select: { id: true, status: true, calloutFee: true, paymentProvider: true, paymentRef: true, customer: { select: { name: true, email: true } }, service: { select: { title: true } } }
    });
    if (!r) return res.status(404).json({ error: 'Booking not found' });
    const paid = ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'].includes(r.status);
    const { count } = await prisma.serviceRequest.updateMany({
      where: { id: r.id, status: { in: ['PENDING_PAYMENT', 'REQUESTED', 'ACCEPTED', 'IN_PROGRESS'] } },
      data: { status: paid ? 'CANCELLED' : 'EXPIRED', closedAt: new Date(), closeReason: `Cancelled by 4FG: ${parsed.data.reason}` }
    });
    if (count === 0) return res.status(409).json({ error: 'This booking is already closed' });
    if (paid) {
      await createTicket({
        subject: `Refund needed: service booking ${r.id.slice(0, 8).toUpperCase()} (cancelled by 4FG)`,
        message: `Service booking ${r.id} (${r.service.title}) was cancelled by an admin: ${parsed.data.reason}\n\nRefund the call-out fee of ₦${r.calloutFee.toLocaleString('en-NG')} (paid via ${r.paymentProvider}, ref ${r.paymentRef ?? 'n/a'}), then reply to the customer and resolve this ticket.`,
        requesterName: r.customer.name,
        requesterEmail: r.customer.email,
        channel: 'ADMIN',
        category: 'PAYMENT',
        priority: 'HIGH',
        author: 'SYSTEM'
      }).catch((err) => console.error('[admin-services] refund ticket failed', { id: r.id, err }));
    }
    await writeAuditLog(req, {
      action: 'TICKET_CREATED',
      resource: 'serviceRequest',
      resourceId: r.id,
      summary: `Cancelled service booking ${r.id.slice(0, 8)}${paid ? ' (refund ticket opened)' : ''}: ${parsed.data.reason}`
    });
    return res.json({ ok: true, refundTicket: paid });
  })
);

export default router;
