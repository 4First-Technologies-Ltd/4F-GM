import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import type { Prisma, User } from '@prisma/client';
import { prisma } from './prisma';
import { deleteDocument, deleteImage } from './storage';
import { confirmIdentity, type ReauthProof } from './reauth';
import { revokeAppleGrant } from './socialAuth';

/** Orders a paid customer is still waiting on. */
const IN_FLIGHT = ['CONFIRMED', 'ACCEPTED', 'OUT_FOR_DELIVERY'] as const;
/** A consumer's own unpaid order counts too: the account is the only way back to it. */
const CONSUMER_OPEN = ['PENDING', 'CONFIRMED', 'ACCEPTED', 'OUT_FOR_DELIVERY'] as const;

export class DeletionBlocked extends Error {
  constructor(
    message: string,
    readonly status: 403 | 409 = 409,
    readonly code?: string
  ) {
    super(message);
  }
}

/**
 * Why this account cannot be closed right now, or null when it can. Closing is
 * refused rather than forced whenever someone is owed money or a delivery:
 * customers are waiting on vendors and riders, vendors are owed their earnings.
 */
async function blocker(user: User, byAdmin = false): Promise<DeletionBlocked | null> {
  // The same rules read differently to the account holder and to an admin acting for them.
  const say = (self: string, admin: string) => (byAdmin ? admin : self);
  // Anyone may also have bought gas, whatever their role.
  const open = await prisma.order.count({ where: { consumerId: user.id, status: { in: [...CONSUMER_OPEN] } } });
  if (open > 0) return new DeletionBlocked(say('You have an order in progress. Delete your account once it is complete.', 'This account has an order in progress as a customer. Wait until it is complete.'));
  // A paid service visit still to happen, booked as a customer (lib/services.ts).
  const visits = await prisma.serviceRequest.count({ where: { customerId: user.id, status: { in: ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'] } } });
  if (visits > 0) return new DeletionBlocked(say('You have a service visit booked. Delete your account once it is done or cancelled.', 'This account has a service visit booked as a customer. Wait until it is done or cancelled.'));

  // Every profile the account holds is closed, whatever role it signed up as.
  {
    const vendor = await prisma.vendorProfile.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (vendor) {
      const [orders, earnings, bookings] = await Promise.all([
        prisma.order.count({ where: { vendorId: vendor.id, status: { in: [...IN_FLIGHT] } } }),
        prisma.earning.count({ where: { vendorId: vendor.id, status: { in: ['AVAILABLE', 'IN_PAYOUT'] } } }),
        prisma.serviceRequest.count({ where: { vendorId: vendor.id, status: { in: ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'] } } })
      ]);
      if (bookings > 0) {
        return new DeletionBlocked(say('You have paid service visits still to do. Complete or cancel them first.', 'This business has paid service visits still to do. Wait until they are completed or cancelled.'));
      }
      if (orders > 0) {
        return new DeletionBlocked(say('You have paid orders still to deliver. Complete or hand them over first.', 'This vendor has paid orders still to deliver. Wait until they are delivered or cancelled.'));
      }
      if (earnings > 0) {
        return new DeletionBlocked(
          say('You have earnings that have not been paid out yet. Contact support to settle them before closing your account.', 'This vendor has earnings that have not been paid out. Settle the payout first (Payouts page).'),
          409,
          'CONTACT_SUPPORT'
        );
      }
    }
  }

  // Every profile the account holds is closed, whatever role it signed up as.
  {
    const rider = await prisma.riderProfile.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (rider && (await prisma.order.count({ where: { riderId: rider.id, status: { in: [...IN_FLIGHT] } } })) > 0) {
      return new DeletionBlocked(say('You have deliveries in progress. Finish them before closing your account.', 'This rider has deliveries in progress. Wait until they are finished.'));
    }
  }

  // Every profile the account holds is closed, whatever role it signed up as.
  {
    const company = await prisma.logisticsCompany.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (
      company &&
      (await prisma.order.count({ where: { rider: { companyId: company.id }, status: { in: [...IN_FLIGHT] } } })) > 0
    ) {
      return new DeletionBlocked(say('Your riders have deliveries in progress. Wait until they are finished.', 'This company\'s riders have deliveries in progress. Wait until they are finished.'));
    }
  }

  return null;
}

/**
 * Self-service erasure for every account type. Orders, earnings and payouts are
 * financial records we must keep, so the account is anonymised in place rather
 * than deleted: personal details, saved addresses, sessions and (for businesses)
 * KYC documents, bank details and photos are removed, and the account is
 * suspended so its listings leave the marketplace and it can never sign in again.
 */
export async function eraseAccount(user: User, proof: ReauthProof | string): Promise<void> {
  const p = typeof proof === 'string' ? { password: proof } : proof;
  if (!(await confirmIdentity(user, p))) {
    throw new DeletionBlocked(p.password ? 'Incorrect password' : 'Could not confirm it is you. Please try again.', 403);
  }
  const blocked = await blocker(user);
  if (blocked) throw blocked;
  await anonymise(user);
}

/**
 * What deleting this account would do, read before asking for the password, so the
 * person sees what they lose (and anything that stops it) before they confirm.
 * Changes nothing. The DELETE route still checks everything again.
 */
export async function deletionPreview(user: User) {
  const blocked = await blocker(user);
  const [vendor, rider, company, staffPlaces] = await Promise.all([
    prisma.vendorProfile.findUnique({ where: { userId: user.id }, select: { id: true, businessName: true } }),
    prisma.riderProfile.findUnique({ where: { userId: user.id }, select: { id: true } }),
    prisma.logisticsCompany.findUnique({ where: { userId: user.id }, select: { id: true, companyName: true } }),
    prisma.vendorStaff.count({ where: { userId: user.id, status: 'ACTIVE' } })
  ]);
  let business: { name: string; branches: number; listings: number; services: number; staff: number } | null = null;
  if (vendor) {
    const [branches, listings, services, staff] = await Promise.all([
      prisma.branch.count({ where: { vendorId: vendor.id, isActive: true } }),
      prisma.gasListing.count({ where: { vendorId: vendor.id } }),
      prisma.serviceListing.count({ where: { vendorId: vendor.id, isActive: true } }),
      prisma.vendorStaff.count({ where: { vendorId: vendor.id, status: { in: ['INVITED', 'ACTIVE'] } } })
    ]);
    business = { name: vendor.businessName, branches, listings, services, staff };
  }
  const riders = company ? await prisma.riderProfile.count({ where: { companyId: company.id } }) : 0;
  return {
    canDelete: !blocked,
    blocker: blocked ? { message: blocked.message, code: blocked.code ?? null } : null,
    business,
    rider: !!rider,
    company: company ? { name: company.companyName, riders } : null,
    staffPlaces
  };
}

/**
 * Erasure by a super admin (no password: the admin is the authority). Applies
 * exactly the same refusals as self-service, so a customer waiting on a paid
 * delivery or a vendor owed money is never silently dropped.
 */
export async function eraseAccountAsAdmin(user: User): Promise<void> {
  const blocked = await blocker(user, true);
  if (blocked) throw blocked;
  await anonymise(user);
}

async function anonymise(user: User): Promise<void> {

  const email = user.email.toLowerCase();
  const randomPassword = await bcrypt.hash(randomBytes(32).toString('hex'), 10);

  // Object keys to remove from R2 once the database is done.
  const documentKeys: string[] = [];
  const imageKeys: string[] = [];
  // The profile picture lives in the public bucket too.
  if (user.avatarUrl) imageKeys.push(user.avatarUrl);

  const ops: Prisma.PrismaPromise<unknown>[] = [
    prisma.refreshToken.deleteMany({ where: { userId: user.id } }),
    prisma.address.deleteMany({ where: { userId: user.id } }),
    // The optional household profile (data framework §4.2).
    prisma.householdProfile.deleteMany({ where: { userId: user.id } }),
    prisma.cylinderProfile.deleteMany({ where: { userId: user.id } }),
    prisma.savedListing.deleteMany({ where: { userId: user.id } }),
    prisma.orderMessage.deleteMany({ where: { senderId: user.id } }),
    // Ratings stay (they are part of the supplier's average) but lose the free text, which may identify the person.
    prisma.review.updateMany({ where: { consumerId: user.id }, data: { comment: null } }),
    prisma.productReview.updateMany({ where: { consumerId: user.id }, data: { comment: null } }),
    prisma.listingAlert.deleteMany({ where: { userId: user.id } }),
    // The activity trail stays (what was done, and to which order) but no longer names the person.
    prisma.userActivityLog.updateMany({
      where: { userId: user.id },
      data: { actorName: 'Deleted user', actorEmail: `deleted-${user.id}@deleted.invalid`, ipAddress: null }
    }),
    prisma.signInError.updateMany({ where: { OR: [{ userId: user.id }, { email }] }, data: { email: null, ipAddress: null } }),
    prisma.marketingSuppression.upsert({
      where: { email },
      create: { email, reason: 'account_deleted' },
      update: {}
    })
  ];

  // Every profile the account holds is closed, whatever role it signed up as.
  {
    const vendor = await prisma.vendorProfile.findUnique({
      where: { userId: user.id },
      include: { documents: { select: { url: true } }, listings: { select: { imageKey: true, imageKeys: true } } }
    });
    if (vendor) {
      documentKeys.push(...vendor.documents.map((d) => d.url));
      imageKeys.push(...vendor.listings.flatMap((l) => [...(l.imageKey ? [l.imageKey] : []), ...(l.imageKeys ?? [])]));
      if (vendor.logoUrl) imageKeys.push(vendor.logoUrl);
      ops.push(
        prisma.vendorDocument.deleteMany({ where: { vendorId: vendor.id } }),
        prisma.vendorBankAccount.deleteMany({ where: { vendorId: vendor.id } }),
        // No more renewals: the saved card is dropped and the subscription ends now.
        prisma.vendorSubscription.updateMany({
          where: { vendorId: vendor.id },
          data: { status: 'EXPIRED', accessUntil: new Date(), cancelAtPeriodEnd: true, authorizationCode: null, cardLast4: null, cardBrand: null, cardExpiry: null }
        }),
        prisma.gasListing.updateMany({ where: { vendorId: vendor.id }, data: { inStock: false, imageKey: null, imageKeys: [] } }),
        prisma.serviceListing.updateMany({ where: { vendorId: vendor.id }, data: { isActive: false, imageKey: null } }),
        prisma.branch.updateMany({ where: { vendorId: vendor.id }, data: { isActive: false } }),
        // The business is gone, so is its team.
        prisma.vendorStaff.updateMany({
          where: { vendorId: vendor.id, status: { not: 'REVOKED' } },
          data: { status: 'REVOKED', tokenHash: null, revokedAt: new Date() }
        }),
        // The business name stays: customers' past orders still show who they bought from.
        prisma.vendorProfile.update({ where: { id: vendor.id }, data: { phone: '', bio: null, logoUrl: null, rcNumber: null } })
      );
    }
  }

  // Every profile the account holds is closed, whatever role it signed up as.
  {
    ops.push(
      prisma.riderBankAccount.deleteMany({ where: { rider: { userId: user.id } } }),
      prisma.riderProfile.updateMany({
        where: { userId: user.id },
        data: {
          phone: '',
          vehicleType: null,
          plateNumber: null,
          lat: null,
          lng: null,
          status: 'REJECTED',
          companyId: null,
          approvedViaCompany: false
        }
      })
    );
  }

  // Every profile the account holds is closed, whatever role it signed up as.
  {
    ops.push(
      // Staff places held at other businesses.
      prisma.vendorStaff.updateMany({
        where: { userId: user.id },
        data: { status: 'REVOKED', tokenHash: null, revokedAt: new Date(), email: `deleted-${user.id}@deleted.invalid` }
      })
    );
  }

  // Every profile the account holds is closed, whatever role it signed up as.
  {
    const company = await prisma.logisticsCompany.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (company) {
      ops.push(
        // Riders who were approved only by joining go back to PENDING; independents keep working.
        prisma.riderProfile.updateMany({
          where: { companyId: company.id, approvedViaCompany: true },
          data: { status: 'PENDING', approvedViaCompany: false, companyId: null }
        }),
        prisma.riderProfile.updateMany({ where: { companyId: company.id }, data: { companyId: null } }),
        prisma.fleetInvite.deleteMany({ where: { companyId: company.id } }),
        prisma.companyBankAccount.deleteMany({ where: { companyId: company.id } }),
        prisma.logisticsCompany.update({
          where: { id: company.id },
          data: { status: 'REJECTED', phone: '', address: '' }
        })
      );
    }
  }

  ops.push(
    prisma.user.update({
      where: { id: user.id },
      data: {
        email: `deleted-${user.id}@deleted.invalid`,
        name: 'Deleted user',
        activeVendorStaffId: null,
        phone: null,
        devicePhone: null,
        avatarUrl: null,
        password: randomPassword,
        passwordSet: false,
        googleId: null,
        appleId: null,
        appleRefreshToken: null,
        marketingOptIn: false,
        marketingConsentAt: null,
        marketingConsentSource: null,
        analyticsOptIn: false,
        lastActiveAt: null,
        isSuspended: true,
        emailVerified: false,
        otpCodeHash: null,
        otpPurpose: null,
        otpExpiresAt: null,
        pushEnabled: false,
        emailNotifEnabled: false,
        smsAlertsEnabled: false,
        referralCode: null,
        freeDeliveryCredits: 0,
        phoneVerifiedAt: null,
        pendingPhone: null,
        phoneOtpHash: null,
        // What they told us about themselves and where they are (data framework §4.1).
        customerCategory: null,
        state: null,
        lga: null,
        city: null,
        area: null,
        signupSource: null,
        signupCampaign: null
      }
    })
  );

  await prisma.$transaction(ops);

  // After commit, best effort: a leftover object is harmless, a failed delete must not undo the erasure.
  // Sign in with Apple accounts also have their Apple grant revoked (App Store 5.1.1(v)).
  await Promise.all([
    ...documentKeys.map(deleteDocument),
    ...imageKeys.map(deleteImage),
    revokeAppleGrant(user.appleRefreshToken).catch(() => false)
  ]);
}
