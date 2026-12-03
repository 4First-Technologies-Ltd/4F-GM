import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { featuredUntilFor } from '../../lib/featured';
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  deleteImage,
  imageExists,
  imagePrefix,
  newImageKey,
  presignImageUpload,
  publicImageUrl,
  publicStorageConfigured
} from '../../lib/storage';

/**
 * Merchandising, mounted at /api/admin/merchandising: featuring listings and services for a
 * number of days, and marketplace banners. Reads are every admin; changes are OPERATIONS
 * (`growth.manage`) and audited.
 */
const router = Router();

// ── Featured ───────────────────────────────────────────────────────────────────

router.get(
  '/featured',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const [listings, services] = await Promise.all([
      prisma.gasListing.findMany({
        where: { featuredUntil: { gt: now } },
        select: { id: true, kind: true, title: true, customName: true, gasType: true, featuredUntil: true, vendor: { select: { businessName: true } } },
        orderBy: { featuredUntil: 'asc' }
      }),
      prisma.serviceListing.findMany({
        where: { featuredUntil: { gt: now } },
        select: { id: true, title: true, featuredUntil: true, vendor: { select: { businessName: true } } },
        orderBy: { featuredUntil: 'asc' }
      })
    ]);
    return res.json({ listings, services });
  })
);

/** Finds listings or services to feature, by name or business. */
router.get(
  '/search',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    if (q.length < 2) return res.json({ listings: [], services: [] });
    const [listings, services] = await Promise.all([
      prisma.gasListing.findMany({
        where: {
          OR: [
            { title: { contains: q, mode: 'insensitive' } },
            { customName: { contains: q, mode: 'insensitive' } },
            { vendor: { businessName: { contains: q, mode: 'insensitive' } } }
          ]
        },
        select: { id: true, kind: true, title: true, customName: true, gasType: true, featuredUntil: true, vendor: { select: { businessName: true } } },
        take: 15
      }),
      prisma.serviceListing.findMany({
        where: { OR: [{ title: { contains: q, mode: 'insensitive' } }, { vendor: { businessName: { contains: q, mode: 'insensitive' } } }] },
        select: { id: true, title: true, featuredUntil: true, vendor: { select: { businessName: true } } },
        take: 15
      })
    ]);
    return res.json({ listings, services });
  })
);

const featureSchema = z.object({ days: z.number().int().min(0).max(365), reason: z.string().trim().max(300).optional() });

for (const kind of ['listings', 'services'] as const) {
  router.post(
    `/${kind}/:id/feature`,
    requireOperations,
    asyncHandler(async (req, res) => {
      const parsed = featureSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Choose for how many days (0 stops it)' });
      const featuredUntil = featuredUntilFor(parsed.data.days);
      const { count } =
        kind === 'listings'
          ? await prisma.gasListing.updateMany({ where: { id: req.params.id }, data: { featuredUntil } })
          : await prisma.serviceListing.updateMany({ where: { id: req.params.id }, data: { featuredUntil } });
      if (count === 0) return res.status(404).json({ error: 'Not found' });
      await writeAuditLog(req, {
        action: 'FEATURED_CHANGED',
        resource: kind === 'listings' ? 'listing' : 'service',
        resourceId: req.params.id,
        summary: featuredUntil ? `Featured for ${parsed.data.days} day(s)${parsed.data.reason ? `: ${parsed.data.reason}` : ''}` : 'Stopped featuring'
      });
      return res.json({ featuredUntil });
    })
  );
}

// ── Banners ────────────────────────────────────────────────────────────────────

const BANNER_PREFIX = imagePrefix('banner', 'admin');

const bannerSchema = z.object({
  placement: z.enum(['MARKETPLACE', 'SERVICES']),
  title: z.string().trim().min(2).max(80),
  body: z.string().trim().max(200).optional().nullable(),
  imageKey: z.string().min(1).nullable().optional(),
  // A same-site path or an https link: nothing else is rendered as a link.
  linkUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => /^\/(?![/\\])/.test(v) || /^https:\/\//.test(v), 'Use a path like /marketplace or an https link')
    .optional()
    .nullable(),
  linkLabel: z.string().trim().max(30).optional().nullable(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional()
});

const toBanner = <T extends { imageKey: string | null }>(b: T) => ({ ...b, imageUrl: publicImageUrl(b.imageKey) });

async function checkBannerImage(key: string | null | undefined): Promise<string | null> {
  if (!key) return null;
  if (!key.startsWith(BANNER_PREFIX) || key.includes('..')) return 'Invalid image reference.';
  if (!(await imageExists(key))) return 'Upload was not completed. Please try again.';
  return null;
}

router.get(
  '/banners',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const banners = await prisma.marketplaceBanner.findMany({ orderBy: [{ placement: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }] });
    return res.json({ banners: banners.map(toBanner) });
  })
);

router.post(
  '/banners/upload-url',
  requireOperations,
  asyncHandler(async (req, res) => {
    if (!publicStorageConfigured()) return res.status(503).json({ error: 'Image uploads are not set up on the server' });
    const parsed = z.object({ contentType: z.string(), size: z.number().int().positive() }).safeParse(req.body);
    if (!parsed.success || !(parsed.data.contentType in ALLOWED_IMAGE_TYPES)) return res.status(400).json({ error: 'Use a JPG, PNG or WebP image' });
    if (parsed.data.size > MAX_IMAGE_BYTES) return res.status(400).json({ error: 'The image is too large (5 MB at most)' });
    const key = newImageKey('banner', 'admin', parsed.data.contentType);
    return res.json({ key, uploadUrl: await presignImageUpload(key, parsed.data.contentType, parsed.data.size) });
  })
);

router.post(
  '/banners',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = bannerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const problem = await checkBannerImage(parsed.data.imageKey);
    if (problem) return res.status(400).json({ error: problem });
    const banner = await prisma.marketplaceBanner.create({
      data: {
        ...parsed.data,
        startsAt: parsed.data.startsAt ? new Date(parsed.data.startsAt) : null,
        endsAt: parsed.data.endsAt ? new Date(parsed.data.endsAt) : null,
        createdByName: req.admin!.name
      }
    });
    await writeAuditLog(req, { action: 'BANNER_CHANGED', resource: 'banner', resourceId: banner.id, summary: `Banner created: ${banner.title} (${banner.placement})` });
    return res.status(201).json({ banner: toBanner(banner) });
  })
);

router.patch(
  '/banners/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const parsed = bannerSchema.partial().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const before = await prisma.marketplaceBanner.findUnique({ where: { id: req.params.id } });
    if (!before) return res.status(404).json({ error: 'Banner not found' });
    if (parsed.data.imageKey && parsed.data.imageKey !== before.imageKey) {
      const problem = await checkBannerImage(parsed.data.imageKey);
      if (problem) return res.status(400).json({ error: problem });
    }
    const { startsAt, endsAt, ...rest } = parsed.data;
    const banner = await prisma.marketplaceBanner.update({
      where: { id: before.id },
      data: {
        ...rest,
        ...(startsAt !== undefined ? { startsAt: startsAt ? new Date(startsAt) : null } : {}),
        ...(endsAt !== undefined ? { endsAt: endsAt ? new Date(endsAt) : null } : {})
      }
    });
    if (parsed.data.imageKey !== undefined && before.imageKey && before.imageKey !== parsed.data.imageKey) await deleteImage(before.imageKey);
    await writeAuditLog(req, { action: 'BANNER_CHANGED', resource: 'banner', resourceId: banner.id, summary: `Banner changed: ${banner.title}` });
    return res.json({ banner: toBanner(banner) });
  })
);

router.delete(
  '/banners/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const before = await prisma.marketplaceBanner.findUnique({ where: { id: req.params.id } });
    if (!before) return res.status(404).json({ error: 'Banner not found' });
    await prisma.marketplaceBanner.delete({ where: { id: before.id } });
    await deleteImage(before.imageKey);
    await writeAuditLog(req, { action: 'BANNER_CHANGED', resource: 'banner', resourceId: before.id, summary: `Banner deleted: ${before.title}` });
    return res.json({ ok: true });
  })
);

export default router;
