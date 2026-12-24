import { prisma } from './prisma';
import { deleteFrom, listObjects, publicStorageConfigured, storageConfigured } from './storage';
import { pruneProspects } from './prospecting/run';

/**
 * Data retention (NDPA, GoBuyMe's retention.service + storageSweep.service). Runs
 * once a day. Every window can be changed with an environment variable; the
 * defaults are what the privacy policy and compliance/NDPA-MASTER-REGISTER.md
 * say. A value below its floor is ignored, so a typo cannot wipe recent data.
 *
 * Not swept, on purpose: orders, payments, earnings and payouts (financial
 * records, kept for tax), the audit log (append-only), support tickets, leads.
 * Server logs prune themselves after 14 days (lib/serverLog.ts).
 */

const DAY = 86_400_000;

function read(name: string, fallback: number, floor: number, env: NodeJS.ProcessEnv): number {
  const n = parseInt(env[name] ?? '', 10);
  return Number.isNaN(n) || n < floor ? fallback : n;
}

export interface RetentionWindows {
  chatDays: number;
  notificationDays: number;
  analyticsDays: number;
  campaignRecipientDays: number;
  pushTokenDays: number;
  /** 0 = off. When on, delivery addresses on finished orders older than this are blanked. */
  orderAddressDays: number;
  /** Who-did-what entries for customers, vendors and riders (lib/userActivity.ts). */
  userActivityDays: number;
  /** Failed Google/Apple sign-ins (lib/signInErrors.ts): only useful while fixing a problem. */
  signInErrorDays: number;
  /** What people searched for and asked in the help centre (lib/help.ts): only useful to spot gaps. */
  helpLogDays: number;
}

export function retentionWindows(env: NodeJS.ProcessEnv = process.env): RetentionWindows {
  const addr = parseInt(env.ORDER_ADDRESS_RETENTION_DAYS ?? '', 10);
  return {
    chatDays: read('CHAT_RETENTION_DAYS', 90, 14, env),
    notificationDays: read('NOTIFICATION_RETENTION_DAYS', 180, 30, env),
    // About 13 months: year-on-year comparisons, no longer.
    analyticsDays: read('ANALYTICS_RETENTION_DAYS', 395, 90, env),
    campaignRecipientDays: read('CAMPAIGN_RECIPIENT_RETENTION_DAYS', 365, 90, env),
    // A phone that has not checked in for this long is gone; its token is useless.
    pushTokenDays: read('PUSH_TOKEN_RETENTION_DAYS', 270, 60, env),
    orderAddressDays: Number.isNaN(addr) || addr < 365 ? 0 : addr,
    // Two years: long enough to settle a dispute about an order or a payout.
    userActivityDays: read('USER_ACTIVITY_RETENTION_DAYS', 730, 365, env),
    signInErrorDays: read('SIGN_IN_ERROR_RETENTION_DAYS', 90, 30, env),
    helpLogDays: read('HELP_LOG_RETENTION_DAYS', 90, 14, env)
  };
}

export const cutoff = (now: Date, days: number) => new Date(now.getTime() - days * DAY);

export const REMOVED_ADDRESS = '[removed]';

export interface RetentionResult {
  chatMessages: number;
  notifications: number;
  appEvents: number;
  campaignRecipients: number;
  pushTokens: number;
  refreshTokens: number;
  otpCodes: number;
  riderPositions: number;
  orderAddresses: number;
  userActivity: number;
  signInErrors: number;
  helpLogs: number;
}

export async function runRetentionSweep(now = new Date(), w = retentionWindows()): Promise<RetentionResult> {
  const chatMessages = (await prisma.orderMessage.deleteMany({ where: { createdAt: { lt: cutoff(now, w.chatDays) } } })).count;
  const notifications = (await prisma.notification.deleteMany({ where: { createdAt: { lt: cutoff(now, w.notificationDays) } } })).count;
  const appEvents = (await prisma.appEvent.deleteMany({ where: { occurredAt: { lt: cutoff(now, w.analyticsDays) } } })).count;
  const campaignRecipients = (
    await prisma.campaignRecipient.deleteMany({ where: { sentAt: { lt: cutoff(now, w.campaignRecipientDays) } } })
  ).count;
  const pushTokens = (await prisma.pushToken.deleteMany({ where: { updatedAt: { lt: cutoff(now, w.pushTokenDays) } } })).count;
  // Expired sessions and one-time codes are useless and still personal data.
  const refreshTokens = (await prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } })).count;
  const otpCodes = (
    await prisma.user.updateMany({
      where: { otpExpiresAt: { lt: cutoff(now, 1) } },
      data: { otpCodeHash: null, otpPurpose: null, otpExpiresAt: null, otpAttempts: 0 }
    })
  ).count;

  // A rider's position is only needed while they are online for job alerts.
  const riderPositions = (
    await prisma.riderProfile.updateMany({
      where: { lat: { not: null }, OR: [{ isOnline: false }, { lastSeenAt: { lt: cutoff(now, 1) } }, { lastSeenAt: null }] },
      data: { lat: null, lng: null }
    })
  ).count;

  let orderAddresses = 0;
  if (w.orderAddressDays > 0) {
    orderAddresses = (
      await prisma.order.updateMany({
        where: {
          createdAt: { lt: cutoff(now, w.orderAddressDays) },
          status: { in: ['DELIVERED', 'CANCELLED'] },
          NOT: { deliveryAddress: REMOVED_ADDRESS }
        },
        data: { deliveryAddress: REMOVED_ADDRESS }
      })
    ).count;
  }

  const userActivity = (await prisma.userActivityLog.deleteMany({ where: { createdAt: { lt: cutoff(now, w.userActivityDays) } } })).count;
  const signInErrors = (await prisma.signInError.deleteMany({ where: { createdAt: { lt: cutoff(now, w.signInErrorDays) } } })).count;

  const helpLogs =
    (await prisma.helpSearch.deleteMany({ where: { createdAt: { lt: cutoff(now, w.helpLogDays) } } })).count +
    (await prisma.helpQuestion.deleteMany({ where: { createdAt: { lt: cutoff(now, w.helpLogDays) } } })).count;

  return { chatMessages, notifications, appEvents, campaignRecipients, pushTokens, refreshTokens, otpCodes, riderPositions, orderAddresses, userActivity, signInErrors, helpLogs };
}

// ── Unused uploads in R2 ─────────────────────────────────────────────────────
//
// An upload link is issued before the form is saved, so a photo can be uploaded
// and never used (the person cancelled, or the app closed). Files nothing in the
// database refers to are deleted once they are older than the grace period, so
// a file being saved right now is never caught.

export const UPLOAD_GRACE_MS = 48 * 60 * 60_000;

/** Every stored key the database still refers to, per bucket. */
async function referencedKeys(): Promise<{ public: Set<string>; private: Set<string> }> {
  const [users, vendors, listings, bugFiles, docs] = await Promise.all([
    prisma.user.findMany({ where: { avatarUrl: { startsWith: 'avatars/' } }, select: { avatarUrl: true } }),
    prisma.vendorProfile.findMany({ where: { logoUrl: { startsWith: 'vendor-logos/' } }, select: { logoUrl: true } }),
    // Main photo and an accessory's gallery photos alike.
    prisma.gasListing.findMany({
      where: { OR: [{ imageKey: { not: null } }, { imageKeys: { isEmpty: false } }] },
      select: { imageKey: true, imageKeys: true }
    }),
    prisma.bugAttachment.findMany({ select: { key: true } }),
    prisma.vendorDocument.findMany({ select: { url: true } })
  ]);
  return {
    public: new Set([
      ...users.map((u) => u.avatarUrl!),
      ...vendors.map((v) => v.logoUrl!),
      ...listings.flatMap((l) => [...(l.imageKey ? [l.imageKey] : []), ...l.imageKeys])
    ]),
    private: new Set([...bugFiles.map((b) => b.key), ...docs.map((d) => d.url)])
  };
}

const SWEPT: { bucket: 'public' | 'private'; prefix: string }[] = [
  { bucket: 'public', prefix: 'avatars/' },
  { bucket: 'public', prefix: 'vendor-logos/' },
  { bucket: 'public', prefix: 'listing-images/' },
  { bucket: 'private', prefix: 'bug-evidence/' }
  // vendor-docs/ is not swept: no new uploads happen there, and erasure deletes them explicitly.
];

/** Pure rule, tested: which listed objects to delete. */
export function unusedObjects(
  objects: { key: string; lastModified: Date }[],
  referenced: Set<string>,
  now: Date
): string[] {
  return objects.filter((o) => !referenced.has(o.key) && now.getTime() - o.lastModified.getTime() > UPLOAD_GRACE_MS).map((o) => o.key);
}

export async function runStorageSweep(now = new Date()): Promise<{ deleted: number }> {
  if (!storageConfigured()) return { deleted: 0 };
  const refs = await referencedKeys();
  let deleted = 0;
  for (const { bucket, prefix } of SWEPT) {
    if (bucket === 'public' && !publicStorageConfigured()) continue;
    const objects = await listObjects(bucket, prefix);
    for (const key of unusedObjects(objects, refs[bucket], now)) {
      try {
        await deleteFrom(bucket, key);
        deleted++;
      } catch (err) {
        console.warn('[retention] could not delete unused upload', key, (err as Error).message);
      }
    }
  }
  return { deleted };
}

// ── Scheduler ────────────────────────────────────────────────────────────────

let lastDay = '';

/** Once a day after 03:00 Lagos time. Assumes one backend instance (both sweeps are idempotent anyway). */
export function startRetentionScheduler(): void {
  if (process.env.RETENTION_ENABLED === 'false') return;
  const tick = async () => {
    const lagos = new Date(Date.now() + 60 * 60_000);
    const day = lagos.toISOString().slice(0, 10);
    if (day === lastDay || lagos.getUTCHours() < 3) return;
    lastDay = day;
    try {
      const r = await runRetentionSweep();
      const s = await runStorageSweep();
      const prospects = await pruneProspects().catch(() => 0);
      console.log('[retention] daily sweep', { ...r, unusedUploads: s.deleted, prospects });
    } catch (err) {
      console.error('[retention] sweep failed', err);
    }
  };
  setInterval(tick, 30 * 60_000).unref();
}
