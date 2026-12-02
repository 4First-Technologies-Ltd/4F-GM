import type { PromoCode } from '@prisma/client';
import { prisma } from './prisma';

/**
 * Promo codes (GoBuyMe's offer.service, adapted). An admin creates a code; a customer
 * types it at checkout; the discount comes off the gas price (never the delivery fee)
 * and 4FG pays for it: the vendor still earns on the full gas price (lib/earnings.ts
 * adds `discountAmount` back) and the rider's pay is unchanged.
 *
 * The server decides everything. A use is recorded with the order (`PromoRedemption`);
 * uses on cancelled orders (an expired checkout, a refund) stop counting, so a code is
 * not used up by a payment that never happened.
 */

export const normaliseCode = (code: string) => code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

export class PromoError extends Error {}

/** Pure rule, tested: the discount a code gives on this gas subtotal, before limits. */
export function promoDiscount(promo: Pick<PromoCode, 'kind' | 'value' | 'maxDiscount'>, gasSubtotal: number): number {
  const raw = promo.kind === 'PERCENT' ? (gasSubtotal * promo.value) / 100 : promo.value;
  const capped = promo.maxDiscount != null ? Math.min(raw, promo.maxDiscount) : raw;
  // Never more than the gas itself, whole naira.
  return Math.max(0, Math.min(Math.round(capped), Math.round(gasSubtotal)));
}

/** Uses that count: the order is still live or was paid and delivered. */
const COUNTING = { order: { status: { not: 'CANCELLED' as const } } };

/**
 * Checks a code for this customer and gas subtotal and returns the promo and the
 * discount, or throws PromoError with a message fit to show the customer.
 */
export async function validatePromo(
  rawCode: string,
  userId: string,
  gasSubtotal: number,
  now = new Date()
): Promise<{ promo: PromoCode; discount: number }> {
  const code = normaliseCode(rawCode);
  if (!code) throw new PromoError('Enter a promo code');
  const promo = await prisma.promoCode.findUnique({ where: { code } });
  if (!promo || !promo.isActive) throw new PromoError('That promo code is not valid');
  if (promo.startsAt && now < promo.startsAt) throw new PromoError('That promo code is not active yet');
  if (promo.endsAt && now > promo.endsAt) throw new PromoError('That promo code has expired');
  if (gasSubtotal < promo.minOrderAmount) {
    throw new PromoError(`This code needs an order of at least ₦${Math.round(promo.minOrderAmount).toLocaleString('en-NG')} (before delivery)`);
  }

  const [total, mine, paidBefore] = await Promise.all([
    promo.maxRedemptions != null ? prisma.promoRedemption.count({ where: { promoId: promo.id, ...COUNTING } }) : Promise.resolve(0),
    prisma.promoRedemption.count({ where: { promoId: promo.id, userId, ...COUNTING } }),
    promo.firstOrderOnly
      ? prisma.order.count({ where: { consumerId: userId, status: { in: ['CONFIRMED', 'ACCEPTED', 'OUT_FOR_DELIVERY', 'DELIVERED'] } } })
      : Promise.resolve(0)
  ]);
  if (promo.maxRedemptions != null && total >= promo.maxRedemptions) throw new PromoError('That promo code has been used up');
  if (mine >= promo.perUserLimit) throw new PromoError('You have already used this promo code');
  if (promo.firstOrderOnly && paidBefore > 0) throw new PromoError('This promo code is for your first order only');

  const discount = promoDiscount(promo, gasSubtotal);
  if (discount <= 0) throw new PromoError('That promo code does not apply to this order');
  return { promo, discount };
}
