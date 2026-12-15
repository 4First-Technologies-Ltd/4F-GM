import { randomInt } from 'crypto';
import { prisma } from './prisma';
import { notifyUsers } from './dispatch';

/**
 * Referrals (GoBuyMe's referral.service): two-sided free delivery. A customer shares
 * their code; someone signs up with it; when the new account's first order is paid,
 * the new customer gets one free-delivery credit, and the referrer earns one for every
 * REFERRALS_PER_CREDIT (10) invited people who have paid. The reward is counted once per
 * new account (the Referral row is claimed with a compare-and-set), and a person cannot
 * refer themselves.
 *
 * A credit waives the delivery fee on one order. 4FG pays for it: the rider is paid
 * from the delivery fee as usual and the vendor is unaffected. A credit used on an
 * order that is never paid is given back when the order expires (lib/orderPayment.ts).
 */

/** Active referrals (invited people who have paid for their first order) per free-delivery credit the referrer earns. */
export const REFERRALS_PER_CREDIT = 10;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I

function newCode(): string {
  let s = '4FG';
  for (let i = 0; i < 6; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

export const normaliseReferralCode = (code: string) => code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

/** This account's code, created the first time it is asked for. */
export async function referralCodeFor(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
  if (user?.referralCode) return user.referralCode;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    try {
      // Only set it if still empty, so two parallel requests agree on one code.
      const { count } = await prisma.user.updateMany({ where: { id: userId, referralCode: null }, data: { referralCode: code } });
      if (count > 0) return code;
      const again = await prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
      if (again?.referralCode) return again.referralCode;
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err; // code taken: try another
    }
  }
  throw new Error('Could not create a referral code');
}

/**
 * Links a new account to the code it signed up with. Silently does nothing for an
 * unknown code, your own code, or an account that was already referred or has
 * already ordered (a referral is for new customers).
 */
export async function recordReferral(refereeId: string, rawCode: string | null | undefined): Promise<boolean> {
  const code = rawCode ? normaliseReferralCode(rawCode) : '';
  if (!code) return false;
  const referrer = await prisma.user.findUnique({ where: { referralCode: code }, select: { id: true, isSuspended: true } });
  if (!referrer || referrer.isSuspended || referrer.id === refereeId) return false;
  const ordered = await prisma.order.count({ where: { consumerId: refereeId, status: { not: 'PENDING' } } });
  if (ordered > 0) return false;
  try {
    await prisma.referral.create({ data: { referrerId: referrer.id, refereeId } });
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') return false; // already referred
    throw err;
  }
}

/**
 * Called after an order is paid. If it is the customer's first paid order and they were
 * referred, both people get a free delivery. Never throws.
 */
export async function rewardReferralOnFirstPaidOrder(consumerId: string, orderId: string): Promise<void> {
  try {
    const referral = await prisma.referral.findUnique({ where: { refereeId: consumerId } });
    if (!referral || referral.status !== 'PENDING') return;
    const paid = await prisma.order.count({
      where: { consumerId, status: { in: ['CONFIRMED', 'ACCEPTED', 'OUT_FOR_DELIVERY', 'DELIVERED'] } }
    });
    if (paid !== 1) return;
    // The referrer's row is locked so two referrals paying at once are counted one after the
    // other: whichever is the 10th, 20th, ... earns the credit, and neither is skipped.
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${referral.referrerId} FOR UPDATE`;
      const { count } = await tx.referral.updateMany({
        where: { id: referral.id, status: 'PENDING' },
        data: { status: 'REWARDED', rewardedAt: new Date() }
      });
      if (count === 0) return null;
      await tx.user.updateMany({ where: { id: consumerId }, data: { freeDeliveryCredits: { increment: 1 } } });
      const active = await tx.referral.count({ where: { referrerId: referral.referrerId, status: 'REWARDED' } });
      const earned = active % REFERRALS_PER_CREDIT === 0;
      if (earned) {
        await tx.user.updateMany({ where: { id: referral.referrerId }, data: { freeDeliveryCredits: { increment: 1 } } });
      }
      return { active, earned };
    });
    if (!result) return;
    if (result.earned) {
      await notifyUsers(
        [referral.referrerId],
        'You earned a free delivery',
        `${REFERRALS_PER_CREDIT} people you invited have now ordered. Your next delivery is on us.`,
        orderId
      );
    } else {
      const left = REFERRALS_PER_CREDIT - (result.active % REFERRALS_PER_CREDIT);
      await notifyUsers(
        [referral.referrerId],
        'Someone you invited placed an order',
        `${left} more ${left === 1 ? 'person' : 'people'} and your next delivery is free.`,
        orderId
      );
    }
    await notifyUsers([consumerId], 'Free delivery on your next order', 'Thanks for joining through an invite. Your next delivery is on us.', orderId);
  } catch (err) {
    console.error('[referrals] reward failed', { consumerId, orderId, err });
  }
}

/** Takes one free-delivery credit, if there is one. Returns whether it did. */
export async function useFreeDeliveryCredit(userId: string): Promise<boolean> {
  const { count } = await prisma.user.updateMany({
    where: { id: userId, freeDeliveryCredits: { gt: 0 } },
    data: { freeDeliveryCredits: { decrement: 1 } }
  });
  return count > 0;
}

export async function refundFreeDeliveryCredit(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { freeDeliveryCredits: { increment: 1 } } });
}
