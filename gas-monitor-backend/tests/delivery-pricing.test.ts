import { describe, expect, it } from 'vitest';
import { computeFares, feeFor, normPlace, pickZone, ruleFor, withDeliveryFee, type FareRule } from '../src/lib/deliveryPricing';
import { PricingError } from '../src/lib/pricing';
import { validLatLng } from '../src/lib/geocode';

const settings = {
  deliveryBaseFare: 1000,
  deliveryPerKmFare: 150,
  deliveryMinFare: 2000,
  deliveryFallbackFare: 2000,
  deliveryRoadFactor: 1.3,
  deliveryRecommendedUpliftPercent: 25,
  deliveryMaxFareMultiplier: 3,
  deliveryRoundTo: 50,
  deliveryMaxDistanceKm: 60
};
const rule: FareRule = ruleFor(settings, null);

const zone = (over: Partial<{ id: string; name: string; state: string; city: string | null; baseFare: number | null; perKmFare: number | null; minFare: number | null }>) => ({
  id: 'z',
  name: 'Z',
  state: 'Lagos',
  city: null,
  baseFare: null,
  perKmFare: null,
  minFare: null,
  ...over
});

describe('delivery fares', () => {
  it('short trips pay the minimum', () => {
    const f = computeFares(rule, 2); // 2.6 km by road → 1000 + 390 < 2000
    expect(f.distanceKm).toBe(2.6);
    expect(f.minFare).toBe(2000);
    expect(f.recommendedFare).toBe(2500);
    expect(f.maxFare).toBe(6000);
    expect(f.basis).toBe('DISTANCE');
  });

  it('longer trips pay base + per km, rounded up to ₦50', () => {
    const f = computeFares(rule, 10); // 13 km → 1000 + 1950 = 2950
    expect(f.minFare).toBe(2950);
    expect(f.recommendedFare).toBe(3700); // 3687.5 → 3700
    expect(f.maxFare).toBe(8850);
  });

  it('unknown location charges the fallback fare', () => {
    const f = computeFares({ ...rule, fallbackFare: 2500 }, null);
    expect(f).toMatchObject({ minFare: 2500, distanceKm: null, basis: 'FALLBACK' });
  });

  it('refuses trips beyond the limit (0 = no limit)', () => {
    expect(() => computeFares(rule, 50)).toThrow(PricingError);
    expect(computeFares({ ...rule, maxDistanceKm: 0 }, 50).distanceKm).toBe(65);
  });

  it('the maximum is never below the recommended fare', () => {
    const f = computeFares({ ...rule, maxFareMultiplier: 1 }, 2);
    expect(f.maxFare).toBe(f.recommendedFare);
  });
});

describe('the customer offer', () => {
  const q = { minFare: 2000, maxFare: 6000 };
  it('defaults to the minimum', () => expect(feeFor(q)).toBe(2000));
  it('accepts an offer in range', () => expect(feeFor(q, 3500)).toBe(3500));
  it('refuses below the minimum, above the maximum, or fractions', () => {
    expect(() => feeFor(q, 1999)).toThrow(/minimum/);
    expect(() => feeFor(q, 6001)).toThrow(/most/);
    expect(() => feeFor(q, 2500.5)).toThrow(/whole/);
  });

  it('replaces the placeholder fee inside the total', () => {
    const p = withDeliveryFee({ supplierName: 'A', unitPrice: 10000, totalAmount: 12000, deliveryFee: 2000 }, 3500);
    expect(p).toMatchObject({ totalAmount: 13500, deliveryFee: 3500 });
  });
});

describe('zones', () => {
  const zones = [zone({ id: 'lagos' }), zone({ id: 'ikeja', city: 'Ikeja', minFare: 2500 }), zone({ id: 'fct', state: 'Federal Capital Territory' })];

  it('picks the city zone, else the state zone', () => {
    expect(pickZone(zones, { state: 'Lagos State', city: 'ikeja' })?.id).toBe('ikeja');
    expect(pickZone(zones, { state: 'lagos', city: 'Lekki' })?.id).toBe('lagos');
    expect(pickZone(zones, { state: 'Abuja' })?.id).toBe('fct');
    expect(pickZone(zones, { state: 'Imo' })).toBeNull();
    expect(pickZone(zones, {})).toBeNull();
  });

  it('a zone overrides only what it sets', () => {
    const r = ruleFor(settings, zones[1]);
    expect(r).toMatchObject({ minFare: 2500, baseFare: 1000, perKmFare: 150 });
  });

  it('normalises place names', () => {
    expect(normPlace(' Lagos  State ')).toBe('lagos');
    expect(normPlace('FCT')).toBe('fct');
  });
});

describe('coordinates', () => {
  it('only accepts points in Nigeria', () => {
    expect(validLatLng(6.5, 3.4)).toEqual({ lat: 6.5, lng: 3.4 });
    expect(validLatLng(51.5, -0.1)).toBeNull();
    expect(validLatLng(undefined, 3)).toBeNull();
    expect(validLatLng(NaN, 3)).toBeNull();
  });
});
