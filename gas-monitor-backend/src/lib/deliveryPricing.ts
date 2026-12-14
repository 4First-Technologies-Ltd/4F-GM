import { prisma } from './prisma';
import { getOrCreateSettings } from './settings';
import { haversineKm } from './dispatch';
import { geocodeAddress, validLatLng, type LatLng } from './geocode';
import { PricingError, type PricedOrder } from './pricing';

/**
 * Delivery fares for vendor orders (open-bidding delivery pricing, phase 1).
 *
 *   minimum     = max(zone minimum, base + per-km × road km), rounded up
 *   recommended = minimum × (1 + uplift %)
 *   maximum     = minimum × max multiplier
 *
 * Road km = straight-line km from the pickup (branch, else the vendor's business
 * location) to the destination × the road factor. The rule is PlatformSettings,
 * overridden by an active DeliveryZone for the pickup's state, or state + city
 * (the more specific wins). When either end's location is unknown, the fallback
 * fare is charged (old app builds that send only an address text land here when
 * the text cannot be geocoded).
 *
 * The customer's offer must lie between minimum and maximum. Nothing here trusts a
 * client: the quote is recomputed at checkout.
 * 4FG Monitor (platform) orders keep their own fixed fee (business decision 2026-12-06).
 */

export type FareRule = {
  baseFare: number;
  perKmFare: number;
  minFare: number;
  fallbackFare: number;
  roadFactor: number;
  recommendedUpliftPercent: number;
  maxFareMultiplier: number;
  roundTo: number;
  maxDistanceKm: number;
};

export type DeliveryQuote = {
  minFare: number;
  recommendedFare: number;
  maxFare: number;
  /** Estimated road distance, or null when a location is unknown (fallback fare). */
  distanceKm: number | null;
  basis: 'DISTANCE' | 'FALLBACK';
  zone: { id: string; name: string } | null;
  destination: LatLng | null;
  rule: FareRule;
};

type Zone = { id: string; name: string; state: string; city: string | null; baseFare: number | null; perKmFare: number | null; minFare: number | null };

/** "Lagos State", "lagos" → "lagos"; every FCT spelling → "fct". */
export function normPlace(s: string | null | undefined): string {
  const v = (s ?? '').trim().toLowerCase().replace(/\s+state$/, '').replace(/\s+/g, ' ');
  if (v === 'abuja' || v === 'fct' || v === 'federal capital territory' || v === 'fct abuja' || v === 'abuja fct') return 'fct';
  return v;
}

/** The zone for a pickup: an active city zone of its state, else the state zone, else none. */
export function pickZone<Z extends Zone>(zones: Z[], place: { state?: string | null; city?: string | null }): Z | null {
  const state = normPlace(place.state);
  if (!state) return null;
  const city = normPlace(place.city);
  const inState = zones.filter((z) => normPlace(z.state) === state);
  return (city && inState.find((z) => z.city && normPlace(z.city) === city)) || inState.find((z) => !z.city) || null;
}

export function ruleFor(
  s: {
    deliveryBaseFare: number;
    deliveryPerKmFare: number;
    deliveryMinFare: number;
    deliveryFallbackFare: number;
    deliveryRoadFactor: number;
    deliveryRecommendedUpliftPercent: number;
    deliveryMaxFareMultiplier: number;
    deliveryRoundTo: number;
    deliveryMaxDistanceKm: number;
  },
  zone: Zone | null
): FareRule {
  return {
    baseFare: zone?.baseFare ?? s.deliveryBaseFare,
    perKmFare: zone?.perKmFare ?? s.deliveryPerKmFare,
    minFare: zone?.minFare ?? s.deliveryMinFare,
    fallbackFare: s.deliveryFallbackFare,
    roadFactor: s.deliveryRoadFactor,
    recommendedUpliftPercent: s.deliveryRecommendedUpliftPercent,
    maxFareMultiplier: s.deliveryMaxFareMultiplier,
    roundTo: s.deliveryRoundTo,
    maxDistanceKm: s.deliveryMaxDistanceKm
  };
}

const roundUp = (n: number, to: number) => {
  const step = to > 0 ? to : 1;
  return Math.ceil(n / step - 1e-9) * step;
};

/** The fares for a rule and a straight-line distance (null = unknown). Pure. */
export function computeFares(rule: FareRule, straightKm: number | null): Pick<DeliveryQuote, 'minFare' | 'recommendedFare' | 'maxFare' | 'distanceKm' | 'basis'> {
  let minFare: number;
  let distanceKm: number | null = null;
  if (straightKm == null) {
    minFare = roundUp(Math.max(rule.fallbackFare, rule.minFare), rule.roundTo);
  } else {
    distanceKm = Math.round(straightKm * rule.roadFactor * 10) / 10;
    if (rule.maxDistanceKm > 0 && distanceKm > rule.maxDistanceKm) {
      throw new PricingError(`This address is about ${Math.round(distanceKm)} km from the supplier. We deliver up to ${rule.maxDistanceKm} km.`, 409);
    }
    minFare = roundUp(Math.max(rule.minFare, rule.baseFare + rule.perKmFare * distanceKm), rule.roundTo);
  }
  const recommendedFare = roundUp(minFare * (1 + rule.recommendedUpliftPercent / 100), rule.roundTo);
  const maxFare = Math.max(recommendedFare, roundUp(minFare * Math.max(1, rule.maxFareMultiplier), rule.roundTo));
  return { minFare, recommendedFare, maxFare, distanceKm, basis: straightKm == null ? 'FALLBACK' : 'DISTANCE' };
}

/** The delivery fee charged: the customer's offer (checked against the quote), else the minimum. */
export function feeFor(quote: Pick<DeliveryQuote, 'minFare' | 'maxFare'>, offer?: number | null): number {
  if (offer == null) return quote.minFare;
  if (!Number.isInteger(offer)) throw new PricingError('Offer a whole naira amount');
  if (offer < quote.minFare) throw new PricingError(`The minimum delivery fare for this trip is ₦${quote.minFare.toLocaleString('en-NG')}`, 400);
  if (offer > quote.maxFare) throw new PricingError(`The most you can offer for this trip is ₦${quote.maxFare.toLocaleString('en-NG')}`, 400);
  return offer;
}

export type Destination = { lat?: number | null; lng?: number | null; address?: string | null };

/** Where the order goes: coordinates sent by the client, else the address text geocoded. */
export async function resolveDestination(d: Destination): Promise<LatLng | null> {
  const given = validLatLng(d.lat, d.lng);
  if (given) return given;
  return d.address ? geocodeAddress(d.address) : null;
}

/** Pickup location and place for a branch (else its vendor). */
async function pickupOf(branchId: string | null | undefined, vendorId: string) {
  const branch = branchId
    ? await prisma.branch.findUnique({ where: { id: branchId }, select: { lat: true, lng: true, state: true, city: true } })
    : null;
  const vendor = await prisma.vendorProfile.findUnique({ where: { id: vendorId }, select: { lat: true, lng: true, state: true, city: true } });
  const at = validLatLng(branch?.lat, branch?.lng) ?? validLatLng(vendor?.lat, vendor?.lng);
  return { at, state: branch?.state ?? vendor?.state ?? null, city: branch?.city ?? vendor?.city ?? null };
}

/** Quotes delivery from a vendor's branch to a destination. */
export async function quoteDelivery(input: { vendorId: string; branchId?: string | null; destination: Destination }): Promise<DeliveryQuote> {
  const [settings, zones, pickup, destination] = await Promise.all([
    getOrCreateSettings(),
    prisma.deliveryZone.findMany({ where: { isActive: true } }),
    pickupOf(input.branchId, input.vendorId),
    resolveDestination(input.destination)
  ]);
  const zone = pickZone(zones, pickup);
  const rule = ruleFor(settings, zone);
  const straight = pickup.at && destination ? haversineKm(pickup.at, destination) : null;
  return {
    ...computeFares(rule, straight),
    zone: zone ? { id: zone.id, name: zone.name } : null,
    destination,
    rule
  };
}

/** The priced order with this delivery fee in place of the placeholder. */
export function withDeliveryFee(priced: PricedOrder, fee: number): PricedOrder {
  return { ...priced, totalAmount: priced.totalAmount - (priced.deliveryFee ?? 0) + fee, deliveryFee: fee };
}

/** What is frozen on the order (Order.deliveryPricing). */
export function pricingSnapshot(q: DeliveryQuote, fee: number) {
  return {
    fee,
    minFare: q.minFare,
    recommendedFare: q.recommendedFare,
    maxFare: q.maxFare,
    distanceKm: q.distanceKm,
    basis: q.basis,
    zone: q.zone,
    rule: q.rule
  };
}

/** Public shape for clients. */
export function publicQuote(q: DeliveryQuote) {
  return {
    minFare: q.minFare,
    recommendedFare: q.recommendedFare,
    maxFare: q.maxFare,
    distanceKm: q.distanceKm,
    basis: q.basis,
    zone: q.zone?.name ?? null
  };
}
