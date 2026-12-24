import {
  IconBell,
  IconBike,
  IconBug,
  IconChecklist,
  IconClipboardList,
  IconActivity,
  IconCalendar,
  IconTarget,
  IconShare,
  IconPencil,
  IconBriefing,
  IconTerminal,
  IconFunnel,
  IconChartBar,
  IconGrid,
  IconInbox,
  IconMegaphone,
  IconKey,
  IconPackage,
  IconScroll,
  IconSettings,
  IconShield,
  IconStore,
  IconTag,
  IconUserCircle,
  IconUsers,
  IconWallet
} from '@/components/icons';

/**
 * The SINGLE source of truth for navigation.
 *
 * The sidebar, breadcrumbs, and page titles all read this. A navigation array
 * duplicated across those surfaces is how they drift apart.
 */

type IconComponent = (props: { className?: string }) => React.JSX.Element;

export interface NavItem {
  label: string;
  route: string;
  icon: IconComponent;
  /** Hidden entirely when the viewer lacks this permission. */
  permission?: string;
  /** Match the route exactly rather than by prefix (needed for the index route). */
  exact?: boolean;
  /** Key into the counts resolved once by the shell. */
  badge?: { key: 'pendingVendors' | 'pendingOrders' | 'pendingRiders' | 'openTickets' | 'payoutIssues' | 'followUps'; tone?: 'warning' | 'error' };
}

export interface NavSection {
  section?: string;
  items: NavItem[];
}

export const NAVIGATION: NavSection[] = [
  {
    items: [{ label: 'Overview', route: '/dashboard', icon: IconGrid, exact: true, permission: 'overview.read' }]
  },
  {
    section: 'Social media',
    items: [
      { label: 'Social overview', route: '/dashboard/smois', icon: IconShare, permission: 'smois.read', exact: true },
      { label: 'Social accounts', route: '/dashboard/smois/accounts', icon: IconUsers, permission: 'smois.read' },
      { label: 'Content', route: '/dashboard/smois/content', icon: IconPencil, permission: 'smois.read' },
      { label: 'Calendar', route: '/dashboard/smois/calendar', icon: IconCalendar, permission: 'smois.read' },
      { label: 'Publishing', route: '/dashboard/smois/publishing', icon: IconMegaphone, permission: 'smois.read' },
      { label: 'Social tasks', route: '/dashboard/smois/tasks', icon: IconChecklist, permission: 'smois.read' },
      { label: 'Social inbox', route: '/dashboard/smois/inbox', icon: IconInbox, permission: 'smois.inbox.work' },
      { label: 'Contacts', route: '/dashboard/smois/contacts', icon: IconUserCircle, permission: 'smois.inbox.work' },
      { label: 'Campaigns', route: '/dashboard/smois/campaigns', icon: IconFunnel, permission: 'smois.read' },
      { label: 'Listening', route: '/dashboard/smois/listening', icon: IconBell, permission: 'smois.analytics.read' },
      { label: 'Asset library', route: '/dashboard/smois/library', icon: IconPackage, permission: 'smois.read' },
      { label: 'Growth analytics', route: '/dashboard/smois/analytics', icon: IconChartBar, permission: 'smois.analytics.read' },
      { label: 'Targets', route: '/dashboard/smois/kpis', icon: IconTarget, permission: 'smois.read' },
      { label: 'Staff performance', route: '/dashboard/smois/performance', icon: IconActivity, permission: 'smois.performance.own' },
      { label: 'Reports', route: '/dashboard/smois/reports', icon: IconClipboardList, permission: 'smois.reports.write' },
      { label: 'AI assistant', route: '/dashboard/smois/assistant', icon: IconBriefing, permission: 'smois.read' },
      { label: 'Social activity', route: '/dashboard/smois/activity', icon: IconScroll, permission: 'smois.activity.own' }
    ]
  },
  {
    section: 'Directory',
    items: [
      {
        label: 'Vendors',
        route: '/dashboard/vendors',
        icon: IconStore,
        permission: 'vendors.read',
        badge: { key: 'pendingVendors', tone: 'warning' }
      },
      {
        label: 'Riders',
        route: '/dashboard/riders',
        icon: IconBike,
        permission: 'riders.read',
        badge: { key: 'pendingRiders', tone: 'warning' }
      },
      { label: 'Logistics companies', route: '/dashboard/companies', icon: IconPackage, permission: 'companies.read' },
      {
        label: 'Business staff',
        route: '/dashboard/branch-staff',
        icon: IconUsers,
        permission: 'branchStaff.read'
      },
      { label: 'Customers', route: '/dashboard/customers', icon: IconUserCircle, permission: 'customers.read' },
      { label: 'All users', route: '/dashboard/users', icon: IconUsers, permission: 'users.read' }
    ]
  },
  {
    section: 'Operations',
    items: [
      {
        label: 'Orders',
        route: '/dashboard/orders',
        icon: IconPackage,
        permission: 'orders.read',
        badge: { key: 'pendingOrders', tone: 'warning' }
      },
      { label: 'Dispatch', route: '/dashboard/dispatch', icon: IconBike, permission: 'dispatch.read' },
      { label: 'Rider bidding', route: '/dashboard/bidding', icon: IconChartBar, permission: 'orders.read' },
      { label: 'Listings', route: '/dashboard/listings', icon: IconTag, permission: 'listings.read' },
      {
        label: 'Support inbox',
        route: '/dashboard/support',
        icon: IconInbox,
        permission: 'support.read',
        badge: { key: 'openTickets', tone: 'warning' }
      },
      {
        label: 'Payouts',
        route: '/dashboard/payouts',
        icon: IconWallet,
        permission: 'payouts.read',
        badge: { key: 'payoutIssues', tone: 'error' }
      },
      { label: 'Subscriptions', route: '/dashboard/subscriptions', icon: IconWallet, permission: 'subscriptions.read' },
      { label: 'Services', route: '/dashboard/services', icon: IconChecklist, permission: 'services.read' },
      { label: 'Merchandising', route: '/dashboard/merchandising', icon: IconTag, permission: 'growth.read' },
      { label: 'Error logs', route: '/dashboard/error-logs', icon: IconBug, permission: 'errors.read' },
      { label: 'Bug reports', route: '/dashboard/bugs', icon: IconChecklist, permission: 'bugs.read' },
      { label: 'App tours', route: '/dashboard/tours', icon: IconChecklist, permission: 'tours.read' },
      { label: 'Help centre', route: '/dashboard/help', icon: IconInbox, permission: 'help.read' }
    ]
  },
  {
    section: 'Growth',
    items: [
      {
        label: 'Pipeline',
        route: '/dashboard/pipeline',
        icon: IconFunnel,
        permission: 'crm.read',
        badge: { key: 'followUps', tone: 'warning' }
      },
      { label: 'Tasks', route: '/dashboard/tasks', icon: IconChecklist, permission: 'crm.read' },
      { label: 'Lead finder', route: '/dashboard/lead-finder', icon: IconTarget, permission: 'crm.read' },
      { label: 'Lead broadcasts', route: '/dashboard/lead-broadcasts', icon: IconMegaphone, permission: 'crm.read' },
      { label: 'Marketing', route: '/dashboard/marketing', icon: IconMegaphone, permission: 'marketing.read' },
      { label: 'Broadcasts', route: '/dashboard/broadcasts', icon: IconBell, permission: 'broadcasts.read' },
      { label: 'Promo codes', route: '/dashboard/promos', icon: IconTag, permission: 'growth.read' },
      { label: 'Reviews', route: '/dashboard/reviews', icon: IconChecklist, permission: 'growth.read' },
      { label: 'Referrals', route: '/dashboard/referrals', icon: IconShare, permission: 'growth.read' },
      { label: 'Waitlist', route: '/dashboard/waitlist', icon: IconClipboardList, permission: 'waitlist.read' }
    ]
  },
  {
    section: 'Insights',
    items: [
      { label: 'Ops briefing', route: '/dashboard/briefing', icon: IconBriefing, permission: 'briefing.read' },
      { label: 'Analytics', route: '/dashboard/analytics', icon: IconChartBar, permission: 'analytics.read' },
      { label: 'App usage', route: '/dashboard/usage', icon: IconActivity, permission: 'usage.read' },
      { label: 'Data intelligence', route: '/dashboard/data', icon: IconChartBar, permission: 'data.read' },
      { label: 'Market intelligence', route: '/dashboard/market', icon: IconTarget, permission: 'market.read' },
      { label: 'Forecasts', route: '/dashboard/forecasts', icon: IconActivity, permission: 'forecasts.read' },
      { label: 'Safety incidents', route: '/dashboard/safety', icon: IconShield, permission: 'safety.read' },
      { label: 'Cylinders', route: '/dashboard/cylinders', icon: IconPackage, permission: 'cylinders.read' },
      { label: 'Monitor records', route: '/dashboard/device-records', icon: IconActivity, permission: 'devices.read' }
    ]
  },
  {
    section: 'System',
    items: [
      { label: 'Audit log', route: '/dashboard/audit', icon: IconScroll, permission: 'audit.read' },
      { label: 'Server logs', route: '/dashboard/server-logs', icon: IconTerminal, permission: 'logs.read' },
      { label: 'Sign-in errors', route: '/dashboard/sign-in-errors', icon: IconUserCircle, permission: 'signInErrors.read' },
      { label: 'Security', route: '/dashboard/security', icon: IconShield, permission: 'security.read' },
      { label: 'Settings', route: '/dashboard/settings', icon: IconSettings, permission: 'settings.read' },
      { label: 'Admin users', route: '/dashboard/admin-users', icon: IconKey, permission: 'admins.read' }
    ]
  }
];

export function isActive(item: NavItem, pathname: string): boolean {
  return item.exact ? pathname === item.route : pathname === item.route || pathname.startsWith(`${item.route}/`);
}

/** Breadcrumbs read the same tree — never a second hardcoded list. */
export function breadcrumbsFor(pathname: string): { label: string; route: string }[] {
  const trail: { label: string; route: string }[] = [];
  for (const section of NAVIGATION) {
    for (const item of section.items) {
      if (isActive(item, pathname) && !item.exact) {
        if (section.section) trail.push({ label: section.section, route: item.route });
        trail.push({ label: item.label, route: item.route });
      }
    }
  }
  return trail;
}

export function titleFor(pathname: string): string {
  for (const section of NAVIGATION) {
    for (const item of section.items) {
      if (isActive(item, pathname)) return item.label;
    }
  }
  const seg = pathname.split('/').filter(Boolean).pop() ?? '';
  return seg.charAt(0).toUpperCase() + seg.slice(1).replace(/-/g, ' ');
}
