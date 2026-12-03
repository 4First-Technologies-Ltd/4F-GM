import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({ prisma: {} }));
const { orderByProximity, parseViewer } = await import('../src/lib/proximity');

// Ikeja, Lekki (Lagos), Abuja, and one with no coordinates.
const listing = (id: string, branch: { lat: number | null; lng: number | null; state?: string } | null, vendorState = 'Lagos') => ({
  id,
  branch,
  vendor: { lat: null, lng: null, state: vendorState }
});
const ikeja = listing('ikeja', { lat: 6.6018, lng: 3.3515, state: 'Lagos' });
const lekki = listing('lekki', { lat: 6.4698, lng: 3.5852, state: 'Lagos' });
const abuja = listing('abuja', { lat: 9.0765, lng: 7.3986, state: 'FCT' }, 'Abuja');
const unknown = listing('unknown', null, 'Oyo');

describe('parseViewer', () => {
  it('reads coordinates and state', () => {
    expect(parseViewer({ lat: '6.5', lng: '3.4', state: ' Lagos ' })).toEqual({ lat: 6.5, lng: 3.4, state: 'Lagos' });
  });
  it('drops bad, partial and 0,0 coordinates', () => {
    expect(parseViewer({ lat: 'abc', lng: '3' })).toEqual({});
    expect(parseViewer({ lat: '6.5' })).toEqual({});
    expect(parseViewer({ lat: '95', lng: '3' })).toEqual({});
    expect(parseViewer({ lat: '0', lng: '0' })).toEqual({});
  });
});

describe('orderByProximity', () => {
  it('sorts nearest first with distances, unknown locations last', () => {
    // Standing in Victoria Island: Lekki is closer than Ikeja.
    const out = orderByProximity([unknown, abuja, ikeja, lekki], { lat: 6.4281, lng: 3.4219 });
    expect(out.map((l) => l.id)).toEqual(['lekki', 'ikeja', 'abuja', 'unknown']);
    expect(out[0].distanceKm).toBeGreaterThan(10);
    expect(out[0].distanceKm).toBeLessThan(25);
    expect(out[2].distanceKm).toBeGreaterThan(450);
    expect(out[3].distanceKm).toBeNull();
  });

  it('falls back to the vendor location when the branch has none', () => {
    const v = { id: 'v', branch: { lat: null, lng: null }, vendor: { lat: 9.07, lng: 7.4, state: 'Abuja' } };
    const out = orderByProximity([v, ikeja], { lat: 9.05, lng: 7.45 });
    expect(out[0].id).toBe('v');
  });

  it('puts the chosen state first when there is no location, matching FCT and Abuja', () => {
    expect(orderByProximity([ikeja, abuja, unknown, lekki], { state: 'Abuja' }).map((l) => l.id)).toEqual([
      'abuja', 'ikeja', 'unknown', 'lekki'
    ]);
    expect(orderByProximity([ikeja, unknown], { state: 'Oyo State' })[0].id).toBe('unknown');
  });

  it('leaves the order alone with nothing to go on', () => {
    const out = orderByProximity([ikeja, lekki], {});
    expect(out.map((l) => l.id)).toEqual(['ikeja', 'lekki']);
    expect(out.every((l) => l.distanceKm === null)).toBe(true);
  });
});
