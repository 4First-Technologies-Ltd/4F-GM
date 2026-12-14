import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { getOrCreateSettings } from '../../lib/settings';
import { PricingError } from '../../lib/pricing';
import { computeFares, normPlace, pickZone, ruleFor } from '../../lib/deliveryPricing';
import { geocodingConfigured } from '../../lib/geocode';

/**
 * Admin Settings → Delivery pricing. The default rule lives on PlatformSettings
 * (PATCH /api/admin/settings); here are the per-state / per-city zones and a
 * calculator to try a trip. Reads: every admin. Changes: OPERATIONS, audited.
 */
const router = Router();

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const zones = await prisma.deliveryZone.findMany({ orderBy: [{ state: 'asc' }, { city: 'asc' }] });
    return res.json({ zones, geocoding: geocodingConfigured() });
  })
);

const fare = z.number().int('Fares are whole naira').min(0).max(1_000_000).nullable().optional();
const zoneSchema = z.object({
  name: z.string().trim().min(2, 'Give the zone a name').max(80),
  state: z.string().trim().min(2, 'Choose a state').max(60),
  city: z.string().trim().max(60).nullable().optional(),
  baseFare: fare,
  perKmFare: fare,
  minFare: fare,
  isActive: z.boolean().optional()
});

async function clash(state: string, city: string | null, exceptId?: string) {
  const zones = await prisma.deliveryZone.findMany({ where: { isActive: true, ...(exceptId ? { NOT: { id: exceptId } } : {}) } });
  return zones.some((z) => normPlace(z.state) === normPlace(state) && normPlace(z.city) === normPlace(city));
}

router.post(
  '/zones',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = zoneSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const city = parsed.data.city?.trim() || null;
    if (parsed.data.isActive !== false && (await clash(parsed.data.state, city))) {
      return res.status(409).json({ error: 'There is already an active zone for that place' });
    }
    const zone = await prisma.deliveryZone.create({ data: { ...parsed.data, city } });
    await writeAuditLog(req, {
      action: 'SETTINGS_UPDATED',
      resource: 'deliveryZone',
      resourceId: zone.id,
      summary: `Delivery zone added — ${zone.name} (${zone.city ? `${zone.city}, ` : ''}${zone.state})`,
      metadata: { zone }
    });
    return res.status(201).json({ zone });
  })
);

router.patch(
  '/zones/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = zoneSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const before = await prisma.deliveryZone.findUnique({ where: { id: req.params.id } });
    if (!before) return res.status(404).json({ error: 'Zone not found' });
    const data = { ...parsed.data, ...(parsed.data.city !== undefined ? { city: parsed.data.city?.trim() || null } : {}) };
    const next = { ...before, ...data };
    if (next.isActive && (await clash(next.state, next.city, before.id))) {
      return res.status(409).json({ error: 'There is already an active zone for that place' });
    }
    const zone = await prisma.deliveryZone.update({ where: { id: before.id }, data });
    await writeAuditLog(req, {
      action: 'SETTINGS_UPDATED',
      resource: 'deliveryZone',
      resourceId: zone.id,
      summary: `Delivery zone changed — ${zone.name}`,
      metadata: { before, after: zone }
    });
    return res.json({ zone });
  })
);

router.delete(
  '/zones/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const before = await prisma.deliveryZone.findUnique({ where: { id: req.params.id } });
    if (!before) return res.status(404).json({ error: 'Zone not found' });
    // Orders keep their own snapshot (Order.deliveryPricing), so removing a zone changes no history.
    await prisma.deliveryZone.delete({ where: { id: before.id } });
    await writeAuditLog(req, {
      action: 'SETTINGS_UPDATED',
      resource: 'deliveryZone',
      resourceId: before.id,
      summary: `Delivery zone removed — ${before.name}`,
      metadata: { zone: before }
    });
    return res.json({ ok: true });
  })
);

/** Try the rules: a pickup place and a distance (km by road is shown back). */
const calcSchema = z.object({
  state: z.string().trim().max(60).optional(),
  city: z.string().trim().max(60).optional(),
  /** Straight-line km; omit to see the fallback fare. */
  straightKm: z.number().min(0).max(1000).optional()
});

router.post(
  '/calculate',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const parsed = calcSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const [settings, zones] = await Promise.all([getOrCreateSettings(), prisma.deliveryZone.findMany({ where: { isActive: true } })]);
    const zone = pickZone(zones, parsed.data);
    const rule = ruleFor(settings, zone);
    try {
      return res.json({ ...computeFares(rule, parsed.data.straightKm ?? null), zone: zone ? { id: zone.id, name: zone.name } : null, rule });
    } catch (err) {
      if (err instanceof PricingError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  })
);

export default router;
