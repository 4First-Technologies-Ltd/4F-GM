import { prisma } from './prisma';
import { publicImageUrl } from './storage';

/**
 * Data-subject access request (NDPA s.34, GoBuyMe's dataRights controller): a copy of
 * everything 4FG holds about the signed-in person, as one JSON document.
 *
 * Never included: passwords, tokens, one-time codes, provider ids, push tokens, the
 * stored Apple refresh token, gateway recipient codes or internal staff notes (CRM
 * notes and tags, internal ticket notes). Bank account numbers are masked to the last
 * four digits: the person knows them, and a stolen session should not be able to
 * download them in full. Delivery PINs are left out for the same reason.
 */

const last4 = (n: string | null | undefined) => (n ? `****${n.slice(-4)}` : null);

export async function exportUserData(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      devicePhone: true,
      avatarUrl: true,
      role: true,
      emailVerified: true,
      passwordSet: true,
      googleId: true,
      appleId: true,
      pushEnabled: true,
      emailNotifEnabled: true,
      smsAlertsEnabled: true,
      unitPreference: true,
      marketingOptIn: true,
      marketingConsentAt: true,
      marketingConsentSource: true,
      ageConfirmedAt: true,
      analyticsOptIn: true,
      lastActiveAt: true,
      phoneVerifiedAt: true,
      customerCategory: true,
      state: true,
      lga: true,
      city: true,
      area: true,
      signupChannel: true,
      signupSource: true,
      signupCampaign: true,
      household: true,
      createdAt: true,
      updatedAt: true
    }
  });
  if (!user) return null;

  const [
    addresses,
    legalAcceptances,
    orders,
    cylinderProfiles,
    savedListings,
    notifications,
    tickets,
    vendor,
    rider,
    company,
    managedBranches,
    devices,
    appEvents,
    chatMessages
  ] = await Promise.all([
    prisma.address.findMany({ where: { userId }, select: { label: true, fullAddress: true, isDefault: true, createdAt: true } }),
    prisma.legalAcceptance.findMany({
      where: { userId },
      select: { document: true, version: true, acceptedAt: true, ipAddress: true, userAgent: true },
      orderBy: { acceptedAt: 'asc' }
    }),
    prisma.order.findMany({
      where: { consumerId: userId },
      select: {
        id: true,
        supplierName: true,
        cylinderSize: true,
        quantity: true,
        totalAmount: true,
        deliveryFee: true,
        deliveryAddress: true,
        status: true,
        paymentProvider: true,
        paystackRef: true,
        createdAt: true,
        confirmedAt: true,
        deliveredAt: true
      },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.cylinderProfile.findMany({ where: { userId }, select: { name: true, sizeKg: true, customSizeLabel: true, isActive: true, createdAt: true } }),
    prisma.savedListing.findMany({ where: { userId }, select: { listingId: true, createdAt: true } }),
    prisma.notification.findMany({
      where: { userId },
      select: { title: true, body: true, readAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 1000
    }),
    prisma.ticket.findMany({
      where: { requesterId: userId },
      select: {
        number: true,
        subject: true,
        status: true,
        createdAt: true,
        // Staff's internal notes are not personal data about the requester's own messages.
        messages: { where: { internal: false }, select: { author: true, authorName: true, body: true, createdAt: true } }
      }
    }),
    prisma.vendorProfile.findUnique({
      where: { userId },
      select: {
        businessName: true,
        businessAddress: true,
        state: true,
        city: true,
        bio: true,
        phone: true,
        lat: true,
        lng: true,
        rcNumber: true,
        status: true,
        plan: true,
        createdAt: true,
        branches: { select: { name: true, address: true, city: true, state: true, phone: true, isActive: true } },
        bankAccount: { select: { bankName: true, accountName: true, accountNumber: true } },
        earnings: { select: { orderId: true, grossAmount: true, commissionAmount: true, netAmount: true, status: true, createdAt: true } },
        payouts: { select: { amount: true, status: true, reference: true, paidAt: true, createdAt: true } }
      }
    }),
    prisma.riderProfile.findUnique({
      where: { userId },
      select: {
        phone: true,
        vehicleType: true,
        plateNumber: true,
        status: true,
        isOnline: true,
        lastSeenAt: true,
        createdAt: true,
        company: { select: { companyName: true } },
        bankAccount: { select: { bankName: true, accountName: true, accountNumber: true } },
        earnings: { select: { orderId: true, amount: true, status: true, paidAt: true, createdAt: true } },
        orders: { select: { id: true, status: true, deliveryAddress: true, pickedUpAt: true, deliveredAt: true } }
      }
    }),
    prisma.logisticsCompany.findUnique({
      where: { userId },
      select: { companyName: true, address: true, state: true, city: true, phone: true, status: true, createdAt: true, bankAccount: { select: { bankName: true, accountName: true, accountNumber: true } } }
    }),
    prisma.vendorStaff.findMany({
      where: { userId },
      select: {
        status: true,
        createdAt: true,
        allBranches: true,
        vendor: { select: { businessName: true } },
        role: { select: { name: true, permissions: true } },
        branches: { select: { branch: { select: { name: true } } } }
      }
    }),
    prisma.device.findMany({
      where: { OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
      select: { id: true, nickname: true, createdAt: true }
    }),
    prisma.appEvent.count({ where: { userId } }),
    prisma.orderMessage.findMany({ where: { senderId: userId }, select: { orderId: true, body: true, createdAt: true }, orderBy: { createdAt: 'asc' } })
  ]);

  const { googleId, appleId, passwordSet, avatarUrl, ...account } = user;
  const mask = <T extends { accountNumber: string } | null>(b: T) => (b ? { ...b, accountNumber: last4(b.accountNumber) } : null);

  return {
    exportedAt: new Date().toISOString(),
    about:
      'Everything 4FG Smart Gas Monitor holds about you. Passwords, sign-in tokens and codes are never included, and bank account numbers are shortened to the last four digits. To correct or delete anything, contact support or delete your account in the app.',
    account: {
      ...account,
      avatarUrl: publicImageUrl(avatarUrl),
      signInMethods: { password: passwordSet, google: !!googleId, apple: !!appleId }
    },
    legalAcceptances,
    addresses,
    orders,
    cylinderProfiles,
    savedListings,
    notifications,
    supportTickets: tickets,
    vendor: vendor ? { ...vendor, bankAccount: mask(vendor.bankAccount) } : null,
    rider: rider ? { ...rider, bankAccount: mask(rider.bankAccount) } : null,
    logisticsCompany: company ? { ...company, bankAccount: mask(company.bankAccount) } : null,
    branchManagerOf: managedBranches,
    monitors: devices,
    chatMessagesSent: chatMessages,
    usageAnalytics: { eventsStored: appEvents, note: 'App screens opened and similar events, without content. You can switch this off in Privacy settings.' }
  };
}
