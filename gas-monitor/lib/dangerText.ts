/**
 * Plain-language lists for the "are you sure" sheets (components/danger-confirm.tsx),
 * built from the server's checks. Same wording as the website
 * (app/dashboard/settings/page.tsx, components/vendor/BranchManager.tsx).
 */
import type { BranchCloseCheck, DeletionCheck } from './api';

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function deletionEffects(c: DeletionCheck): string[] {
  const out = [
    'You are signed out everywhere and can never sign in to this account again.',
    'Your name, email, phone, profile picture, saved addresses, saved items and alerts are removed.',
    'Any free deliveries and your invite code are lost.',
  ];
  if (c.business) {
    const b = c.business;
    out.push(
      `${b.name} leaves 4FG: ${plural(b.listings, 'product')}${b.services ? ` and ${plural(b.services, 'service')}` : ''} stop showing and ${plural(b.branches, 'open branch')} ${b.branches === 1 ? 'is' : 'are'} closed.`,
      'Business documents, bank details, logo and product photos are deleted, and any subscription ends.',
    );
    if (b.staff > 0) out.push(`${plural(b.staff, 'staff member')} ${b.staff === 1 ? 'loses' : 'lose'} access to the business straight away.`);
  }
  if (c.rider) out.push('Your rider profile closes: you stop receiving delivery jobs and your bank details are deleted.');
  if (c.company) {
    out.push(
      `${c.company.name} closes${c.company.riders ? `: its ${plural(c.company.riders, 'rider')} ${c.company.riders === 1 ? 'leaves' : 'leave'} the fleet, and any approved through the company go back to waiting for approval` : ''}.`,
    );
  }
  if (c.staffPlaces > 0) out.push(`You leave the ${c.staffPlaces === 1 ? 'business team' : `${c.staffPlaces} business teams`} you work for.`);
  return out;
}

export const DELETION_STAYS = [
  'Past orders, payments and payouts, kept without your name as financial records we must hold by law.',
  'Want a copy of your data? Use "Privacy & data" → Download my data first.',
];

export function branchCloseEffects(c: BranchCloseCheck): string[] {
  return [
    c.listings > 0
      ? `${plural(c.listings, 'product')} sold here (${c.inStockListings} in stock) stop showing to customers and can't be ordered.`
      : 'No products are listed here.',
    'Customers can no longer find or order from this branch.',
    ...(c.servicesOnlyHere > 0 ? [`${plural(c.servicesOnlyHere, 'service')} offered only from here can't be booked.`] : []),
    ...(c.servicesAlsoElsewhere > 0
      ? [`${plural(c.servicesAlsoElsewhere, 'service')} also offered elsewhere will be served by your other branches.`]
      : []),
    ...(c.staffOnlyHere > 0
      ? [`${plural(c.staffOnlyHere, 'staff member')} who ${c.staffOnlyHere === 1 ? 'works' : 'work'} only here will have nothing to work on until you reopen it or give them another branch on Team.`]
      : []),
  ];
}

export const BRANCH_CLOSE_STAYS = [
  'Past orders, earnings and reviews from this branch.',
  'Its products, prices, hours and staff list, ready for when you reopen.',
  "You can reopen it any time from Branches (it counts toward your plan's branch limit again).",
];
