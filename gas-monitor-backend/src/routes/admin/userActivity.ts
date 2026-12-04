import { Router } from 'express';
import { Prisma, Role } from '@prisma/client';
import { requireSuperAdmin } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { paginated, parseListQuery } from '../../lib/listQuery';
import { USER_ACTIONS } from '../../lib/userActivity';

/**
 * What customers, vendors, managers, riders and companies did (lib/userActivity.ts).
 * Read-only and append-only, like the admin audit log, and super-admin only like it.
 */
const router = Router();

router.get(
  '/',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const query = parseListQuery(req);
    const { action, role, resource, userId, from } = req.query;

    const where: Prisma.UserActivityLogWhereInput = {};
    if (typeof action === 'string' && action) where.action = action;
    if (typeof role === 'string' && role in Role) where.actorRole = role as Role;
    if (typeof resource === 'string' && resource) where.resource = resource;
    if (typeof userId === 'string' && userId) where.userId = userId;
    if (typeof from === 'string' && from) {
      const since = new Date(from);
      if (!Number.isNaN(since.getTime())) where.createdAt = { gte: since };
    }
    if (query.q) {
      where.OR = [
        { summary: { contains: query.q, mode: 'insensitive' } },
        { actorName: { contains: query.q, mode: 'insensitive' } },
        { actorEmail: { contains: query.q, mode: 'insensitive' } },
        { resourceId: { contains: query.q, mode: 'insensitive' } },
        { userId: query.q }
      ];
    }

    const [entries, total] = await Promise.all([
      prisma.userActivityLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: query.skip, take: query.take }),
      prisma.userActivityLog.count({ where })
    ]);
    return res.json(paginated(entries, total, query));
  })
);

/** The action names, for the filter. */
router.get('/actions', requireSuperAdmin, (_req, res) => res.json({ actions: USER_ACTIONS }));

export default router;
