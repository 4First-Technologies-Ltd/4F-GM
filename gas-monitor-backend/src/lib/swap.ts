import { prisma } from './prisma';
import { cancelPaidOrder, type DispatchResult } from './dispatch';

/**
 * Cylinder swap handover. The customer hands back an empty cylinder of the same size (the vendor's own,
 * like for like, no deposit) and the rider hands over the full one. With no deposit, this handover is the
 * vendor's only protection, so the rider must confirm it before DELIVERED:
 *   - empties collected  → `PATCH /api/rider/orders/:id { status: DELIVERED, pin, emptiesCollected: true }`
 *   - no empty to collect → `POST /api/rider/orders/:id/swap-failed`: nothing is handed over, the full
 *     cylinder goes back to the vendor and the order is cancelled with a refund ticket.
 */

export const SWAP_EMPTY_REQUIRED = {
  error: 'This order is a cylinder swap. Collect the customer\'s empty cylinder first, then confirm it before you complete the delivery.',
  code: 'SWAP_EMPTY_REQUIRED'
};

/** Rider reports the customer had no empty cylinder to hand back. */
export async function failSwapAtDoor(orderId: string, riderId: string, note?: string): Promise<DispatchResult> {
  const cleanNote = note?.trim().slice(0, 300);
  const result = await cancelPaidOrder(
    orderId,
    { riderId, hasSwap: true },
    {
      by: 'rider',
      from: ['OUT_FOR_DELIVERY'],
      reason: `Cylinder swap failed at the door: the customer had no empty cylinder to hand back.${cleanNote ? ` Rider's note: ${cleanNote}` : ''}`,
      refundNote:
        'Refund the gas in full. The delivery fee is not refunded, because the trip was made and the customer was told to have an empty cylinder ready. ' +
        'The rider returns the full cylinder to the vendor. Reply to the customer on this ticket and resolve it.',
      customerNotice:
        'Your cylinder swap could not be completed because there was no empty cylinder to hand back, so the full cylinder was not left with you. ' +
        'The gas will be refunded (the delivery fee is not refunded). Our team will be in touch.',
      skipRiderNotice: true
    }
  );
  if (result.ok) {
    await prisma.order.update({ where: { id: orderId }, data: { swapOutcome: 'NOT_RETURNED' } }).catch(() => {});
  }
  return result;
}

/**
 * Why a listing's swap setup cannot be saved, or null. A swap is for whole cylinders (so the listing needs
 * sizes) and the discount must leave a price to pay.
 */
export function swapSetupProblem(enabled: boolean | undefined, discountPerKg: number | undefined, pricePerKg: number, sizes: string[]): string | null {
  if (!enabled) return null;
  if (sizes.length === 0) return 'Add at least one cylinder size to offer swaps: a swap is for a whole cylinder';
  if ((discountPerKg ?? 0) >= pricePerKg) return 'The swap discount must be less than the price per kg';
  return null;
}
