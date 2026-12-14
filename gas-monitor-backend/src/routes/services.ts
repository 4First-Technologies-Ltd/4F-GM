import { Router, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { vendorRatings } from '../lib/reviews';
import { orderByProximity, parseViewer } from '../lib/proximity';
import {
  SERVICE_CATEGORIES,
  SERVICE_CATEGORY_LABEL,
  ServiceError,
  bookService,
  bookingSchema,
  customerCancel,
  publicServiceSelect,
  publicServiceWhere,
  toPublicService,
  withNearestBranch,
  verifyServicePayment
} from '../lib/services';

/**
 * Services, mounted at /api/services. Browsing is public; booking, paying and following a
 * booking need a signed-in customer, scoped to their own bookings (lib/services.ts).
 */
const router = Router();

function fail(res: Response, err: unknown) {
  if (err instanceof ServiceError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

/** `?category=`, `?q=`, `?lat=&lng=` (nearest first, adds distanceKm) or `?state=`. */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const category = typeof req.query.category === 'string' && (SERVICE_CATEGORIES as readonly string[]).includes(req.query.category) ? req.query.category : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const rows = await prisma.serviceListing.findMany({
      where: {
        ...publicServiceWhere(),
        ...(category ? { category: category as (typeof SERVICE_CATEGORIES)[number] } : {}),
        ...(q
          ? {
              AND: [
                {
                  OR: [
                    { title: { contains: q, mode: 'insensitive' } },
                    { description: { contains: q, mode: 'insensitive' } },
                    { areas: { has: q } },
                    { vendor: { businessName: { contains: q, mode: 'insensitive' } } }
                  ]
                }
              ]
            }
          : {})
      },
      select: publicServiceSelect,
      orderBy: { createdAt: 'desc' },
      take: 300
    });
    const ratings = await vendorRatings(rows.map((r) => r.vendor.id));
    // Nearest first from the service's nearest open branch (else the business) when the customer shares a position.
    const viewer = parseViewer(req.query as Record<string, unknown>);
    const at = viewer.lat !== undefined && viewer.lng !== undefined ? { lat: viewer.lat, lng: viewer.lng } : null;
    const sorted = orderByProximity(rows.map((r) => withNearestBranch(r, at)), viewer);
    return res.json({
      categories: SERVICE_CATEGORIES.map((c) => ({ id: c, label: SERVICE_CATEGORY_LABEL[c] })),
      services: sorted.map(({ distanceKm, ...row }) => ({ ...toPublicService(row), distanceKm, rating: ratings.get(row.vendor.id) ?? { average: 0, count: 0 } }))
    });
  })
);

// Before /:id so "requests" is not taken for a service id.
router.get(
  '/requests/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rows = await prisma.serviceRequest.findMany({
      where: { customerId: req.user!.sub, status: { not: 'PENDING_PAYMENT' } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: customerSelect
    });
    return res.json({ requests: rows });
  })
);

const customerSelect = {
  id: true,
  status: true,
  address: true,
  preferredTime: true,
  notes: true,
  calloutFee: true,
  // The customer gives this to the provider at the end of the visit; only they ever see it.
  completionPin: true,
  paidAt: true,
  acceptedAt: true,
  startedAt: true,
  completedAt: true,
  closedAt: true,
  closeReason: true,
  createdAt: true,
  service: { select: { id: true, title: true, category: true, pricingNote: true } },
  vendor: { select: { id: true, businessName: true, phone: true } }
} as const;

router.get(
  '/requests/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const r = await prisma.serviceRequest.findFirst({ where: { id: req.params.id, customerId: req.user!.sub }, select: { ...customerSelect, paymentRef: true } });
    if (!r) return res.status(404).json({ error: 'Booking not found' });
    // The provider's phone is shared once they have accepted the booking.
    const showPhone = ['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'].includes(r.status);
    return res.json({ request: { ...r, vendor: { ...r.vendor, phone: showPhone ? r.vendor.phone : null } } });
  })
);

router.post(
  '/requests/verify',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = z.object({ reference: z.string().min(5).max(120) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'reference is required' });
    try {
      return res.json({ state: await verifyServicePayment(parsed.data.reference, req.user!.sub) });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.post(
  '/requests/:id/cancel',
  requireAuth,
  asyncHandler(async (req, res) => {
    try {
      await customerCancel(req.user!.sub, req.params.id);
      return res.json({ ok: true });
    } catch (err) {
      return fail(res, err);
    }
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const s = await prisma.serviceListing.findFirst({ where: { id: req.params.id, ...publicServiceWhere() }, select: publicServiceSelect });
    if (!s) return res.status(404).json({ error: 'Service not found' });
    const ratings = await vendorRatings([s.vendor.id]);
    return res.json({ service: { ...toPublicService(withNearestBranch(s)), rating: ratings.get(s.vendor.id) ?? { average: 0, count: 0 } } });
  })
);

router.post(
  '/:id/book',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = bookingSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    try {
      return res.status(201).json(await bookService(req.user!.sub, req.params.id, parsed.data));
    } catch (err) {
      return fail(res, err);
    }
  })
);

export default router;
