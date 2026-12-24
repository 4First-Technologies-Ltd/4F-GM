/**
 * Cylinder swap: the customer hands back an empty cylinder of the same size (the supplier's own, like for
 * like, no deposit) and gets a full one. Chosen as a size variant, "12.5 kg (swap)", so the cart and order
 * screens that key on a size string need no second field. Mirrors the website's lib/swap.ts; the server
 * decides the price (price per kg less the listing's swap discount) and the stored order line.
 */
export const SWAP_NOTE = '(swap)';

export const isSwapSize = (size: string) => /\(swap\)\s*$/i.test(size);
export const swapSizeOf = (size: string) => `${size} ${SWAP_NOTE}`;
export const baseSize = (size: string) => size.replace(/\s*\(swap\)\s*$/i, '').trim();

/** What an order request sends for a chosen size: the plain size, plus `swap: true` for a swap variant. */
export function orderSize(size: string): { cylinderSize: string; swap?: true } {
  return isSwapSize(size) ? { cylinderSize: baseSize(size), swap: true } : { cylinderSize: size };
}

/** Price per kg for a swap: the listing's price less its swap discount (never below zero). */
export const swapPricePerKg = (pricePerKg: number, discountPerKg = 0) => Math.max(0, pricePerKg - discountPerKg);

/** The line the customer must accept before paying for a swap. */
export const SWAP_TERMS =
  'I will hand an empty cylinder of the same size and brand to the rider when my gas arrives. No empty, no swap: the gas is refunded, the delivery fee is not.';
