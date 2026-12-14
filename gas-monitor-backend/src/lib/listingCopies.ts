import { randomUUID } from 'crypto';
import type { Branch, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './prisma';
import { deleteImage } from './storage';
import { findMainBranch, isSellable } from './branches';
import { inScope, type VendorActor } from './vendorAccess';

/**
 * One product at several branches (decision 2026-12-13): the vendor ticks branches when
 * adding, and one listing is created per branch. Each copy keeps its own stock and price,
 * so orders, carts (one branch each), delivery distance, staff branch scope and earnings
 * all stay per branch. The copies share `copyGroupId`; "Apply to all branches" on an edit
 * copies the change to the rest of the group, except the things that are per branch:
 * which branch, stock and the in-stock switch.
 *
 * Copies share photos, so a photo is deleted from the bucket only when no listing uses it.
 */

export const MAX_COPY_BRANCHES = 50;
export const branchIdsSchema = z.array(z.string().uuid()).min(1, 'Choose at least one branch').max(MAX_COPY_BRANCHES);

/** Never copied across the group: each branch has its own. */
export const PER_BRANCH_FIELDS = ['branchId', 'inStock', 'stockQty'] as const;

/**
 * The branches a new product goes to. `branchIds` (several) wins over `branchId` (one, from
 * older clients); neither = the main branch. Each must be the business's own, open, and on
 * the caller's branches. Returns the branches, or the reason to refuse.
 */
export async function branchesForNewListing(
  actor: VendorActor,
  vendorId: string,
  body: { branchId?: unknown; branchIds?: unknown }
): Promise<{ branches: Branch[] } | { error: string }> {
  let ids: string[];
  if (body.branchIds !== undefined) {
    const parsed = branchIdsSchema.safeParse(body.branchIds);
    if (!parsed.success) return { error: parsed.error.issues[0].message };
    ids = [...new Set(parsed.data)];
  } else if (typeof body.branchId === 'string' && body.branchId) {
    ids = [body.branchId];
  } else {
    const main = await findMainBranch(vendorId);
    if (!main) return { error: 'Choose one of your open branches' };
    ids = [main.id];
  }
  if (!ids.every((id) => inScope(actor, id))) return { error: 'Choose one of your branches' };
  const branches = await prisma.branch.findMany({ where: { vendorId, id: { in: ids } } });
  if (branches.length !== ids.length || !branches.every(isSellable)) return { error: 'Choose your open branches' };
  // Keep the order the vendor chose (the first is the one older clients are told about).
  return { branches: ids.map((id) => branches.find((b) => b.id === id)!) };
}

/** A group id when the product goes to more than one branch. */
export const newCopyGroup = (count: number) => (count > 1 ? randomUUID() : null);

/** Delete a product photo from the bucket only if no listing still uses it (copies share photos). */
export async function deleteListingImageIfUnused(key: string | null | undefined): Promise<void> {
  if (!key) return;
  const users = await prisma.gasListing.count({ where: { OR: [{ imageKey: key }, { imageKeys: { has: key } }] } });
  if (users === 0) await deleteImage(key);
}

/** The other copies of a listing this actor may edit (same business, on their branches). */
export async function editableCopies(actor: VendorActor, listing: { id: string; vendorId: string; copyGroupId: string | null }) {
  if (!listing.copyGroupId) return [];
  const rows = await prisma.gasListing.findMany({
    where: { copyGroupId: listing.copyGroupId, vendorId: listing.vendorId, id: { not: listing.id } },
    select: { id: true, branchId: true, imageKey: true, imageKeys: true }
  });
  return rows.filter((r) => inScope(actor, r.branchId));
}

/**
 * Apply the same change to the other copies the actor may edit, minus the per-branch fields.
 * Photos the copies no longer use are cleaned up. Returns how many copies changed.
 */
export async function applyToCopies(
  actor: VendorActor,
  listing: { id: string; vendorId: string; copyGroupId: string | null },
  data: Record<string, unknown>
): Promise<number> {
  const shared = Object.fromEntries(
    Object.entries(data).filter(([k, v]) => v !== undefined && !(PER_BRANCH_FIELDS as readonly string[]).includes(k))
  ) as Prisma.GasListingUpdateManyMutationInput;
  if (Object.keys(shared).length === 0) return 0;
  const copies = await editableCopies(actor, listing);
  if (copies.length === 0) return 0;
  const res = await prisma.gasListing.updateMany({ where: { id: { in: copies.map((c) => c.id) } }, data: shared });
  if ('imageKey' in shared || 'imageKeys' in shared) {
    for (const old of new Set(copies.flatMap((c) => [c.imageKey, ...c.imageKeys]))) await deleteListingImageIfUnused(old);
  }
  return res.count;
}
