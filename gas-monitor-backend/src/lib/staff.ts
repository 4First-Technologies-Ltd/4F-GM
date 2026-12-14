import { randomBytes } from 'crypto';
import { prisma } from './prisma';
import { sha256 } from './security';

/** How long an unclaimed invite stays valid. */
export const INVITE_TTL_DAYS = 14;

/** A fresh one-time invite token and the hash that is stored for it. */
export function newInviteToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: sha256(token) };
}

export const inviteTokenHash = (token: string) => sha256(token);

/** Where the invite email sends the staff member: the website's private accept page. */
export function inviteLink(token: string): string {
  const base = (process.env.WEB_APP_URL ?? 'https://4fgmonitor.com').replace(/\/$/, '');
  return `${base}/accept-invite?token=${encodeURIComponent(token)}`;
}

export function inviteExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Turn pending staff invites for this user's verified email into active access.
 * Email verification already proved they own the address, so no token is needed.
 * Expired and revoked invites are left alone.
 */
export async function claimStaffInvites(user: { id: string; email: string; emailVerified: boolean }): Promise<number> {
  if (!user.emailVerified) return 0;
  const res = await prisma.vendorStaff.updateMany({
    where: {
      email: { equals: user.email, mode: 'insensitive' },
      status: 'INVITED',
      expiresAt: { gt: new Date() }
    },
    data: { userId: user.id, status: 'ACTIVE', tokenHash: null }
  });
  return res.count;
}

/** "Ikeja, Lekki" or "All branches": how a person's scope reads in emails and lists. */
export function scopeLabel(allBranches: boolean, branchNames: string[]): string {
  if (allBranches) return 'All branches';
  if (branchNames.length === 0) return 'No branches';
  return branchNames.join(', ');
}
