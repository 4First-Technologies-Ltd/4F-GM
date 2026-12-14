import type { Request, Response } from 'express';
import type { Branch, GasListing, VendorProfile } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { findOwnBranch, isSellable } from '../lib/branches';
import { checkOwnImageKey, withImage } from '../lib/images';
import { applyToCopies, deleteListingImageIfUnused, newCopyGroup } from '../lib/listingCopies';
import type { VendorActor } from '../lib/vendorAccess';
import { accessoryData, accessoryPatchSchema, accessorySchema } from '../lib/accessories';
import { normaliseBusinessTypes } from '../lib/billing';

/**
 * Accessory create/update for POST and PATCH /api/vendor/listings (routes/vendor.ts hands over
 * when the body or the listing is an accessory). Same ownership, branch and image rules as gas.
 */

async function checkImages(vendorId: string, keys: (string | null | undefined)[]): Promise<string | null> {
  for (const key of keys) {
    if (!key) continue;
    const problem = await checkOwnImageKey('listing', vendorId, key);
    if (problem) return problem;
  }
  return null;
}

/** `branches` were resolved and checked by the caller (routes/vendor.ts): one copy per branch. */
export async function createAccessory(req: Request, res: Response, profile: VendorProfile, branches: Branch[]) {
  const parsed = accessorySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { branchId: _requested, kind: _kind, ...input } = parsed.data;

  const problem = await checkImages(profile.id, [input.imageKey, ...(input.imageKeys ?? [])]);
  if (problem) return res.status(400).json({ error: problem });

  const copyGroupId = newCopyGroup(branches.length);
  const listings = await prisma.$transaction(
    branches.map((b) => prisma.gasListing.create({ data: { ...accessoryData(input), vendorId: profile.id, branchId: b.id, copyGroupId } }))
  );
  const listing = listings[0];
  // A gas vendor listing its first accessory now also sells accessories. Billing is unchanged.
  if (!profile.businessTypes.includes('ACCESSORIES')) {
    await prisma.vendorProfile.update({
      where: { id: profile.id },
      data: { businessTypes: normaliseBusinessTypes([...profile.businessTypes, 'ACCESSORIES']) }
    });
  }
  return res.status(201).json({ listing: withImage(listing), listings: listings.map(withImage) });
}

export async function updateAccessory(req: Request, res: Response, profile: VendorProfile, existing: GasListing, actor: VendorActor) {
  const parsed = accessoryPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const input = parsed.data;

  if (input.branchId) {
    const branch = await findOwnBranch(profile.id, input.branchId);
    if (!branch || !isSellable(branch)) return res.status(400).json({ error: 'Choose one of your open branches' });
  }
  const newKeys = [input.imageKey, ...(input.imageKeys ?? [])].filter((k): k is string => !!k && k !== existing.imageKey && !existing.imageKeys.includes(k));
  const problem = await checkImages(profile.id, newKeys);
  if (problem) return res.status(400).json({ error: problem });

  const stockQty = input.stockQty !== undefined ? input.stockQty : existing.stockQty;
  const data = {
    ...(input.branchId ? { branchId: input.branchId } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.accessoryCategory !== undefined ? { accessoryCategory: input.accessoryCategory } : {}),
    ...(input.brand !== undefined ? { brand: input.brand.trim() || null } : {}),
    ...(input.price !== undefined ? { price: Math.round(input.price) } : {}),
    ...(input.stockQty !== undefined ? { stockQty: input.stockQty } : {}),
    ...(input.description !== undefined ? { description: input.description.trim() || null } : {}),
    ...(input.imageKey !== undefined ? { imageKey: input.imageKey } : {}),
    ...(input.imageKeys !== undefined ? { imageKeys: input.imageKeys } : {}),
    ...(input.specs !== undefined ? { specs: input.specs } : {}),
    // Counted stock of 0 is always out of stock; restocking a counted item puts it back on sale
    // unless the vendor switched it off in the same request.
    ...(stockQty === 0
      ? { inStock: false }
      : input.inStock !== undefined
        ? { inStock: input.inStock }
        : input.stockQty != null && input.stockQty > 0 && existing.stockQty === 0
          ? { inStock: true }
          : {})
  };
  const listing = await prisma.gasListing.update({ where: { id: existing.id }, data });
  // "Apply to all branches": the same change on the other copies, never their branch or stock.
  const copiesUpdated = req.body?.applyToCopies === true ? await applyToCopies(actor, existing, data) : 0;

  // Photos nothing uses any more are removed from the bucket (copies may still share them).
  const kept = new Set([listing.imageKey, ...listing.imageKeys].filter(Boolean));
  for (const old of [existing.imageKey, ...existing.imageKeys]) {
    if (old && !kept.has(old)) await deleteListingImageIfUnused(old);
  }
  return res.json({ listing: withImage(listing), copiesUpdated });
}
