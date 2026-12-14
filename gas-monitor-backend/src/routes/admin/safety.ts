/**
 * Safety and incident register for admins (Data Collation Framework §16, lib/safety.ts).
 * Reading: every admin. Recording and updating: OPERATIONS, audited.
 */
import { Request, Router } from 'express';
import type { Prisma, SafetyStatus } from '@prisma/client';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';
import { SAFETY_CATEGORIES, SAFETY_SEVERITIES, SAFETY_STATUSES, adminCreateSchema, adminUpdateSchema, alertOps, statusProblem } from '../../lib/safety';

const router = Router();
const adminName = (req: Request) => req.admin!.name;

const listQuery = z.object({
  status: z.enum(SAFETY_STATUSES).optional(),
  category: z.enum(SAFETY_CATEGORIES).optional(),
  severity: z.enum(SAFETY_SEVERITIES).optional(),
  open: z.enum(['1', '0']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
});

/** Reporter's name and contact, for following up (admins only). */
async function withPeople<T extends { reporterId: string | null; vendorId: string | null }>(rows: T[]) {
  const userIds = [...new Set(rows.map((r) => r.reporterId).filter(Boolean))] as string[];
  const vendorIds = [...new Set(rows.map((r) => r.vendorId).filter(Boolean))] as string[];
  const [users, vendors] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true, phone: true } }) : [],
    vendorIds.length ? prisma.vendorProfile.findMany({ where: { id: { in: vendorIds } }, select: { id: true, businessName: true } }) : []
  ]);
  return rows.map((r) => ({
    ...r,
    reporter: users.find((u) => u.id === r.reporterId) ?? null,
    business: vendors.find((v) => v.id === r.vendorId)?.businessName ?? null
  }));
}

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const q = listQuery.safeParse(req.query);
    if (!q.success) return res.status(400).json({ error: q.error.issues[0].message });
    const { status, category, severity, open, page, pageSize } = q.data;
    const where: Prisma.SafetyIncidentWhereInput = {
      ...(status ? { status } : {}),
      ...(category ? { category } : {}),
      ...(severity ? { reportedSeverity: severity } : {}),
      ...(open === '1' ? { status: { not: 'RESOLVED' } } : {})
    };
    const [rows, total, byStatus] = await Promise.all([
      prisma.safetyIncident.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      prisma.safetyIncident.count({ where }),
      prisma.safetyIncident.groupBy({ by: ['status'], _count: true })
    ]);
    return res.json({ data: await withPeople(rows), total, page, pageSize, summary: Object.fromEntries(byStatus.map((s) => [s.status, s._count])) });
  })
);

router.get(
  '/:number',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const number = Number(req.params.number);
    if (!Number.isInteger(number)) return res.status(404).json({ error: 'Incident not found' });
    const incident = await prisma.safetyIncident.findUnique({ where: { number } });
    if (!incident) return res.status(404).json({ error: 'Incident not found' });
    return res.json({ incident: (await withPeople([incident]))[0] });
  })
);

router.post(
  '/',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = adminCreateSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const { severity, ...rest } = body.data;
    const incident = await prisma.safetyIncident.create({ data: { ...rest, reportedSeverity: severity, assignedToName: adminName(req) } });
    await writeAuditLog(req, { action: 'SAFETY_INCIDENT_CHANGED', resource: 'safetyIncident', resourceId: incident.id, summary: `Recorded safety incident #${incident.number} (${incident.source.toLowerCase()})` });
    void alertOps(incident).catch(() => {});
    return res.status(201).json({ incident });
  })
);

router.patch(
  '/:number',
  requireOperations,
  asyncHandler(async (req, res) => {
    const number = Number(req.params.number);
    const body = adminUpdateSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const current = Number.isInteger(number) ? await prisma.safetyIncident.findUnique({ where: { number } }) : null;
    if (!current) return res.status(404).json({ error: 'Incident not found' });
    const merged = { ...current, ...body.data };
    const to = body.data.status as SafetyStatus | undefined;
    if (to && to !== current.status) {
      const problem = statusProblem(to, merged);
      if (problem) return res.status(400).json({ error: problem, code: 'NEEDS_FINDINGS' });
    }
    const incident = await prisma.safetyIncident.update({
      where: { number },
      data: {
        ...body.data,
        ...(to === 'RESOLVED' && current.status !== 'RESOLVED' ? { resolvedAt: new Date() } : {}),
        ...(to && to !== 'RESOLVED' && current.status === 'RESOLVED' ? { resolvedAt: null } : {})
      }
    });
    await writeAuditLog(req, {
      action: 'SAFETY_INCIDENT_CHANGED',
      resource: 'safetyIncident',
      resourceId: incident.id,
      summary: to && to !== current.status ? `Safety incident #${number}: ${current.status} → ${to}` : `Updated safety incident #${number}`
    });
    return res.json({ incident: (await withPeople([incident]))[0] });
  })
);

export default router;
