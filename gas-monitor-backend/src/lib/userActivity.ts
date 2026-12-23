import type { NextFunction, Request, Response } from 'express';
import type { Prisma, Role } from '@prisma/client';
import { prisma } from './prisma';
import { byEmail } from './auth';

/**
 * Who did what, for everyone who is not an admin: customers, vendors, branch
 * managers, riders and logistics companies. Admin actions stay in audit_logs
 * (lib/audit.ts); this is its counterpart, shown on the admin Audit log page under
 * "User activity".
 *
 * One middleware (`userActivityMiddleware`, mounted before the API routes) looks at
 * every finished request and records it when it matches a rule in ACTIVITY_RULES
 * and succeeded. Handlers need no changes, and the whole list of what is recorded
 * lives here. Only significant actions are listed: no page views, chat lines,
 * location pings or saved items.
 *
 * Nothing secret is ever written: summaries are built from route parameters and a
 * few named fields (never the whole body), so passwords, PINs, codes, tokens and
 * bank numbers cannot end up here. Writing never throws and never delays the response.
 */

export type ActivityClient = 'app' | 'web' | null;

export interface ActivityEntry {
  userId: string;
  /** The capacity the person acted in. Omitted = their current role. */
  role?: Role;
  action: string;
  resource: string;
  resourceId?: string | null;
  summary: string;
  metadata?: Prisma.InputJsonValue;
  client?: ActivityClient;
  ipAddress?: string | null;
  /** The business it was done for (vendor staff roles), for the owner's activity log. */
  vendorId?: string | null;
}

/** Browsers send "Mozilla/…"; the app's network stack (okhttp, CFNetwork) does not. */
export function clientOf(req: Request): ActivityClient {
  const ua = req.get('user-agent') ?? '';
  if (!ua) return null;
  return /mozilla/i.test(ua) ? 'web' : 'app';
}

/** Append one entry. The person's name, email and role are copied at the time. */
export async function writeUserActivity(entry: ActivityEntry, snapshot?: { name: string; email: string; role: Role }): Promise<void> {
  try {
    const who =
      snapshot ??
      (await prisma.user.findUnique({ where: { id: entry.userId }, select: { name: true, email: true, role: true, lastActiveRole: true } }).then(
        (u) => (u ? { name: u.name, email: u.email, role: u.lastActiveRole ?? u.role } : null)
      ));
    if (!who) return;
    await prisma.userActivityLog.create({
      data: {
        userId: entry.userId,
        actorName: who.name,
        actorEmail: who.email,
        actorRole: entry.role ?? who.role,
        action: entry.action,
        resource: entry.resource,
        resourceId: entry.resourceId ?? null,
        summary: entry.summary.slice(0, 500),
        metadata: entry.metadata,
        client: entry.client ?? null,
        ipAddress: entry.ipAddress ?? null,
        vendorId: entry.vendorId ?? null
      }
    });
  } catch (err) {
    console.error('[activity] could not record user activity', { action: entry.action, err: (err as Error).message });
  }
}

// ── What is recorded ──────────────────────────────────────────────────────────

interface Ctx {
  /** Path parameters captured by the rule's pattern, in order. */
  p: string[];
  /** The request body. Read named fields only. */
  body: Record<string, unknown>;
  /** The JSON the handler answered with, when it answered with JSON. */
  result: Record<string, any>;
}

interface Rule {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  pattern: RegExp;
  action: string | ((c: Ctx) => string | null);
  resource: string;
  role?: Role;
  resourceId?: (c: Ctx) => string | null | undefined;
  summary: (c: Ctx) => string;
  /** Who acted when the request carries no token (sign-in, sign-up). */
  actor?: 'result-user' | 'body-email';
  /** Record these failure statuses too (e.g. a wrong password). Default: 2xx only. */
  alsoOn?: number[];
}

const short = (id: unknown) => (typeof id === 'string' && id ? `#${id.slice(0, 8)}` : '');
const str = (v: unknown, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const naira = (v: unknown) => (typeof v === 'number' ? ` for ₦${Math.round(v).toLocaleString('en-NG')}` : '');
/** Which fields changed, never their values. */
const fieldsOf = (body: Record<string, unknown>, hidden: string[] = []) => {
  const keys = Object.keys(body ?? {}).filter((k) => !hidden.includes(k));
  return keys.length ? `: ${keys.join(', ')}` : '';
};
const humanRole = (r: unknown) => (typeof r === 'string' ? r.toLowerCase().replace(/_/g, ' ') : 'an account');
const ID = '([^/]+)';
const at = (path: string) => new RegExp(`^${path}/?$`);

const SECRET_FIELDS = ['password', 'currentPassword', 'pin', 'otp', 'code', 'idToken', 'identityToken', 'authorizationCode', 'accountNumber'];

export const ACTIVITY_RULES: Rule[] = [
  // ── Account ──
  { method: 'POST', pattern: at('/api/auth/register'), action: 'SIGNED_UP', resource: 'account', actor: 'body-email',
    summary: (c) => `Signed up as ${humanRole(c.body.role ?? 'CONSUMER')}` },
  { method: 'POST', pattern: at('/api/auth/verify-otp'), action: 'EMAIL_VERIFIED', resource: 'account', actor: 'result-user',
    summary: () => 'Verified their email address' },
  { method: 'POST', pattern: at('/api/auth/login'), resource: 'account', actor: 'body-email', alsoOn: [401, 403],
    action: (c) => (c.result.accessToken ? 'SIGNED_IN' : 'SIGN_IN_FAILED'),
    summary: (c) =>
      c.result.accessToken
        ? 'Signed in with email and password'
        : c.result.code === 'EMAIL_NOT_VERIFIED'
          ? 'Sign-in refused: email not verified'
          : c.result.code === 'ACCOUNT_SUSPENDED'
            ? 'Sign-in refused: account suspended'
            : 'Sign-in failed: wrong password' },
  { method: 'POST', pattern: at('/api/auth/(google|apple)'), resource: 'account', actor: 'result-user',
    action: (c) => (c.result.isNewAccount ? 'SIGNED_UP' : 'SIGNED_IN'),
    summary: (c) => `${c.result.isNewAccount ? 'Created an account' : 'Signed in'} with ${c.p[0] === 'google' ? 'Google' : 'Apple'}` },
  { method: 'POST', pattern: at('/api/auth/reset-password'), action: 'PASSWORD_RESET', resource: 'account', actor: 'body-email',
    summary: () => 'Reset their password with an emailed code' },
  { method: 'POST', pattern: at('/api/auth/switch-role'), action: 'ROLE_SWITCHED', resource: 'account',
    summary: (c) => `Switched to ${humanRole(c.body.role)}` },
  { method: 'PATCH', pattern: at('/api/auth/me'), action: 'PROFILE_UPDATED', resource: 'account',
    summary: (c) => `Updated their profile${fieldsOf(c.body)}` },
  { method: 'PUT', pattern: at('/api/auth/me/household'), action: 'HOUSEHOLD_UPDATED', resource: 'account',
    summary: () => 'Updated their household profile' },
  { method: 'POST', pattern: at('/api/safety/incidents'), action: 'SAFETY_REPORTED', resource: 'safety_incident',
    resourceId: (c) => (c.result as { incident?: { id?: string } }).incident?.id ?? null,
    summary: (c) => `Reported a safety concern #${(c.result as { incident?: { number?: number } }).incident?.number ?? ''}` },
  { method: 'POST', pattern: at('/api/auth/me/phone/verify'), action: 'PHONE_VERIFIED', resource: 'account',
    summary: () => 'Verified their phone number' },
  { method: 'GET', pattern: at('/api/auth/me/data'), action: 'DATA_EXPORTED', resource: 'account',
    summary: () => 'Downloaded a copy of their data' },
  { method: 'PUT', pattern: at('/api/bank/account'), action: 'BANK_ACCOUNT_CHANGED', resource: 'bank_account',
    summary: () => 'Changed their payout bank account' },
  // DELETE /api/auth/me is recorded by the route itself, before the account is anonymised.

  // ── Orders (customer) ──
  { method: 'POST', pattern: at('/api/orders/initialize'), action: 'ORDER_PLACED', resource: 'order', role: 'CONSUMER',
    resourceId: (c) => c.result.orderId, summary: (c) => `Placed order ${short(c.result.orderId)}${naira(c.result.amount)}` },
  { method: 'POST', pattern: at(`/api/orders/${ID}/review`), action: 'ORDER_REVIEWED', resource: 'order', role: 'CONSUMER',
    resourceId: (c) => c.p[0], summary: (c) => `Rated order ${short(c.p[0])}` },
  { method: 'POST', pattern: at(`/api/orders/${ID}/product-reviews`), action: 'PRODUCTS_REVIEWED', resource: 'order', role: 'CONSUMER',
    resourceId: (c) => c.p[0], summary: (c) => `Rated products from order ${short(c.p[0])}` },
  { method: 'POST', pattern: at(`/api/services/${ID}/book`), action: 'SERVICE_BOOKED', resource: 'service_request', role: 'CONSUMER',
    resourceId: (c) => c.result.requestId, summary: (c) => `Booked service ${short(c.p[0])}${naira(c.result.amount)} call-out` },
  { method: 'POST', pattern: at(`/api/services/requests/${ID}/cancel`), action: 'SERVICE_BOOKING_CANCELLED', resource: 'service_request', role: 'CONSUMER',
    resourceId: (c) => c.p[0], summary: (c) => `Cancelled service booking ${short(c.p[0])}` },

  // ── Vendor ──
  { method: 'POST', pattern: at('/api/vendor/profile'), action: 'BUSINESS_PROFILE_SAVED', resource: 'vendor', role: 'VENDOR',
    summary: (c) => `Saved business profile${str(c.body.businessName) ? ` "${str(c.body.businessName)}"` : ''}` },
  { method: 'PATCH', pattern: at('/api/vendor/profile'), action: 'BUSINESS_PROFILE_UPDATED', resource: 'vendor', role: 'VENDOR',
    summary: (c) => `Updated business profile${fieldsOf(c.body)}` },
  { method: 'PATCH', pattern: at('/api/vendor/plan'), action: 'PLAN_CHANGED', resource: 'vendor', role: 'VENDOR',
    summary: (c) => `Changed partner plan to ${str(c.body.plan) || 'another plan'}` },
  { method: 'POST', pattern: at('/api/vendor/listings'), action: 'LISTING_CREATED', resource: 'listing', role: 'VENDOR',
    resourceId: (c) => c.result.listing?.id,
    summary: (c) => `Created listing ${str(c.result.listing?.title) || str(c.result.listing?.customName) || str(c.result.listing?.gasType)} ${short(c.result.listing?.id)}`.trim() },
  { method: 'PATCH', pattern: at(`/api/vendor/listings/${ID}`), action: 'LISTING_UPDATED', resource: 'listing', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Updated listing ${short(c.p[0])}${fieldsOf(c.body)}` },
  { method: 'DELETE', pattern: at(`/api/vendor/listings/${ID}`), action: 'LISTING_DELETED', resource: 'listing', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Deleted listing ${short(c.p[0])}` },
  { method: 'POST', pattern: at(`/api/vendor/orders/${ID}/accept`), action: 'ORDER_ACCEPTED', resource: 'order', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Accepted order ${short(c.p[0])}` },
  { method: 'POST', pattern: at(`/api/vendor/orders/${ID}/reject`), action: 'ORDER_REJECTED', resource: 'order', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Rejected order ${short(c.p[0])}${str(c.body.reason) ? `: ${str(c.body.reason, 200)}` : ''}` },
  { method: 'PATCH', pattern: at(`/api/vendor/orders/${ID}`), action: 'ORDER_STATUS_CHANGED', resource: 'order', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Set order ${short(c.p[0])} to ${humanRole(c.body.status)}` },

  // ── Team (owner; vendor staff roles) ──
  { method: 'POST', pattern: at('/api/vendor/team/staff'), action: 'STAFF_INVITED', resource: 'vendor_staff', role: 'VENDOR',
    resourceId: (c) => c.result.staff?.id,
    summary: (c) => `Invited ${str(c.body.email) || 'someone'} as ${str(c.result.staff?.role?.name) || 'staff'} (${str(c.result.staff?.scope) || 'their branches'})` },
  { method: 'POST', pattern: at(`/api/vendor/team/staff/${ID}/resend`), action: 'STAFF_INVITE_RESENT', resource: 'vendor_staff', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Re-sent the invite to ${str(c.result.staff?.email) || short(c.p[0])}` },
  { method: 'PATCH', pattern: at(`/api/vendor/team/staff/${ID}`), action: 'STAFF_CHANGED', resource: 'vendor_staff', role: 'VENDOR',
    resourceId: (c) => c.p[0],
    summary: (c) => `Changed ${str(c.result.staff?.name) || str(c.result.staff?.email) || short(c.p[0])} to ${str(c.result.staff?.role?.name) || 'their role'} (${str(c.result.staff?.scope) || 'their branches'})` },
  { method: 'DELETE', pattern: at(`/api/vendor/team/staff/${ID}`), action: 'STAFF_REMOVED', resource: 'vendor_staff', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Removed staff member ${short(c.p[0])}` },
  { method: 'POST', pattern: at('/api/vendor/team/roles'), action: 'STAFF_ROLE_CREATED', resource: 'vendor_role', role: 'VENDOR',
    resourceId: (c) => c.result.role?.id, summary: (c) => `Created role "${str(c.result.role?.name) || str(c.body.name)}"` },
  { method: 'POST', pattern: at(`/api/vendor/team/roles/${ID}/copy`), action: 'STAFF_ROLE_CREATED', resource: 'vendor_role', role: 'VENDOR',
    resourceId: (c) => c.result.role?.id, summary: (c) => `Copied a role as "${str(c.result.role?.name)}"` },
  { method: 'PATCH', pattern: at(`/api/vendor/team/roles/${ID}`), action: 'STAFF_ROLE_CHANGED', resource: 'vendor_role', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Changed role "${str(c.result.role?.name) || short(c.p[0])}"${fieldsOf(c.body)}` },
  { method: 'DELETE', pattern: at(`/api/vendor/team/roles/${ID}`), action: 'STAFF_ROLE_REMOVED', resource: 'vendor_role', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Removed role ${short(c.p[0])}` },

  // ── Business support inbox (owner and staff with "Contact 4FG support") ──
  { method: 'POST', pattern: at('/api/vendor/support'), action: 'SUPPORT_TICKET_OPENED', resource: 'ticket',
    resourceId: (c) => c.result.ticket?.id, summary: (c) => `Opened support ticket #${c.result.ticket?.number ?? ''} "${str(c.body.subject)}"` },
  { method: 'POST', pattern: at(`/api/vendor/support/${ID}/messages`), action: 'SUPPORT_TICKET_REPLIED', resource: 'ticket',
    resourceId: (c) => c.p[0], summary: (c) => `Replied on support ticket #${c.result.ticket?.number ?? short(c.p[0])}` },

  // ── Branches and managers (owner) ──
  { method: 'POST', pattern: at('/api/vendor/branches'), action: 'BRANCH_CREATED', resource: 'branch', role: 'VENDOR',
    resourceId: (c) => c.result.branch?.id, summary: (c) => `Added branch "${str(c.result.branch?.name) || str(c.body.name)}"` },
  { method: 'PATCH', pattern: at(`/api/vendor/branches/${ID}`), action: 'BRANCH_UPDATED', resource: 'branch', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Updated branch ${str(c.result.branch?.name) || short(c.p[0])}${fieldsOf(c.body)}` },
  { method: 'POST', pattern: at(`/api/vendor/branches/${ID}/make-main`), action: 'BRANCH_MADE_MAIN', resource: 'branch', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Made ${str(c.result.branch?.name) || short(c.p[0])} the main branch` },
  { method: 'POST', pattern: at(`/api/vendor/branches/${ID}/deactivate`), action: 'BRANCH_CLOSED', resource: 'branch', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Closed branch ${str(c.result.branch?.name) || short(c.p[0])}` },
  { method: 'POST', pattern: at(`/api/vendor/branches/${ID}/reactivate`), action: 'BRANCH_REOPENED', resource: 'branch', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Reopened branch ${str(c.result.branch?.name) || short(c.p[0])}` },
  { method: 'POST', pattern: at(`/api/vendor/branches/${ID}/staff`), action: 'MANAGER_INVITED', resource: 'branch', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Invited ${str(c.body.email) || 'a manager'} to manage branch ${short(c.p[0])}` },
  { method: 'DELETE', pattern: at(`/api/vendor/branches/${ID}/staff/${ID}`), action: 'MANAGER_REMOVED', resource: 'branch', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Removed a manager from branch ${short(c.p[0])}` },

  // ── Services (provider) ──
  { method: 'POST', pattern: at('/api/vendor/services'), action: 'SERVICE_CREATED', resource: 'service', role: 'VENDOR',
    resourceId: (c) => c.result.service?.id, summary: (c) => `Created service "${str(c.result.service?.title) || str(c.body.title)}"` },
  { method: 'PATCH', pattern: at(`/api/vendor/services/${ID}`), action: 'SERVICE_UPDATED', resource: 'service', role: 'VENDOR',
    resourceId: (c) => c.p[0], summary: (c) => `Updated service ${short(c.p[0])}${fieldsOf(c.body)}` },
  { method: 'POST', pattern: at(`/api/vendor/services/requests/${ID}/(accept|decline|start|cancel|complete)`), resource: 'service_request', role: 'VENDOR',
    action: (c) =>
      ({ accept: 'SERVICE_REQUEST_ACCEPTED', decline: 'SERVICE_REQUEST_DECLINED', start: 'SERVICE_REQUEST_STARTED', cancel: 'SERVICE_REQUEST_CANCELLED', complete: 'SERVICE_REQUEST_COMPLETED' })[c.p[1]] ?? null,
    resourceId: (c) => c.p[0],
    summary: (c) => `${{ accept: 'Accepted', decline: 'Declined', start: 'Started', cancel: 'Cancelled', complete: 'Completed' }[c.p[1]] ?? 'Updated'} service booking ${short(c.p[0])}` },

  // ── Billing (subscription businesses) ──
  { method: 'POST', pattern: at('/api/vendor/billing/(trial|checkout|plan|cancel|resume|remove-card)'), resource: 'subscription', role: 'VENDOR',
    action: (c) => ({ trial: 'TRIAL_STARTED', checkout: 'SUBSCRIPTION_CHECKOUT_STARTED', plan: 'SUBSCRIPTION_PLAN_CHANGED', cancel: 'SUBSCRIPTION_CANCELLED', resume: 'SUBSCRIPTION_RESUMED', 'remove-card': 'CARD_REMOVED' })[c.p[0]] ?? null,
    summary: (c) => ({ trial: 'Started a free trial', checkout: 'Started a subscription payment', plan: 'Changed subscription plan', cancel: 'Cancelled their subscription', resume: 'Resumed their subscription', 'remove-card': 'Removed their saved card' })[c.p[0]] ?? 'Changed billing' },

  // ── Branch managers ──
  { method: 'POST', pattern: at(`/api/staff/orders/${ID}/accept`), action: 'ORDER_ACCEPTED', resource: 'order', role: 'BRANCH_MANAGER',
    resourceId: (c) => c.p[0], summary: (c) => `Accepted order ${short(c.p[0])}` },
  { method: 'POST', pattern: at(`/api/staff/orders/${ID}/reject`), action: 'ORDER_REJECTED', resource: 'order', role: 'BRANCH_MANAGER',
    resourceId: (c) => c.p[0], summary: (c) => `Rejected order ${short(c.p[0])}${str(c.body.reason) ? `: ${str(c.body.reason, 200)}` : ''}` },
  { method: 'PATCH', pattern: at(`/api/staff/orders/${ID}`), action: 'ORDER_STATUS_CHANGED', resource: 'order', role: 'BRANCH_MANAGER',
    resourceId: (c) => c.p[0], summary: (c) => `Set order ${short(c.p[0])} to ${humanRole(c.body.status)}` },
  { method: 'PATCH', pattern: at(`/api/staff/listings/${ID}`), action: 'STOCK_CHANGED', resource: 'listing', role: 'BRANCH_MANAGER',
    resourceId: (c) => c.p[0], summary: (c) => `Marked listing ${short(c.p[0])} ${c.body.inStock === false ? 'out of stock' : 'in stock'}` },
  { method: 'PATCH', pattern: at(`/api/staff/branches/${ID}/accepting`), resource: 'branch', role: 'BRANCH_MANAGER',
    action: (c) => (c.body.acceptingOrders === false ? 'BRANCH_ORDERS_PAUSED' : 'BRANCH_ORDERS_RESUMED'),
    resourceId: (c) => c.p[0],
    summary: (c) => `${c.body.acceptingOrders === false ? 'Paused' : 'Resumed'} orders at branch ${str(c.result.branch?.name) || short(c.p[0])}` },

  // ── Riders ──
  { method: 'POST', pattern: at('/api/rider/profile'), action: 'RIDER_PROFILE_SAVED', resource: 'rider', role: 'RIDER',
    summary: () => 'Saved their rider profile' },
  { method: 'PATCH', pattern: at('/api/rider/profile'), action: 'RIDER_PROFILE_UPDATED', resource: 'rider', role: 'RIDER',
    summary: (c) => `Updated their rider profile${fieldsOf(c.body)}` },
  { method: 'PATCH', pattern: at('/api/rider/online'), resource: 'rider', role: 'RIDER',
    action: (c) => (c.body.online ? 'WENT_ONLINE' : 'WENT_OFFLINE'), summary: (c) => (c.body.online ? 'Went online for jobs' : 'Went offline') },
  { method: 'POST', pattern: at(`/api/rider/jobs/${ID}/accept`), action: 'JOB_TAKEN', resource: 'order', role: 'RIDER',
    resourceId: (c) => c.p[0], summary: (c) => `Took delivery job ${short(c.p[0])}` },
  { method: 'POST', pattern: at(`/api/rider/jobs/${ID}/release`), action: 'JOB_RELEASED', resource: 'order', role: 'RIDER',
    resourceId: (c) => c.p[0], summary: (c) => `Gave back delivery job ${short(c.p[0])}` },
  { method: 'PATCH', pattern: at(`/api/rider/orders/${ID}`), resource: 'order', role: 'RIDER',
    action: (c) => (c.body.status === 'DELIVERED' ? 'ORDER_DELIVERED' : c.body.status === 'OUT_FOR_DELIVERY' ? 'ORDER_PICKED_UP' : 'ORDER_STATUS_CHANGED'),
    resourceId: (c) => c.p[0],
    summary: (c) => (c.body.status === 'DELIVERED' ? `Delivered order ${short(c.p[0])}` : c.body.status === 'OUT_FOR_DELIVERY' ? `Picked up order ${short(c.p[0])}` : `Updated order ${short(c.p[0])}`) },
  { method: 'POST', pattern: at(`/api/rider/orders/${ID}/swap-failed`), action: 'SWAP_FAILED', resource: 'order', role: 'RIDER',
    resourceId: (c) => c.p[0], summary: (c) => `Reported no empty cylinder to swap on order ${short(c.p[0])}` },

  // ── Logistics companies ──
  { method: 'POST', pattern: at('/api/company/profile'), action: 'COMPANY_PROFILE_SAVED', resource: 'company', role: 'LOGISTICS_COMPANY',
    summary: (c) => `Saved company profile${str(c.body.name) ? ` "${str(c.body.name)}"` : ''}` },
  { method: 'PATCH', pattern: at('/api/company/profile'), action: 'COMPANY_PROFILE_UPDATED', resource: 'company', role: 'LOGISTICS_COMPANY',
    summary: (c) => `Updated company profile${fieldsOf(c.body)}` },
  { method: 'POST', pattern: at('/api/company/riders/invite'), action: 'RIDER_INVITED', resource: 'company', role: 'LOGISTICS_COMPANY',
    summary: (c) => `Invited ${str(c.body.email) || 'a rider'} to their fleet` },
  { method: 'DELETE', pattern: at(`/api/company/invites/${ID}`), action: 'RIDER_INVITE_CANCELLED', resource: 'company', role: 'LOGISTICS_COMPANY',
    resourceId: (c) => c.p[0], summary: () => 'Cancelled a rider invite' },
  { method: 'DELETE', pattern: at(`/api/company/riders/${ID}`), action: 'RIDER_REMOVED', resource: 'company', role: 'LOGISTICS_COMPANY',
    resourceId: (c) => c.p[0], summary: (c) => `Removed rider ${short(c.p[0])} from their fleet` }
];

/** Every action name, for the admin filter. */
export const USER_ACTIONS = [
  'SIGNED_UP', 'EMAIL_VERIFIED', 'SIGNED_IN', 'SIGN_IN_FAILED', 'PASSWORD_RESET', 'ROLE_SWITCHED', 'PROFILE_UPDATED', 'HOUSEHOLD_UPDATED', 'SAFETY_REPORTED',
  'PHONE_VERIFIED', 'DATA_EXPORTED', 'BANK_ACCOUNT_CHANGED', 'ACCOUNT_DELETED',
  'ORDER_PLACED', 'ORDER_REVIEWED', 'PRODUCTS_REVIEWED', 'SERVICE_BOOKED', 'SERVICE_BOOKING_CANCELLED',
  'BUSINESS_PROFILE_SAVED', 'BUSINESS_PROFILE_UPDATED', 'PLAN_CHANGED', 'LISTING_CREATED', 'LISTING_UPDATED', 'LISTING_DELETED',
  'ORDER_ACCEPTED', 'ORDER_REJECTED', 'ORDER_STATUS_CHANGED', 'STOCK_CHANGED',
  'BRANCH_CREATED', 'BRANCH_UPDATED', 'BRANCH_MADE_MAIN', 'BRANCH_CLOSED', 'BRANCH_REOPENED', 'BRANCH_ORDERS_PAUSED', 'BRANCH_ORDERS_RESUMED',
  'MANAGER_INVITED', 'MANAGER_REMOVED',
  'SUPPORT_TICKET_OPENED', 'SUPPORT_TICKET_REPLIED',
  'STAFF_INVITED', 'STAFF_INVITE_RESENT', 'STAFF_CHANGED', 'STAFF_REMOVED', 'STAFF_ROLE_CREATED', 'STAFF_ROLE_CHANGED', 'STAFF_ROLE_REMOVED',
  'SERVICE_CREATED', 'SERVICE_UPDATED', 'SERVICE_REQUEST_ACCEPTED', 'SERVICE_REQUEST_DECLINED', 'SERVICE_REQUEST_STARTED',
  'SERVICE_REQUEST_CANCELLED', 'SERVICE_REQUEST_COMPLETED',
  'TRIAL_STARTED', 'SUBSCRIPTION_CHECKOUT_STARTED', 'SUBSCRIPTION_PLAN_CHANGED', 'SUBSCRIPTION_CANCELLED', 'SUBSCRIPTION_RESUMED', 'CARD_REMOVED',
  'RIDER_PROFILE_SAVED', 'RIDER_PROFILE_UPDATED', 'WENT_ONLINE', 'WENT_OFFLINE', 'JOB_TAKEN', 'JOB_RELEASED', 'ORDER_PICKED_UP', 'ORDER_DELIVERED', 'SWAP_FAILED',
  'COMPANY_PROFILE_SAVED', 'COMPANY_PROFILE_UPDATED', 'RIDER_INVITED', 'RIDER_INVITE_CANCELLED', 'RIDER_REMOVED'
] as const;

/** Pure: the rule for a finished request, and what it captured. Exported for tests. */
export function matchRule(method: string, path: string): { rule: Rule; params: string[] } | null {
  for (const rule of ACTIVITY_RULES) {
    if (rule.method !== method) continue;
    const m = rule.pattern.exec(path);
    if (m) return { rule, params: m.slice(1).map((s) => decodeURIComponent(s)) };
  }
  return null;
}

/** Pure: the entry a matched request produces, or null when it should not be recorded. */
export function describe(rule: Rule, params: string[], body: unknown, result: unknown): Omit<ActivityEntry, 'userId'> | null {
  const safeBody: Record<string, unknown> = {};
  for (const [k, v] of Object.entries((body && typeof body === 'object' ? body : {}) as Record<string, unknown>)) {
    if (!SECRET_FIELDS.includes(k)) safeBody[k] = v;
  }
  const c: Ctx = { p: params, body: safeBody, result: (result && typeof result === 'object' ? result : {}) as Record<string, any> };
  const action = typeof rule.action === 'function' ? rule.action(c) : rule.action;
  if (!action) return null;
  const id = rule.resourceId?.(c);
  return { action, role: rule.role, resource: rule.resource, resourceId: typeof id === 'string' ? id : null, summary: rule.summary(c) };
}

async function actorFor(req: Request, rule: Rule, result: Record<string, any>): Promise<string | null> {
  if (req.user?.sub) return req.user.sub;
  if (rule.actor === 'result-user' && typeof result?.user?.id === 'string') return result.user.id;
  if (rule.actor === 'body-email' && typeof req.body?.email === 'string') {
    const u = await prisma.user.findFirst({ ...byEmail(req.body.email.trim().toLowerCase()), select: { id: true } });
    return u?.id ?? null;
  }
  return null;
}

/** Mounted once in app.ts, after express.json() and before the API routes. */
export function userActivityMiddleware(req: Request, res: Response, next: NextFunction) {
  if (process.env.USER_ACTIVITY_ENABLED === 'false') return next();
  const path = req.path;
  if (!path.startsWith('/api/') || path.startsWith('/api/admin/')) return next();
  const hit = matchRule(req.method, path);
  if (!hit) return next();

  let result: unknown;
  const json = res.json.bind(res);
  res.json = (b: unknown) => {
    result = b;
    return json(b);
  };

  res.on('finish', () => {
    const ok = res.statusCode >= 200 && res.statusCode < 300;
    if (!ok && !hit.rule.alsoOn?.includes(res.statusCode)) return;
    const entry = describe(hit.rule, hit.params, req.body, result);
    if (!entry) return;
    // Vendor routes are shared by the owner and staff (lib/vendorAccess.ts): record the
    // capacity the person actually acted in.
    if (req.vendorActor) entry.role = req.vendorActor.isOwner ? 'VENDOR' : 'BRANCH_MANAGER';
    const vendorId = req.vendorActor?.vendorId ?? null;
    void actorFor(req, hit.rule, (result ?? {}) as Record<string, any>)
      .then((userId) => (userId ? writeUserActivity({ ...entry, userId, client: clientOf(req), ipAddress: req.ip ?? null, vendorId }) : undefined))
      .catch(() => undefined);
  });
  next();
}
