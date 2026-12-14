/**
 * Data framework phase 2 (§4): what a customer chooses to tell us. All optional.
 * No React here: lib/api.ts reads signupExtras() and server pages import lib/api.ts.
 *  - labels for the category, fuels, purchase frequency
 *  - the sign-up form's optional answers (in memory, like lib/consent-choices.ts)
 *  - where the visitor came from (utm_source / utm_campaign / src on the landing URL),
 *    kept for the browser session and sent once, with sign-up
 */
export type CustomerCategory =
  | 'HOUSEHOLD' | 'INDIVIDUAL' | 'RESTAURANT' | 'HOTEL' | 'STUDENT_HOSTEL' | 'GAS_RETAILER' | 'GAS_DISTRIBUTOR'
  | 'COMMERCIAL_KITCHEN' | 'HEALTHCARE' | 'INDUSTRIAL' | 'EDUCATION' | 'GOVERNMENT' | 'OTHER_BUSINESS';

export const CATEGORY_LABEL: Record<CustomerCategory, string> = {
  HOUSEHOLD: 'A household or family',
  INDIVIDUAL: 'Just me',
  RESTAURANT: 'Restaurant or eatery',
  HOTEL: 'Hotel or guest house',
  STUDENT_HOSTEL: 'Student hostel',
  GAS_RETAILER: 'Gas retailer',
  GAS_DISTRIBUTOR: 'Gas distributor',
  COMMERCIAL_KITCHEN: 'Commercial kitchen or caterer',
  HEALTHCARE: 'Hospital or clinic',
  INDUSTRIAL: 'Factory or industrial user',
  EDUCATION: 'School or college',
  GOVERNMENT: 'Government office',
  OTHER_BUSINESS: 'Another kind of business'
};
export const CATEGORIES = Object.keys(CATEGORY_LABEL) as CustomerCategory[];

export type CookingFuel = 'LPG' | 'KEROSENE' | 'FIREWOOD' | 'CHARCOAL' | 'ELECTRICITY' | 'BIOGAS' | 'OTHER' | 'NONE';
export const FUEL_LABEL: Record<CookingFuel, string> = {
  LPG: 'Cooking gas (LPG)', KEROSENE: 'Kerosene', FIREWOOD: 'Firewood', CHARCOAL: 'Charcoal', ELECTRICITY: 'Electricity',
  BIOGAS: 'Biogas', OTHER: 'Something else', NONE: 'None'
};
export type PurchaseFrequency = 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'EVERY_TWO_MONTHS' | 'LESS_OFTEN';
export const FREQUENCY_LABEL: Record<PurchaseFrequency, string> = {
  WEEKLY: 'Every week', FORTNIGHTLY: 'Every two weeks', MONTHLY: 'Every month', EVERY_TWO_MONTHS: 'Every two months', LESS_OFTEN: 'Less often'
};
export type DeliveryPreference = 'DELIVERY' | 'PICKUP' | 'EITHER';
export const DELIVERY_LABEL: Record<DeliveryPreference, string> = { DELIVERY: 'Delivered to me', PICKUP: 'I pick it up', EITHER: 'Either' };

export interface HouseholdProfile {
  householdSize: number | null;
  cylinderCount: number | null;
  cylinderSizesKg: number[];
  applianceCount: number | null;
  primaryFuel: CookingFuel | null;
  secondaryFuel: CookingFuel | null;
  purchaseFrequency: PurchaseFrequency | null;
  typicalRefillKg: number | null;
  monthlySpendNaira: number | null;
  preferredDelivery: DeliveryPreference | null;
  preferredVendorId?: string | null;
  updatedAt?: string;
}

// ── Sign-up answers (optional) ──────────────────────────────────────────────────
let about: { customerCategory?: CustomerCategory; state?: string } = {};
export const setSignupAbout = (next: { customerCategory?: CustomerCategory | ''; state?: string }) => {
  about = {
    ...about,
    ...(next.customerCategory !== undefined ? { customerCategory: next.customerCategory || undefined } : {}),
    ...(next.state !== undefined ? { state: next.state || undefined } : {})
  };
};

// ── Where the visitor came from ────────────────────────────────────────────────
const ORIGIN_KEY = '4fg_signup_origin';

/** Keeps the first utm_source / utm_campaign (or src) seen this browser session. */
export function captureOrigin(search: string) {
  if (typeof window === 'undefined') return;
  try {
    if (sessionStorage.getItem(ORIGIN_KEY)) return;
    const q = new URLSearchParams(search);
    const source = q.get('utm_source') || q.get('src') || (q.get('ref') ? 'referral' : '');
    const campaign = q.get('utm_campaign') || '';
    const referrer = !source && document.referrer && !document.referrer.startsWith(window.location.origin) ? new URL(document.referrer).hostname : '';
    if (source || campaign || referrer) {
      sessionStorage.setItem(ORIGIN_KEY, JSON.stringify({ signupSource: (source || referrer).slice(0, 80), signupCampaign: campaign.slice(0, 80) }));
    }
  } catch {
    /* storage blocked: nothing to remember */
  }
}

function origin(): { signupSource?: string; signupCampaign?: string } {
  if (typeof window === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(ORIGIN_KEY);
    if (!raw) return {};
    const o = JSON.parse(raw) as { signupSource?: string; signupCampaign?: string };
    return { ...(o.signupSource ? { signupSource: o.signupSource } : {}), ...(o.signupCampaign ? { signupCampaign: o.signupCampaign } : {}) };
  } catch {
    return {};
  }
}

/** Sent with registration (and Google/Apple sign-up, where only the origin applies). */
export function signupExtras() {
  return { ...about, ...origin() };
}
