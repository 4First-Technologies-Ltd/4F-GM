/**
 * The data collection matrix (Data Collation Framework §3 and §30.6): for each data domain,
 * what we collect, where it lives, and what is still missing and in which phase it comes.
 * Kept by hand next to the code it describes: when a phase adds a record, update its rows
 * here. Live record counts come from the database. Also: the data dictionary, generated
 * from the Prisma schema, so it can never drift from the real tables.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';

export type Coverage = 'COLLECTED' | 'PARTIAL' | 'MISSING';

export interface RegisterItem {
  item: string;
  status: Coverage;
  /** Table.column(s), or where it would come from. */
  where: string;
  note?: string;
  /** For PARTIAL / MISSING: the framework phase that adds it, or 'later' when no phase covers it yet. */
  phase?: 2 | 3 | 4 | 'later';
}

export interface RegisterDomain {
  id: string;
  domain: string;
  section: string;
  source: string;
  owner: string;
  items: RegisterItem[];
  count: () => Promise<number>;
  countLabel: string;
}

const c = (item: string, where: string, note?: string): RegisterItem => ({ item, status: 'COLLECTED', where, note });
const p = (item: string, where: string, note: string, phase: 2 | 3 | 4 | 'later'): RegisterItem => ({ item, status: 'PARTIAL', where, note, phase });
const m = (item: string, note: string, phase: 2 | 3 | 4 | 'later'): RegisterItem => ({ item, status: 'MISSING', where: '—', note, phase });

export const REGISTER: RegisterDomain[] = [
  {
    id: 'customer', domain: 'Customers', section: '§4', source: 'Apps and website: sign-up, profile, activity', owner: 'Product',
    count: () => prisma.user.count(), countLabel: 'accounts',
    items: [
      c('ID, name, email, phone, created date, status', 'users'),
      c('Verification status (email, phone)', 'users.emailVerified, phoneVerifiedAt'),
      c('Consent and privacy choices', 'users.marketingOptIn, analyticsOptIn, ageConfirmedAt'),
      c('Referral source (invite codes)', 'referrals'),
      c('Location (state, LGA, city, area)', 'users.state, lga, city, area', 'Optional, as the customer told us (Reported)'),
      c('Customer category (household, restaurant, hotel, hospital…)', 'users.customerCategory', 'Optional at sign-up and on the profile (Reported)'),
      c('Registration channel, source and campaign', 'users.signupChannel, signupSource, signupCampaign', 'Set once at creation; source/campaign from the sign-up link'),
      p('Lifecycle dates (first order, first refill, last active…)', 'orders, users.lastActiveAt, data_events', 'Derived from events; no stored lifecycle table', 'later'),
      c('Behaviour: sign-ins, profile changes, orders, cancellations, support', 'user_activity_logs, data_events'),
      c('Behaviour: searches, listing views, cart adds/removals', 'app_events → data_events (website and app)', 'Not recorded for accounts that switched analytics off'),
      p('Behaviour: alert taps, notification engagement', 'app_events (screens only)', 'Push-open tracking not built', 'later')
    ]
  },
  {
    id: 'household', domain: 'Households', section: '§4.2', source: 'Optional household profile (customer-reported)', owner: 'Product',
    count: () => prisma.householdProfile.count(), countLabel: 'household profiles',
    items: [c('Household size, cylinders, sizes, appliances, fuels, purchase frequency, refill size, spend, delivery preference', 'household_profiles', 'Optional, on the website and app; Reported; deleted with the account')]
  },
  {
    id: 'business', domain: 'Businesses and suppliers', section: '§9.1', source: 'Vendor sign-up and verification', owner: 'Operations',
    count: () => prisma.vendorProfile.count(), countLabel: 'businesses',
    items: [
      c('ID, business name, contact, address, status', 'vendor_profiles'),
      c('Registration (CAC RC number), verification status', 'vendor_profiles.rcNumber, status'),
      c('Business types, billing model, plan', 'vendor_profiles.businessTypes, billingModel'),
      c('Onboarding date', 'vendor_profiles.createdAt'),
      p('Licences and regulatory documents', 'vendor_documents (old uploads only)', 'Only CAC is checked today', 'later'),
      c('State, LGA, city', 'branches.state, lga, city', 'LGA optional, entered by the vendor')
    ]
  },
  {
    id: 'station', domain: 'Branches (gas stations)', section: '§9.2', source: 'Vendor branches', owner: 'Operations',
    count: () => prisma.branch.count(), countLabel: 'branches',
    items: [
      c('Branch, address, state, city, coordinates, phone', 'branches'),
      c('Opening hours, taking orders, open/closed, suspended', 'branches.openingHours, acceptingOrders, isActive, suspendedAt'),
      c('Gas types and cylinder sizes sold', 'gas_listings by branch'),
      p('Delivery availability and service areas', 'delivery zones (platform), service_listings.areas', 'No per-branch delivery radius', 'later')
    ]
  },
  {
    id: 'inventory', domain: 'Inventory and prices', section: '§9.3–9.4', source: 'Vendor listing edits', owner: 'Operations',
    count: () => prisma.gasListing.count(), countLabel: 'listings',
    items: [
      c('Current stock state and quantity', 'gas_listings.inStock, stockQty'),
      c('Current price per kg / per item', 'gas_listings.pricePerKg, price'),
      c('Stock change history (stockouts, back in stock, quantities)', 'listing_changes (database trigger on gas_listings)', 'Who made the change is not recorded'),
      c('Price history (previous price, new price, date)', 'listing_changes (database trigger)'),
      p('Restocking quantity and supplier capacity', 'listing_changes stock_qty when the vendor counts stock', 'Capacity is not asked', 'later')
    ]
  },
  {
    id: 'device', domain: 'Devices (4FG Monitor)', section: '§5', source: 'Device telemetry (MQTT) and provisioning', owner: 'Engineering',
    count: () => prisma.device.count(), countLabel: 'devices',
    items: [
      c('ID, firmware, hardware revision, SIM, owner', 'devices'),
      c('Provisioned, claimed (activated), revoked dates', 'devices.provisionedAt, claimedAt, revokedAt'),
      c('Telemetry: weight, net kg, percent, temperature, timestamp', 'device_readings (Measured)'),
      c('Device events: boot, faults, tamper, low battery, tare, reconnect', 'device_events'),
      c('Online state, last seen', 'device_states'),
      c('Serial number, batch, manufacture and sale dates, warranty', 'devices.serialNumber, batch, manufacturedAt, soldAt, warrantyUntil', 'Entered by Operations'),
      c('Installation records (installer, checklist, commissioning)', 'device_installations', 'Entered by Operations'),
      c('Calibration records (reference vs measured, tolerance, evidence)', 'device_calibrations', 'PASS/FAIL worked out from the numbers'),
      c('Online/offline history (uptime)', 'device_status_changes (database trigger on device_states)')
    ]
  },
  {
    id: 'cylinder', domain: 'Cylinders', section: '§6', source: 'Customer cylinder profiles, devices', owner: 'Engineering',
    count: () => prisma.cylinder.count(), countLabel: 'registered cylinders',
    items: [
      c('Size (kg), owner, active cylinder (customer profiles)', 'cylinder_profiles'),
      c('Empty (tare) weight on the monitor', 'devices.emptyWeightKg'),
      c('Serial, manufacturer, brand, model, gas type, capacity, tare, manufacture date, condition, owner, custodian', 'cylinders', 'Register kept by Operations'),
      c('Lifecycle: registered, assigned, transferred, refilled, inspected, maintained, recertified, damaged, replaced, retired', 'cylinder_events', 'Refills on a linked monitor are added automatically (Measured)')
    ]
  },
  {
    id: 'consumption', domain: 'Gas consumption', section: '§7', source: 'Monitor readings only', owner: 'Engineering',
    count: () => prisma.deviceReadingDaily.count(), countLabel: 'monitor-days',
    items: [
      c('Readings with timestamps and quality (settled)', 'device_readings'),
      c('Daily use per monitor (start, end, min, max, used)', 'device_reading_daily'),
      c('By customer type and by state', 'Market intelligence → Consumption (monitors only)', 'Customer type and state as the owner told us'),
      p('Weekly / monthly / quarterly rollups', 'Computed from daily rows on request', 'No stored rollup tables', 'later'),
      c('Depletion forecast with range, checked against when the gas ran low', 'predictions (DEPLETION)', 'Predicted'),
      c('Unusual use flags', 'Forecasts → Anomalies', 'A flag to check, never a confirmed leak')
    ]
  },
  {
    id: 'refill', domain: 'Refills', section: '§8', source: 'Delivered gas orders', owner: 'Operations',
    count: () => prisma.order.count({ where: { vendorId: { not: null }, deliveredAt: { not: null } } }), countLabel: 'delivered vendor orders',
    items: [
      c('Refill: customer, supplier, branch, size, quantity, price, fee, status, dates', 'orders, order_items'),
      c('Customer confirmation', 'Delivery PIN (gas_refill_confirmed, Verified)'),
      p('Cylinder ID refilled', 'cylinder_events REFILLED for registered cylinders on a monitor', 'Only cylinders in the register and on a monitor', 'later'),
      c('Before/after measurement, declared vs measured quantity, disputes', 'refill_verifications', 'Only for customers with a monitor; Measured')
    ]
  },
  {
    id: 'orders', domain: 'Gas marketplace', section: '§10', source: 'Checkout, vendor, rider and gateway', owner: 'Product',
    count: () => prisma.order.count(), countLabel: 'orders',
    items: [
      c('Order: customer, supplier, product, quantity, price, address, status', 'orders, order_items'),
      c('Fulfilment timeline (paid, accepted, rider, pickup, delivery)', 'orders.*At, data_events'),
      c('Discount, delivery fee, commission, settlement', 'orders, earnings, payouts'),
      c('Cancellations and refunds owed', 'orders.status, refund tickets'),
      c('Search and discovery (terms, results, supplier views)', 'app_events → data_events (gas_searched, supplier_viewed)'),
      p('Payment processing fee', 'Gateway fee not stored per order', 'Reported in the gateway dashboard only', 'later')
    ]
  },
  {
    id: 'payments', domain: 'Payments', section: '§14', source: 'Paystack, MyIMO, Payfonte', owner: 'Finance',
    count: () => prisma.order.count({ where: { confirmedAt: { not: null } } }), countLabel: 'paid orders',
    items: [
      c('Reference, gateway, amount, status, date', 'orders.paystackRef, paymentProvider, paystackStatus'),
      c('Vendor settlement (split or payout), rider pay', 'earnings, payouts, rider_earnings'),
      c('Subscriptions and service call-out fees', 'subscription_invoices, service_requests'),
      p('Reconciliation status', 'Reconcile jobs confirm payments; no reconciliation ledger', 'No daily reconciliation ledger yet', 'later'),
      c('No card data stored', 'Only gateway references and the encrypted subscription authorization')
    ]
  },
  {
    id: 'accessories', domain: 'Accessories', section: '§11', source: 'Merchant catalogue and orders', owner: 'Product',
    count: () => prisma.gasListing.count({ where: { kind: 'ACCESSORY' } }), countLabel: 'accessory listings',
    items: [
      c('Product, category, brand, description, specs, photos, price, stock, merchant', 'gas_listings (ACCESSORY)'),
      c('Purchases and ratings', 'order_items, product_reviews'),
      p('Gas/cylinder compatibility, warranty, certification', 'gas_listings.specs (free label/value pairs)', 'Not structured fields', 'later'),
      p('Views, searches, cart adds/removals', 'app_events → data_events', 'Abandoned carts need the cart on the server', 'later'),
      m('Returns', 'No returns flow', 'later')
    ]
  },
  {
    id: 'services', domain: 'Service providers', section: '§12', source: 'Service listings and bookings', owner: 'Operations',
    count: () => prisma.serviceRequest.count(), countLabel: 'bookings',
    items: [
      c('Provider, categories, areas, radius, call-out fee', 'service_listings'),
      c('Booking: customer, problem notes, address, preferred time, status timeline', 'service_requests'),
      c('Completion confirmed by customer PIN', 'service_requests.completedAt'),
      m('Qualifications, certifications, portfolio', 'Provider verification', 'later'),
      m('Quotations, final price, rating, rework', 'Work is priced on site; no rating yet', 'later')
    ]
  },
  {
    id: 'logistics', domain: 'Logistics', section: '§13', source: 'Rider pool and fleets', owner: 'Operations',
    count: () => prisma.riderProfile.count(), countLabel: 'riders',
    items: [
      c('Rider: vehicle, plate, status, fleet', 'rider_profiles'),
      c('Fleet companies and their riders', 'logistics_companies'),
      c('Delivery: pickup, destination, distance, fee, timestamps, proof (PIN)', 'orders, data_events'),
      c('Fare negotiation', 'delivery_offers, delivery_negotiation_events'),
      m('Driving licence and vehicle documents', 'Restricted upload', 'later')
    ]
  },
  {
    id: 'support', domain: 'Support and complaints', section: '§15', source: 'Support inbox, business inbox, contact form', owner: 'Support',
    count: () => prisma.ticket.count(), countLabel: 'tickets',
    items: [
      c('Ticket, requester, order, channel, priority, status, agent, timestamps', 'tickets, ticket_messages'),
      c('Complaint categories', 'tickets.category', 'Order, payment, delivery, account, supplier, device, measurement, accessory, service, safety, other'),
      c('Customer feedback', 'reviews (orders)')
    ]
  },
  {
    id: 'safety', domain: 'Safety and incidents', section: '§16', source: 'Customers, monitors, inspectors', owner: 'Operations',
    count: () => prisma.safetyIncident.count(), countLabel: 'incidents',
    items: [
      c('Reports from customers and businesses (website and app)', 'safety_incidents', 'Reported'),
      c('Device alerts and admin records, investigation, inspection, findings, corrective action, follow-up', 'safety_incidents', 'Confirmed only with who inspected and what they found')
    ]
  },
  {
    id: 'marketing', domain: 'Marketing and acquisition', section: '§17', source: 'Campaigns, referrals, social', owner: 'Growth',
    count: () => prisma.campaign.count(), countLabel: 'email campaigns',
    items: [
      c('Email campaigns and recipients', 'campaigns, campaign_recipients'),
      c('Referrals and promo codes', 'referrals, promo_codes'),
      c('Leads pipeline', 'leads'),
      c('Budget and spend by channel and campaign', 'marketing_spend', 'Entered by Operations'),
      c('Attribution of new paying customers to a source', 'users.signupSource vs marketing_spend.sourceKey', 'Website sign-up links; app sign-ups have no source'),
      p('Ads, impressions, leads per ad', 'marketing_spend.leads only', 'No ad platform is connected', 'later')
    ]
  },
  {
    id: 'market', domain: 'External market data', section: '§18–19', source: 'Published datasets', owner: 'Management',
    count: () => prisma.externalDataset.count(), countLabel: 'datasets',
    items: [
      c('External dataset register (publisher, method, period, coverage, licence, reliability, limitations)', 'external_datasets', 'Entered by Operations'),
      c('Demographic, energy, industry and price figures', 'market_data_points (EXTERNAL, each tied to its dataset)'),
      c('TAM / SAM / SOM per segment, revenue stream and place', 'market_models', 'Every input cites a figure or a written assumption'),
      c('Market penetration', 'Computed live from our customers against each model'),
      c('Opportunities (records and live signals)', 'market_opportunities; signals computed from our data'),
      c('Price intelligence and supplier concentration by state', 'Computed from gas_listings, listing_changes and orders'),
      c('Affordability and price sensitivity', 'Computed from delivered orders and price changes', 'Behaviour only; no income is inferred'),
      p('Regulatory register (licences, standards, policies)', 'As datasets with notes', 'No dedicated regulatory register', 'later')
    ]
  },
  {
    id: 'forecasts', domain: 'Forecasts', section: '§22', source: 'Forecasting models', owner: 'Data',
    count: () => prisma.prediction.count(), countLabel: 'predictions',
    items: [
      c('Gas running out, next refill, churn risk, stock running out, demand (orders, services, deliveries)', 'predictions', 'Model version, inputs, range, confidence, actual outcome and error'),
      c('Accuracy per model version', 'Forecasts → Accuracy'),
      p('Customer lifetime value, market growth, device failure and penetration forecasts', '—', 'Not built: too little history to forecast honestly', 'later'),
      p('Machine-learned models', '—', 'Rule-based first; replace a rule only when a new version beats it on the recorded accuracy', 'later')
    ]
  }
];

export async function coverage() {
  return Promise.all(
    REGISTER.map(async ({ count, ...d }) => {
      let records: number | null = null;
      try {
        records = await count();
      } catch {
        records = null;
      }
      const tally = { COLLECTED: 0, PARTIAL: 0, MISSING: 0 } as Record<Coverage, number>;
      for (const i of d.items) tally[i.status]++;
      return { ...d, records, tally };
    })
  );
}

// ── Data dictionary ────────────────────────────────────────────────────────────
const RESTRICTED = /(password|secret|token|hash|otp|pin(?!g)|authorization|iccid|imei|bankAccount|accountNumber)/i;
const PERSONAL = /^(email|phone|name|address|deliveryAddress|requesterEmail|requesterName|lat|lng|avatarUrl|actorEmail|actorName|ipAddress)$/i;

export function dictionary() {
  return Prisma.dmmf.datamodel.models.map((model) => ({
    model: model.name,
    table: model.dbName ?? model.name,
    description: model.documentation ?? null,
    fields: model.fields
      .filter((f) => f.kind !== 'object')
      .map((f) => ({
        name: f.name,
        type: f.isList ? `${f.type}[]` : f.type,
        required: f.isRequired,
        unique: f.isUnique || f.isId,
        description: f.documentation ?? null,
        sensitivity: RESTRICTED.test(f.name) ? 'restricted' : PERSONAL.test(f.name) ? 'personal' : 'internal'
      }))
  }));
}
