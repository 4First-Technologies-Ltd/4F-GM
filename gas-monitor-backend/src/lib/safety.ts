/**
 * Safety and incident register (Data Collation Framework §16). Customers and businesses
 * report a concern from the website or app; admins record device alerts and their own
 * findings. Rule: a report or a device alert is never a confirmed incident. CONFIRMED,
 * UNCONFIRMED and INSPECTED need who inspected and what they found; RESOLVED needs the
 * corrective action.
 */
import type { SafetyStatus } from '@prisma/client';
import { z } from 'zod';
import { sendTelegram } from './opsBriefing';

export const SAFETY_CATEGORIES = ['LEAK_SUSPECTED', 'FIRE', 'EXPLOSION', 'CYLINDER_DAMAGE', 'REGULATOR_FAULT', 'HOSE_FAULT', 'APPLIANCE_FAULT', 'INJURY', 'NEAR_MISS', 'OTHER'] as const;
export const SAFETY_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export const SAFETY_STATUSES = ['REPORTED', 'UNDER_INVESTIGATION', 'INSPECTED', 'CONFIRMED', 'UNCONFIRMED', 'RESOLVED'] as const;

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();

/** What a customer or business sends (POST /api/safety/incidents). */
export const reportSchema = z.object({
  category: z.enum(SAFETY_CATEGORIES),
  severity: z.enum(SAFETY_SEVERITIES),
  description: z.string().trim().min(10, 'Tell us what happened in a sentence or two').max(2000),
  equipment: text(200),
  location: text(300),
  state: text(60),
  city: text(60),
  orderId: z.string().uuid().nullable().optional(),
  deviceId: z.string().max(64).nullable().optional()
});

/** An admin recording one (a device alert, a call, a visit). */
export const adminCreateSchema = reportSchema.extend({
  source: z.enum(['ADMIN', 'DEVICE_ALERT']),
  deviceAlertRef: text(120),
  reporterId: z.string().max(80).nullable().optional(),
  vendorId: z.string().max(80).nullable().optional(),
  cylinderId: z.string().uuid().nullable().optional()
});

export const adminUpdateSchema = z.object({
  status: z.enum(SAFETY_STATUSES).optional(),
  assignedToName: text(120),
  inspectedBy: text(120),
  findings: text(4000),
  correctiveAction: text(4000),
  evidence: text(2000),
  followUpAt: z.coerce.date().nullable().optional(),
  followUpNotes: text(2000),
  category: z.enum(SAFETY_CATEGORIES).optional()
});

/** Why this status change is refused, or null. `merged` is the incident with the change applied. */
export function statusProblem(
  to: SafetyStatus,
  merged: { inspectedBy: string | null; findings: string | null; correctiveAction: string | null }
): string | null {
  if ((to === 'INSPECTED' || to === 'CONFIRMED' || to === 'UNCONFIRMED') && (!merged.inspectedBy || !merged.findings)) {
    return 'Record who inspected it and what they found first. A report or alert is not confirmed until someone has checked.';
  }
  if (to === 'RESOLVED' && !merged.correctiveAction) return 'Record the corrective action before resolving it.';
  return null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** HIGH and CRITICAL reports go to the ops Telegram chat at once (no personal details). */
export async function alertOps(i: { number: number; category: string; reportedSeverity: string; state: string | null; city: string | null; source: string }) {
  if (i.reportedSeverity !== 'HIGH' && i.reportedSeverity !== 'CRITICAL') return;
  const where = [i.city, i.state].filter(Boolean).join(', ') || 'location not given';
  const base = (process.env.ADMIN_PANEL_URL ?? 'https://4fgmpanel.4fgmonitor.com').replace(/\/$/, '');
  await sendTelegram(
    `🚨 <b>Safety report #${i.number}</b> (${esc(i.reportedSeverity.toLowerCase())}, ${esc(i.source.toLowerCase())})\n${esc(i.category.replace(/_/g, ' ').toLowerCase())} · ${esc(where)}\nNot confirmed: needs checking.\n${base}/dashboard/safety`
  );
}
