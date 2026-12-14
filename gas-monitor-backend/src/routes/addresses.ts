import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { geocodeAddress, validLatLng } from '../lib/geocode';

const router = Router();

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const addresses = await prisma.address.findMany({
      where: { userId: req.user!.sub },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }]
    });

    return res.json({ addresses });
  })
);

// Where the address is, for delivery pricing by distance (lib/deliveryPricing.ts). Sent by
// clients that know it (the device's location, a map pin); otherwise the text is geocoded.
const coords = {
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional()
};
const bothOrNeither = (v: { lat?: number | null; lng?: number | null }) => (v.lat == null) === (v.lng == null);

const createSchema = z
  .object({
    label: z.string().min(1, 'Label is required'),
    fullAddress: z.string().min(1, 'Address is required'),
    isDefault: z.boolean().optional(),
    ...coords
  })
  .refine(bothOrNeither, { message: 'Send both lat and lng, or neither' });

/** Coordinates to store: the ones sent if they are in Nigeria, else the text geocoded (null if unknown). */
async function locate(fullAddress: string, lat?: number | null, lng?: number | null) {
  const given = validLatLng(lat, lng);
  if (given) return given;
  return (await geocodeAddress(fullAddress)) ?? { lat: null, lng: null };
}

router.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = createSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { lat, lng, ...rest } = result.data;
    if (rest.isDefault) {
      await prisma.address.updateMany({ where: { userId: req.user!.sub }, data: { isDefault: false } });
    }

    const address = await prisma.address.create({
      data: { userId: req.user!.sub, ...rest, ...(await locate(rest.fullAddress, lat, lng)) }
    });

    return res.status(201).json({ address });
  })
);

const patchSchema = z
  .object({
    label: z.string().min(1).optional(),
    fullAddress: z.string().min(1).optional(),
    isDefault: z.boolean().optional(),
    ...coords
  })
  .refine(bothOrNeither, { message: 'Send both lat and lng, or neither' });

router.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const result = patchSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const existing = await prisma.address.findUnique({ where: { id } });
    if (!existing || existing.userId !== req.user!.sub) {
      return res.status(404).json({ error: 'Address not found' });
    }

    const { lat, lng, ...rest } = result.data;
    if (rest.isDefault) {
      await prisma.address.updateMany({ where: { userId: req.user!.sub }, data: { isDefault: false } });
    }

    // New coordinates, or new text without them: locate again (old coordinates would be wrong).
    const textChanged = rest.fullAddress != null && rest.fullAddress !== existing.fullAddress;
    const where = lat != null || textChanged ? await locate(rest.fullAddress ?? existing.fullAddress, lat, lng) : {};

    const address = await prisma.address.update({ where: { id }, data: { ...rest, ...where } });
    return res.json({ address });
  })
);

router.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const existing = await prisma.address.findUnique({ where: { id } });
    if (!existing || existing.userId !== req.user!.sub) {
      return res.status(404).json({ error: 'Address not found' });
    }

    await prisma.address.delete({ where: { id } });
    return res.json({ ok: true });
  })
);

export default router;
