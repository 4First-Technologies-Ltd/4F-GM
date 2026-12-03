import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';

/**
 * App-store reviewer accounts and their demo store (GoBuyMe's reviewAccess.ts, adapted).
 *
 *   REVIEWER_EMAILS   comma-separated logins for Apple's and Google's reviewers: the demo
 *                     customer, the demo vendor and the demo rider (scripts/seed-reviewer.ts).
 *
 * A vendor whose owner logs in with one of those emails is the demo store. Its listings and
 * its orders' delivery jobs are visible only to reviewer accounts, so real customers never
 * see or order from it and real riders never get its jobs; and reviewer riders only see the
 * demo store's jobs, so a reviewer can never take a real customer's delivery.
 *
 * Unset (the default) means nothing is hidden and nothing changes. Admin routes never use
 * these filters, so the demo store is visible in the admin panel as normal.
 */

export const reviewerEmails = (): string[] =>
  // Compared lower-case: create the reviewer accounts with lower-case emails (the seed script does).
  (process.env.REVIEWER_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export const isReviewerEmail = (email: string | null | undefined): boolean =>
  !!email && reviewerEmails().includes(email.trim().toLowerCase());

const CACHE_MS = 60_000;
const cache = new Map<string, { value: boolean; at: number }>();

/** True when this signed-in user is a reviewer account. */
export async function isReviewer(userId?: string | null): Promise<boolean> {
  if (!userId || reviewerEmails().length === 0) return false;
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  const value = isReviewerEmail(user?.email);
  cache.set(userId, { value, at: Date.now() });
  return value;
}

/**
 * A `VendorProfile` where-fragment for public surfaces (marketplace, saved items, ordering):
 * removes the demo store for everyone who is not a reviewer. Empty when nothing is configured
 * or the viewer is a reviewer.
 */
export function demoStoreFilter(viewerIsReviewer: boolean): Prisma.VendorProfileWhereInput {
  const emails = reviewerEmails();
  if (!emails.length || viewerIsReviewer) return {};
  return { user: { email: { notIn: emails } } };
}

/**
 * For the rider job pool (an `Order` where-fragment): real riders never see the demo store's
 * jobs (platform orders with no vendor stay visible to them), and reviewer riders see only
 * the demo store's.
 */
export function riderJobFilter(riderIsReviewer: boolean): Prisma.OrderWhereInput {
  const emails = reviewerEmails();
  if (!emails.length) return {};
  return riderIsReviewer
    ? { vendor: { user: { email: { in: emails } } } }
    : { OR: [{ vendorId: null }, { vendor: { user: { email: { notIn: emails } } } }] };
}

export const __testing = { clearCache: () => cache.clear() };
