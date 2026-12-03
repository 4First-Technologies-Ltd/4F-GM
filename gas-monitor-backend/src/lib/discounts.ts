import type { PricedOrder } from './pricing';
import { PromoError, validatePromo } from './promos';

/**
 * Applies a promo code and/or a free-delivery credit to a priced order (checkout and
 * the preview). Pure maths plus the promo lookup; the credit itself is taken when the
 * order is created (lib/referrals.ts `useFreeDeliveryCredit`).
 *
 * The total never drops below MIN_CHARGE: gateways cannot take a zero payment, so a
 * promo that would make the order free is trimmed to leave the minimum.
 */
export const MIN_CHARGE = 100;

export interface Discounted {
  subtotal: number;
  deliveryFee: number;
  promoDiscount: number;
  freeDelivery: boolean;
  discountAmount: number;
  totalAmount: number;
  promoId: string | null;
}

export async function applyDiscounts(
  priced: PricedOrder,
  opts: { userId: string; promoCode?: string; freeDelivery: boolean }
): Promise<Discounted> {
  const deliveryFee = priced.deliveryFee ?? 0;
  const subtotal = priced.totalAmount - deliveryFee;
  let promoDiscount = 0;
  let promoId: string | null = null;
  if (opts.promoCode) {
    const v = await validatePromo(opts.promoCode, opts.userId, subtotal);
    promoDiscount = v.discount;
    promoId = v.promo.id;
  }
  const freeDelivery = opts.freeDelivery && deliveryFee > 0;
  const deliveryOff = freeDelivery ? deliveryFee : 0;
  // Leave at least MIN_CHARGE to pay: trim the promo, never the free delivery.
  const room = Math.max(0, priced.totalAmount - deliveryOff - MIN_CHARGE);
  if (promoDiscount > room) promoDiscount = Math.round(room);
  if (opts.promoCode && promoDiscount <= 0) throw new PromoError('That promo code does not apply to this order');
  const totalAmount = Math.max(priced.totalAmount - promoDiscount - deliveryOff, Math.min(priced.totalAmount, MIN_CHARGE));
  return {
    subtotal,
    deliveryFee,
    promoDiscount,
    freeDelivery,
    // Whatever came off, so total + discount always equals the full price.
    discountAmount: Math.round((priced.totalAmount - totalAmount) * 100) / 100,
    totalAmount,
    promoId
  };
}
