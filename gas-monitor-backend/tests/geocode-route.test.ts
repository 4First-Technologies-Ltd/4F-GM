import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

// The map pickers' address search: a thin, public wrapper over lib/geocode.ts.
const geo = vi.hoisted(() => ({ geocodeAddress: vi.fn(), geocodingConfigured: vi.fn() }));
vi.mock('../src/lib/geocode', () => geo);
vi.mock('../src/lib/security', async (orig) => ({
  ...(await orig<any>()),
  geocodeLimiter: (_req: any, _res: any, next: any) => next()
}));

let server: Server;
let base: string;

beforeAll(async () => {
  const { default: router } = await import('../src/routes/geocode');
  const app = express();
  app.use(express.json());
  app.use('/geocode', router);
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/geocode`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const search = (body: unknown) =>
  fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.resetAllMocks();
  geo.geocodingConfigured.mockReturnValue(true);
});

describe('POST /api/geocode', () => {
  it('returns the point for the address, adding city and state it does not already name', async () => {
    geo.geocodeAddress.mockResolvedValue({ lat: 6.6, lng: 3.35 });
    const body = await (await search({ q: '12 Allen Avenue, Ikeja', city: 'Ikeja', state: 'Lagos' })).json();
    expect(body).toEqual({ available: true, point: { lat: 6.6, lng: 3.35 } });
    expect(geo.geocodeAddress).toHaveBeenCalledWith('12 Allen Avenue, Ikeja, Lagos');
  });

  it('answers null when nothing in Nigeria matches', async () => {
    geo.geocodeAddress.mockResolvedValue(null);
    expect(await (await search({ q: 'Nowhere street 99' })).json()).toEqual({ available: true, point: null });
  });

  it('says so, without looking anything up, when the server has no geocoding key', async () => {
    geo.geocodingConfigured.mockReturnValue(false);
    expect(await (await search({ q: '12 Allen Avenue' })).json()).toEqual({ available: false, point: null });
    expect((await (await fetch(`${base}/config`)).json()).available).toBe(false);
    expect(geo.geocodeAddress).not.toHaveBeenCalled();
  });

  it('refuses text too short or too long to be an address', async () => {
    expect((await search({ q: 'abc' })).status).toBe(400);
    expect((await search({ q: 'x'.repeat(300) })).status).toBe(400);
    expect(geo.geocodeAddress).not.toHaveBeenCalled();
  });
});
