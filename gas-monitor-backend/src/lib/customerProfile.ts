/**
 * Data framework phase 2 (§4): who a customer is and where, as they tell us. Everything is
 * optional and REPORTED; nothing here is ever inferred (no income guesses, §20).
 *  - category, state, LGA, city, area on the account (sign-up and profile)
 *  - how the account came to us (channel, source, campaign), set once at creation
 *  - the optional household profile (household_profiles)
 */
import type { Request } from 'express';
import { z } from 'zod';
import { clientOf } from './userActivity';

export const CUSTOMER_CATEGORIES = [
  'HOUSEHOLD', 'INDIVIDUAL', 'RESTAURANT', 'HOTEL', 'STUDENT_HOSTEL', 'GAS_RETAILER', 'GAS_DISTRIBUTOR',
  'COMMERCIAL_KITCHEN', 'HEALTHCARE', 'INDUSTRIAL', 'EDUCATION', 'GOVERNMENT', 'OTHER_BUSINESS'
] as const;

const place = z.string().trim().max(60).transform((v) => v || null).nullable().optional();

/** Category and location, as editable on the profile (null clears). */
export const customerFieldsSchema = z.object({
  customerCategory: z.enum(CUSTOMER_CATEGORIES).nullable().optional(),
  state: place,
  lga: place,
  city: place,
  area: place
});

/** Extra, optional sign-up fields. Older clients send none of them. */
export const signupFieldsSchema = z.object({
  customerCategory: z.enum(CUSTOMER_CATEGORIES).optional(),
  state: z.string().trim().max(60).optional(),
  /** utm_source, "referral", "flyer"… from the sign-up link or a "how did you hear" answer. */
  signupSource: z.string().trim().max(80).optional(),
  signupCampaign: z.string().trim().max(80).optional()
});

/** How an account came to us, from the request. Written once, when the account is created. */
export function signupAttribution(
  req: Request,
  extra: { signupSource?: string; signupCampaign?: string } = {},
  channel?: string
): { signupChannel: string | null; signupSource: string | null; signupCampaign: string | null } {
  return {
    signupChannel: channel ?? clientOf(req) ?? null,
    signupSource: extra.signupSource?.trim().slice(0, 80) || null,
    signupCampaign: extra.signupCampaign?.trim().slice(0, 80) || null
  };
}

const smallInt = (max: number) => z.number().int().min(0).max(max).nullable().optional();
const FUELS = ['LPG', 'KEROSENE', 'FIREWOOD', 'CHARCOAL', 'ELECTRICITY', 'BIOGAS', 'OTHER', 'NONE'] as const;

/** PUT /api/auth/me/household. Every field optional; null clears it. */
export const householdSchema = z.object({
  householdSize: smallInt(100),
  cylinderCount: smallInt(50),
  cylinderSizesKg: z.array(z.number().min(0.5).max(1000)).max(20).optional(),
  applianceCount: smallInt(100),
  primaryFuel: z.enum(FUELS).nullable().optional(),
  secondaryFuel: z.enum(FUELS).nullable().optional(),
  purchaseFrequency: z.enum(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'EVERY_TWO_MONTHS', 'LESS_OFTEN']).nullable().optional(),
  typicalRefillKg: z.number().min(0.5).max(1000).nullable().optional(),
  monthlySpendNaira: z.number().int().min(0).max(100_000_000).nullable().optional(),
  preferredDelivery: z.enum(['DELIVERY', 'PICKUP', 'EITHER']).nullable().optional(),
  preferredVendorId: z.string().uuid().nullable().optional()
});

export const HOUSEHOLD_SELECT = {
  householdSize: true, cylinderCount: true, cylinderSizesKg: true, applianceCount: true, primaryFuel: true,
  secondaryFuel: true, purchaseFrequency: true, typicalRefillKg: true, monthlySpendNaira: true,
  preferredDelivery: true, preferredVendorId: true, updatedAt: true
} as const;
