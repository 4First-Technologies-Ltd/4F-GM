import { shortName, vendorRatings } from '../lib/reviews';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/requireAuth';
import { BusinessType, Prisma, VendorPlan } from '@prisma/client';
import { billingModelFor, normaliseBusinessTypes } from '../lib/billing';
import { listingPatchSchema, listingSchema } from '../lib/vendorSchemas';
import { branchSchema, findMainBranch, findOwnBranch, isSellable } from '../lib/branches';
import { asyncHandler } from '../lib/asyncHandler';
import {
  RIDERS_CHOOSE_JOBS,
  acceptOrder,
  cancelPaidOrder,
  hidePin,
  legacyStatusSchema,
  rejectSchema,
  sendDispatchResult
} from '../lib/dispatch';
import {
  ALLOWED_IMAGE_TYPES,
  deleteImage,
  MAX_IMAGE_BYTES,
  newImageKey,
  presignImageUpload,
  publicImageUrl,
  publicStorageConfigured
} from '../lib/storage';
import { rcNumberSchema } from '../lib/rcNumber';
import { checkOwnImageKey, withImage, withLogo } from '../lib/images';
import { applyToCopies, branchesForNewListing, deleteListingImageIfUnused, newCopyGroup } from '../lib/listingCopies';
import { sizesForWrite, withVendorSizes } from '../lib/cylinderSizes';
import { swapSetupProblem } from '../lib/swap';
import { planLimitsFor } from '../lib/subscriptions';
import { createAccessory, updateAccessory } from './vendorAccessories';
import { documentUploadLimiter } from '../lib/security';
import {
  OWNER_ONLY,
  PERMISSION_DENIED,
  can,
  canAny,
  hideCustomer,
  inScope,
  requestedBranches,
  vendorAccess,
  type VendorActor
} from '../lib/vendorAccess';
import {
  cooldownExpiry,
  daysRemaining,
  DEFAULT_PLAN,
  isLocked,
  isOfferedPlan,
  PLANS
} from '../lib/plans';

const router = Router();

const RC_IN_USE = { error: 'That RC number is already registered to another vendor.', code: 'RC_NUMBER_IN_USE' };

/** Runs a profile write and turns the unique-index clash on `rcNumber` into a result instead of a 500. */
async function saveWithRcCheck<T>(write: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await write() };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return { ok: false };
    throw err;
  }
}

/**
 * The vendor's own earnings ledger: what each delivered order paid them after the
 * platform's commission (the delivery fee is never part of it), and how it reaches
 * them. SETTLED = the payment gateway sent it to their bank at checkout; AVAILABLE
 * and IN_PAYOUT = still to be paid out by the platform; PAID = already paid out.
 */
router.get(
  '/earnings',
  requireAuth,
  vendorAccess({ any: ['earnings.view'] }),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    const profile = await prisma.vendorProfile.findUnique({
      where: { id: actor.vendorId },
      select: { id: true, bankAccount: { select: { bankName: true, accountName: true, accountNumber: true } } }
    });
    if (!profile) return res.status(404).json({ error: 'Vendor profile not found' });

    // Staff on chosen branches see the earnings of those branches' orders and services only.
    const where: Prisma.EarningWhereInput =
      actor.branchIds === null
        ? { vendorId: profile.id }
        : {
            vendorId: profile.id,
            OR: [
              { order: { branchId: { in: actor.branchIds } } },
              { serviceRequest: { branchId: { in: actor.branchIds } } }
            ]
          };

    const [groups, rows] = await Promise.all([
      prisma.earning.groupBy({
        by: ['status'],
        where,
        _sum: { netAmount: true, commissionAmount: true },
        _count: true
      }),
      prisma.earning.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          orderId: true,
          grossAmount: true,
          commissionPercent: true,
          commissionAmount: true,
          netAmount: true,
          status: true,
          createdAt: true,
          order: { select: { cylinderSize: true, quantity: true } },
          // Service visits (lib/services.ts) have no order: the call-out fee of this booking.
          serviceRequest: { select: { id: true, service: { select: { title: true } } } }
        }
      })
    ]);

    const net = (...st: string[]) =>
      Math.round(groups.filter((g) => st.includes(g.status)).reduce((t, g) => t + (g._sum.netAmount ?? 0), 0) * 100) / 100;
    // The bank account is the owner's business; staff see the money, not where it goes.
    const bank = actor.isOwner ? profile.bankAccount : null;
    return res.json({
      totals: {
        settled: net('SETTLED'),
        paidOut: net('PAID'),
        awaitingPayout: net('AVAILABLE', 'IN_PAYOUT'),
        commission: Math.round(groups.reduce((t, g) => t + (g._sum.commissionAmount ?? 0), 0) * 100) / 100,
        orders: groups.reduce((t, g) => t + g._count, 0)
      },
      payoutAccount: bank
        ? { bankName: bank.bankName, accountName: bank.accountName, last4: bank.accountNumber.slice(-4) }
        : null,
      earnings: rows
    });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = await prisma.vendorProfile.findUnique({
      where: { userId: req.user!.sub },
      include: {
        listings: true,
        branches: { orderBy: [{ isMain: 'desc' }, { createdAt: 'asc' }] },
        planChanges: { orderBy: { createdAt: 'desc' }, take: 10 }
      }
    });

    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    return res.json({
      profile: {
        ...withLogo(profile),
        listings: profile.listings.map(withImage)
      }
    });
  })
);

const profileSchema = z.object({
  businessName: z.string().min(1, 'Business name is required'),
  businessAddress: z.string().min(1, 'Business address is required'),
  // Optional for older mobile clients; the web sign-up always sends both.
  state: z.string().trim().min(2).max(80).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  phone: z.string().min(1, 'Phone number is required'),
  // Optional only so older app builds keep working; admins cannot approve a
  // vendor without one, and every current sign-up form requires it.
  rcNumber: rcNumberSchema.optional(),
  // One plan is on sale, so sign-up no longer asks: the rate is disclosed in
  // the form and the server stamps it. Still accepted from clients that send
  // it, as long as it is a plan currently offered.
  plan: z
    .nativeEnum(VendorPlan)
    .refine(isOfferedPlan, { message: 'That partner plan is not available' })
    .optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  // What the business sells. Missing (older app builds) means gas. Decides the billing
  // model on creation (lib/billing.ts): gas → commission, otherwise → subscription.
  businessTypes: z.array(z.nativeEnum(BusinessType)).min(1, 'Choose what your business sells').optional(),
  // Additional branches created at sign-up, besides the main one that is
  // seeded from the business location above.
  branches: z.array(branchSchema).max(19).optional()
});

router.post(
  '/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = profileSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { plan, branches: extraBranches = [], businessTypes: typesIn, ...details } = result.data;
    const businessTypes = normaliseBusinessTypes(typesIn);
    const billingModel = billingModelFor(businessTypes);

    const effectivePlan = plan ?? DEFAULT_PLAN;
    // Subscription businesses get their branch cap from the plan they pick later (Billing).
    if (billingModel === 'COMMISSION' && 1 + extraBranches.length > PLANS[effectivePlan].maxBranches) {
      return res.status(400).json({
        error: `The ${PLANS[effectivePlan].name} plan allows up to ${PLANS[effectivePlan].maxBranches} branches`,
        code: 'BRANCH_LIMIT'
      });
    }

    const saved = await saveWithRcCheck(() =>
      prisma.vendorProfile.upsert({
        where: { userId: req.user!.sub },
        create: { userId: req.user!.sub, plan: plan ?? DEFAULT_PLAN, businessTypes, billingModel, ...details },
        // Re-posting the profile must not become a back door around the plan
        // cooldown — switching plans goes through PATCH /plan only. Nor can it change
        // how the business is billed: only admins move a business between models.
        update: { ...details, ...(typesIn ? { businessTypes } : {}) }
      })
    );
    if (!saved.ok) return res.status(409).json(RC_IN_USE);
    const profile = saved.value;

    // Every vendor has a main branch from day one, seeded from the business
    // location. Skipped when one exists so re-posting the profile is harmless.
    if (!(await findMainBranch(profile.id))) {
      await prisma.$transaction([
        prisma.branch.create({
          data: {
            vendorId: profile.id,
            name: 'Main branch',
            address: profile.businessAddress,
            state: profile.state,
            city: profile.city,
            lat: profile.lat,
            lng: profile.lng,
            phone: profile.phone,
            isMain: true
          }
        }),
        ...extraBranches.map(({ openingHours, ...b }) =>
          prisma.branch.create({
            data: { ...b, ...(openingHours ? { openingHours: openingHours as object } : {}), vendorId: profile.id }
          })
        )
      ]);
    }

    return res.status(201).json({ profile });
  })
);

// Deliberately no `plan` key: zod strips unknown fields, so a plan smuggled
// into a profile update is dropped rather than applied. Use PATCH /plan.
const patchSchema = z.object({
  businessName: z.string().min(1).optional(),
  businessAddress: z.string().min(1).optional(),
  state: z.string().trim().min(2).max(80).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  phone: z.string().min(1).optional(),
  rcNumber: rcNumberSchema.optional(),
  bio: z.string().max(500).nullable().optional(),
  // R2 key issued by POST /images/upload-url (kind "logo"), or null to remove the logo.
  // There is deliberately no `logoUrl` input any more: clients used to send local file
  // paths and base64 blobs, neither of which other devices can load.
  logoKey: z.string().min(1).nullable().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  // A business may start or stop selling a kind of thing. This never changes how it is
  // billed (that stays with admins), so a gas vendor adding accessories stays on commission.
  businessTypes: z.array(z.nativeEnum(BusinessType)).min(1, 'Choose what your business sells').optional()
});

router.patch(
  '/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = patchSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const existing = await prisma.vendorProfile.findUnique({ where: { userId: req.user!.sub } });
    if (!existing) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    const { logoKey, businessTypes: typesIn, ...rest } = result.data;
    const fields = { ...rest, ...(typesIn ? { businessTypes: normaliseBusinessTypes(typesIn) } : {}) };
    if (logoKey) {
      const problem = await checkOwnImageKey('logo', existing.id, logoKey);
      if (problem) return res.status(400).json({ error: problem });
    }

    const saved = await saveWithRcCheck(() =>
      prisma.vendorProfile.update({
        where: { userId: req.user!.sub },
        data: { ...fields, ...(logoKey !== undefined ? { logoUrl: logoKey } : {}) }
      })
    );
    if (!saved.ok) return res.status(409).json(RC_IN_USE);
    const profile = saved.value;
    if (logoKey !== undefined && existing.logoUrl && existing.logoUrl !== logoKey) await deleteImage(existing.logoUrl);

    return res.json({ profile: withLogo(profile) });
  })
);

const planSchema = z.object({
  plan: z
    .nativeEnum(VendorPlan, { error: 'Choose a partner plan' })
    .refine(isOfferedPlan, { message: 'That partner plan is not available' })
});

/**
 * Switch partner plan. The new plan applies immediately and locks the vendor
 * out of switching again for the cooldown window — see `lib/plans.ts`. Only
 * plans still on sale can be chosen here: a vendor left on a retired plan can
 * move off it, but not back onto one.
 */
router.patch(
  '/plan',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = planSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const existing = await prisma.vendorProfile.findUnique({
      where: { userId: req.user!.sub }
    });
    if (!existing) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    const { plan } = result.data;

    if (plan === existing.plan) {
      return res.status(400).json({ error: `You are already on the ${PLANS[plan].name} plan` });
    }

    if (isLocked(existing.planLockedUntil)) {
      const days = daysRemaining(existing.planLockedUntil!);
      return res.status(409).json({
        error: `You can change plan again in ${days} day${days === 1 ? '' : 's'}`,
        code: 'PLAN_LOCKED',
        planLockedUntil: existing.planLockedUntil
      });
    }

    const now = new Date();
    // The profile update and its history row move together: a switch that is
    // not recorded would leave the commercial trail with a hole in it.
    // History row first, so the profile read below already includes it and the
    // client gets the same shape GET /me returns.
    const [, profile] = await prisma.$transaction([
      prisma.vendorPlanChange.create({
        data: {
          vendorId: existing.id,
          fromPlan: existing.plan,
          toPlan: plan,
          actor: 'VENDOR',
          createdAt: now
        }
      }),
      prisma.vendorProfile.update({
        where: { userId: req.user!.sub },
        data: { plan, planChangedAt: now, planLockedUntil: cooldownExpiry(now) },
        include: { planChanges: { orderBy: { createdAt: 'desc' }, take: 10 } }
      })
    ]);

    return res.json({ profile });
  })
);

const imageUploadSchema = z.object({
  kind: z.enum(['logo', 'listing']),
  contentType: z.string(),
  size: z.number().int().positive()
});

/**
 * Marketplace images (business logo, listing photos) go to the public bucket:
 * the app PUTs straight to R2 with this link, then sends the returned `key` as
 * `logoKey` / `imageKey` when saving the profile or listing.
 */
router.post(
  '/images/upload-url',
  requireAuth,
  documentUploadLimiter,
  vendorAccess(),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    if (!publicStorageConfigured()) {
      return res.status(503).json({ error: 'Image upload is not available right now. Please try again later.' });
    }
    const result = imageUploadSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: 'Invalid image details' });
    const { kind, contentType, size } = result.data;
    if (!ALLOWED_IMAGE_TYPES[contentType]) {
      return res.status(400).json({ error: 'Only JPG, PNG or WebP images are accepted.' });
    }
    if (size > MAX_IMAGE_BYTES) {
      return res.status(400).json({ error: 'Image is too large. The limit is 5 MB.' });
    }

    // The logo is the business profile (owner only). Product and service photos share the
    // "listing" kind, so either editing permission may upload one.
    if (kind === 'logo' && !actor.isOwner) return res.status(403).json(OWNER_ONLY);
    if (kind === 'listing' && !canAny(actor, ['products.edit', 'services.edit'])) return res.status(403).json(PERMISSION_DENIED);

    const key = newImageKey(kind, actor.vendorId, contentType);
    const uploadUrl = await presignImageUpload(key, contentType, size);
    return res.json({ key, uploadUrl, publicUrl: publicImageUrl(key), contentType, expiresInSeconds: 300 });
  })
);

/** The business profile behind the actor (accessory helpers and plan checks need the whole row). */
const profileOf = (actor: VendorActor) => prisma.vendorProfile.findUnique({ where: { id: actor.vendorId } });

/** Which permission each listing field needs. Anything not named here is "Add and edit products". */
const STOCK_FIELDS = ['inStock', 'stockQty'];
const PRICE_FIELDS = ['pricePerKg', 'price'];

/** The permission a listing edit needs that this actor lacks, or null when they may make it. */
export function missingListingPermission(actor: VendorActor, body: Record<string, unknown>): string | null {
  for (const [key, value] of Object.entries(body ?? {})) {
    // `applyToCopies` asks to repeat the edit on the other branches' copies: the fields decide the permission.
    if (value === undefined || key === 'kind' || key === 'applyToCopies') continue;
    const need = STOCK_FIELDS.includes(key) ? 'stock.update' : PRICE_FIELDS.includes(key) ? 'prices.edit' : 'products.edit';
    if (!can(actor, need)) return need;
  }
  return null;
}

router.get(
  '/listings',
  requireAuth,
  vendorAccess({ any: ['stock.update', 'products.edit', 'prices.edit'] }),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    const scope = requestedBranches(actor, req.query.branchId);
    if (!scope) return res.status(404).json({ error: 'Branch not found' });

    const listings = await prisma.gasListing.findMany({
      where: { vendorId: actor.vendorId, ...scope },
      orderBy: { createdAt: 'desc' }
    });

    // Sizes tidied, with the ones customers cannot order called out (lib/cylinderSizes.ts).
    return res.json({ listings: listings.map((l) => withVendorSizes(withImage(l))) });
  })
);

router.post(
  '/listings',
  requireAuth,
  vendorAccess({ any: ['products.edit'] }),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    // A new product needs a price, so staff need both.
    if (!can(actor, 'prices.edit')) return res.status(403).json(PERMISSION_DENIED);
    const profile = await profileOf(actor);
    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }

    // PENDING vendors may set up their store: the marketplace only shows listings of APPROVED vendors,
    // so nothing goes live until an admin approves. A rejected vendor cannot add more.
    if (profile.status === 'REJECTED') {
      return res.status(403).json({ error: 'Your vendor application was rejected. Contact support.' });
    }

    // One product at one or several branches (`branchIds`), each the caller's own and open; one copy
    // per branch (lib/listingCopies.ts). Omitted = the main branch, which staff must work on.
    const chosen = await branchesForNewListing(actor, profile.id, req.body ?? {});
    if ('error' in chosen) return res.status(400).json({ error: chosen.error });
    const branches = chosen.branches;

    // Subscription plans cap how many listings a business keeps (lib/subscriptions.ts); every copy counts.
    const { maxListings } = await planLimitsFor(profile.id);
    if (maxListings != null && (await prisma.gasListing.count({ where: { vendorId: profile.id } })) + branches.length > maxListings) {
      return res.status(409).json({ error: `Your plan allows up to ${maxListings} listings. Choose a bigger plan from Billing.`, code: 'LISTING_LIMIT' });
    }

    if (req.body?.kind === 'ACCESSORY') return createAccessory(req, res, profile, branches);

    // Gas is commission business: a business billed by subscription cannot start selling it here.
    if (profile.billingModel === 'SUBSCRIPTION') {
      return res.status(409).json({
        error: 'Your business is set up to sell accessories and services. Contact support to start selling gas.',
        code: 'GAS_NOT_ALLOWED'
      });
    }

    const result = listingSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }
    // Typed sizes plus any weights in the old free-text field, tidied (lib/cylinderSizes.ts).
    const sizes = sizesForWrite(result.data.cylinderSizes, result.data.otherSizes);
    if ('error' in sizes) return res.status(400).json({ error: sizes.error });
    if ((sizes.cylinderSizes ?? []).length === 0 && !result.data.sellsLoose) {
      return res.status(400).json({ error: 'Add at least one cylinder size, or sell loose gas by kg' });
    }
    const swapProblem = swapSetupProblem(result.data.swapEnabled, result.data.swapDiscountPerKg, result.data.pricePerKg, sizes.cylinderSizes ?? []);
    if (swapProblem) return res.status(400).json({ error: swapProblem });

    const { branchId: _branch, ...rest } = result.data;
    const listingData = { ...rest, ...sizes };
    if (listingData.imageKey) {
      const problem = await checkOwnImageKey('listing', profile.id, listingData.imageKey);
      if (problem) return res.status(400).json({ error: problem });
    }

    const copyGroupId = newCopyGroup(branches.length);
    const listings = await prisma.$transaction(
      branches.map((b) => prisma.gasListing.create({ data: { ...listingData, vendorId: profile.id, branchId: b.id, copyGroupId } }))
    );

    // `listing` (the first branch) is what older clients read; `listings` has every copy.
    return res.status(201).json({ listing: withImage(listings[0]), listings: listings.map(withImage) });
  })
);

router.patch(
  '/listings/:id',
  requireAuth,
  vendorAccess({ any: ['stock.update', 'products.edit', 'prices.edit'] }),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const actor = req.vendorActor!;

    const exists = await prisma.gasListing.findFirst({ where: { id, vendorId: actor.vendorId } });
    if (!exists || !inScope(actor, exists.branchId)) {
      return res.status(404).json({ error: 'Listing not found' });
    }
    // Each field needs its own permission: stock, price, or everything else.
    if (missingListingPermission(actor, req.body)) return res.status(403).json(PERMISSION_DENIED);
    // Moving a listing is only to another branch this person works on.
    if (typeof req.body?.branchId === 'string' && !inScope(actor, req.body.branchId)) {
      return res.status(400).json({ error: 'Choose one of your branches' });
    }

    const profile = await profileOf(actor);
    if (!profile) {
      return res.status(404).json({ error: 'Vendor profile not found' });
    }
    if (exists.kind === 'ACCESSORY') return updateAccessory(req, res, profile, exists, actor);

    const result = listingPatchSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    // Moving a listing to another branch needs the same ownership check.
    if (result.data.branchId) {
      const branch = await findOwnBranch(profile.id, result.data.branchId);
      if (!branch || !isSellable(branch)) {
        return res.status(400).json({ error: 'Choose one of your open branches' });
      }
    }

    if (result.data.imageKey) {
      const problem = await checkOwnImageKey('listing', profile.id, result.data.imageKey);
      if (problem) return res.status(400).json({ error: problem });
    }

    const tidied = sizesForWrite(result.data.cylinderSizes, result.data.otherSizes, exists.cylinderSizes);
    if ('error' in tidied) return res.status(400).json({ error: tidied.error });
    const data = { ...result.data, ...tidied };
    const sizes = data.cylinderSizes ?? exists.cylinderSizes;
    const loose = data.sellsLoose ?? exists.sellsLoose;
    if (sizes.length === 0 && !loose) {
      return res.status(400).json({ error: 'Add at least one cylinder size, or sell loose gas by kg' });
    }
    const swapProblem = swapSetupProblem(
      data.swapEnabled ?? exists.swapEnabled,
      data.swapDiscountPerKg ?? exists.swapDiscountPerKg,
      data.pricePerKg ?? exists.pricePerKg,
      sizes
    );
    if (swapProblem) return res.status(400).json({ error: swapProblem });

    const listing = await prisma.gasListing.update({ where: { id }, data });
    // "Apply to all branches": the same change on the other copies, never their branch or stock.
    const copiesUpdated = req.body?.applyToCopies === true ? await applyToCopies(actor, exists, data) : 0;
    if (result.data.imageKey !== undefined && exists.imageKey !== result.data.imageKey) {
      await deleteListingImageIfUnused(exists.imageKey);
    }
    return res.json({ listing: withImage(listing), copiesUpdated });
  })
);

// Deleting a product stays with the owner: staff switch it out of stock instead.
router.delete(
  '/listings/:id',
  requireAuth,
  vendorAccess({ owner: true }),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const vendorId = req.vendorActor!.vendorId;

    const exists = await prisma.gasListing.findFirst({ where: { id, vendorId } });
    if (!exists) {
      return res.status(404).json({ error: 'Listing not found' });
    }

    await prisma.gasListing.delete({ where: { id } });
    // Copies at other branches may share these photos.
    await deleteListingImageIfUnused(exists.imageKey);
    for (const key of exists.imageKeys ?? []) await deleteListingImageIfUnused(key);
    return res.json({ message: 'Listing deleted' });
  })
);

router.get(
  '/orders',
  requireAuth,
  vendorAccess({ any: ['orders.view'] }),
  asyncHandler(async (req, res) => {
    const actor = req.vendorActor!;
    const scope = requestedBranches(actor, req.query.branchId);
    if (!scope) return res.status(404).json({ error: 'Branch not found' });

    const orders = await prisma.order.findMany({
      where: { vendorId: actor.vendorId, ...scope },
      include: {
        consumer: { select: { id: true, name: true, email: true } },
        listing: true,
        rider: { select: { id: true, phone: true, user: { select: { name: true } } } },
        branch: { select: { id: true, name: true } },
        items: { select: { id: true, listingId: true, kind: true, label: true, quantity: true, unitPrice: true, lineTotal: true, swap: true }, orderBy: { createdAt: 'asc' } }
      },
      orderBy: { createdAt: 'desc' }
    });

    // The delivery PIN is the customer's alone: the vendor never sees it. Staff never
    // see the customer's name or email either (the delivery address stays).
    return res.json({ orders: orders.map((o) => hideCustomer(actor, hidePin(o))) });
  })
);

/** The orders this actor may act on: their business, and their branches if they are staff. */
const orderScope = (actor: VendorActor): Prisma.OrderWhereInput =>
  actor.branchIds === null ? { vendorId: actor.vendorId } : { vendorId: actor.vendorId, branchId: { in: actor.branchIds } };
const byOf = (actor: VendorActor) => (actor.isOwner ? ('vendor' as const) : ('vendor staff' as const));

// Accepting puts a paid order into the rider job pool. Vendors no longer pick riders.
router.post(
  '/orders/:id/accept',
  requireAuth,
  vendorAccess({ any: ['orders.respond'] }),
  asyncHandler(async (req, res) => sendDispatchResult(res, await acceptOrder(req.params.id, orderScope(req.vendorActor!))))
);

// Rejecting a paid order cancels it and opens a refund ticket for the admins.
// Allowed until a rider has picked the order up.
router.post(
  '/orders/:id/reject',
  requireAuth,
  vendorAccess({ any: ['orders.respond'] }),
  asyncHandler(async (req, res) => {
    const result = rejectSchema.safeParse(req.body ?? {});
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
    const actor = req.vendorActor!;
    return sendDispatchResult(res, await cancelPaidOrder(req.params.id, orderScope(actor), { by: byOf(actor), reason: result.data.reason }));
  })
);

/**
 * Old app builds move orders with `{ status }`. Delivery statuses now belong to
 * the rider (and DELIVERED needs the customer's PIN), so only CANCELLED is still
 * honoured, as a reject. This also closes the old gap where an owner could move
 * an unpaid order to any status.
 */
router.patch(
  '/orders/:id',
  requireAuth,
  vendorAccess({ any: ['orders.respond'] }),
  asyncHandler(async (req, res) => {
    const result = legacyStatusSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
    const actor = req.vendorActor!;

    if (result.data.status === 'CANCELLED') {
      return sendDispatchResult(res, await cancelPaidOrder(req.params.id, orderScope(actor), { by: byOf(actor) }));
    }
    if (result.data.status === 'CONFIRMED' || result.data.status === 'ACCEPTED') {
      return sendDispatchResult(res, await acceptOrder(req.params.id, orderScope(actor)));
    }
    return res.status(409).json(RIDERS_CHOOSE_JOBS);
  })
);

// Removed: riders now claim accepted orders from the job pool. Old builds get a clear message.
router.patch('/orders/:id/rider', requireAuth, (_req, res) => res.status(410).json(RIDERS_CHOOSE_JOBS));
router.get('/riders', requireAuth, (_req, res) => res.status(410).json(RIDERS_CHOOSE_JOBS));

// What customers said about this business: the average and the latest reviews (hidden ones excluded).
router.get(
  '/reviews',
  requireAuth,
  vendorAccess({ any: ['reviews.view'] }),
  asyncHandler(async (req, res) => {
    const vendorId = req.vendorActor!.vendorId;
    const [summary, reviews] = await Promise.all([
      vendorRatings([vendorId]),
      prisma.review.findMany({
        where: { vendorId, hiddenAt: null },
        select: { id: true, orderId: true, vendorRating: true, comment: true, createdAt: true, consumer: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 100
      })
    ]);
    return res.json({
      rating: summary.get(vendorId) ?? { average: 0, count: 0 },
      // First names only, as the public marketplace shows them.
      reviews: reviews.map(({ consumer, ...r }) => ({ ...r, reviewer: shortName(consumer.name) }))
    });
  })
);

export default router;
