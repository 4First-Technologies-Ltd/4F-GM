/**
 * Data quality checks (Data Collation Framework §23): completeness, consistency, validity,
 * uniqueness and timeliness, each as "N problem records out of M", with what to do about it.
 * Read-only.
 */
import { prisma } from './prisma';

export interface QualityCheck {
  id: string;
  dimension: 'Completeness' | 'Consistency' | 'Validity' | 'Uniqueness' | 'Timeliness';
  area: string;
  label: string;
  problems: number;
  total: number;
  /** Share of records that pass, 0–100 (null when there is nothing to check). */
  score: number | null;
  hint: string;
}

const check = (d: Omit<QualityCheck, 'score'>): QualityCheck => ({
  ...d,
  score: d.total > 0 ? Math.round(((d.total - d.problems) / d.total) * 1000) / 10 : null
});

export async function qualityChecks(): Promise<QualityCheck[]> {
  const day = 864e5;
  const now = Date.now();
  const [
    customers, customersNoPhone, vendors, vendorsNoRc, branches, branchesNoPin, branchesNoState,
    gasListings, gasUnorderable, listings, listingsStale, vendorOrders, ordersNoBranch,
    delivered, deliveredNoTime, paidStatuses, paidNoTime, claimed, claimedSilent,
    readings30, readingsUnsettled, dupPhones
  ] = await Promise.all([
    prisma.user.count({ where: { role: 'CONSUMER', isSuspended: false } }),
    prisma.user.count({ where: { role: 'CONSUMER', isSuspended: false, OR: [{ phone: null }, { phone: '' }] } }),
    prisma.vendorProfile.count(),
    prisma.vendorProfile.count({ where: { rcNumber: null } }),
    prisma.branch.count({ where: { isActive: true } }),
    prisma.branch.count({ where: { isActive: true, OR: [{ lat: null }, { lng: null }] } }),
    prisma.branch.count({ where: { isActive: true, OR: [{ state: null }, { state: '' }] } }),
    prisma.gasListing.count({ where: { kind: 'GAS' } }),
    prisma.gasListing.count({ where: { kind: 'GAS', sellsLoose: false, cylinderSizes: { isEmpty: true } } }),
    prisma.gasListing.count(),
    prisma.gasListing.count({ where: { updatedAt: { lt: new Date(now - 60 * day) } } }),
    prisma.order.count({ where: { vendorId: { not: null } } }),
    prisma.order.count({ where: { vendorId: { not: null }, branchId: null } }),
    prisma.order.count({ where: { status: 'DELIVERED' } }),
    prisma.order.count({ where: { status: 'DELIVERED', deliveredAt: null } }),
    prisma.order.count({ where: { status: { in: ['CONFIRMED', 'ACCEPTED', 'OUT_FOR_DELIVERY', 'DELIVERED'] } } }),
    prisma.order.count({ where: { status: { in: ['CONFIRMED', 'ACCEPTED', 'OUT_FOR_DELIVERY', 'DELIVERED'] }, confirmedAt: null } }),
    prisma.device.count({ where: { claimedAt: { not: null }, revokedAt: null } }),
    prisma.device.count({ where: { claimedAt: { not: null }, revokedAt: null, OR: [{ state: null }, { state: { OR: [{ lastReadingAt: null }, { lastReadingAt: { lt: new Date(now - 7 * day) } }] } }] } }),
    prisma.deviceReading.count({ where: { t: { gte: new Date(now - 30 * day) } } }),
    prisma.deviceReading.count({ where: { t: { gte: new Date(now - 30 * day) }, settled: false } }),
    prisma.user.groupBy({ by: ['phone'], where: { phone: { not: null }, NOT: { phone: '' }, isSuspended: false }, _count: true, having: { phone: { _count: { gt: 1 } } } })
  ]);
  const dupCount = dupPhones.reduce((s, r) => s + r._count, 0);
  const [noCategory, cylinders, cylNoSerial, cylActive, cylOverdue, calibrated, calOverdue, unresolvedSafety, safetyOld] = await Promise.all([
    prisma.user.count({ where: { role: 'CONSUMER', isSuspended: false, customerCategory: null } }),
    prisma.cylinder.count(),
    prisma.cylinder.count({ where: { serialNumber: null } }),
    prisma.cylinder.count({ where: { status: 'ACTIVE' } }),
    prisma.cylinder.count({ where: { status: 'ACTIVE', nextInspectionDue: { lt: new Date(now) } } }),
    prisma.device.count({ where: { claimedAt: { not: null }, revokedAt: null } }),
    prisma.device.count({ where: { claimedAt: { not: null }, revokedAt: null, calibrations: { some: {} }, NOT: { calibrations: { some: { OR: [{ nextDueAt: { gt: new Date(now) } }, { nextDueAt: null, calibratedAt: { gt: new Date(now - 365 * day) } }] } } } } }),
    prisma.safetyIncident.count({ where: { status: { not: 'RESOLVED' } } }),
    prisma.safetyIncident.count({ where: { status: 'REPORTED', createdAt: { lt: new Date(now - 2 * day) } } })
  ]);

  return [
    check({ id: 'customer_phone', dimension: 'Completeness', area: 'Customers', label: 'Customers without a phone number', problems: customersNoPhone, total: customers, hint: 'Delivery calls need it; the profile screens ask for it.' }),
    check({ id: 'vendor_rc', dimension: 'Completeness', area: 'Businesses', label: 'Businesses without a CAC RC number', problems: vendorsNoRc, total: vendors, hint: 'Cannot be approved without it (Vendors page).' }),
    check({ id: 'branch_pin', dimension: 'Completeness', area: 'Branches', label: 'Open branches without a map pin', problems: branchesNoPin, total: branches, hint: 'Delivery fares and "nearest" fall back to guesses. Owners set it on Branches.' }),
    check({ id: 'branch_state', dimension: 'Completeness', area: 'Branches', label: 'Open branches without a state', problems: branchesNoState, total: branches, hint: 'Location reports and zones need the state.' }),
    check({ id: 'listing_orderable', dimension: 'Validity', area: 'Listings', label: 'Gas listings with no orderable size', problems: gasUnorderable, total: gasListings, hint: 'No weight sizes and no loose gas: customers cannot order them.' }),
    check({ id: 'listing_stale', dimension: 'Timeliness', area: 'Listings', label: 'Listings not updated in 60 days', problems: listingsStale, total: listings, hint: 'Stock and price may be out of date; ask the vendor to confirm.' }),
    check({ id: 'order_branch', dimension: 'Completeness', area: 'Orders', label: 'Vendor orders without a branch', problems: ordersNoBranch, total: vendorOrders, hint: 'Orders from before branches existed; location reports skip them.' }),
    check({ id: 'order_delivered_time', dimension: 'Consistency', area: 'Orders', label: 'Delivered orders without a delivery time', problems: deliveredNoTime, total: delivered, hint: 'Older orders; delivery-time figures leave them out.' }),
    check({ id: 'order_paid_time', dimension: 'Consistency', area: 'Orders', label: 'Paid orders without a payment time', problems: paidNoTime, total: paidStatuses, hint: 'Older orders; payment figures by date leave them out.' }),
    check({ id: 'device_silent', dimension: 'Timeliness', area: 'Devices', label: 'Claimed monitors with no reading for 7 days', problems: claimedSilent, total: claimed, hint: 'Offline, unpowered or faulty: check the Device page.' }),
    check({ id: 'reading_unsettled', dimension: 'Validity', area: 'Devices', label: 'Readings taken while the scale was not settled (30 days)', problems: readingsUnsettled, total: readings30, hint: 'Not used for consumption; many may mean a loose or knocked platform.' }),
    check({ id: 'customer_category', dimension: 'Completeness', area: 'Customers', label: 'Customers who have not given their category', problems: noCategory, total: customers, hint: 'Optional for them; asked at sign-up and on the profile. Never fill it in for them.' }),
    check({ id: 'cylinder_serial', dimension: 'Completeness', area: 'Cylinders', label: 'Registered cylinders without a serial number', problems: cylNoSerial, total: cylinders, hint: 'Add the stamped serial on Cylinders so it can be traced.' }),
    check({ id: 'cylinder_inspection', dimension: 'Timeliness', area: 'Cylinders', label: 'Cylinders past their inspection date', problems: cylOverdue, total: cylActive, hint: 'Record the inspection on Cylinders, or take the cylinder out of service.' }),
    check({ id: 'calibration_overdue', dimension: 'Timeliness', area: 'Devices', label: 'Calibrated monitors overdue for recalibration', problems: calOverdue, total: calibrated, hint: 'Due date passed (or a year since the last check). Record it on Monitor records.' }),
    check({ id: 'safety_untouched', dimension: 'Timeliness', area: 'Safety', label: 'Safety reports untouched for 2 days', problems: safetyOld, total: Math.max(unresolvedSafety, safetyOld), hint: 'Move them to Under investigation and assign someone (Safety page).' }),
    check({ id: 'duplicate_phone', dimension: 'Uniqueness', area: 'Customers', label: 'Accounts sharing a phone number', problems: dupCount, total: customers, hint: 'Possible duplicate people or a shared business phone.' })
  ];
}
