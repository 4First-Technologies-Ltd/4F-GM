import { z } from 'zod';
import { cylinderSizesSchema } from './cylinderSizes';

export const listingSchema = z.object({
  // Optional: omitted means the vendor's main branch. Ownership is checked in the route.
  branchId: z.string().uuid().optional(),
  gasType: z.enum(['COOKING', 'MEDICAL', 'INDUSTRIAL', 'BULK', 'OTHER']),
  customName: z.string().optional(),
  pricePerKg: z.number().positive('Price per kg must be positive'),
  // May be empty for a listing that only sells loose gas (sellsLoose); the routes enforce "sizes or loose".
  // Any weight from 0.5 to 1,000 kg, tidied to "12.5 kg" and sorted (lib/cylinderSizes.ts).
  cylinderSizes: cylinderSizesSchema.default([]),
  // Can fill any quantity: customers may order by kg or by amount, not only by cylinder size.
  sellsLoose: z.boolean().optional().default(false),
  // Cylinder swap: the customer hands back an empty of the same size (the vendor's own, no deposit) and gets a full one.
  swapEnabled: z.boolean().optional().default(false),
  // Naira per kg taken off the price per kg for a swap (0 = same price). Must stay below the price per kg.
  swapDiscountPerKg: z.number().min(0, 'The swap discount cannot be negative').max(1_000_000).optional().default(0),
  // Older app builds' free text: weights join cylinderSizes on save, anything else stays a note.
  otherSizes: z.string().max(300).nullable().optional(),
  inStock: z.boolean().optional().default(true),
  // R2 key from POST /api/vendor/images/upload-url (kind "listing"); null clears the photo.
  imageKey: z.string().min(1).nullable().optional()
});

/**
 * Partial update. Zod 4 applies `.default()` inside `.partial()`, which would reset `inStock` to true
 * whenever a vendor edits anything else, so the patch schema redeclares it without the default.
 */
export const listingPatchSchema = listingSchema.partial().extend({ inStock: z.boolean().optional(), sellsLoose: z.boolean().optional(), swapEnabled: z.boolean().optional(), swapDiscountPerKg: z.number().min(0, 'The swap discount cannot be negative').max(1_000_000).optional(), cylinderSizes: cylinderSizesSchema.optional() });
