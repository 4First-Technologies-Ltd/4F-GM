import type { MarketplaceListing } from '@/lib/api';

/**
 * Where a listing is sold from, so two branches of one business never look like the same seller.
 * Same naming rule as the website (gas-monitor-web-v2/lib/marketplace.ts): the seeded main branch
 * goes by the business name alone. Listings from before branches use the business's own address.
 */
export function sellerOf({ vendor, branch }: MarketplaceListing) {
  const branchName = branch && !branch.isMain ? branch.name.trim() : '';
  return {
    name: branchName ? `${vendor.businessName} · ${branchName}` : vendor.businessName,
    address: branch?.address ?? vendor.businessAddress,
    lat: branch?.lat ?? vendor.lat ?? NaN,
    lng: branch?.lng ?? vendor.lng ?? NaN,
  };
}
