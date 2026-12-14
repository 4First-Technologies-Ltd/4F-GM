import { beforeEach, describe, expect, it, vi } from 'vitest';

// What "Delete my account" shows before asking for the password (lib/accountDeletion.ts
// deletionPreview). Prisma is mocked; it must read only, never write.
const db = vi.hoisted(() => ({
  order: { count: vi.fn() },
  serviceRequest: { count: vi.fn() },
  earning: { count: vi.fn() },
  vendorProfile: { findUnique: vi.fn() },
  riderProfile: { findUnique: vi.fn(), count: vi.fn() },
  logisticsCompany: { findUnique: vi.fn() },
  vendorStaff: { count: vi.fn() },
  branch: { count: vi.fn() },
  gasListing: { count: vi.fn() },
  serviceListing: { count: vi.fn() },
  user: { update: vi.fn() }
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/storage', () => ({ deleteDocument: vi.fn(), deleteImage: vi.fn() }));
vi.mock('../src/lib/reauth', () => ({ confirmIdentity: vi.fn() }));
vi.mock('../src/lib/socialAuth', () => ({ revokeAppleGrant: vi.fn() }));

const user = { id: 'u1' } as any;

beforeEach(() => {
  vi.clearAllMocks();
  for (const t of [db.order, db.serviceRequest, db.earning, db.vendorStaff, db.branch, db.gasListing, db.serviceListing]) t.count.mockResolvedValue(0);
  db.riderProfile.count.mockResolvedValue(0);
  db.vendorProfile.findUnique.mockResolvedValue(null);
  db.riderProfile.findUnique.mockResolvedValue(null);
  db.logisticsCompany.findUnique.mockResolvedValue(null);
});

describe('deletionPreview', () => {
  it('a customer with nothing open can delete', async () => {
    const { deletionPreview } = await import('../src/lib/accountDeletion');
    expect(await deletionPreview(user)).toEqual({ canDelete: true, blocker: null, business: null, rider: false, company: null, staffPlaces: 0 });
    expect(db.user.update).not.toHaveBeenCalled();
  }, 30000);

  it('a business sees what it would lose, and that unpaid earnings stop it', async () => {
    const { deletionPreview } = await import('../src/lib/accountDeletion');
    db.vendorProfile.findUnique.mockResolvedValue({ id: 'v1', businessName: 'Gasco Ltd' });
    db.earning.count.mockResolvedValue(2);
    db.branch.count.mockResolvedValue(3);
    db.gasListing.count.mockResolvedValue(7);
    db.serviceListing.count.mockResolvedValue(1);
    db.vendorStaff.count.mockImplementation(async ({ where }: any) => (where.vendorId ? 4 : 0));
    const p = await deletionPreview(user);
    expect(p.canDelete).toBe(false);
    expect(p.blocker).toMatchObject({ code: 'CONTACT_SUPPORT' });
    expect(p.blocker!.message).toMatch(/earnings/);
    expect(p.business).toEqual({ name: 'Gasco Ltd', branches: 3, listings: 7, services: 1, staff: 4 });
  });

  it('a fleet owner sees how many riders depend on the company', async () => {
    const { deletionPreview } = await import('../src/lib/accountDeletion');
    db.logisticsCompany.findUnique.mockResolvedValue({ id: 'c1', companyName: 'Swift Riders' });
    db.riderProfile.count.mockResolvedValue(5);
    expect((await deletionPreview(user)).company).toEqual({ name: 'Swift Riders', riders: 5 });
  });
});
