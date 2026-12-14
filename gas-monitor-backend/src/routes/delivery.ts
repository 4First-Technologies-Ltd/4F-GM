import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { asyncHandler } from '../lib/asyncHandler';
import { liveVendorWhere } from '../lib/billing';
import { deliveryQuoteLimiter } from '../lib/security';
import { PricingError } from '../lib/pricing';
import { publicQuote, quoteDelivery } from '../lib/deliveryPricing';
import { getOrCreateSettings } from '../lib/settings';

/**
 * Public delivery fare quote (lib/deliveryPricing.ts): what delivery from this listing's
 * branch to an address costs at least, what we recommend and the most that may be offered.
 * Used by checkout (guest and signed in) before the order exists. The position is used
 * for this response only and never stored. Checkout recomputes it; this is a preview.
 */
const router = Router();

const quoteSchema = z
  .object({
    listingId: z.string().uuid(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    address: z.string().trim().max(300).optional()
  })
  .refine((v) => (v.lat == null) === (v.lng == null), { message: 'Send both lat and lng, or neither' });

router.post(
  '/quote',
  deliveryQuoteLimiter,
  asyncHandler(async (req, res) => {
    const parsed = quoteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const listing = await prisma.gasListing.findFirst({
      where: { id: parsed.data.listingId, vendor: liveVendorWhere() },
      select: { vendorId: true, branchId: true }
    });
    if (!listing) return res.status(404).json({ error: 'This listing is no longer available' });
    try {
      const quote = await quoteDelivery({
        vendorId: listing.vendorId,
        branchId: listing.branchId,
        destination: { lat: parsed.data.lat, lng: parsed.data.lng, address: parsed.data.address }
      });
      // bidding: checkout offers "Offer your fare" / "Let riders name their price" (lib/deliveryNegotiation.ts).
      const bidding = (await getOrCreateSettings()).deliveryBiddingEnabled;
      return res.json({ quote: { ...publicQuote(quote), bidding } });
    } catch (err) {
      if (err instanceof PricingError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  })
);

export default router;
