import type { ApiUser, UserRole } from './api';

/**
 * What signing in on a role tab (Consumer / Vendor / Rider) should do for an account. One
 * account can hold several roles, so a customer signing in on the Vendor tab is not turned
 * away: they are switched into a role they hold, or taken to add it. Before this, they were
 * signed out and told to use another tab, and the sign-up form refused their email, so they
 * never got a code (support complaint, 2026-12-02). Mirrors the website's lib/sign-in-tab.ts.
 */
export type TabTarget = 'CONSUMER' | 'VENDOR' | 'RIDER';

export type TabDecision =
  | { action: 'go' }
  | { action: 'switch'; role: UserRole }
  | { action: 'add'; role: 'VENDOR' | 'RIDER' }
  | { action: 'refuse'; message: string };

/** Roles each tab stands for, in order of preference. */
const TAB_ROLES: Record<TabTarget, UserRole[]> = {
  CONSUMER: ['CONSUMER'],
  // Branch managers are vendor staff, so they sign in from the Vendor tab.
  VENDOR: ['VENDOR', 'BRANCH_MANAGER'],
  // Logistics companies run riders, so they sign in from the Rider tab.
  RIDER: ['RIDER', 'LOGISTICS_COMPANY'],
};

export function decideTab(user: Pick<ApiUser, 'role' | 'roles'>, tab: TabTarget): TabDecision {
  const wanted = TAB_ROLES[tab];
  if (wanted.includes(user.role)) return { action: 'go' };
  // Older servers send no roles list: keep the old behaviour of pointing at the right tab.
  if (!user.roles) return { action: 'refuse', message: 'This account uses another tab. Switch tabs to sign in.' };
  const held = wanted.map((r) => user.roles!.find((x) => x.role === r)).find((x) => x && x.canSwitch);
  if (held) return { action: 'switch', role: held.role };
  if (tab === 'CONSUMER') return { action: 'switch', role: 'CONSUMER' };
  const own = user.roles.find((x) => x.role === tab);
  if (own?.status === 'REJECTED') {
    return { action: 'refuse', message: `Your ${tab === 'VENDOR' ? 'vendor' : 'rider'} application was not approved. Contact support, or sign in on the Consumer tab.` };
  }
  return { action: 'add', role: tab };
}
