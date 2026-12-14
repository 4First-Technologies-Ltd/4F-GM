/**
 * Cylinder register (Data Collation Framework §6). Reading: every admin. Registering,
 * editing and adding lifecycle events: OPERATIONS, audited. Refills a monitor sees on a
 * linked cylinder are added by the data collector (lib/dataCollector.ts).
 */
import { Request, Router } from 'express';
import type { CylinderEventKind, Prisma } from '@prisma/client';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';

const router = Router();
const adminName = (req: Request) => req.admin!.name;

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
const KINDS = ['REGISTERED', 'ASSIGNED', 'TRANSFERRED', 'REFILLED', 'INSPECTED', 'MAINTAINED', 'RECERTIFIED', 'DAMAGED', 'REPLACED', 'RETIRED'] as const;

const fields = {
  serialNumber: text(80),
  manufacturer: text(120),
  brand: text(120),
  model: text(120),
  gasType: z.enum(['COOKING', 'MEDICAL', 'INDUSTRIAL', 'BULK', 'OTHER']).nullable().optional(),
  tareWeightKg: z.number().min(0.5).max(2000).nullable().optional(),
  manufacturedAt: z.coerce.date().nullable().optional(),
  ownerId: z.string().max(80).nullable().optional(),
  profileId: z.string().uuid().nullable().optional(),
  custodianVendorId: z.string().max(80).nullable().optional(),
  condition: z.enum(['GOOD', 'FAIR', 'DAMAGED', 'UNSAFE', 'UNKNOWN']).optional(),
  nextInspectionDue: z.coerce.date().nullable().optional(),
  notes: text(2000)
};
const createSchema = z.object({ ...fields, capacityKg: z.number().min(0.5).max(1000) });
const updateSchema = z.object({ ...fields, capacityKg: z.number().min(0.5).max(1000).optional(), status: z.enum(['ACTIVE', 'OUT_OF_SERVICE', 'RETIRED']).optional() });
const eventSchema = z.object({
  kind: z.enum(KINDS),
  occurredAt: z.coerce.date().default(() => new Date()),
  notes: text(2000),
  result: text(300),
  evidenceUrl: z.string().url().max(500).nullable().optional(),
  /** VERIFIED when a qualified inspector checked it; REPORTED otherwise. */
  classification: z.enum(['REPORTED', 'VERIFIED']).default('REPORTED'),
  nextInspectionDue: z.coerce.date().nullable().optional()
});

/** Owner, custodian and linked profile must exist. */
async function refsProblem(d: { ownerId?: string | null; custodianVendorId?: string | null; profileId?: string | null }) {
  if (d.ownerId && !(await prisma.user.findUnique({ where: { id: d.ownerId }, select: { id: true } }))) return 'No customer with that id';
  if (d.custodianVendorId && !(await prisma.vendorProfile.findUnique({ where: { id: d.custodianVendorId }, select: { id: true } }))) return 'No business with that id';
  if (d.profileId) {
    const p = await prisma.cylinderProfile.findUnique({ where: { id: d.profileId }, select: { userId: true } });
    if (!p) return 'No cylinder profile with that id';
    if (d.ownerId && p.userId !== d.ownerId) return 'That cylinder profile belongs to another customer';
  }
  return null;
}

async function withNames<T extends { ownerId: string | null; custodianVendorId: string | null }>(rows: T[]) {
  const owners = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.ownerId).filter(Boolean) as string[] } }, select: { id: true, name: true, email: true } });
  const vendors = await prisma.vendorProfile.findMany({ where: { id: { in: rows.map((r) => r.custodianVendorId).filter(Boolean) as string[] } }, select: { id: true, businessName: true } });
  return rows.map((r) => ({ ...r, owner: owners.find((o) => o.id === r.ownerId) ?? null, custodian: vendors.find((v) => v.id === r.custodianVendorId)?.businessName ?? null }));
}

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const status = typeof req.query.status === 'string' && ['ACTIVE', 'OUT_OF_SERVICE', 'RETIRED'].includes(req.query.status) ? req.query.status : undefined;
    const page = Math.max(1, Number(req.query.page) || 1);
    const where: Prisma.CylinderWhereInput = {
      ...(status ? { status: status as 'ACTIVE' } : {}),
      ...(q ? { OR: [{ serialNumber: { contains: q, mode: 'insensitive' } }, { brand: { contains: q, mode: 'insensitive' } }, { manufacturer: { contains: q, mode: 'insensitive' } }] } : {})
    };
    const [rows, total, due] = await Promise.all([
      prisma.cylinder.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * 25, take: 25, include: { _count: { select: { events: true } } } }),
      prisma.cylinder.count({ where }),
      prisma.cylinder.count({ where: { status: 'ACTIVE', nextInspectionDue: { lte: new Date() } } })
    ]);
    return res.json({ data: await withNames(rows), total, page, pageSize: 25, inspectionsDue: due });
  })
);

router.get(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const c = await prisma.cylinder.findUnique({ where: { id: req.params.id }, include: { events: { orderBy: { occurredAt: 'desc' } } } });
    if (!c) return res.status(404).json({ error: 'Cylinder not found' });
    return res.json({ cylinder: (await withNames([c]))[0] });
  })
);

router.post(
  '/',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = createSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const problem = await refsProblem(body.data);
    if (problem) return res.status(400).json({ error: problem });
    if (body.data.serialNumber && (await prisma.cylinder.findUnique({ where: { serialNumber: body.data.serialNumber } }))) {
      return res.status(409).json({ error: 'A cylinder with that serial number is already registered', code: 'SERIAL_IN_USE' });
    }
    const name = adminName(req);
    const events: Prisma.CylinderEventCreateWithoutCylinderInput[] = [{ kind: 'REGISTERED', occurredAt: new Date(), actorType: 'ADMIN', actorName: name, classification: 'REPORTED' }];
    if (body.data.ownerId) events.push({ kind: 'ASSIGNED', occurredAt: new Date(), actorType: 'ADMIN', actorName: name, classification: 'REPORTED', notes: 'Assigned to its owner at registration' });
    const cylinder = await prisma.cylinder.create({ data: { ...body.data, createdByName: name, events: { create: events } } });
    await writeAuditLog(req, { action: 'CYLINDER_CHANGED', resource: 'cylinder', resourceId: cylinder.id, summary: `Registered cylinder ${cylinder.serialNumber ?? cylinder.id.slice(0, 8)} (${cylinder.capacityKg} kg)` });
    return res.status(201).json({ cylinder });
  })
);

router.patch(
  '/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = updateSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const current = await prisma.cylinder.findUnique({ where: { id: req.params.id } });
    if (!current) return res.status(404).json({ error: 'Cylinder not found' });
    const problem = await refsProblem({ ownerId: body.data.ownerId ?? current.ownerId, custodianVendorId: body.data.custodianVendorId, profileId: body.data.profileId ?? current.profileId });
    if (problem) return res.status(400).json({ error: problem });
    const name = adminName(req);
    const events: Prisma.CylinderEventCreateWithoutCylinderInput[] = [];
    const base = { occurredAt: new Date(), actorType: 'ADMIN', actorName: name, classification: 'REPORTED' as const };
    if (body.data.ownerId !== undefined && body.data.ownerId !== current.ownerId) events.push({ ...base, kind: current.ownerId ? 'TRANSFERRED' : 'ASSIGNED', notes: body.data.ownerId ? 'New owner' : 'Owner removed' });
    if (body.data.custodianVendorId !== undefined && body.data.custodianVendorId !== current.custodianVendorId) events.push({ ...base, kind: 'TRANSFERRED', notes: 'Held by another business' });
    if (body.data.status === 'RETIRED' && current.status !== 'RETIRED') events.push({ ...base, kind: 'RETIRED' });
    const cylinder = await prisma.cylinder.update({
      where: { id: current.id },
      data: {
        ...body.data,
        ...(body.data.status === 'RETIRED' && current.status !== 'RETIRED' ? { retiredAt: new Date() } : {}),
        ...(events.length ? { events: { create: events } } : {})
      }
    });
    await writeAuditLog(req, { action: 'CYLINDER_CHANGED', resource: 'cylinder', resourceId: cylinder.id, summary: `Updated cylinder ${cylinder.serialNumber ?? cylinder.id.slice(0, 8)}` });
    return res.json({ cylinder });
  })
);

/** A lifecycle event: inspection, maintenance, damage… Inspections move the next due date. */
router.post(
  '/:id/events',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = eventSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const c = await prisma.cylinder.findUnique({ where: { id: req.params.id } });
    if (!c) return res.status(404).json({ error: 'Cylinder not found' });
    const { nextInspectionDue, ...ev } = body.data;
    const kind = ev.kind as CylinderEventKind;
    const inspected = kind === 'INSPECTED' || kind === 'RECERTIFIED';
    const [event] = await prisma.$transaction([
      prisma.cylinderEvent.create({ data: { ...ev, cylinderId: c.id, actorType: 'ADMIN', actorName: adminName(req) } }),
      prisma.cylinder.update({
        where: { id: c.id },
        data: {
          ...(inspected ? { lastInspectedAt: ev.occurredAt, ...(nextInspectionDue !== undefined ? { nextInspectionDue } : {}) } : {}),
          ...(kind === 'DAMAGED' ? { condition: 'DAMAGED' } : {}),
          ...(kind === 'RETIRED' ? { status: 'RETIRED', retiredAt: ev.occurredAt } : {})
        }
      })
    ]);
    await writeAuditLog(req, { action: 'CYLINDER_CHANGED', resource: 'cylinder', resourceId: c.id, summary: `Cylinder ${c.serialNumber ?? c.id.slice(0, 8)}: ${kind.toLowerCase()}` });
    return res.status(201).json({ event });
  })
);

export default router;
