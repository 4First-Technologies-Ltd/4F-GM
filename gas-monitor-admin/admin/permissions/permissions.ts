/**
 * Permission constants and role grants, derived from the project's REAL roles
 * (`AdminRole` in the Prisma schema: SUPER_ADMIN > OPERATIONS > SUPPORT).
 *
 *   Frontend permission checks improve UX.
 *   Backend permission checks enforce security.
 *
 * Every permission below has a matching server-side guard in
 * gas-monitor-backend (`requireAdmin` / `requireOperations` / `requireSuperAdmin`).
 * See ADMIN_DASHBOARD_REPORT.md for the mapping.
 */

export type AdminRole = 'SUPER_ADMIN' | 'OPERATIONS' | 'SUPPORT' | 'SOCIAL';

export const ROLE_RANK: Record<AdminRole, number> = {
  // Below every platform guard; reaches only Social media operations (smois.*).
  SOCIAL: -1,
  SUPPORT: 0,
  OPERATIONS: 1,
  SUPER_ADMIN: 2
};

export const ROLE_LABEL: Record<AdminRole, string> = {
  SOCIAL: 'Social media',
  SUPPORT: 'Support',
  OPERATIONS: 'Operations',
  SUPER_ADMIN: 'Super admin'
};

/**
 * Wildcards are allowed in GRANTS only. A CHECK must always name a concrete
 * permission.
 *
 * SUPPORT is deliberately read-only: mutating platform data is an OPERATIONS
 * decision, and the backend now enforces that with `requireOperations`.
 */
/**
 * Reads that the `*.read` wildcard must NOT cover. They are reachable only by a
 * role that names them explicitly (SUPER_ADMIN's `*` always does), so a new
 * role or a wildcard can never silently expose them.
 *
 *   audit.read    - who did what (admin actions and user activity); super admin only
 *
 * (signInErrors.read, failed Google/Apple sign-ins, is deliberately an ordinary read:
 * support needs it to help someone who cannot sign in.)
 *   security.read - IP blocklist; super admin only
 *   admins.read   - the admin list; granted to OPERATIONS by name below
 *   logs.read     - server logs (stack traces, paths); super admin only
 *   leadBroadcasts.send - sending a lead broadcast: super admin only (granted to nobody by name).
 *   broadcasts.read - messages sent to users; super admin only (as is sending them, and
 *                     vendors.suspend / vendors.delete: none is granted to OPERATIONS)
 */
export const EXPLICIT_ONLY_READS: readonly string[] = ['audit.read', 'security.read', 'admins.read', 'logs.read', 'broadcasts.read'];

export const ROLE_GRANTS: Record<AdminRole, string[]> = {
  // Everything a SOCIAL admin can do comes from admin/permissions/smois.ts.
  SOCIAL: [],
  // Answering customers is what SUPPORT is for, so support.reply is the one
  // write it holds. It mirrors the (deliberately) requireAdmin-level ticket routes.
  // bugs.work: triaging beta-tester bug reports (mirrors the requireAdmin-level routes).
  SUPPORT: ['*.read', 'support.reply', 'crm.note', 'bugs.work'],
  OPERATIONS: [
    '*.read',
    'vendors.approve',
    'branches.suspend',
    'riders.approve',
    'companies.approve',
    'orders.assignRider',
    // Applying or dismissing a dispatch watcher suggestion (assign, cancel with refund, follow-up).
    'dispatch.manage',
    'listings.update',
    'users.create',
    'users.update',
    'users.suspend',
    'users.delete',
    'errors.resolve',
    'settings.update',
    'support.reply',
    'support.manage',
    'bugs.work',
    // Adding, deactivating and re-activating beta testers.
    'bugs.testers',
    // Pipeline leads and tasks; notes/tags (crm.note) are open to SUPPORT too.
    'crm.manage',
    // Creating and SENDING campaigns. marketing.unsuppress (re-subscribing an
    // opted-out address) is deliberately not granted: SUPER_ADMIN only.
    // marketing.automate (lifecycle automations that email people daily) is likewise SUPER_ADMIN only.
    'marketing.manage',
    // Promo codes and hiding/restoring reviews (backend routes/admin/growth.ts, requireOperations).
    'growth.manage',
    // In-app tours: switch on/off, reword, show again, reset one person (backend routes/admin/tours.ts, requireOperations).
    'tours.manage',
    // Help centre articles (backend routes/admin/help.ts, requireOperations).
    'help.manage',
    // Subscription plans, free time, ending a subscription, moving a business between
    // commission and subscription billing (backend routes/admin/subscriptions.ts, requireOperations).
    'subscriptions.manage',
    // Cancelling a service booking (refund ticket when paid): backend routes/admin/services.ts.
    'services.manage',
    'briefing.generate',
    // Data intelligence: starting an event collection (backend routes/admin/dataIntel.ts, requireOperations).
    // data.export (CSV of KPIs and the dictionary) is not granted here: SUPER_ADMIN only.
    'data.manage',
    // Data framework phase 2 registers (backend requireOperations): safety incidents, the cylinder
    // register, monitor installations/calibrations/factory details.
    'safety.manage',
    'cylinders.manage',
    'devices.manage',
    // Market intelligence (data framework phase 3): datasets, figures, models, opportunities, marketing spend.
    'market.manage',
    // Forecasts (phase 4): running them on demand (backend requireOperations).
    'forecasts.run',
    'crm.note',
    'payouts.manage',
    // payouts.markPaid is not granted here: settling outside Paystack stays SUPER_ADMIN.
    // Read-only view of the admin list; managing admins stays SUPER_ADMIN.
    'admins.read'
    // security.block / security.unblock deliberately excluded: a bad block can
    // take the whole platform offline, so it stays with SUPER_ADMIN.
  ],
  SUPER_ADMIN: ['*']
};
