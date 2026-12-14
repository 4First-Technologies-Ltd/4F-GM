/**
 * The event catalogue of the Data Collation Framework (§25): every event name we record,
 * what it means, where it comes from and how sure it is. The admin Data intelligence page
 * shows this list with live counts, so a name that is not collected yet says so (and why)
 * rather than silently showing zero.
 *
 * Rules:
 *  - Names are lower_snake_case, past tense, and never renamed: a change of meaning gets a
 *    new `version` (stored on each row as schemaVersion).
 *  - `source` says where the rows come from:
 *      collector     → rows in data_events written by lib/dataCollector.ts
 *      device_readings → kept in device_readings itself (one row per reading would double it)
 *      not_collected → named in the framework but nothing records it yet (`gap` says why)
 */
import type { DataClass } from '@prisma/client';

export type EventDomain = 'customer' | 'device' | 'cylinder' | 'gas' | 'inventory' | 'accessories' | 'services' | 'logistics' | 'financial' | 'support' | 'safety' | 'device_sales';

export interface EventDef {
  name: string;
  domain: EventDomain;
  description: string;
  version: number;
  source: 'collector' | 'device_readings' | 'not_collected';
  classification: DataClass;
  /** Where the time comes from, or why it cannot be collected yet. */
  note: string;
  /** In the framework's mandatory list (§25.1). */
  mandatory: boolean;
}

const def = (
  name: string,
  domain: EventDomain,
  description: string,
  source: EventDef['source'],
  note: string,
  opts: { classification?: DataClass; mandatory?: boolean; version?: number } = {}
): EventDef => ({
  name,
  domain,
  description,
  version: opts.version ?? 1,
  source,
  classification: opts.classification ?? 'ACTUAL',
  note,
  mandatory: opts.mandatory ?? true
});

export const EVENT_CATALOG: EventDef[] = [
  // Customer (any account: role in actorType)
  def('customer_registered', 'customer', 'An account was created (any role).', 'collector', 'users.createdAt'),
  def('customer_verified', 'customer', 'The account proved its email address.', 'collector', 'user activity EMAIL_VERIFIED; Google/Apple sign-ups are verified at creation'),
  def('customer_logged_in', 'customer', 'Signed in with a password, Google or Apple.', 'collector', 'user activity SIGNED_IN'),
  def('customer_profile_updated', 'customer', 'Changed their own profile.', 'collector', 'user activity PROFILE_UPDATED'),
  def('customer_deactivated', 'customer', 'Deleted their account or was suspended.', 'collector', 'user activity ACCOUNT_DELETED; users.suspendedAt'),
  def('customer_household_updated', 'customer', 'Filled in or changed the optional household profile.', 'collector', 'user activity HOUSEHOLD_UPDATED', { classification: 'REPORTED', mandatory: false }),

  // Devices (4FG Monitor)
  def('device_registered', 'device', 'A monitor was provisioned at the factory.', 'collector', 'devices.provisionedAt'),
  def('device_activated', 'device', 'A customer claimed the monitor.', 'collector', 'devices.claimedAt'),
  def('device_installed', 'device', 'A technician installed and commissioned the monitor.', 'collector', 'device_installations.installedAt (entered by Operations)', { classification: 'REPORTED' }),
  def('device_reading_received', 'device', 'A weight reading arrived from a monitor.', 'device_readings', 'Each reading is a row in device_readings', { classification: 'MEASURED' }),
  def('device_disconnected', 'device', 'A monitor went offline.', 'collector', 'device_status_changes (written by a trigger on device_states)', { classification: 'MEASURED' }),
  def('device_reconnected', 'device', 'A monitor came back online.', 'collector', 'device_status_changes (not the first time it came online)', { classification: 'MEASURED' }),
  def('device_fault_detected', 'device', 'A monitor reported a fault or tampering.', 'collector', 'device events FAULT, TAMPER', { classification: 'MEASURED' }),
  def('device_calibrated', 'device', 'A technician checked the monitor against a reference weight.', 'collector', 'device_calibrations.calibratedAt (result PASS/FAIL from the numbers)', { classification: 'VERIFIED' }),
  def('device_tared', 'device', 'The empty-cylinder weight was set on the monitor (tare).', 'collector', 'device event TARE_DONE', { classification: 'MEASURED', mandatory: false }),
  def('device_battery_low', 'device', 'A monitor reported a low battery.', 'collector', 'device event LOW_BATTERY', { classification: 'MEASURED', mandatory: false }),
  def('device_booted', 'device', 'A monitor restarted.', 'collector', 'device event BOOT', { classification: 'MEASURED', mandatory: false }),
  def('cylinder_changed', 'device', 'The monitor saw a cylinder swap (a refill on the platform).', 'collector', 'device event CYLINDER_CHANGED', { classification: 'MEASURED', mandatory: false }),

  // Gas marketplace
  def('gas_searched', 'gas', 'A customer searched the marketplace.', 'collector', 'app_events from the website and app (term, filters, results); dropped for accounts that switched analytics off'),
  def('supplier_viewed', 'gas', 'A customer opened a gas listing or supplier.', 'collector', 'app_events from the website and app'),
  def('gas_added_to_cart', 'gas', 'Gas went into a cart.', 'collector', 'app_events from the website and app', { mandatory: false }),
  def('gas_removed_from_cart', 'gas', 'Gas left a cart.', 'collector', 'app_events from the website and app', { mandatory: false }),
  def('gas_order_created', 'gas', 'An order with gas in it was placed (before payment).', 'collector', 'orders.createdAt'),
  def('gas_payment_confirmed', 'gas', 'The gas order was paid.', 'collector', 'orders.confirmedAt'),
  def('gas_order_accepted', 'gas', 'The supplier accepted the paid order.', 'collector', 'orders.acceptedAt'),
  def('gas_order_dispatched', 'gas', 'The rider collected the gas from the supplier.', 'collector', 'orders.pickedUpAt'),
  def('gas_order_delivered', 'gas', 'The gas reached the customer.', 'collector', 'orders.deliveredAt'),
  def('gas_order_completed', 'gas', 'The order was closed as delivered.', 'collector', 'orders.deliveredAt (delivery needs the customer PIN, so it is the completion)'),
  def('gas_order_cancelled', 'gas', 'The gas order was cancelled.', 'collector', 'orders.updatedAt when CANCELLED (time approximate: no cancelledAt column)', { classification: 'ESTIMATED' }),
  def('gas_refill_confirmed', 'gas', 'The customer confirmed receiving the refill with their PIN.', 'collector', 'orders.deliveredAt; the PIN is the customer confirmation', { classification: 'VERIFIED' }),

  // Accessories
  def('accessory_viewed', 'accessories', 'A customer opened an accessory.', 'collector', 'app_events from the website and app'),
  def('accessory_searched', 'accessories', 'A customer searched accessories.', 'collector', 'app_events from the website and app (searches with the accessories filter)'),
  def('accessory_added_to_cart', 'accessories', 'An accessory went into a cart.', 'collector', 'app_events from the website and app'),
  def('accessory_removed_from_cart', 'accessories', 'An accessory left a cart.', 'collector', 'app_events from the website and app'),
  def('accessory_purchased', 'accessories', 'An order with accessories in it was paid.', 'collector', 'orders.confirmedAt, accessory lines only'),
  def('accessory_returned', 'accessories', 'An accessory was returned.', 'not_collected', 'There is no returns flow.'),
  def('accessory_review_submitted', 'accessories', 'A customer rated an accessory.', 'collector', 'product_reviews.createdAt', { classification: 'REPORTED', mandatory: false }),

  // Services
  def('service_provider_viewed', 'services', 'A customer opened a service.', 'collector', 'app_events from the website and app'),
  def('service_requested', 'services', 'A service visit was booked (before payment).', 'collector', 'service_requests.createdAt'),
  def('service_quote_submitted', 'services', 'A provider quoted for the work.', 'not_collected', 'Work is priced on site; only the call-out fee is in the app.'),
  def('service_booking_accepted', 'services', 'The provider accepted the paid booking.', 'collector', 'service_requests.acceptedAt'),
  def('service_job_started', 'services', 'The provider started work on site.', 'collector', 'service_requests.startedAt'),
  def('service_job_completed', 'services', 'The customer confirmed completion with their PIN.', 'collector', 'service_requests.completedAt', { classification: 'VERIFIED' }),
  def('service_job_cancelled', 'services', 'The booking was declined or cancelled.', 'collector', 'service_requests.closedAt when DECLINED or CANCELLED'),
  def('service_review_submitted', 'services', 'A customer rated a service visit.', 'not_collected', 'Service visits have no rating yet.'),

  // Logistics
  def('delivery_assigned', 'logistics', 'A rider was attached to the order.', 'collector', 'orders.assignedAt'),
  def('delivery_accepted', 'logistics', 'A rider took the job from the pool.', 'collector', 'orders.assignedAt (riders choose their jobs, so taking it is accepting it; admin assignments included)'),
  def('delivery_picked_up', 'logistics', 'The rider collected the order.', 'collector', 'orders.pickedUpAt'),
  def('delivery_in_transit', 'logistics', 'The order is on its way.', 'collector', 'orders.pickedUpAt (in transit from pickup until delivery)'),
  def('delivery_completed', 'logistics', 'The rider delivered with the customer PIN.', 'collector', 'orders.deliveredAt', { classification: 'VERIFIED' }),
  def('delivery_failed', 'logistics', 'An order a rider had taken was cancelled before delivery.', 'collector', 'orders.updatedAt when CANCELLED after a rider was assigned (time approximate)', { classification: 'ESTIMATED' }),

  // Financial
  def('payment_initiated', 'financial', 'A payment was started with a gateway.', 'collector', 'orders.createdAt / service_requests.createdAt, with the gateway'),
  def('payment_confirmed', 'financial', 'A payment was confirmed by the gateway.', 'collector', 'orders.confirmedAt / service_requests.paidAt'),
  def('payment_failed', 'financial', 'A payment was never completed.', 'collector', 'orders and bookings expired unpaid (time approximate)', { classification: 'ESTIMATED' }),
  def('refund_initiated', 'financial', 'A refund ticket was opened for a paid order or booking.', 'collector', 'tickets.createdAt, PAYMENT tickets linked to a cancelled order'),
  def('refund_completed', 'financial', 'The refund ticket was closed by an admin.', 'collector', 'tickets.resolvedAt (refunds are made by hand; closing the ticket is the record)', { classification: 'REPORTED' }),
  def('settlement_completed', 'financial', 'A vendor payout or rider pay transfer succeeded.', 'collector', 'payouts.paidAt / rider_earnings.paidAt'),

  // Inventory and prices (trigger-written history, listing_changes)
  def('listing_created', 'inventory', 'A product was listed, with its first price.', 'collector', 'listing_changes kind created', { classification: 'REPORTED', mandatory: false }),
  def('listing_price_changed', 'inventory', 'A product\'s price changed (old → new).', 'collector', 'listing_changes kind price', { classification: 'REPORTED', mandatory: false }),
  def('listing_stock_changed', 'inventory', 'A product went out of stock or came back.', 'collector', 'listing_changes kind stock (status out_of_stock / back_in_stock)', { classification: 'REPORTED', mandatory: false }),
  def('listing_deleted', 'inventory', 'A product was removed.', 'collector', 'listing_changes kind deleted', { mandatory: false }),

  // Cylinder register (cylinder_events)
  ...(['registered', 'assigned', 'transferred', 'refilled', 'inspected', 'maintained', 'recertified', 'damaged', 'replaced', 'retired'] as const).map((k) =>
    def(`cylinder_${k}`, 'cylinder', `A registered cylinder was ${k}.`, 'collector', `cylinder_events kind ${k.toUpperCase()}${k === 'refilled' ? ' (Operations, or found by the linked monitor: Measured)' : ' (Operations)'}`, { classification: 'REPORTED', mandatory: false })
  ),

  // Refill verification
  def('refill_verified', 'gas', 'A delivered refill was compared with the customer\'s monitor (matched, short, over, no readings).', 'collector', 'refill_verifications', { classification: 'MEASURED', mandatory: false }),

  // Safety
  def('safety_incident_reported', 'safety', 'A safety concern was reported or a device alert recorded.', 'collector', 'safety_incidents.createdAt', { classification: 'REPORTED', mandatory: false }),
  def('safety_incident_confirmed', 'safety', 'An inspection confirmed the incident.', 'collector', 'safety_incidents status CONFIRMED (time approximate)', { classification: 'VERIFIED', mandatory: false }),
  def('safety_incident_resolved', 'safety', 'The incident was closed with a corrective action.', 'collector', 'safety_incidents.resolvedAt', { mandatory: false }),

  // Support
  def('support_ticket_opened', 'support', 'A support ticket was opened.', 'collector', 'tickets.createdAt', { mandatory: false }),
  def('support_ticket_resolved', 'support', 'A support ticket was resolved.', 'collector', 'tickets.resolvedAt', { mandatory: false }),
  def('order_review_submitted', 'support', 'A customer rated the supplier (and rider) after delivery.', 'collector', 'reviews.createdAt', { classification: 'REPORTED', mandatory: false }),

  // 4FG Monitor sales (orders with no vendor)
  def('monitor_order_created', 'device_sales', 'A 4FG Monitor order was placed.', 'collector', 'orders.createdAt, platform orders', { mandatory: false }),
  def('monitor_order_paid', 'device_sales', 'A 4FG Monitor order was paid.', 'collector', 'orders.confirmedAt, platform orders', { mandatory: false }),
  def('monitor_order_delivered', 'device_sales', 'A 4FG Monitor reached the customer.', 'collector', 'orders.deliveredAt, platform orders', { classification: 'VERIFIED', mandatory: false })
];

export const EVENT_BY_NAME = new Map(EVENT_CATALOG.map((e) => [e.name, e]));
