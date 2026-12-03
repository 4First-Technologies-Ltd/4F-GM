import type { AutomationTrigger, CrmAutomation, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { getClient } from './email';
import { runCampaign } from './marketing';

/**
 * Lifecycle automations, ported from GoBuyMe's crm/automation.service. Once a day (10:00 Lagos)
 * each enabled automation emails the people who newly match its trigger (for example, no app
 * visit in 30 days). Each run is a marketing Campaign, so it is sent by the same `runCampaign`,
 * honours the same opt-outs, and shows in Marketing → Campaigns with its counts.
 *
 * 4FG differences from GoBuyMe: email only (4FG campaigns are email), and the audience is the
 * same marketable set as campaigns: verified, not suspended, `marketingOptIn` (NDPA), not on the
 * suppression list.
 */

const DAY_MS = 86_400_000;
/** One run never queues more than this; the rest match again tomorrow. */
export const MAX_PER_RUN = 20_000;

export const TRIGGERS: Record<AutomationTrigger, { label: string; describe: (days: number) => string }> = {
  WIN_BACK: {
    label: 'Win back lapsed customers',
    describe: (d) => `Customers who have ordered before but not in the last ${d} days`
  },
  FIRST_ORDER_NUDGE: {
    label: 'Nudge sign-ups to a first order',
    describe: (d) => `Customers who signed up at least ${d} days ago and have never ordered`
  },
  INACTIVE_USER: {
    label: 'Re-engage inactive customers',
    describe: (d) => `Customers who have not opened the app or website in the last ${d} days`
  },
  VENDOR_INACTIVE: {
    label: 'Re-engage quiet vendors',
    describe: (d) => `Approved vendors with no paid orders in the last ${d} days`
  }
};

/** An order that was paid for (unpaid checkouts and cancellations do not count). */
const PAID: Prisma.OrderWhereInput = { status: { notIn: ['PENDING', 'CANCELLED'] } };

/** Who matches a trigger right now, before the marketing and cooldown filters. */
export function triggerWhere(trigger: AutomationTrigger, days: number, now = new Date()): Prisma.UserWhereInput {
  const since = new Date(now.getTime() - days * DAY_MS);
  switch (trigger) {
    case 'WIN_BACK':
      return { role: 'CONSUMER', AND: [{ orders: { some: PAID } }, { orders: { none: { ...PAID, createdAt: { gte: since } } } }] };
    case 'FIRST_ORDER_NUDGE':
      return { role: 'CONSUMER', createdAt: { lt: since }, orders: { none: PAID } };
    case 'INACTIVE_USER':
      // lastActiveAt is null only for accounts not seen since tracking began; they are never counted as inactive.
      return { role: 'CONSUMER', lastActiveAt: { lt: since } };
    case 'VENDOR_INACTIVE':
      // From the profile, not User.role: an account can be a vendor as well as a customer.
      return { vendorProfile: { status: 'APPROVED', createdAt: { lt: since }, orders: { none: { ...PAID, createdAt: { gte: since } } } } };
  }
}

/** The same people marketing campaigns may email. */
const MARKETABLE: Prisma.UserWhereInput = { emailVerified: true, isSuspended: false, marketingOptIn: true };

export interface AutomationRecipient {
  id: string;
  email: string;
  name: string;
}

/** Everyone a run of this automation would email now: trigger, marketable, not suppressed, outside the cooldown. */
export async function automationAudience(
  a: Pick<CrmAutomation, 'id' | 'trigger' | 'days' | 'cooldownDays'>,
  now = new Date(),
  limit = MAX_PER_RUN
): Promise<AutomationRecipient[]> {
  const cooldownFrom = new Date(now.getTime() - a.cooldownDays * DAY_MS);
  const [recent, suppressed] = await Promise.all([
    // CampaignRecipient has no relation to User, so the cooldown is a separate read.
    prisma.campaignRecipient.findMany({
      where: { userId: { not: null }, campaign: { automationId: a.id, createdAt: { gte: cooldownFrom } } },
      select: { userId: true },
      distinct: ['userId']
    }),
    prisma.marketingSuppression.findMany({ select: { email: true } })
  ]);
  const skipIds = recent.map((r) => r.userId!).filter(Boolean);
  const skipEmails = new Set(suppressed.map((s) => s.email.trim().toLowerCase()));

  const users = await prisma.user.findMany({
    where: { AND: [triggerWhere(a.trigger, a.days, now), MARKETABLE, ...(skipIds.length ? [{ id: { notIn: skipIds } }] : [])] },
    select: { id: true, email: true, name: true },
    orderBy: { createdAt: 'asc' },
    take: limit + skipEmails.size
  });

  const seen = new Set<string>();
  const out: AutomationRecipient[] = [];
  for (const u of users) {
    const email = u.email.trim().toLowerCase();
    if (skipEmails.has(email) || seen.has(email)) continue;
    seen.add(email);
    out.push({ id: u.id, email, name: u.name });
    if (out.length >= limit) break;
  }
  return out;
}

/** Runs one automation now. Returns how many people were queued (0 creates no campaign). */
export async function runAutomation(a: CrmAutomation, now = new Date()): Promise<{ queued: number; campaignId: string | null }> {
  const audience = await automationAudience(a, now);
  if (audience.length === 0) return { queued: 0, campaignId: null };

  const campaign = await prisma.campaign.create({
    data: {
      name: `${a.name} · ${new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10)}`,
      subject: a.subject,
      body: a.body,
      automationId: a.id,
      // Recipients are written before the campaign starts sending.
      status: 'DRAFT',
      createdByName: `Automation (${a.createdByName})`
    }
  });
  await prisma.campaignRecipient.createMany({
    data: audience.map((r) => ({ campaignId: campaign.id, userId: r.id, email: r.email, name: r.name })),
    skipDuplicates: true
  });
  await prisma.campaign.update({
    where: { id: campaign.id },
    data: { status: 'SENDING', startedAt: now, audienceSize: audience.length }
  });
  void runCampaign(campaign.id);
  return { queued: audience.length, campaignId: campaign.id };
}

/** Lagos is UTC+1 all year. */
const lagosHour = (now: Date) => new Date(now.getTime() + 3_600_000).getUTCHours();
const lagosDayStart = (now: Date) => {
  const shifted = now.getTime() + 3_600_000;
  return new Date(Math.floor(shifted / DAY_MS) * DAY_MS - 3_600_000);
};

/** Sending hour, Lagos time (GoBuyMe: 10:00, late enough not to wake anyone). */
export const RUN_HOUR = 10;

/**
 * The daily pass: each enabled automation runs at most once per Lagos day, from 10:00. The claim
 * is a compare-and-set on `lastRunAt`, so restarts and overlapping ticks never send twice.
 */
export async function runDueAutomations(now = new Date()): Promise<void> {
  if (lagosHour(now) < RUN_HOUR) return;
  // Without email nothing could be sent; leave the day unclaimed so it runs once email works.
  if (!getClient()) return;
  const dayStart = lagosDayStart(now);
  const automations = await prisma.crmAutomation.findMany({ where: { enabled: true } });
  for (const a of automations) {
    const claimed = await prisma.crmAutomation.updateMany({
      where: { id: a.id, enabled: true, OR: [{ lastRunAt: null }, { lastRunAt: { lt: dayStart } }] },
      data: { lastRunAt: now }
    });
    if (claimed.count === 0) continue;
    try {
      const { queued } = await runAutomation(a, now);
      console.log(`[automations] "${a.name}" queued ${queued}`);
    } catch (err) {
      console.error(`[automations] "${a.name}" failed`, err);
    }
  }
}

/** Checks every 15 minutes; `AUTOMATIONS_ENABLED=false` turns the daily pass off. */
export function startAutomations(): void {
  if (process.env.AUTOMATIONS_ENABLED === 'false') return;
  const tick = () => runDueAutomations().catch((err) => console.error('[automations] tick failed', err));
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 15 * 60_000).unref();
}
