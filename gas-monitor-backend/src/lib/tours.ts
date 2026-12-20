import type { TourStatus } from '@prisma/client';
import { prisma } from './prisma';

/**
 * In-app guided tours. The catalogue (which tours exist, who gets them, the default wording and
 * what each step points at) lives here; admins can switch a tour off, reword its steps, or show it
 * again to everyone (TourConfig). The app only holds the code that draws a tour and the screen
 * elements a step can point at (`target`).
 */

export interface TourStepDef {
  /** Id of a screen element in the app (a tab, a card). Targets are code: admins cannot change them. */
  target?: string;
  /** Skip the step when its target is not on screen (e.g. a tab a staff role does not have). */
  optional?: boolean;
  title: string;
  body: string;
}

export interface TourDef {
  id: string;
  label: string;
  /** Plain-words description of who sees it, for the admin page. */
  audience: string;
  steps: TourStepDef[];
}

const REPLAY = 'You can watch this tour again any time from your account screen.';

export const TOURS: TourDef[] = [
  {
    id: 'consumer.home',
    label: 'Customer tour',
    audience: 'Customers, the first time they open the app',
    steps: [
      { title: 'Welcome to 4FG Monitor', body: 'A quick look around so you know where everything is. It takes under a minute and you can skip it at any time.' },
      { target: 'consumer.gauge', title: 'Your gas level', body: 'Once a monitor is linked, this shows how much gas is left in your cylinder and how many days it should last.' },
      { target: 'consumer.tab.marketplace', title: 'Marketplace', body: 'Find gas suppliers near you, compare prices per kg, and order gas, accessories and services.' },
      { target: 'consumer.tab.history', title: 'Usage history', body: 'See how much gas you use each day so you can plan your next refill.' },
      { target: 'consumer.tab.device', title: 'Your monitor', body: 'Check that your monitor is online and working.' },
      { target: 'consumer.tab.settings', title: 'Settings', body: 'Your profile, addresses, notifications and help. You can also become a vendor or rider here.' },
      { title: 'You are all set', body: REPLAY }
    ]
  },
  {
    id: 'vendor.home',
    label: 'Vendor tour',
    audience: 'Business owners, the first time they open their dashboard',
    steps: [
      { title: 'Welcome to your business', body: 'A quick tour of where everything is. It takes under a minute and you can skip it at any time.' },
      { target: 'vendor.checklist', optional: true, title: 'Your getting-started list', body: 'The few things your business needs before it can take orders. Tap any of them to do it now; the list goes away once they are all done.' },
      { target: 'vendor.menu', title: 'Your menu', body: 'Tap here to open the menu: your products and services, earnings, branches, team, billing and 4FG support are all in it.' },
      { target: 'vendor.orders', title: 'Incoming orders', body: 'Paid orders arrive here. Accept an order and it goes to riders nearby, who choose it. Reject it and the customer is refunded by our team.' },
      { title: 'Add your products', body: 'Open the menu and go to My Listings to add gas, accessories and prices. Customers only see you once your account is approved.' },
      { title: 'You are all set', body: REPLAY }
    ]
  },
  {
    id: 'rider.home',
    label: 'Rider tour',
    audience: 'Riders, the first time they open the app',
    steps: [
      { title: 'Welcome, rider', body: 'A quick tour of where everything is. It takes under a minute and you can skip it at any time.' },
      { target: 'rider.checklist', optional: true, title: 'Your getting-started list', body: 'The few things you need before you can take deliveries. Tap any of them to do it now; the list goes away once they are all done.' },
      { target: 'rider.online', title: 'Go online', body: 'Delivery jobs only reach you while you are online. Tap here to go online or offline.' },
      { title: 'Taking a job', body: 'Jobs near you appear below the switch. Take one, collect the gas, then ask the customer for their 4-digit PIN to finish the delivery.' },
      { target: 'rider.tab.history', title: 'History', body: 'Your finished and cancelled deliveries.' },
      { target: 'rider.tab.earnings', title: 'Earnings', body: 'What you have earned, and where to add your bank account so you get paid.' },
      { target: 'rider.tab.profile', title: 'Profile', body: 'Your details, vehicle and settings.' },
      { title: 'You are all set', body: REPLAY }
    ]
  },
  {
    id: 'manager.home',
    label: 'Business staff tour',
    audience: 'Branch managers and other business staff, the first time they open the app',
    steps: [
      { title: 'Welcome to the team', body: 'A quick tour of what you can do for your business. What you see depends on the role the owner gave you.' },
      { target: 'manager.tab.home', title: 'Home', body: 'Your business, role and branches, and the orders you can handle.' },
      { target: 'manager.tab.stock', optional: true, title: 'Products', body: 'Switch items in or out of stock and change prices at your branches.' },
      { target: 'manager.tab.support', optional: true, title: 'Support', body: 'Talk to 4FG support about orders or problems.' },
      { target: 'manager.tab.account', title: 'Account', body: 'Your branches, opening hours and settings.' },
      { title: 'You are all set', body: REPLAY }
    ]
  },
  {
    id: 'company.home',
    label: 'Logistics company tour',
    audience: 'Logistics companies (rider fleets), the first time they open the app',
    steps: [
      { title: 'Welcome, logistics company', body: 'A quick tour of how to run your fleet. It takes under a minute and you can skip it at any time.' },
      { target: 'company.tab.riders', title: 'Your riders', body: 'Invite riders by email and see who has joined your fleet. Your riders take jobs themselves; you do not assign orders.' },
      { target: 'company.tab.deliveries', title: 'Deliveries', body: 'Watch the deliveries your riders are doing.' },
      { target: 'company.tab.account', title: 'Account', body: 'Your company details and settings.' },
      { title: 'You are all set', body: REPLAY }
    ]
  },
  // ── Screen tours: run the first time someone opens that screen; the ? in its header replays them. ──
  {
    id: 'consumer.cart',
    label: 'Customer: cart',
    audience: 'Customers, the first time they open their cart',
    steps: [
      { target: 'cart.lines', title: 'Your items', body: 'Change quantities or remove things here. A cart holds items from one supplier branch, so there is one delivery and one payment.' },
      { target: 'cart.address', title: 'Where it goes', body: 'Pick the address for this order. The delivery fare depends on how far it is from the supplier.' },
      { target: 'cart.offers', title: 'Codes and free delivery', body: 'Enter a promo code for money off, or use a free delivery if you have one.' },
      { target: 'cart.total', title: 'What you pay', body: 'The items, the delivery fare and any discount, added up. Check it before you pay.' },
      { target: 'cart.pay', title: 'Pay securely', body: 'You pay through our payment partner, so 4FG never sees your card details. After paying you can follow the order live.' }
    ]
  },
  {
    id: 'consumer.order',
    label: 'Customer: order details',
    audience: 'Customers, the first time they open one of their orders',
    steps: [
      { target: 'order.status', title: 'Where your order is', body: 'From the supplier accepting it, to a rider collecting it, to delivery. This updates by itself.' },
      { target: 'order.pin', optional: true, title: 'Your delivery PIN', body: 'Give this 4-digit PIN to the rider only when the gas is in your hands. It is how the order is marked delivered, so nobody can claim a delivery that did not happen.' },
      { target: 'order.chat', optional: true, title: 'Talk to your rider', body: 'Once a rider has your order you can message them here, for example if they cannot find the address.' },
      { title: 'Something wrong?', body: 'If gas is missing, short or late, contact 4FG support from Settings and quote the order number at the top of this screen.' }
    ]
  },
  {
    id: 'vendor.listings',
    label: 'Vendor: my listings',
    audience: 'Business owners, the first time they open My Listings',
    steps: [
      { target: 'listings.add', title: 'Add a listing', body: 'Add gas, or accessories if your business sells them. Choose which branches sell it; each branch keeps its own price and stock.' },
      { title: 'Sizes and loose gas', body: 'Tap the common cylinder sizes or type any weight in kg. Customers pay your price per kg times the size. Turn on loose gas to let people buy by weight or by amount.' },
      { title: 'Photos and prices', body: 'A clear photo and a fair price per kg help you get chosen. You can change the price later without losing the listing.' },
      { title: 'Out of stock?', body: 'Switch a listing off stock and customers cannot order it until you switch it back on. Tap the ? at the top of this screen to watch this again.' }
    ]
  },
  {
    id: 'vendor.earnings',
    label: 'Vendor: earnings',
    audience: 'Business owners, the first time they open Earnings',
    steps: [
      { target: 'earnings.account', optional: true, title: 'Your payout account', body: 'Add the bank account you want to be paid into. We check the account name with your bank before saving it. Without one we cannot pay you.' },
      { target: 'earnings.summary', optional: true, title: 'What you have earned', body: 'Paid to you, paid at checkout, waiting for payout, and the commission 4FG kept on each delivered order.' },
      { target: 'earnings.history', optional: true, title: 'Order by order', body: 'Each delivered order with the gas price, the commission and whether it has been paid.' },
      { title: 'That is your money', body: 'Tap the ? at the top of this screen to watch this again.' }
    ]
  },
  {
    id: 'vendor.branches',
    label: 'Vendor: branches',
    audience: 'Business owners, the first time they open Branches',
    steps: [
      { target: 'branches.add', title: 'Add a branch', body: 'Each branch is a location that sells. Drop its map pin so delivery fares and nearby customers are worked out from the right place.' },
      { title: 'Opening hours and pause', body: 'Set opening hours for each branch, or pause orders for a while. Customers cannot order from a closed or paused branch.' },
      { title: 'Managers', body: 'Invite a manager for a branch by email. They work in the app with the access you give them. More on this under Team.' },
      { title: 'Closing a branch', body: 'Closing keeps its order history. The main branch and branches with open orders cannot be closed.' }
    ]
  },
  {
    id: 'vendor.team',
    label: 'Vendor: team',
    audience: 'Business owners, the first time they open Team',
    steps: [
      { target: 'team.tabs', title: 'Staff, Roles and Activity', body: 'Staff is who works for you, Roles is what each kind of staff can do, and Activity shows what your team has done.' },
      { title: 'Invite someone', body: 'Pick a role and the branches they work at, and we email them a link. They never see customer names or your bank details.' },
      { title: 'Roles you can edit', body: 'Start from a ready-made role such as Store keeper or Sales, or build your own by ticking exactly what they may do.' },
      { title: 'Changes apply at once', body: 'Edit a role or remove someone and it takes effect on their next tap.' }
    ]
  },
  {
    id: 'rider.earnings',
    label: 'Rider: earnings',
    audience: 'Riders, the first time they open Earnings',
    steps: [
      { target: 'riderEarnings.account', optional: true, title: 'Where your money goes', body: 'Add the bank account you want to be paid into. Anything waiting is sent as soon as you do.' },
      { target: 'riderEarnings.summary', optional: true, title: 'What you have earned', body: 'Paid to you, and what is on its way. You earn a share of the delivery fare on each order you deliver.' },
      { title: 'Order by order', body: 'Below are your deliveries and whether each has been paid. Tap the ? at the top of this screen to watch this again.' }
    ]
  },
  {
    id: 'rider.delivery',
    label: 'Rider: a delivery',
    audience: 'Riders, the first time they open a job they have taken',
    steps: [
      { target: 'delivery.pickup', title: 'Pick up from', body: 'The supplier and where to collect the gas. Tap the map to navigate or the phone to call them.' },
      { target: 'delivery.dropoff', title: 'Deliver to', body: 'The customer address. Call or open the map if you cannot find it.' },
      { target: 'delivery.chat', optional: true, title: 'Message the customer', body: 'Use chat if you are running late or cannot find the place.' },
      { target: 'delivery.cta', optional: true, title: 'Move the job on', body: 'Mark the gas picked up, then when you arrive ask the customer for their 4-digit PIN. The delivery cannot be finished without it, which protects you and them.' }
    ]
  },
  {
    id: 'manager.stock',
    label: 'Staff: products',
    audience: 'Staff who can change stock or prices, the first time they open Products',
    steps: [
      { target: 'stock.first', optional: true, title: 'Stock and price', body: 'Switch a product in or out of stock, or change its price, if your role allows it. Changes show to customers straight away.' },
      { title: 'Adding products', body: 'Adding products and changing photos is done by the owner on the 4FG website.' }
    ]
  }
];

export const TOUR_IDS = TOURS.map((t) => t.id);
export const findTour = (id: string) => TOURS.find((t) => t.id === id);

export const MAX_TITLE = 80;
export const MAX_BODY = 400;

export type StepOverride = { title: string; body: string } | null;

/** Wording overrides from the database, tolerant of anything malformed (they are admin-written JSON). */
export function readOverrides(raw: unknown, count: number): StepOverride[] {
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: count }, (_, i) => {
    const o = list[i] as { title?: unknown; body?: unknown } | null | undefined;
    if (!o || typeof o.title !== 'string' || typeof o.body !== 'string') return null;
    const title = o.title.trim().slice(0, MAX_TITLE);
    const body = o.body.trim().slice(0, MAX_BODY);
    return title && body ? { title, body } : null;
  });
}

/** The steps a phone should show: the catalogue with any admin wording laid over it. */
export function effectiveSteps(def: TourDef, rawOverrides: unknown): TourStepDef[] {
  const overrides = readOverrides(rawOverrides, def.steps.length);
  return def.steps.map((s, i) => ({ ...s, ...(overrides[i] ?? {}) }));
}

/** Progress only counts if it began after the last "show it again to everyone". */
export function progressCounts(row: { startedAt: Date } | null | undefined, restartAt: Date | null | undefined) {
  if (!row) return false;
  return !restartAt || row.startedAt >= restartAt;
}

export interface TourStateForUser {
  tourId: string;
  enabled: boolean;
  status: TourStatus | 'NEW';
  step: number;
  /** The app should start this tour by itself when the person lands on its screen. */
  autoStart: boolean;
  steps: TourStepDef[];
}

export async function toursForUser(userId: string): Promise<TourStateForUser[]> {
  const [configs, rows] = await Promise.all([
    prisma.tourConfig.findMany(),
    prisma.tourProgress.findMany({ where: { userId } })
  ]);
  return TOURS.map((def) => {
    const cfg = configs.find((c) => c.tourId === def.id);
    const row = rows.find((r) => r.tourId === def.id);
    const enabled = cfg?.enabled ?? true;
    const counted = progressCounts(row, cfg?.restartAt) ? row : undefined;
    const status = counted?.status ?? 'NEW';
    return {
      tourId: def.id,
      enabled,
      status,
      step: counted?.step ?? 0,
      autoStart: enabled && (status === 'NEW' || status === 'IN_PROGRESS'),
      steps: effectiveSteps(def, cfg?.steps)
    };
  });
}
