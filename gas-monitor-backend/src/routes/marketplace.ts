import { Router } from 'express';
import { withTidySizes } from '../lib/cylinderSizes';
import { Prisma, type ListingKind } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { asyncHandler } from '../lib/asyncHandler';
import { getMonitorTerms } from '../lib/pricing';
import { publicImageUrl } from '../lib/storage';
import { orderByProximity, parseViewer } from '../lib/proximity';
import { branchAvailability, weekSummary } from '../lib/openingHours';
import { demoStoreFilter, isReviewer } from '../lib/reviewAccess';
import { verifyAccessToken } from '../lib/jwt';
import { shortName, vendorRatings, type RatingSummary } from '../lib/reviews';
import { liveVendorWhere } from '../lib/billing';
import { featuredVendorSelect, isFeatured, stripFeaturedInputs } from '../lib/featured';
import { listProductReviews, productRatings } from '../lib/productReviews';
import { listPlans } from '../lib/subscriptions';
import { getOrCreateSettings } from '../lib/settings';

/** Adds the supplier's average rating (visible reviews) to a public listing, and an accessory's own product rating. */
function withRating<T extends { id: string; kind?: string; vendor: { id: string } }>(
  listing: T,
  ratings: Map<string, RatingSummary>,
  products?: Map<string, RatingSummary>
) {
  return {
    ...listing,
    ...(listing.kind === 'ACCESSORY' && products ? { productRating: products.get(listing.id) ?? { average: 0, count: 0 } } : {}),
    vendor: { ...listing.vendor, rating: ratings.get(listing.vendor.id) ?? { average: 0, count: 0 } }
  };
}

/**
 * Public, unauthenticated marketplace feed. Only listings from vendors who
 * signed up, were approved by an admin and are not suspended are exposed —
 * the moment a vendor is rejected or suspended their listings drop out.
 */
const router = Router();

/**
 * What the public may see: a live vendor (approved, not suspended, and on commission or
 * with a subscription in force: lib/billing.ts) and an open branch. Built per request
 * because subscription access is a point in time.
 */
export function publicWhereNow(now: Date = new Date()): Prisma.GasListingWhereInput {
  return {
    vendor: liveVendorWhere(now),
    // Listings on a closed or suspended branch drop out; pre-branch rows (null) stay visible.
    OR: [{ branchId: null }, { branch: { isActive: true, suspendedAt: null } }]
  };
}

/**
 * The public filter for one viewer: the app-store demo store (lib/reviewAccess.ts) is left out
 * unless the viewer is a reviewer account. Read on every request, so REVIEWER_EMAILS changes
 * take effect without a restart.
 */
export function publicWhereFor(viewerIsReviewer: boolean): Prisma.GasListingWhereInput {
  const base = publicWhereNow();
  const demo = demoStoreFilter(viewerIsReviewer);
  if (Object.keys(demo).length === 0) return base;
  return { ...base, vendor: { ...liveVendorWhere(), AND: [demo] } };
}

/** The public feed needs no sign-in; a valid token only tells us whether the viewer is a reviewer. */
export async function viewerIsReviewer(authorization: string | undefined): Promise<boolean> {
  if (!authorization?.startsWith('Bearer ')) return false;
  try {
    return await isReviewer(verifyAccessToken(authorization.slice(7)).sub);
  } catch {
    return false;
  }
}

// Explicit select: never leak plan, commission or account details publicly.
/**
 * Stored keys become URLs; the raw key is not part of the public shape. Each listing
 * carries `availability` (open now, decided on server time) and its branch's week of
 * `hours` (null = open all day). See lib/openingHours.ts.
 */
export function toPublic<
  T extends {
    imageKey: string | null;
    imageKeys?: string[];
    vendor: { logoUrl: string | null; rcNumber?: string | null; billingModel?: string | null; subscription?: { accessUntil: Date; plan: { featured: boolean } } | null };
    featuredUntil?: Date | null;
    branch: ({ openingHours: unknown; acceptingOrders: boolean } & Record<string, unknown>) | null;
  }
>({ imageKey, imageKeys, featuredUntil, ...listing }: T, now = new Date()) {
  const { openingHours, acceptingOrders, ...branch } = listing.branch ?? ({} as { openingHours?: unknown; acceptingOrders?: boolean });
  return {
    // Sizes in one spelling, smallest first, old free-text weights included (lib/cylinderSizes.ts).
    ...withTidySizes(listing as typeof listing & { cylinderSizes?: string[]; otherSizes?: string | null; kind?: string | null }),
    branch: listing.branch ? { ...branch, hours: weekSummary(openingHours) } : null,
    availability: branchAvailability(listing.branch ? { openingHours, acceptingOrders } : null, now),
    imageUrl: publicImageUrl(imageKey),
    // An accessory's extra photos, after the main one.
    imageUrls: (imageKeys ?? []).map((k) => publicImageUrl(k)).filter((u): u is string => !!u),
    // "Verified business" = a CAC RC number is on file. The number itself is never public.
    // Featured by an admin or by a featured subscription plan (lib/featured.ts); only the flag is sent.
    featured: isFeatured({ featuredUntil, vendor: listing.vendor }, now),
    vendor: (({ rcNumber, ...v }) => ({ ...stripFeaturedInputs(v), logoUrl: publicImageUrl(v.logoUrl), verified: !!rcNumber }))(listing.vendor)
  };
}

export const publicSelect = {
  id: true,
  kind: true,
  featuredUntil: true,
  gasType: true,
  title: true,
  accessoryCategory: true,
  brand: true,
  price: true,
  stockQty: true,
  description: true,
  imageKeys: true,
  specs: true,
  customName: true,
  pricePerKg: true,
  cylinderSizes: true,
  otherSizes: true,
  sellsLoose: true,
  swapEnabled: true,
  swapDiscountPerKg: true,
  inStock: true,
  imageKey: true,
  createdAt: true,
  updatedAt: true,
  branch: {
    select: {
      id: true,
      name: true,
      isMain: true,
      address: true,
      state: true,
      city: true,
      lat: true,
      lng: true,
      phone: true,
      openingHours: true,
      acceptingOrders: true
    }
  },
  vendor: {
    select: {
      id: true,
      businessName: true,
      businessAddress: true,
      state: true,
      city: true,
      bio: true,
      logoUrl: true,
      lat: true,
      lng: true,
      phone: true,
      // Only turned into vendor.verified by toPublic; never sent.
      rcNumber: true,
      // Only turned into `featured` by toPublic; never sent.
      ...featuredVendorSelect
    }
  }
} satisfies Prisma.GasListingSelect;

/** Public: banners running now for a placement (`?placement=MARKETPLACE|SERVICES`), in order. */
router.get(
  '/banners',
  asyncHandler(async (req, res) => {
    const placement = req.query.placement === 'SERVICES' ? 'SERVICES' : 'MARKETPLACE';
    const now = new Date();
    const rows = await prisma.marketplaceBanner.findMany({
      where: {
        placement,
        isActive: true,
        AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }]
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      take: 6,
      select: { id: true, title: true, body: true, imageKey: true, linkUrl: true, linkLabel: true }
    });
    res.set('Cache-Control', 'public, max-age=120');
    return res.json({ banners: rows.map(({ imageKey, ...b }) => ({ ...b, imageUrl: publicImageUrl(imageKey) })) });
  })
);

/**
 * Public: the subscription plans accessory and service businesses can pick, for the
 * pricing page. Only plans on sale; nothing about who is on them.
 */
router.get(
  '/subscription-plans',
  asyncHandler(async (_req, res) => {
    const [plans, settings] = await Promise.all([listPlans(), getOrCreateSettings()]);
    res.set('Cache-Control', 'public, max-age=300');
    return res.json({ plans, trialDays: settings.subscriptionTrialDays, calloutCommissionPercent: settings.serviceCalloutCommissionPercent });
  })
);

/**
 * Which kinds of listing a client wants: `?kinds=GAS,ACCESSORY`. Missing means gas only, which
 * is all that app builds from before accessories can price, so they never meet one.
 */
export function kindsOf(raw: unknown): ListingKind[] {
  const wanted = typeof raw === 'string' ? raw.split(',').map((k) => k.trim().toUpperCase()) : [];
  const kinds = (['GAS', 'ACCESSORY'] as const).filter((k) => wanted.includes(k));
  return kinds.length ? [...kinds] : ['GAS'];
}

/**
 * `?lat=&lng=` sorts nearest first (adding `distanceKm`); `?state=` puts that
 * state first when the person has location off. See lib/proximity.ts.
 */
router.get(
  '/listings',
  asyncHandler(async (req, res) => {
    const listings = await prisma.gasListing.findMany({
      where: { ...publicWhereFor(await viewerIsReviewer(req.headers.authorization)), kind: { in: kindsOf(req.query.kinds) } },
      select: publicSelect,
      orderBy: { createdAt: 'desc' }
    });
    const viewer = parseViewer(req.query as Record<string, unknown>);
    const [ratings, products] = await Promise.all([
      vendorRatings(listings.map((l) => l.vendor.id)),
      productRatings(listings.filter((l) => l.kind === 'ACCESSORY').map((l) => l.id))
    ]);
    return res.json({ listings: orderByProximity(listings, viewer).map((l) => withRating(toPublic(l), ratings, products)) });
  })
);

router.get(
  '/listings/:id',
  asyncHandler(async (req, res) => {
    const listing = await prisma.gasListing.findFirst({
      where: { ...publicWhereFor(await viewerIsReviewer(req.headers.authorization)), id: req.params.id },
      select: publicSelect
    });
    if (!listing) {
      return res.status(404).json({ error: 'Listing not found' });
    }
    const [ratings, products] = await Promise.all([vendorRatings([listing.vendor.id]), productRatings(listing.kind === 'ACCESSORY' ? [listing.id] : [])]);
    return res.json({ listing: withRating(toPublic(listing), ratings, products) });
  })
);

// What customers said about a product (accessories): newest first, first names only.
router.get(
  '/listings/:id/reviews',
  asyncHandler(async (req, res) => {
    const listing = await prisma.gasListing.findFirst({
      where: { ...publicWhereFor(await viewerIsReviewer(req.headers.authorization)), id: req.params.id },
      select: { id: true }
    });
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    const [ratings, reviews] = await Promise.all([productRatings([listing.id]), listProductReviews(listing.id)]);
    return res.json({ rating: ratings.get(listing.id) ?? { average: 0, count: 0 }, reviews });
  })
);

// What customers said about a supplier: newest first, first names only, hidden reviews left out.
router.get(
  '/vendors/:vendorId/reviews',
  asyncHandler(async (req, res) => {
    const vendor = await prisma.vendorProfile.findFirst({
      where: { id: req.params.vendorId, status: 'APPROVED', user: { isSuspended: false } },
      select: { id: true }
    });
    if (!vendor) return res.status(404).json({ error: 'Supplier not found' });
    const [ratings, reviews] = await Promise.all([
      vendorRatings([vendor.id]),
      prisma.review.findMany({
        where: { vendorId: vendor.id, hiddenAt: null },
        select: { id: true, vendorRating: true, comment: true, createdAt: true, consumer: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20
      })
    ]);
    return res.json({
      rating: ratings.get(vendor.id) ?? { average: 0, count: 0 },
      reviews: reviews.map(({ consumer, ...r }) => ({ ...r, reviewer: shortName(consumer.name) }))
    });
  })
);

// 4FG Monitor terms set in the admin dashboard, for display on the storefront.
// Orders are priced from the same values server-side.
router.get(
  '/monitor',
  asyncHandler(async (_req, res) => {
    return res.json({ monitor: await getMonitorTerms() });
  })
);

export default router;
