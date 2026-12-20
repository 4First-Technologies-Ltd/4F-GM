import { prisma } from './prisma';

/**
 * The "Get started" list on a vendor's or rider's home screen. Worked out from what the account has
 * actually done, never stored, so it cannot go stale. `target` names the screen the app opens.
 */
export interface ChecklistItem {
  key: string;
  title: string;
  hint: string;
  done: boolean;
  target: string;
}

export interface Checklist {
  role: 'VENDOR' | 'RIDER';
  items: ChecklistItem[];
  doneCount: number;
  total: number;
  complete: boolean;
}

function wrap(role: Checklist['role'], items: ChecklistItem[]): Checklist {
  const doneCount = items.filter((i) => i.done).length;
  return { role, items, doneCount, total: items.length, complete: doneCount === items.length };
}

/** Null when the account has neither profile (customers, staff, companies). Vendor wins if both. */
export async function checklistFor(userId: string): Promise<Checklist | null> {
  const vendor = await prisma.vendorProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      logoUrl: true,
      rcNumber: true,
      bankAccount: { select: { id: true } },
      _count: { select: { listings: true } }
    }
  });
  if (vendor) {
    return wrap('VENDOR', [
      { key: 'vendor.logo', title: 'Add your logo', hint: 'A logo helps customers recognise you in the marketplace.', done: !!vendor.logoUrl, target: 'vendor.profile' },
      { key: 'vendor.rc', title: 'Add your RC number', hint: 'We need your CAC registration number before we can approve you.', done: !!vendor.rcNumber, target: 'vendor.profile' },
      { key: 'vendor.listing', title: 'Add your first listing', hint: 'Add gas or accessories with a price so customers can order.', done: vendor._count.listings > 0, target: 'vendor.listings' },
      { key: 'vendor.payout', title: 'Add your payout account', hint: 'The bank account we pay your earnings into.', done: !!vendor.bankAccount, target: 'vendor.payout' }
    ]);
  }

  const rider = await prisma.riderProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      vehicleType: true,
      plateNumber: true,
      isOnline: true,
      bankAccount: { select: { id: true } },
      _count: { select: { orders: true } }
    }
  });
  if (rider) {
    return wrap('RIDER', [
      { key: 'rider.vehicle', title: 'Add your vehicle', hint: 'Your vehicle type and plate number.', done: !!rider.vehicleType && !!rider.plateNumber, target: 'rider.profile' },
      { key: 'rider.payout', title: 'Add your bank account', hint: 'So we can pay you for deliveries.', done: !!rider.bankAccount, target: 'rider.payout' },
      { key: 'rider.online', title: 'Go online', hint: 'Jobs only reach you while you are online.', done: rider.isOnline || rider._count.orders > 0, target: 'rider.home' }
    ]);
  }
  return null;
}
