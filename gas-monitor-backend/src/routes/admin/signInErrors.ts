import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { requireAdmin } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { paginated, parseListQuery } from '../../lib/listQuery';

/**
 * Failed Google / Apple sign-ins with the real reason (lib/signInErrors.ts).
 * Read-only, every admin role: support needs it to help someone who cannot sign in.
 */
const router = Router();

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const query = parseListQuery(req);
    const { provider, platform, stage, from } = req.query;
    const where: Prisma.SignInErrorWhereInput = {};
    if (provider === 'google' || provider === 'apple') where.provider = provider;
    if (typeof platform === 'string' && ['android', 'ios', 'web', 'unknown'].includes(platform)) where.platform = platform;
    if (stage === 'device' || stage === 'server') where.stage = stage;
    if (typeof from === 'string' && from) {
      const since = new Date(from);
      if (!Number.isNaN(since.getTime())) where.createdAt = { gte: since };
    }
    if (query.q) {
      where.OR = [
        { code: { contains: query.q, mode: 'insensitive' } },
        { message: { contains: query.q, mode: 'insensitive' } },
        { detail: { contains: query.q, mode: 'insensitive' } },
        { email: { contains: query.q, mode: 'insensitive' } },
        { appVersion: { contains: query.q } }
      ];
    }
    const [entries, total] = await Promise.all([
      prisma.signInError.findMany({ where, orderBy: { createdAt: 'desc' }, skip: query.skip, take: query.take }),
      prisma.signInError.count({ where })
    ]);
    return res.json(paginated(entries, total, query));
  })
);

/** The most common errors over the last 7 days, so the cause stands out. */
router.get(
  '/summary',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const groups = await prisma.signInError.groupBy({
      by: ['provider', 'platform', 'stage', 'code'],
      where: { createdAt: { gte: since } },
      _count: { _all: true },
      _max: { createdAt: true },
      orderBy: { _count: { id: 'desc' } },
      take: 10
    });
    return res.json({
      since,
      top: groups.map((g) => ({ provider: g.provider, platform: g.platform, stage: g.stage, code: g.code, count: g._count._all, lastAt: g._max.createdAt }))
    });
  })
);

export default router;
