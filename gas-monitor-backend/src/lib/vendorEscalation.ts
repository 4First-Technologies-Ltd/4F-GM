import { prisma } from './prisma';
import { cancelPaidOrder, notifyUsers, shortId, vendorPeople } from './dispatch';
import { sendVendorOrderWaitingEmail } from './email';
import { getOrCreateSettings } from './settings';
import { alertVendorUrgently } from './vendorAlerts';

/**
 * Vendor response escalation (GoBuyMe's escalationJob): a paid order the vendor has not
 * accepted gets a reminder, then an urgent alert, then it is cancelled with a refund
 * ticket so the customer is not left waiting. Minutes are counted from payment
 * (`confirmedAt`) and set in admin Settings → Dispatch; 0 turns a step off.
 *
 *  - Reminder: in-app + push to the owner and the branch managers.
 *  - Urgent:   the same, plus email to the owner, plus WhatsApp/SMS when configured
 *              (lib/vendorAlerts.ts).
 *  - Cancel:   cancelPaidOrder(by: 'system'): the order is cancelled, a HIGH refund ticket
 *              opened, and customer and vendor told. No money moves automatically.
 *
 * Each step is a compare-and-set on its own timestamp (or on the status for the cancel),
 * so a step happens once even if two instances run, and a vendor who accepts at the same
 * moment wins. Unpaid orders are never chased. Platform orders (no vendor) are skipped:
 * they go straight to the rider pool.
 */

export interface EscalationSettings {
  reminderAfterMin: number;
  urgentAfterMin: number;
  autoCancelAfterMin: number;
}

export type EscalationStep = 'REMIND' | 'URGE' | 'CANCEL';

/** Pure rule, tested: the next step due for this order, or null. */
export function escalationStep(
  order: { confirmedAt: Date | null; vendorRemindedAt: Date | null; vendorUrgedAt: Date | null },
  s: EscalationSettings,
  now: Date
): EscalationStep | null {
  if (!order.confirmedAt) return null;
  const waited = (now.getTime() - order.confirmedAt.getTime()) / 60_000;
  if (s.autoCancelAfterMin > 0 && waited >= s.autoCancelAfterMin) return 'CANCEL';
  if (s.urgentAfterMin > 0 && waited >= s.urgentAfterMin && !order.vendorUrgedAt) return 'URGE';
  if (s.reminderAfterMin > 0 && waited >= s.reminderAfterMin && !order.vendorRemindedAt && !order.vendorUrgedAt) return 'REMIND';
  return null;
}

async function settings(): Promise<EscalationSettings> {
  const row = await getOrCreateSettings();
  return {
    reminderAfterMin: row.vendorReminderAfterMin,
    urgentAfterMin: row.vendorUrgentAfterMin,
    autoCancelAfterMin: row.vendorAutoCancelAfterMin
  };
}

const LOOKBACK_MS = 24 * 60 * 60_000;

export async function runVendorEscalation(now = new Date()): Promise<{ reminded: number; urged: number; cancelled: number }> {
  const s = await settings();
  const first = [s.reminderAfterMin, s.urgentAfterMin, s.autoCancelAfterMin].filter((m) => m > 0);
  const out = { reminded: 0, urged: 0, cancelled: 0 };
  if (first.length === 0) return out;

  const orders = await prisma.order.findMany({
    where: {
      status: 'CONFIRMED',
      vendorId: { not: null },
      confirmedAt: { gte: new Date(now.getTime() - LOOKBACK_MS), lte: new Date(now.getTime() - Math.min(...first) * 60_000) }
    },
    select: {
      id: true,
      vendorId: true,
      branchId: true,
      confirmedAt: true,
      vendorRemindedAt: true,
      vendorUrgedAt: true,
      supplierName: true,
      vendor: { select: { businessName: true, phone: true, user: { select: { email: true } } } },
      branch: { select: { phone: true } }
    },
    orderBy: { confirmedAt: 'asc' },
    take: 200
  });

  for (const order of orders) {
    const step = escalationStep(order, s, now);
    if (!step) continue;
    const ref = shortId(order.id);
    const waited = Math.round((now.getTime() - order.confirmedAt!.getTime()) / 60_000);
    try {
      if (step === 'CANCEL') {
        const r = await cancelPaidOrder(order.id, {}, {
          by: 'system',
          from: ['CONFIRMED'],
          reason: `The supplier did not accept the order within ${s.autoCancelAfterMin} minutes.`
        });
        if (r.ok) {
          out.cancelled++;
          await notifyUsers(
            await vendorPeople(order),
            'Order cancelled: not accepted in time',
            `Order ${ref} was paid ${waited} minutes ago and nobody accepted it, so it was cancelled and the customer will be refunded.`,
            order.id
          );
        }
        continue;
      }

      const field = step === 'REMIND' ? 'vendorRemindedAt' : 'vendorUrgedAt';
      const { count } = await prisma.order.updateMany({
        where: { id: order.id, status: 'CONFIRMED', [field]: null },
        data: { [field]: now }
      });
      if (count === 0) continue;

      const people = await vendorPeople(order);
      const cancelIn = s.autoCancelAfterMin > 0 ? Math.max(1, s.autoCancelAfterMin - waited) : null;
      if (step === 'REMIND') {
        out.reminded++;
        await notifyUsers(people, 'New order waiting', `Order ${ref} is paid and waiting for you to accept it.`, order.id);
      } else {
        out.urged++;
        await notifyUsers(
          people,
          'Urgent: order still waiting',
          `Order ${ref} was paid ${waited} minutes ago and is still waiting.${cancelIn ? ` It will be cancelled in ${cancelIn} minutes if nobody accepts it.` : ''}`,
          order.id
        );
        if (order.vendor?.user.email) {
          try {
            await sendVendorOrderWaitingEmail({
              to: order.vendor.user.email,
              businessName: order.vendor.businessName,
              orderRef: ref,
              minutesWaiting: waited,
              cancelInMinutes: cancelIn
            });
          } catch (err) {
            console.warn('[escalation] urgent email failed', { orderId: order.id, err: (err as Error).message });
          }
        }
        await alertVendorUrgently({
          phones: [order.branch?.phone, order.vendor?.phone],
          businessName: order.vendor?.businessName ?? order.supplierName ?? 'your business',
          orderRef: ref,
          minutesWaiting: waited
        });
      }
    } catch (err) {
      console.error('[escalation] step failed', { orderId: order.id, step, err });
    }
  }
  if (out.reminded + out.urged + out.cancelled) console.warn('[escalation]', out);
  return out;
}

let running = false;

/** Every minute. `VENDOR_ESCALATION_ENABLED=false` turns it off. */
export function startVendorEscalation(): void {
  if (process.env.VENDOR_ESCALATION_ENABLED === 'false') return;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runVendorEscalation();
    } catch (err) {
      console.error('[escalation] pass failed', err);
    } finally {
      running = false;
    }
  }, 60_000).unref();
}
