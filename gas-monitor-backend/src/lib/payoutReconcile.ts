import { prisma } from './prisma';
import { verifyTransfer } from './paystack';
import { applyTransferStatus } from './payouts';
import { applyRiderTransferStatus } from './riderPayouts';

/**
 * A transfer is PROCESSING until Paystack reports the outcome. The webhook is the fast
 * path; if it never arrives the payout would stay PROCESSING for good, so this asks
 * Paystack directly. It only reads from Paystack: no money is ever sent from here.
 */
export async function reconcileProcessingTransfers(limit = 100): Promise<number> {
  const query = { where: { status: 'PROCESSING' as const }, select: { id: true, reference: true }, orderBy: { updatedAt: 'asc' as const }, take: limit };
  const [payouts, riderEarnings] = await Promise.all([prisma.payout.findMany(query), prisma.riderEarning.findMany(query)]);

  let settled = 0;
  const check = async (reference: string, apply: (status: string, code: string) => Promise<{ status: string }>) => {
    try {
      const transfer = await verifyTransfer(reference);
      if (!transfer) return;
      if ((await apply(transfer.status, transfer.transfer_code)).status !== 'PROCESSING') settled++;
    } catch (err) {
      console.warn('[payout-reconcile] could not check transfer', { reference, err: (err as Error).message });
    }
  };

  for (const p of payouts) await check(p.reference, (status, code) => applyTransferStatus(p.id, status, code));
  for (const e of riderEarnings) await check(e.reference, (status, code) => applyRiderTransferStatus(e.id, status, code));

  if (settled) console.log(`[payout-reconcile] settled ${settled} transfer(s) from Paystack`);
  return settled;
}

let running = false;

/** Runs shortly after start, then every 5 minutes. */
export function startPayoutReconciler(): void {
  if (process.env.PAYOUT_RECONCILE_ENABLED === 'false') return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await reconcileProcessingTransfers();
    } catch (err) {
      console.error('[payout-reconcile] pass failed', err);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 30_000).unref();
  setInterval(tick, 5 * 60_000).unref();
}
