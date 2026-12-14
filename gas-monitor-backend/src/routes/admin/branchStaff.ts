import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { requireAdmin } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { orderBy, paginated, parseListQuery } from '../../lib/listQuery';
import { scopeLabel } from '../../lib/staff';
import { normalisePermissions } from '../../lib/vendorAccess';

/**
 * Business staff (vendor staff roles): who works for which business, in which role,
 * on which branches. Read-only for every admin role (`branchStaff.read`): the owner
 * invites, changes and removes staff, and an admin who needs to cut someone off
 * suspends the branch or the account instead. Mounted at /api/admin/branch-staff
 * (the path predates roles).
 *
 * `displayStatus` folds expiry into the status so the panel never shows an
 * invite as pending when it can no longer be claimed.
 */
const router = Router();

const SORTABLE = ['createdAt', 'email', 'status'] as const;
const STATUSES = ['ACTIVE', 'INVITED', 'EXPIRED', 'REVOKED'] as const;

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const query = parseListQuery(req);
    const now = new Date();
    const and: Prisma.VendorStaffWhereInput[] = [];

    const status = req.query.status;
    if (typeof status === 'string' && (STATUSES as readonly string[]).includes(status)) {
      if (status === 'EXPIRED') and.push({ status: 'INVITED', expiresAt: { lte: now } });
      else if (status === 'INVITED') and.push({ status: 'INVITED', expiresAt: { gt: now } });
      else and.push({ status: status as 'ACTIVE' | 'REVOKED' });
    }

    const vendorId = req.query.vendorId;
    if (typeof vendorId === 'string' && vendorId) and.push({ vendorId });

    if (query.q) {
      and.push({
        OR: [
          { email: { contains: query.q, mode: 'insensitive' } },
          { user: { name: { contains: query.q, mode: 'insensitive' } } },
          { role: { name: { contains: query.q, mode: 'insensitive' } } },
          { branches: { some: { branch: { name: { contains: query.q, mode: 'insensitive' } } } } },
          { vendor: { businessName: { contains: query.q, mode: 'insensitive' } } }
        ]
      });
    }
    const where: Prisma.VendorStaffWhereInput = and.length ? { AND: and } : {};

    const [rows, total] = await Promise.all([
      prisma.vendorStaff.findMany({
        where,
        select: {
          id: true,
          email: true,
          status: true,
          allBranches: true,
          expiresAt: true,
          revokedAt: true,
          createdAt: true,
          updatedAt: true,
          user: { select: { id: true, name: true, isSuspended: true, emailVerified: true } },
          vendor: { select: { id: true, businessName: true } },
          role: { select: { id: true, name: true, permissions: true } },
          branches: {
            select: {
              branch: { select: { id: true, name: true, city: true, state: true, isActive: true, suspendedAt: true } }
            }
          }
        },
        orderBy: orderBy(query, SORTABLE, 'createdAt'),
        skip: query.skip,
        take: query.take
      }),
      prisma.vendorStaff.count({ where })
    ]);

    const data = rows.map(({ branches, role, ...r }) => {
      const list = branches.map((b) => b.branch).sort((a, b) => a.name.localeCompare(b.name));
      return {
        ...r,
        role: { ...role, permissions: normalisePermissions(role.permissions) },
        branches: list,
        scope: scopeLabel(r.allBranches, list.map((b) => b.name)),
        displayStatus: r.status === 'INVITED' && r.expiresAt <= now ? 'EXPIRED' : r.status
      };
    });
    return res.json(paginated(data, total, query));
  })
);

export default router;
