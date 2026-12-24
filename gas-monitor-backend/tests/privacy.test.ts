import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const model = () => ({ findUnique: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn(), count: vi.fn() });
  return {
    user: model(),
    address: model(),
    legalAcceptance: model(),
    order: model(),
    cylinderProfile: model(),
    savedListing: model(),
    notification: model(),
    ticket: model(),
    vendorProfile: model(),
    riderProfile: model(),
    logisticsCompany: model(),
    vendorStaff: model(),
    device: model(),
    appEvent: model(),
    campaignRecipient: model(),
    pushToken: model(),
    refreshToken: model(),
    orderMessage: model(),
    userActivityLog: model(),
    signInError: model(),
    helpSearch: model(),
    helpQuestion: model()
  };
});
vi.mock('../src/lib/prisma', () => ({ prisma: db }));

const { signupConsent, marketingChange } = await import('../src/lib/consent');
const { retentionWindows, runRetentionSweep, unusedObjects, UPLOAD_GRACE_MS, cutoff } = await import('../src/lib/retention');
const { exportUserData } = await import('../src/lib/dataExport');
const { audienceWhere } = await import('../src/lib/marketing');

const NOW = new Date('2026-12-01T12:00:00Z');

describe('consent at sign-up', () => {
  it('records the age declaration and only an explicit marketing yes', () => {
    expect(signupConsent({ confirmedAdult: true, marketingOptIn: true }, 'register', NOW)).toEqual({
      ageConfirmedAt: NOW,
      marketingOptIn: true,
      marketingConsentAt: NOW,
      marketingConsentSource: 'register'
    });
    const none = signupConsent({}, 'register', NOW);
    expect(none).not.toHaveProperty('ageConfirmedAt');
    expect(none.marketingOptIn).toBe(false);
    expect(none.marketingConsentAt).toBeNull();
  });

  it('saying no in settings clears when and where', () => {
    expect(marketingChange(false, 'settings', NOW)).toEqual({ marketingOptIn: false, marketingConsentAt: null, marketingConsentSource: null });
    expect(marketingChange(true, 'settings', NOW)).toMatchObject({ marketingOptIn: true, marketingConsentAt: NOW });
  });

  it('campaign audiences only include people who agreed to marketing', () => {
    const where = audienceWhere({ roles: [] } as never) as { AND: object[] };
    expect(where.AND).toContainEqual({ marketingOptIn: true });
  });
});

describe('retention', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const m of Object.values(db)) {
      m.deleteMany.mockResolvedValue({ count: 2 });
      m.updateMany.mockResolvedValue({ count: 1 });
    }
  });

  it('windows have defaults, and values below the floor are ignored', () => {
    expect(retentionWindows({})).toMatchObject({ notificationDays: 180, analyticsDays: 395, orderAddressDays: 0 });
    expect(retentionWindows({ NOTIFICATION_RETENTION_DAYS: '3' }).notificationDays).toBe(180);
    expect(retentionWindows({ NOTIFICATION_RETENTION_DAYS: '60' }).notificationDays).toBe(60);
    // Blanking order addresses is off unless set to a year or more.
    expect(retentionWindows({ ORDER_ADDRESS_RETENTION_DAYS: '30' }).orderAddressDays).toBe(0);
    expect(retentionWindows({ ORDER_ADDRESS_RETENTION_DAYS: '730' }).orderAddressDays).toBe(730);
  });

  it('deletes old notifications and events, expired sessions and codes, and never touches orders by default', async () => {
    const r = await runRetentionSweep(NOW, retentionWindows({}));
    expect(db.notification.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: cutoff(NOW, 180) } } });
    expect(db.appEvent.deleteMany).toHaveBeenCalledWith({ where: { occurredAt: { lt: cutoff(NOW, 395) } } });
    expect(db.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: NOW } } });
    expect(db.order.updateMany).not.toHaveBeenCalled();
    expect(r).toMatchObject({ notifications: 2, appEvents: 2, otpCodes: 1, orderAddresses: 0, userActivity: 2, signInErrors: 2 });
    // Who-did-what is kept two years; failed sign-ins 90 days.
    expect(db.userActivityLog.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: cutoff(NOW, 730) } } });
    expect(db.signInError.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: cutoff(NOW, 90) } } });
  });

  it('blanks addresses on finished orders only when switched on', async () => {
    await runRetentionSweep(NOW, retentionWindows({ ORDER_ADDRESS_RETENTION_DAYS: '730' }));
    expect(db.order.updateMany.mock.calls[0][0].where.status).toEqual({ in: ['DELIVERED', 'CANCELLED'] });
  });

  it('an upload is deleted only when nothing refers to it and it is past the grace period', () => {
    const old = new Date(NOW.getTime() - UPLOAD_GRACE_MS - 1000);
    const fresh = new Date(NOW.getTime() - 60_000);
    const keys = unusedObjects(
      [
        { key: 'avatars/u1/a.jpg', lastModified: old },
        { key: 'avatars/u1/in-use.jpg', lastModified: old },
        { key: 'avatars/u1/just-uploaded.jpg', lastModified: fresh }
      ],
      new Set(['avatars/u1/in-use.jpg']),
      NOW
    );
    expect(keys).toEqual(['avatars/u1/a.jpg']);
  });
});

describe('download my data', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const m of Object.values(db)) {
      m.findMany.mockResolvedValue([]);
      m.findUnique.mockResolvedValue(null);
      m.count.mockResolvedValue(0);
    }
  });

  it('returns null for an unknown user', async () => {
    expect(await exportUserData('nobody')).toBeNull();
  });

  it('never includes secrets or provider ids, and masks bank account numbers', async () => {
    db.user.findUnique.mockResolvedValue({
      id: 'u1',
      name: 'Ada',
      email: 'ada@example.com',
      passwordSet: false,
      googleId: 'g-123',
      appleId: null,
      avatarUrl: null
    });
    db.vendorProfile.findUnique.mockResolvedValue({
      businessName: 'Gasco',
      bankAccount: { bankName: 'GTB', accountName: 'Gasco Ltd', accountNumber: '0123456789' }
    });
    const out = await exportUserData('u1');
    const text = JSON.stringify(out);
    expect(text).not.toContain('g-123');
    expect(text).not.toContain('0123456789');
    expect(out?.vendor?.bankAccount?.accountNumber).toBe('****6789');
    expect(out?.account.signInMethods).toEqual({ password: false, google: true, apple: false });
    // The query itself never asks for the password hash, tokens or codes.
    const select = db.user.findUnique.mock.calls[0][0].select;
    for (const secret of ['password', 'otpCodeHash', 'appleRefreshToken']) expect(select).not.toHaveProperty(secret);
  });
});
