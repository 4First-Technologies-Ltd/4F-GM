import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** A booking of a service offered from several branches records the branch nearest the visit. */

const db = vi.hoisted(() => ({
  serviceListing: { findFirst: vi.fn() },
  user: { findUnique: vi.fn() },
  serviceRequest: { create: vi.fn(), update: vi.fn(), delete: vi.fn() }
}));
const geo = vi.hoisted(() => ({ geocodeAddress: vi.fn() }));
const gateway = vi.hoisted(() => ({ id: 'PAYSTACK', initialize: vi.fn() }));
const settings = vi.hoisted(() => ({ getOrCreateSettings: vi.fn() }));

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/geocode', async (orig) => ({ ...(await orig<any>()), geocodeAddress: geo.geocodeAddress }));
vi.mock('../src/lib/settings', () => settings);
vi.mock('../src/lib/gateways', async (orig) => ({ ...(await orig<any>()), resolveGateway: () => gateway }));

const branch = (id: string, lat: number, lng: number, over: object = {}) => ({
  id, name: id, isMain: false, address: '', city: null, state: null, lat, lng, isActive: true, suspendedAt: null, ...over
});

const service = (branches: ReturnType<typeof branch>[]) => ({
  id: 'svc', title: 'Leak check', calloutFee: 2000, vendorId: 'v1',
  vendor: { businessName: 'Gasco', userId: 'owner' },
  branches: branches.map((b) => ({ branch: b }))
});

beforeEach(() => {
  vi.resetAllMocks();
  settings.getOrCreateSettings.mockResolvedValue({ serviceCalloutCommissionPercent: 7 });
  db.user.findUnique.mockResolvedValue({ email: 'ada@example.com', name: 'Ada', phone: null });
  db.serviceRequest.create.mockImplementation(async ({ data }: any) => ({ id: 'q1', ...data }));
  gateway.initialize.mockResolvedValue({ reference: 'SVC-q1', authorizationUrl: 'https://pay.example.com' });
});

// Loaded once: the services module pulls in the gateways, which is slow on a busy test run.
let bookService: typeof import('../src/lib/services').bookService;
beforeAll(async () => {
  ({ bookService } = await import('../src/lib/services'));
}, 30_000);

const book = async () => {
  return bookService('cust', 'svc', { address: '3 Admiralty Way, Lekki', preferredTime: 'Tomorrow', platform: 'web' });
};

describe('bookService', () => {
  it('picks the open branch nearest the geocoded address', async () => {
    db.serviceListing.findFirst.mockResolvedValue(
      service([branch('ikeja', 6.6018, 3.3515), branch('lekki', 6.4474, 3.4703), branch('ajah', 6.47, 3.57, { isActive: false })])
    );
    geo.geocodeAddress.mockResolvedValue({ lat: 6.44, lng: 3.47 });
    await book();
    expect(geo.geocodeAddress).toHaveBeenCalledWith('3 Admiralty Way, Lekki');
    expect(db.serviceRequest.create.mock.calls[0][0].data.branchId).toBe('lekki');
  });

  it('one branch: no lookup; none: the whole business', async () => {
    db.serviceListing.findFirst.mockResolvedValue(service([branch('ikeja', 6.6, 3.35)]));
    await book();
    expect(geo.geocodeAddress).not.toHaveBeenCalled();
    expect(db.serviceRequest.create.mock.calls[0][0].data.branchId).toBe('ikeja');

    db.serviceListing.findFirst.mockResolvedValue(service([]));
    await book();
    expect(db.serviceRequest.create.mock.calls[1][0].data.branchId).toBeNull();
  });

  it('an address it cannot find goes to the first branch', async () => {
    db.serviceListing.findFirst.mockResolvedValue(service([branch('ikeja', 6.6, 3.35), branch('lekki', 6.45, 3.47)]));
    geo.geocodeAddress.mockResolvedValue(null);
    await book();
    expect(db.serviceRequest.create.mock.calls[0][0].data.branchId).toBe('ikeja');
  });
});
