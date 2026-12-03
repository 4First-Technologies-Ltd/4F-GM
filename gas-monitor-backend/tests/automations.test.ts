import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findMany: vi.fn(), updateMany: vi.fn() },
  campaignRecipient: { findMany: vi.fn(), createMany: vi.fn() },
  marketingSuppression: { findMany: vi.fn() },
  campaign: { create: vi.fn(), update: vi.fn() },
  crmAutomation: { findMany: vi.fn(), updateMany: vi.fn() }
}));
const email = vi.hoisted(() => ({ client: {} as unknown }));
const runCampaign = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/email', () => ({ getClient: () => email.client }));
vi.mock('../src/lib/marketing', () => ({ runCampaign }));

import { automationAudience, runAutomation, runDueAutomations, triggerWhere } from '../src/lib/automations';
import { ACTIVITY_THROTTLE_MS, _resetActivityCache, touchActive } from '../src/lib/activity';

const DAY = 86_400_000;
// 11:00 Lagos (10:00 UTC) on 2 Dec 2026.
const NOW = new Date('2026-12-02T10:00:00Z');

const automation = {
  id: 'a1',
  name: 'Come back',
  trigger: 'INACTIVE_USER' as const,
  days: 30,
  cooldownDays: 30,
  subject: 'We miss you',
  body: 'Hello {{name}}, your gas monitor misses you.',
  enabled: true,
  lastRunAt: null,
  createdByName: 'Root',
  createdAt: NOW,
  updatedAt: NOW
};

beforeEach(() => {
  vi.clearAllMocks();
  email.client = {};
  db.campaignRecipient.findMany.mockResolvedValue([]);
  db.marketingSuppression.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
  db.campaign.create.mockResolvedValue({ id: 'c1' });
  db.campaign.update.mockResolvedValue({});
  db.campaignRecipient.createMany.mockResolvedValue({ count: 0 });
  db.user.updateMany.mockResolvedValue({ count: 1 });
});

describe('triggers', () => {
  it('counts only people seen before the window as inactive (never-seen accounts are left out)', () => {
    const w = triggerWhere('INACTIVE_USER', 30, NOW);
    expect(w).toEqual({ role: 'CONSUMER', lastActiveAt: { lt: new Date(NOW.getTime() - 30 * DAY) } });
  });

  it('ignores unpaid checkouts and cancelled orders when deciding who has ordered', () => {
    const w = triggerWhere('FIRST_ORDER_NUDGE', 7, NOW) as { orders: { none: { status: unknown } } };
    expect(w.orders.none.status).toEqual({ notIn: ['PENDING', 'CANCELLED'] });
  });

  it('finds quiet vendors from the vendor profile, so multi-role accounts are included', () => {
    const w = triggerWhere('VENDOR_INACTIVE', 14, NOW) as { role?: string; vendorProfile: { status: string } };
    expect(w.role).toBeUndefined();
    expect(w.vendorProfile.status).toBe('APPROVED');
  });
});

describe('audience', () => {
  it('applies the marketing rules, the cooldown and the suppression list', async () => {
    db.campaignRecipient.findMany.mockResolvedValue([{ userId: 'u-recent' }]);
    db.marketingSuppression.findMany.mockResolvedValue([{ email: 'gone@example.com' }]);
    db.user.findMany.mockResolvedValue([
      { id: 'u1', email: 'Ada@Example.com', name: 'Ada' },
      { id: 'u2', email: 'gone@example.com', name: 'Gone' }
    ]);
    const out = await automationAudience(automation, NOW);
    expect(out).toEqual([{ id: 'u1', email: 'ada@example.com', name: 'Ada' }]);
    const where = db.user.findMany.mock.calls[0][0].where.AND;
    expect(where).toContainEqual({ emailVerified: true, isSuspended: false, marketingOptIn: true });
    expect(where).toContainEqual({ id: { notIn: ['u-recent'] } });
    expect(db.campaignRecipient.findMany.mock.calls[0][0].where.campaign).toEqual({
      automationId: 'a1',
      createdAt: { gte: new Date(NOW.getTime() - 30 * DAY) }
    });
  });

  it('creates no campaign when nobody matches', async () => {
    expect(await runAutomation(automation, NOW)).toEqual({ queued: 0, campaignId: null });
    expect(db.campaign.create).not.toHaveBeenCalled();
  });

  it('turns a run into a campaign and starts sending it', async () => {
    db.user.findMany.mockResolvedValue([{ id: 'u1', email: 'ada@example.com', name: 'Ada' }]);
    const r = await runAutomation(automation, NOW);
    expect(r).toEqual({ queued: 1, campaignId: 'c1' });
    expect(db.campaign.create.mock.calls[0][0].data).toMatchObject({ automationId: 'a1', subject: 'We miss you', status: 'DRAFT' });
    expect(db.campaign.update.mock.calls[0][0].data).toMatchObject({ status: 'SENDING', audienceSize: 1 });
    expect(runCampaign).toHaveBeenCalledWith('c1');
  });
});

describe('daily pass', () => {
  it('does nothing before 10:00 Lagos', async () => {
    await runDueAutomations(new Date('2026-12-02T08:30:00Z')); // 09:30 Lagos
    expect(db.crmAutomation.findMany).not.toHaveBeenCalled();
  });

  it('does not claim the day while email is not configured', async () => {
    email.client = null;
    await runDueAutomations(NOW);
    expect(db.crmAutomation.updateMany).not.toHaveBeenCalled();
  });

  it('claims each automation once per Lagos day and skips one already run', async () => {
    db.crmAutomation.findMany.mockResolvedValue([automation, { ...automation, id: 'a2' }]);
    db.crmAutomation.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await runDueAutomations(NOW);
    const claim = db.crmAutomation.updateMany.mock.calls[0][0].where;
    // The Lagos day starts at 23:00 UTC the evening before.
    expect(claim.OR[1]).toEqual({ lastRunAt: { lt: new Date('2026-12-01T23:00:00Z') } });
    // Only the claimed one looked for an audience.
    expect(db.user.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('last seen', () => {
  beforeEach(() => _resetActivityCache());

  it('writes at most once per window for a busy user', () => {
    touchActive('u1', NOW);
    touchActive('u1', new Date(NOW.getTime() + 60_000));
    expect(db.user.updateMany).toHaveBeenCalledTimes(1);
    touchActive('u1', new Date(NOW.getTime() + ACTIVITY_THROTTLE_MS + 1));
    expect(db.user.updateMany).toHaveBeenCalledTimes(2);
  });

  it('only moves the stamp forward when the stored one is older than the window', () => {
    touchActive('u2', NOW);
    expect(db.user.updateMany.mock.calls[0][0].where.OR).toEqual([
      { lastActiveAt: null },
      { lastActiveAt: { lt: new Date(NOW.getTime() - ACTIVITY_THROTTLE_MS) } }
    ]);
  });
});
