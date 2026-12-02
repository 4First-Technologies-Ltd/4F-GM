import { z } from 'zod';
import type { AccessoryCategory } from '@prisma/client';
import { prisma } from './prisma';

/**
 * Accessories: a listing with `kind: ACCESSORY`, sold at a fixed unit price, with optional stock
 * counting. They go through the same checkout, delivery, earnings and payouts as gas.
 *
 * Stock: an order takes its quantity off `stockQty` when it is PAID (deductStock, compare-and-set
 * on Order.stockDeducted and on there being enough stock), and a cancellation after payment puts
 * it back once (restoreStock). Reaching 0 marks the listing out of stock. Unpaid orders hold
 * nothing, so a customer who abandons checkout never blocks anyone.
 */

export const ACCESSORY_CATEGORIES = ['CYLINDER', 'REGULATOR', 'HOSE', 'BURNER', 'COOKER', 'VALVE', 'SAFETY', 'OTHER'] as const satisfies readonly AccessoryCategory[];

export const ACCESSORY_CATEGORY_LABEL: Record<AccessoryCategory, string> = {
  CYLINDER: 'Cylinders',
  REGULATOR: 'Regulators',
  HOSE: 'Hoses and pipes',
  BURNER: 'Burners and stoves',
  COOKER: 'Cookers',
  VALVE: 'Valves and fittings',
  SAFETY: 'Safety (detectors, extinguishers)',
  OTHER: 'Other'
};

export const MAX_GALLERY = 5;
export const MAX_SPECS = 12;
export const MAX_ACCESSORY_QUANTITY = 50;

const specSchema = z.object({
  label: z.string().trim().min(1).max(40),
  value: z.string().trim().min(1).max(120)
});

export const accessorySchema = z.object({
  kind: z.literal('ACCESSORY'),
  branchId: z.string().uuid().optional(),
  title: z.string().trim().min(2, 'Give the product a name').max(100),
  accessoryCategory: z.enum(ACCESSORY_CATEGORIES, { error: 'Choose a category' }),
  brand: z.string().trim().max(60).optional(),
  price: z.number().positive('Price must be more than 0').max(10_000_000),
  // null/omitted = stock is not counted; the inStock switch alone decides.
  stockQty: z.number().int().min(0).max(1_000_000).nullable().optional(),
  description: z.string().trim().max(2000).optional(),
  inStock: z.boolean().optional().default(true),
  imageKey: z.string().min(1).nullable().optional(),
  imageKeys: z.array(z.string().min(1)).max(MAX_GALLERY, `At most ${MAX_GALLERY} extra photos`).optional(),
  specs: z.array(specSchema).max(MAX_SPECS, `At most ${MAX_SPECS} details`).optional()
});

/** Same fields, all optional; `kind` cannot change after creation. */
export const accessoryPatchSchema = accessorySchema
  .omit({ kind: true })
  .partial()
  .extend({ inStock: z.boolean().optional() });

export type AccessoryInput = z.infer<typeof accessorySchema>;

/**
 * The columns an accessory writes. Gas-only columns get neutral values so every existing
 * reader keeps working: gasType OTHER (never filtered for accessories), pricePerKg 0, no sizes.
 */
export function accessoryData(input: Omit<AccessoryInput, 'kind' | 'branchId'>) {
  const stockQty = input.stockQty ?? null;
  return {
    kind: 'ACCESSORY' as const,
    gasType: 'OTHER' as const,
    pricePerKg: 0,
    cylinderSizes: [],
    sellsLoose: false,
    customName: null,
    title: input.title,
    accessoryCategory: input.accessoryCategory,
    brand: input.brand?.trim() || null,
    price: Math.round(input.price),
    stockQty,
    description: input.description?.trim() || null,
    // Counted stock of 0 is out of stock whatever the switch says.
    inStock: stockQty === 0 ? false : (input.inStock ?? true),
    ...(input.imageKey !== undefined ? { imageKey: input.imageKey } : {}),
    imageKeys: input.imageKeys ?? [],
    specs: input.specs ?? undefined
  };
}

export class StockError extends Error {}

/** Price check at checkout. Stock is re-checked when the order is paid. */
export function checkAccessoryQuantity(
  listing: { title: string | null; stockQty: number | null; inStock: boolean },
  quantity: number
): void {
  if (!Number.isInteger(quantity) || quantity < 1) throw new StockError('Choose how many you want');
  if (quantity > MAX_ACCESSORY_QUANTITY) throw new StockError(`You can order up to ${MAX_ACCESSORY_QUANTITY} at once`);
  if (!listing.inStock) throw new StockError(`${listing.title ?? 'This item'} is out of stock`);
  if (listing.stockQty != null && listing.stockQty < quantity) {
    throw new StockError(listing.stockQty === 0 ? `${listing.title ?? 'This item'} is out of stock` : `Only ${listing.stockQty} left`);
  }
}

const stockSelect = {
  quantity: true,
  stockDeducted: true,
  listing: { select: { id: true, kind: true, stockQty: true } },
  items: { select: { quantity: true, listing: { select: { id: true, kind: true, stockQty: true } } } }
} as const;

type StockOrder = {
  quantity: number;
  stockDeducted: boolean;
  listing: { id: string; kind: string; stockQty: number | null } | null;
  items: { quantity: number; listing: { id: string; kind: string; stockQty: number | null } | null }[];
};

/**
 * The accessory quantities an order takes, merged per listing: its cart lines, or (orders from
 * before carts) its single listing. `counted` = the vendor counts that listing's stock.
 */
export function accessoryLines(order: StockOrder): { listingId: string; quantity: number; counted: boolean }[] {
  const raw = order.items.length
    ? order.items.map((i) => ({ listing: i.listing, quantity: i.quantity }))
    : order.listing
      ? [{ listing: order.listing, quantity: order.quantity }]
      : [];
  const merged = new Map<string, { listingId: string; quantity: number; counted: boolean }>();
  for (const r of raw) {
    if (!r.listing || r.listing.kind !== 'ACCESSORY') continue;
    const cur = merged.get(r.listing.id);
    merged.set(r.listing.id, { listingId: r.listing.id, quantity: (cur?.quantity ?? 0) + r.quantity, counted: r.listing.stockQty != null });
  }
  return [...merged.values()];
}

class NotEnoughStock extends Error {}

/**
 * Takes a paid order's accessory quantities off stock, once, all lines or none. Returns false
 * when one line had not enough left (two customers paid for the last one): nothing is taken,
 * the order stays paid and the vendor rejects it, which refunds the customer, the same as any
 * order they cannot fill.
 */
export async function deductStock(orderId: string): Promise<boolean> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: stockSelect });
  if (!order || order.stockDeducted) return true;
  const lines = accessoryLines(order);
  if (lines.length === 0) return true;
  try {
    return await prisma.$transaction(async (tx) => {
      const claim = await tx.order.updateMany({ where: { id: orderId, stockDeducted: false }, data: { stockDeducted: true } });
      if (claim.count === 0) return true;
      for (const l of lines.filter((x) => x.counted)) {
        const take = await tx.gasListing.updateMany({
          where: { id: l.listingId, stockQty: { gte: l.quantity } },
          data: { stockQty: { decrement: l.quantity } }
        });
        // Rolls the whole transaction back, the claim included, so nothing is put back later.
        if (take.count === 0) throw new NotEnoughStock();
        await tx.gasListing.updateMany({ where: { id: l.listingId, stockQty: { lte: 0 } }, data: { inStock: false } });
      }
      return true;
    });
  } catch (err) {
    if (err instanceof NotEnoughStock) return false;
    throw err;
  }
}

/** Puts a cancelled order's accessory quantities back, once, and back in stock if they had run out. */
export async function restoreStock(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: stockSelect });
  if (!order || !order.stockDeducted) return;
  const lines = accessoryLines(order).filter((l) => l.counted);
  await prisma.$transaction(async (tx) => {
    const claim = await tx.order.updateMany({ where: { id: orderId, stockDeducted: true }, data: { stockDeducted: false } });
    if (claim.count === 0) return;
    for (const l of lines) {
      await tx.gasListing.update({ where: { id: l.listingId }, data: { stockQty: { increment: l.quantity }, inStock: true } });
    }
  });
}

/** Fire-and-forget wrappers for order handlers: stock must never fail a payment or a cancel. */
export function deductStockSafe(orderId: string): void {
  deductStock(orderId)
    .then((ok) => {
      if (!ok) console.warn('[accessories] paid order exceeds stock; the vendor will need to reject it', { orderId });
    })
    .catch((err) => console.error('[accessories] stock deduction failed', { orderId, err: (err as Error).message }));
}

export function restoreStockSafe(orderId: string): void {
  restoreStock(orderId).catch((err) => console.error('[accessories] stock restore failed', { orderId, err: (err as Error).message }));
}
