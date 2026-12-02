/**
 * What an order is, in one line: a cart's lines ("12.5 kg × 2, Regulator × 1"), or the single
 * item as before ("12.5 kg × 2"). Cart orders store that summary as their size with quantity 1.
 * Mirrors the website's lib/order-label.ts.
 */
export interface OrderLine {
  label: string;
  quantity: number;
}

export function orderLabel(order: { cylinderSize: string; quantity: number; items?: OrderLine[] | null }): string {
  const items = order.items ?? [];
  if (items.length > 1) return items.map((i) => `${i.label} × ${i.quantity}`).join(', ');
  if (items.length === 1) return `${items[0].label} × ${items[0].quantity}`;
  return `${order.cylinderSize} × ${order.quantity}`;
}
