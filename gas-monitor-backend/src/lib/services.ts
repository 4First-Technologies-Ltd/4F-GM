import { z } from 'zod';
import { randomUUID, timingSafeEqual } from 'crypto';
// Type-only: loading @prisma/client at runtime reads .env, which this module must not do on import.
import type { Prisma, ServiceCategory, ServiceRequestStatus } from '@prisma/client';
import { prisma } from './prisma';
import { liveVendorWhere } from './billing';
import { getOrCreateSettings } from './settings';
import { haversineKm, newDeliveryPin } from './dispatch';
import { geocodeAddress } from './geocode';
import { createTicket } from './tickets';
import { sendExpoPush } from './expoPush';
import { getGateway, GatewayError, resolveGateway } from './gateways';
import { publicImageUrl } from './storage';
import { featuredVendorSelect, isFeatured, stripFeaturedInputs } from './featured';

/**
 * Services (installation, leak checks, repairs) booked through the app.
 *
 * Only the call-out fee is paid in the app; the work itself is agreed and paid on site. The
 * platform keeps `serviceCalloutCommissionPercent` (7 %, admin setting, frozen on each booking);
 * the provider is credited the rest as an Earning (paid out through the normal Payouts) once the
 * visit is completed with the customer's 4-digit PIN.
 *
 * PENDING_PAYMENT → REQUESTED (paid) → ACCEPTED → IN_PROGRESS → COMPLETED.
 * A paid booking the provider declines, or that is cancelled before completion, opens a HIGH
 * refund ticket for the admins (no automatic refunds, as with orders). Unpaid bookings expire.
 * Every transition is a compare-and-set on the status.
 */

export const SERVICE_CATEGORIES = ['INSTALLATION', 'LEAK_CHECK', 'CYLINDER_REPAIR', 'REGULATOR_REPAIR', 'COOKER_REPAIR', 'MAINTENANCE', 'OTHER'] as const satisfies readonly ServiceCategory[];

export const SERVICE_CATEGORY_LABEL: Record<ServiceCategory, string> = {
  INSTALLATION: 'Installation',
  LEAK_CHECK: 'Leak check',
  CYLINDER_REPAIR: 'Cylinder repair',
  REGULATOR_REPAIR: 'Regulator repair',
  COOKER_REPAIR: 'Cooker repair',
  MAINTENANCE: 'Maintenance',
  OTHER: 'Other'
};

export const MIN_CALLOUT_FEE = 500;
export const MAX_CALLOUT_FEE = 200_000;
const UNPAID_TTL_MS = 60 * 60_000;
const PIN_MAX_TRIES = 5;
const PIN_LOCK_MS = 15 * 60_000;

export class ServiceError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'SERVICE_ERROR') {
    super(message);
  }
}

// ── Listings ───────────────────────────────────────────────────────────────────

export const serviceSchema = z.object({
  /** Older clients: one branch (null = the whole business). */
  branchId: z.string().uuid().nullable().optional(),
  /** The branches it is offered from; empty = the whole business. Wins over branchId. */
  branchIds: z.array(z.string().uuid()).max(50).optional(),
  category: z.enum(SERVICE_CATEGORIES, { error: 'Choose what kind of service this is' }),
  title: z.string().trim().min(3, 'Give the service a name').max(100),
  description: z.string().trim().max(2000).optional(),
  calloutFee: z.number().int('Whole naira').min(MIN_CALLOUT_FEE, `The call-out fee is at least ₦${MIN_CALLOUT_FEE}`).max(MAX_CALLOUT_FEE),
  pricingNote: z.string().trim().max(120).optional(),
  areas: z.array(z.string().trim().min(2).max(60)).max(20).optional(),
  radiusKm: z.number().min(1).max(500).nullable().optional(),
  imageKey: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional()
});
export const servicePatchSchema = serviceSchema.partial();

/** Services customers can see and book: active, from a live business (approved, not suspended, billing in order). */
export function publicServiceWhere(now = new Date()): Prisma.ServiceListingWhereInput {
  return {
    isActive: true,
    vendor: liveVendorWhere(now),
    // The whole business (no branches), or at least one of its branches open and not suspended.
    OR: [{ branches: { none: {} } }, { branches: { some: { branch: { isActive: true, suspendedAt: null } } } }]
  };
}

const BRANCH_FIELDS = { id: true, name: true, isMain: true, address: true, city: true, state: true, lat: true, lng: true, isActive: true, suspendedAt: true } as const;
type ServiceBranch = { id: string; name: string; isMain: boolean; address: string; city: string | null; state: string | null; lat: number | null; lng: number | null; isActive: boolean; suspendedAt: Date | null };

/** The service's open branches (none = the whole business). */
export const liveBranches = (links: { branch: ServiceBranch }[]) => links.map((l) => l.branch).filter((b) => b.isActive && !b.suspendedAt);

/** The branch nearest a point; without a point (or positions), the first. Null when there are none. */
export function nearestBranch<B extends { lat: number | null; lng: number | null }>(branches: B[], at?: { lat: number; lng: number } | null): B | null {
  if (branches.length === 0) return null;
  if (!at) return branches[0];
  let best: B | null = null;
  let bestKm = Infinity;
  for (const b of branches) {
    if (b.lat == null || b.lng == null) continue;
    const km = haversineKm(at, { lat: b.lat, lng: b.lng });
    if (km < bestKm) {
      bestKm = km;
      best = b;
    }
  }
  return best ?? branches[0];
}

export const publicServiceSelect = {
  id: true,
  category: true,
  title: true,
  description: true,
  calloutFee: true,
  pricingNote: true,
  areas: true,
  radiusKm: true,
  imageKey: true,
  featuredUntil: true,
  createdAt: true,
  branches: { select: { branch: { select: BRANCH_FIELDS } } },
  vendor: { select: { id: true, businessName: true, businessAddress: true, city: true, state: true, lat: true, lng: true, logoUrl: true, rcNumber: true, ...featuredVendorSelect } }
} satisfies Prisma.ServiceListingSelect;

type PublicServiceRow = Prisma.ServiceListingGetPayload<{ select: typeof publicServiceSelect }>;

/**
 * The row as the public sees it, with `branch` = the open branch nearest the viewer (else the
 * first; null = the whole business), which is what older clients and the distance sort read.
 */
export function withNearestBranch(row: PublicServiceRow, at?: { lat: number; lng: number } | null) {
  const open = liveBranches(row.branches);
  const near = nearestBranch(open, at);
  const pub = (b: ServiceBranch) => ({ id: b.id, name: b.name, isMain: b.isMain, address: b.address, city: b.city, state: b.state, lat: b.lat, lng: b.lng });
  return { ...row, branch: near ? pub(near) : null, branches: open.map(pub) };
}

/** Keys become URLs; the RC number becomes a verified flag and never leaves the server. */
export function toPublicService(row: ReturnType<typeof withNearestBranch>, now = new Date()) {
  const { imageKey, vendor, featuredUntil, ...s } = row;
  const { rcNumber, logoUrl, ...v } = vendor;
  return {
    ...s,
    featured: isFeatured({ featuredUntil, vendor }, now),
    categoryLabel: SERVICE_CATEGORY_LABEL[s.category],
    imageUrl: publicImageUrl(imageKey),
    vendor: { ...stripFeaturedInputs(v), logoUrl: publicImageUrl(logoUrl), verified: !!rcNumber }
  };
}

// ── Booking and payment ────────────────────────────────────────────────────────

export const bookingSchema = z.object({
  address: z.string().trim().min(5, 'Enter the address for the visit').max(300),
  preferredTime: z.string().trim().min(2, 'Say when suits you').max(120),
  notes: z.string().trim().max(500).optional(),
  paymentProvider: z.string().optional(),
  // The app intercepts the fake callback in its WebView; the website comes back to the booking.
  platform: z.enum(['app', 'web']).default('web')
});

const webBase = () => (process.env.WEB_APP_URL ?? 'https://4fgmonitor.com').replace(/\/+$/, '');
const APP_CALLBACK = 'https://4fgmonitor.app.local/payment-callback';

/** Pure rule (tested): the provider's credit and the platform's share of a call-out fee. */
export function splitCallout(fee: number, commissionPercent: number) {
  const commission = Math.round(((fee * commissionPercent) / 100) * 100) / 100;
  return { gross: fee, commissionPercent, commission, net: Math.round((fee - commission) * 100) / 100 };
}

/** Creates the booking and opens its call-out-fee payment. */
export async function bookService(customerId: string, serviceId: string, input: z.infer<typeof bookingSchema>) {
  const service = await prisma.serviceListing.findFirst({
    where: { id: serviceId, ...publicServiceWhere() },
    select: {
      id: true,
      title: true,
      calloutFee: true,
      vendorId: true,
      vendor: { select: { businessName: true, userId: true } },
      branches: { select: { branch: { select: BRANCH_FIELDS } } }
    }
  });
  if (!service) throw new ServiceError('This service is not available right now', 404, 'NOT_FOUND');
  const customer = await prisma.user.findUnique({ where: { id: customerId }, select: { email: true, name: true, phone: true } });
  if (!customer) throw new ServiceError('Account not found', 404, 'NOT_FOUND');
  if (service.vendor.userId === customerId) throw new ServiceError('You cannot book your own service', 409, 'OWN_SERVICE');
  const gateway = resolveGateway(input.paymentProvider);
  if (!gateway) throw new ServiceError('That payment method is not available', 400, 'GATEWAY');

  // The branch that serves the visit: the service's open branch nearest the address (located by
  // the geocoder when there are several to choose from), else the first. None = the whole business.
  const open = liveBranches(service.branches);
  const at = open.length > 1 ? await geocodeAddress(input.address) : null;
  const servingBranch = nearestBranch(open, at);

  const settings = await getOrCreateSettings();
  const request = await prisma.serviceRequest.create({
    data: {
      serviceId: service.id,
      vendorId: service.vendorId,
      branchId: servingBranch?.id ?? null,
      customerId,
      address: input.address,
      preferredTime: input.preferredTime,
      notes: input.notes || null,
      calloutFee: service.calloutFee,
      commissionPercent: settings.serviceCalloutCommissionPercent,
      completionPin: newDeliveryPin(),
      paymentProvider: gateway.id
    }
  });
  try {
    const started = await gateway.initialize({
      reference: `SVC-${request.id}`,
      amountNaira: service.calloutFee,
      customer: { email: customer.email, name: customer.name, phone: customer.phone },
      callbackUrl: input.platform === 'app' ? APP_CALLBACK : `${webBase()}/services/requests/${request.id}`,
      meta: { orderId: request.id, supplierName: service.vendor.businessName, cylinderSize: `Call-out: ${service.title}`.slice(0, 100) }
    });
    await prisma.serviceRequest.update({ where: { id: request.id }, data: { paymentRef: started.reference } });
    return { requestId: request.id, reference: started.reference, authorizationUrl: started.authorizationUrl, amount: service.calloutFee };
  } catch (err) {
    await prisma.serviceRequest.delete({ where: { id: request.id } }).catch(() => {});
    throw new ServiceError(err instanceof GatewayError ? err.message : 'Could not start the payment', 502, 'GATEWAY');
  }
}

async function notify(userIds: (string | null | undefined)[], title: string, body: string, requestId: string) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  try {
    await prisma.notification.createMany({ data: ids.map((userId) => ({ userId, title, body, kind: 'SERVICE', refId: requestId })) });
    const tokens = await prisma.pushToken.findMany({ where: { userId: { in: ids }, user: { pushEnabled: true } }, select: { token: true } });
    if (tokens.length) await sendExpoPush(tokens, title, body, { kind: 'SERVICE', requestId }, 'service');
  } catch (err) {
    console.warn('[services] notice failed', { requestId, err: (err as Error).message });
  }
}

const shortRef = (id: string) => id.slice(0, 8).toUpperCase();

/** Checks the call-out fee with the booking's own gateway and moves it to REQUESTED once (compare-and-set). */
export async function verifyServicePayment(reference: string, customerId?: string): Promise<'paid' | 'pending' | 'failed'> {
  const r = await prisma.serviceRequest.findFirst({
    where: { paymentRef: reference, ...(customerId ? { customerId } : {}) },
    select: { id: true, status: true, calloutFee: true, paymentProvider: true, vendor: { select: { userId: true } }, service: { select: { title: true } } }
  });
  if (!r) throw new ServiceError('Booking not found', 404, 'NOT_FOUND');
  if (r.status !== 'PENDING_PAYMENT' && r.status !== 'EXPIRED') return r.status === 'CANCELLED' || r.status === 'DECLINED' ? 'failed' : 'paid';
  const gateway = getGateway(r.paymentProvider);
  if (!gateway) throw new ServiceError('Verification failed', 502, 'GATEWAY');
  let result;
  try {
    result = await gateway.verify(reference, r.calloutFee);
  } catch (err) {
    throw new ServiceError(err instanceof GatewayError ? err.message : 'Verification failed', 502, 'GATEWAY');
  }
  if (result.state === 'pending') return 'pending';
  if (result.state !== 'paid') return 'failed';
  // A late payment revives an expired booking, as with orders.
  const { count } = await prisma.serviceRequest.updateMany({
    where: { id: r.id, status: { in: ['PENDING_PAYMENT', 'EXPIRED'] } },
    data: { status: 'REQUESTED', paidAt: new Date(), paymentStatus: result.status ?? 'success', closedAt: null, closeReason: null }
  });
  if (count === 1) {
    await notify([r.vendor.userId], 'New service request', `Booking ${shortRef(r.id)} for ${r.service.title} is paid. Accept it or decline it.`, r.id);
  }
  return 'paid';
}

// ── The visit ──────────────────────────────────────────────────────────────────

const requestPeople = {
  id: true,
  status: true,
  calloutFee: true,
  commissionPercent: true,
  paymentProvider: true,
  paymentRef: true,
  vendorId: true,
  completionPin: true,
  pinAttempts: true,
  pinLockedUntil: true,
  customer: { select: { id: true, name: true, email: true } },
  vendor: { select: { userId: true, businessName: true } },
  service: { select: { title: true } }
} as const;

async function loadForVendor(vendorId: string, id: string) {
  const r = await prisma.serviceRequest.findFirst({ where: { id, vendorId }, select: requestPeople });
  if (!r) throw new ServiceError('Booking not found', 404, 'NOT_FOUND');
  return r;
}

async function move(id: string, from: ServiceRequestStatus[], data: Prisma.ServiceRequestUpdateManyMutationInput, wrong: string) {
  const { count } = await prisma.serviceRequest.updateMany({ where: { id, status: { in: from } }, data });
  if (count === 0) throw new ServiceError(wrong, 409, 'INVALID_STATUS');
}

async function refundTicket(r: Awaited<ReturnType<typeof loadForVendor>>, why: string) {
  try {
    await createTicket({
      subject: `Refund needed: service booking ${shortRef(r.id)} (${why})`,
      message: [
        `Service booking ${r.id} (${r.service.title} from ${r.vendor.businessName}) had its call-out fee of ₦${r.calloutFee.toLocaleString('en-NG')} paid via ${r.paymentProvider}, ref ${r.paymentRef ?? 'n/a'}.`,
        `It was ${why} before the visit was completed.`,
        'Refund the customer the call-out fee in full, then reply to them on this ticket and resolve it.'
      ].join('\n\n'),
      requesterName: r.customer.name,
      requesterEmail: r.customer.email,
      channel: 'ADMIN',
      category: 'PAYMENT',
      priority: 'HIGH',
      author: 'SYSTEM'
    });
  } catch (err) {
    console.error('[services] refund ticket could not be opened', { requestId: r.id, err });
  }
}

export async function acceptRequest(vendorId: string, id: string) {
  const r = await loadForVendor(vendorId, id);
  await move(id, ['REQUESTED'], { status: 'ACCEPTED', acceptedAt: new Date() }, 'Only a paid, new request can be accepted');
  await notify([r.customer.id], 'Service visit accepted', `${r.vendor.businessName} accepted your ${r.service.title} booking and will be in touch about the visit.`, id);
}

export async function declineRequest(vendorId: string, id: string, reason?: string) {
  const r = await loadForVendor(vendorId, id);
  await move(id, ['REQUESTED'], { status: 'DECLINED', closedAt: new Date(), closeReason: reason ?? null }, 'Only a new request can be declined');
  await refundTicket(r, 'declined by the provider');
  await notify([r.customer.id], 'Service request declined', `${r.vendor.businessName} cannot take your ${r.service.title} booking. Your call-out fee will be refunded.`, id);
}

export async function startVisit(vendorId: string, id: string) {
  const r = await loadForVendor(vendorId, id);
  await move(id, ['ACCEPTED'], { status: 'IN_PROGRESS', startedAt: new Date() }, 'Accept the request before starting the visit');
  await notify([r.customer.id], 'Your service visit has started', `${r.vendor.businessName} is on site for ${r.service.title}. Give them your PIN when the visit is done.`, id);
}

/** The provider cancels an accepted booking before it is completed: refund ticket. */
export async function providerCancel(vendorId: string, id: string, reason: string) {
  const r = await loadForVendor(vendorId, id);
  await move(id, ['ACCEPTED', 'IN_PROGRESS'], { status: 'CANCELLED', closedAt: new Date(), closeReason: reason }, 'This booking can no longer be cancelled');
  await refundTicket(r, 'cancelled by the provider');
  await notify([r.customer.id], 'Service visit cancelled', `${r.vendor.businessName} cancelled your ${r.service.title} booking. Your call-out fee will be refunded.`, id);
}

/** The customer cancels before the provider accepts: unpaid simply closes; paid opens a refund ticket. */
export async function customerCancel(customerId: string, id: string) {
  const r = await prisma.serviceRequest.findFirst({ where: { id, customerId }, select: requestPeople });
  if (!r) throw new ServiceError('Booking not found', 404, 'NOT_FOUND');
  if (r.status === 'PENDING_PAYMENT') {
    await move(id, ['PENDING_PAYMENT'], { status: 'EXPIRED', closedAt: new Date(), closeReason: 'Cancelled before payment' }, 'This booking can no longer be cancelled');
    return;
  }
  await move(id, ['REQUESTED'], { status: 'CANCELLED', closedAt: new Date(), closeReason: 'Cancelled by the customer' }, 'The provider has accepted it: contact them or support to cancel');
  await refundTicket(r, 'cancelled by the customer');
  await notify([r.vendor.userId], 'Service request cancelled', `The customer cancelled booking ${shortRef(id)} for ${r.service.title}.`, id);
}

const pinMatches = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Completes the visit with the customer's PIN and credits the provider the call-out fee less commission. */
export async function completeVisit(vendorId: string, id: string, pin: string, now = new Date()) {
  const r = await loadForVendor(vendorId, id);
  if (r.status !== 'IN_PROGRESS') throw new ServiceError('Start the visit before completing it', 409, 'INVALID_STATUS');
  if (r.pinLockedUntil && r.pinLockedUntil > now) throw new ServiceError('Too many wrong PINs. Try again in a few minutes.', 429, 'PIN_LOCKED');
  if (!pinMatches(pin.trim(), r.completionPin)) {
    const tries = r.pinAttempts + 1;
    await prisma.serviceRequest.update({
      where: { id },
      data: tries >= PIN_MAX_TRIES ? { pinAttempts: 0, pinLockedUntil: new Date(now.getTime() + PIN_LOCK_MS) } : { pinAttempts: tries }
    });
    throw new ServiceError('That PIN is not right. Ask the customer for the 4 digits in their app.', 400, 'WRONG_PIN');
  }
  const split = splitCallout(r.calloutFee, r.commissionPercent);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.serviceRequest.updateMany({ where: { id, status: 'IN_PROGRESS' }, data: { status: 'COMPLETED', completedAt: now, pinAttempts: 0 } });
    if (count === 0) throw new ServiceError('This visit was already completed', 409, 'INVALID_STATUS');
    await tx.earning.create({
      data: {
        serviceRequestId: id,
        vendorId: r.vendorId,
        grossAmount: split.gross,
        commissionPercent: split.commissionPercent,
        commissionAmount: split.commission,
        netAmount: split.net
      }
    });
  });
  await notify([r.customer.id], 'Service visit completed', `Thanks for using ${r.vendor.businessName}. Your ${r.service.title} visit is complete.`, id);
}

// ── Background: confirm late payments, expire unpaid bookings ──────────────────

export async function runServicePayments(now = new Date()) {
  const pending = await prisma.serviceRequest.findMany({
    where: { status: 'PENDING_PAYMENT', paymentRef: { not: null }, createdAt: { lte: new Date(now.getTime() - 2 * 60_000), gte: new Date(now.getTime() - 48 * 3_600_000) } },
    select: { id: true, paymentRef: true, createdAt: true },
    take: 100
  });
  for (const p of pending) {
    let state: 'paid' | 'pending' | 'failed' = 'pending';
    try {
      state = await verifyServicePayment(p.paymentRef!);
    } catch {
      continue; // gateway did not answer: next pass
    }
    if (state !== 'paid' && now.getTime() - p.createdAt.getTime() > UNPAID_TTL_MS) {
      await prisma.serviceRequest.updateMany({
        where: { id: p.id, status: 'PENDING_PAYMENT' },
        data: { status: 'EXPIRED', closedAt: now, closeReason: 'Call-out fee not paid' }
      });
    }
  }
}

export function startServicePayments(): void {
  if (process.env.SERVICE_RECONCILE_ENABLED === 'false') return;
  const run = () => runServicePayments().catch((err) => console.error('[services] payment pass failed', { err: (err as Error).message }));
  setTimeout(run, 75_000).unref();
  setInterval(run, 5 * 60_000).unref();
}

/** A fresh id for a booking reference, exported for tests. */
export const newServiceRef = () => `SVC-${randomUUID()}`;
