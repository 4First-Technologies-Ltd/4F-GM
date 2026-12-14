/**
 * Data framework phase 2 (§4): what a customer chooses to tell us. All optional; mirrors the
 * website's lib/customer-profile.ts. The sign-up answers are held in memory until register().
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
  OTHER_BUSINESS: 'Another kind of business',
};

export type CookingFuel = 'LPG' | 'KEROSENE' | 'FIREWOOD' | 'CHARCOAL' | 'ELECTRICITY' | 'BIOGAS' | 'OTHER' | 'NONE';
export const FUEL_LABEL: Record<CookingFuel, string> = {
  LPG: 'Cooking gas (LPG)', KEROSENE: 'Kerosene', FIREWOOD: 'Firewood', CHARCOAL: 'Charcoal', ELECTRICITY: 'Electricity',
  BIOGAS: 'Biogas', OTHER: 'Something else', NONE: 'None',
};
export type PurchaseFrequency = 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'EVERY_TWO_MONTHS' | 'LESS_OFTEN';
export const FREQUENCY_LABEL: Record<PurchaseFrequency, string> = {
  WEEKLY: 'Every week', FORTNIGHTLY: 'Every two weeks', MONTHLY: 'Every month', EVERY_TWO_MONTHS: 'Every two months', LESS_OFTEN: 'Less often',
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
  updatedAt?: string;
}

let about: { customerCategory?: CustomerCategory; state?: string } = {};
export function setSignupAbout(next: { customerCategory?: CustomerCategory | null; state?: string | null }) {
  about = {
    ...about,
    ...(next.customerCategory !== undefined ? { customerCategory: next.customerCategory ?? undefined } : {}),
    ...(next.state !== undefined ? { state: next.state ?? undefined } : {}),
  };
}
/** Sent with register(); cleared after. */
export function takeSignupAbout() {
  const a = about;
  about = {};
  return { ...(a.customerCategory ? { customerCategory: a.customerCategory } : {}), ...(a.state ? { state: a.state } : {}) };
}
