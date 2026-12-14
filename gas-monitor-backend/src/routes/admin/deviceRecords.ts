/**
 * Monitor records (Data Collation Framework §5): factory details, installations,
 * calibrations and online history. Reading: every admin. Recording: OPERATIONS, audited.
 */
import { Request, Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { requireAdmin, requireOperations } from '../../middleware/requireAdmin';
import { prisma } from '../../lib/prisma';
import { asyncHandler } from '../../lib/asyncHandler';
import { writeAuditLog } from '../../lib/audit';

const router = Router();
const adminName = (req: Request) => req.admin!.name;
const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const where: Prisma.DeviceWhereInput = q ? { OR: [{ id: { contains: q, mode: 'insensitive' } }, { serialNumber: { contains: q, mode: 'insensitive' } }] } : {};
    const [rows, total, dueCount] = await Promise.all([
      prisma.device.findMany({
        where,
        orderBy: { provisionedAt: 'desc' },
        skip: (page - 1) * 25,
        take: 25,
        select: {
          id: true, serialNumber: true, batch: true, fw: true, hwRev: true, provisionedAt: true, claimedAt: true, revokedAt: true, soldAt: true, warrantyUntil: true,
          owner: { select: { id: true, name: true } },
          state: { select: { online: true, lastSeenAt: true, lastReadingAt: true } },
          installations: { orderBy: { installedAt: 'desc' }, take: 1, select: { installedAt: true, result: true } },
          calibrations: { orderBy: { calibratedAt: 'desc' }, take: 1, select: { calibratedAt: true, result: true, nextDueAt: true, differenceKg: true } }
        }
      }),
      prisma.device.count({ where }),
      prisma.deviceCalibration.groupBy({ by: ['deviceId'], _max: { nextDueAt: true } })
    ]);
    const now = Date.now();
    return res.json({ data: rows, total, page, pageSize: 25, calibrationsDue: dueCount.filter((d) => d._max.nextDueAt && d._max.nextDueAt.getTime() <= now).length });
  })
);

router.get(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const device = await prisma.device.findUnique({
      where: { id: req.params.id },
      select: {
        id: true, serialNumber: true, batch: true, manufacturedAt: true, soldAt: true, warrantyUntil: true, fw: true, hwRev: true,
        provisionedAt: true, claimedAt: true, revokedAt: true, emptyWeightKg: true, cylinderId: true,
        owner: { select: { id: true, name: true, email: true } },
        state: { select: { online: true, lastSeenAt: true, lastReadingAt: true } },
        installations: { orderBy: { installedAt: 'desc' } },
        calibrations: { orderBy: { calibratedAt: 'desc' } }
      }
    });
    if (!device) return res.status(404).json({ error: 'Monitor not found' });
    const statusChanges = await prisma.deviceStatusChange.findMany({ where: { deviceId: device.id }, orderBy: { at: 'desc' }, take: 50 });
    return res.json({ device, statusChanges: statusChanges.map((s) => ({ ...s, id: String(s.id) })) });
  })
);

const factorySchema = z.object({
  serialNumber: text(80),
  batch: text(80),
  manufacturedAt: z.coerce.date().nullable().optional(),
  soldAt: z.coerce.date().nullable().optional(),
  warrantyUntil: z.coerce.date().nullable().optional()
});

router.patch(
  '/:id',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = factorySchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    if (!(await prisma.device.findUnique({ where: { id: req.params.id }, select: { id: true } }))) return res.status(404).json({ error: 'Monitor not found' });
    if (body.data.serialNumber) {
      const other = await prisma.device.findUnique({ where: { serialNumber: body.data.serialNumber }, select: { id: true } });
      if (other && other.id !== req.params.id) return res.status(409).json({ error: 'Another monitor has that serial number', code: 'SERIAL_IN_USE' });
    }
    const device = await prisma.device.update({ where: { id: req.params.id }, data: body.data, select: { id: true, ...Object.fromEntries(Object.keys(factorySchema.shape).map((k) => [k, true])) } });
    await writeAuditLog(req, { action: 'DEVICE_RECORD_CHANGED', resource: 'device', resourceId: req.params.id, summary: `Updated factory details of monitor ${req.params.id}` });
    return res.json({ device });
  })
);

const installSchema = z.object({
  installedAt: z.coerce.date(),
  installerName: z.string().trim().min(2).max(120),
  customerId: z.string().max(80).nullable().optional(),
  cylinderId: z.string().uuid().nullable().optional(),
  location: text(300),
  state: text(60),
  city: text(60),
  checklist: z.array(z.object({ item: z.string().trim().min(1).max(120), ok: z.boolean() })).max(30).optional(),
  calibrationRef: text(120),
  result: z.enum(['COMMISSIONED', 'FAILED', 'PENDING']),
  notes: text(2000)
});

router.post(
  '/:id/installations',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = installSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    const device = await prisma.device.findUnique({ where: { id: req.params.id }, select: { id: true, ownerId: true } });
    if (!device) return res.status(404).json({ error: 'Monitor not found' });
    const installation = await prisma.deviceInstallation.create({
      data: { ...body.data, customerId: body.data.customerId ?? device.ownerId, deviceId: device.id, recordedByName: adminName(req) }
    });
    await writeAuditLog(req, { action: 'DEVICE_RECORD_CHANGED', resource: 'device', resourceId: device.id, summary: `Recorded installation of monitor ${device.id} (${body.data.result.toLowerCase()})` });
    return res.status(201).json({ installation });
  })
);

const calibrationSchema = z.object({
  calibratedAt: z.coerce.date(),
  technician: z.string().trim().min(2).max(120),
  referenceKg: z.number().min(0).max(2000),
  measuredKg: z.number().min(0).max(2000),
  toleranceKg: z.number().min(0.001).max(50),
  conditions: text(500),
  evidenceUrl: z.string().url().max(500).nullable().optional(),
  nextDueAt: z.coerce.date().nullable().optional()
});

/** The result is worked out from the numbers, never typed: within tolerance = PASS. */
export function calibrationOutcome(referenceKg: number, measuredKg: number, toleranceKg: number) {
  const differenceKg = Math.round((measuredKg - referenceKg) * 1000) / 1000;
  return { differenceKg, result: Math.abs(differenceKg) <= toleranceKg ? ('PASS' as const) : ('FAIL' as const) };
}

router.post(
  '/:id/calibrations',
  requireOperations,
  asyncHandler(async (req, res) => {
    const body = calibrationSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
    if (!(await prisma.device.findUnique({ where: { id: req.params.id }, select: { id: true } }))) return res.status(404).json({ error: 'Monitor not found' });
    const outcome = calibrationOutcome(body.data.referenceKg, body.data.measuredKg, body.data.toleranceKg);
    const calibration = await prisma.deviceCalibration.create({ data: { ...body.data, ...outcome, deviceId: req.params.id, recordedByName: adminName(req) } });
    await writeAuditLog(req, { action: 'DEVICE_RECORD_CHANGED', resource: 'device', resourceId: req.params.id, summary: `Recorded calibration of monitor ${req.params.id}: ${outcome.result} (${outcome.differenceKg} kg)` });
    return res.status(201).json({ calibration });
  })
);

export default router;
