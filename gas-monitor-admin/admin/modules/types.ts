/**
 * Row shapes returned by the admin API, derived from the Prisma schema and the
 * `select`/`include` clauses in gas-monitor-backend/src/routes/admin/*.
 *
 * Kept in one file so a backend `select` change has a single place to land.
 */

export type VendorStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type VendorPlan = 'BASIC' | 'GROWTH' | 'PRO';
export type RiderStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
/** CONFIRMED = paid, waiting for the vendor; ACCEPTED = in the rider job pool (or claimed once riderId is set). */
export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'ACCEPTED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
export type GasType = 'COOKING' | 'MEDICAL' | 'INDUSTRIAL' | 'BULK' | 'OTHER';
export type UserRole = 'CONSUMER' | 'VENDOR' | 'RIDER';
export type AdminRoleValue = 'SUPER_ADMIN' | 'OPERATIONS' | 'SUPPORT' | 'SOCIAL';
export type SmosRoleValue = 'MANAGEMENT' | 'MANAGER' | 'REVIEWER' | 'VIEWER';

export interface BranchRow {
  id: string;
  name: string;
  address: string;
  state: string | null;
  city: string | null;
  phone: string;
  isMain: boolean;
  isActive: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  /** Lagos-time weekly hours; a day null = closed, missing = open all day. Null = no hours. */
  openingHours?: Partial<Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', { open: string; close: string } | null>> | null;
  /** The vendor's or manager's "pause orders" switch. */
  acceptingOrders?: boolean;
  /** Revoked access is omitted. Present on detail reads only. */
  staff?: BranchStaffBrief[];
}

export interface BranchStaffBrief {
  id: string;
  email: string;
  status: 'INVITED' | 'ACTIVE' | 'REVOKED';
  expiresAt: string;
  user?: { name: string } | null;
  /** The role they hold in the business (vendor staff roles). */
  roleName?: string;
  /** True = works on every branch. */
  allBranches?: boolean;
}

export interface BranchStaffRow {
  id: string;
  email: string;
  status: 'INVITED' | 'ACTIVE' | 'REVOKED';
  /** `INVITED` past its expiry reads as `EXPIRED`. */
  displayStatus: 'INVITED' | 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
  user: { id: string; name: string; isSuspended: boolean; emailVerified: boolean } | null;
  vendor: { id: string; businessName: string };
  /** The business's role this person holds, with its permission keys. */
  role: { id: string; name: string; permissions: string[] };
  /** True = every branch, including ones opened later. */
  allBranches: boolean;
  branches: {
    id: string;
    name: string;
    city: string | null;
    state: string | null;
    isActive: boolean;
    suspendedAt: string | null;
  }[];
  /** "All branches" or the branch names. */
  scope: string;
}

export interface VendorRow {
  id: string;
  businessName: string;
  businessAddress: string;
  bio: string | null;
  phone: string;
  /** CAC registration number; required before the vendor can be approved. */
  rcNumber: string | null;
  status: VendorStatus;
  plan: VendorPlan;
  planChangedAt: string | null;
  planLockedUntil: string | null;
  /** Admin-negotiated commission percent that overrides the plan's rate; null = plan rate. */
  customCommissionPercent: number | null;
  lat: number | null;
  lng: number | null;
  createdAt: string;
  user: {
    id: string;
    name: string;
    email: string;
    createdAt: string;
    isSuspended: boolean;
    suspendedReason: string | null;
  };
  documents: { id: string; url: string; fileName: string }[];
  /** Newest first, capped server-side. Present on detail reads only. */
  planChanges?: VendorPlanChangeRow[];
  /** Main branch first. Present on detail reads only. */
  branches?: BranchRow[];
  _count: { listings: number; orders: number };
}

export type BroadcastAudience = 'ALL' | 'CONSUMERS' | 'VENDORS' | 'RIDERS' | 'USER';

export interface BroadcastRow {
  id: string;
  title: string;
  body: string;
  audience: BroadcastAudience;
  targetUserId: string | null;
  sendInApp: boolean;
  sendEmail: boolean;
  sendPush: boolean;
  status: 'SENDING' | 'SENT' | 'FAILED';
  recipientCount: number;
  emailsSent: number;
  pushesSent: number;
  error: string | null;
  createdByName: string | null;
  createdByEmail: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface VendorPlanChangeRow {
  id: string;
  fromPlan: VendorPlan;
  toPlan: VendorPlan;
  actor: 'VENDOR' | 'ADMIN';
  actorName: string | null;
  actorEmail: string | null;
  bypassedCooldown: boolean;
  createdAt: string;
}

export interface OrderRow {
  id: string;
  /** Size label; for a cart, a summary of its lines (see items). */
  cylinderSize: string;
  quantity: number;
  /** Cart lines (empty on orders from before carts). */
  items?: { id: string; kind: 'GAS' | 'ACCESSORY'; label: string; quantity: number; unitPrice: number; lineTotal: number; swap?: boolean }[];
  /** Cylinder swap: the rider collects the customer's empty at the door. Outcome COLLECTED, or NOT_RETURNED (cancelled, gas refunded). */
  hasSwap?: boolean;
  swapOutcome?: 'COLLECTED' | 'NOT_RETURNED' | null;
  emptiesCollectedAt?: string | null;
  totalAmount: number;
  /** Paid by 4FG: totalAmount = items + deliveryFee - discountAmount. */
  discountAmount: number;
  deliveryAddress: string;
  status: OrderStatus;
  supplierName: string | null;
  /** PAYSTACK or MYIMO. paystackRef and paystackStatus hold that gateway's values. */
  paymentProvider: string;
  paystackRef: string | null;
  paystackStatus: string | null;
  /** When the order last started waiting in the rider job pool. */
  poolEnteredAt?: string | null;
  /** Open bidding (backend lib/deliveryNegotiation.ts). FIXED/null = not negotiated. */
  fareMode?: 'FIXED' | 'OFFER' | 'OPEN' | null;
  fareStatus?: 'NEGOTIATING' | 'AWAITING_TOPUP' | 'LOCKED' | 'EXPIRED' | null;
  paidFare?: number | null;
  agreedFare?: number | null;
  deliveryFee?: number;
  createdAt: string;
  consumer: { id: string; name: string; email: string };
  vendor: { id: string; businessName: string } | null;
  rider: { id: string; phone: string; user: { name: string } } | null;
}

export type CompanyStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface CompanyRow {
  id: string;
  companyName: string;
  address: string;
  state: string | null;
  city: string | null;
  phone: string;
  status: CompanyStatus;
  createdAt: string;
  user: { id: string; name: string; email: string; createdAt: string };
  /** Present on detail reads only. */
  riders?: {
    id: string;
    phone: string;
    vehicleType: string | null;
    plateNumber: string | null;
    status: RiderStatus;
    user: { name: string; email: string };
  }[];
  invites?: { id: string; email: string; expiresAt: string }[];
  _count: { riders: number };
}

export interface RiderRow {
  id: string;
  phone: string;
  vehicleType: string | null;
  plateNumber: string | null;
  lat: number | null;
  lng: number | null;
  status: RiderStatus;
  createdAt: string;
  user: { id: string; name: string; email: string; createdAt: string };
  /** The fleet this rider rides for, if any. */
  company?: { id: string; companyName: string; status: CompanyStatus } | null;
  /** Present on detail reads only. */
  orders?: {
    id: string;
    status: OrderStatus;
    deliveryAddress: string;
    assignedAt: string | null;
    createdAt: string;
  }[];
  _count: { orders: number };
}

export interface ListingRow {
  id: string;
  /** Cylinder swap offered (the customer hands back an empty of the same size), and the naira per kg it takes off. */
  swapEnabled?: boolean;
  swapDiscountPerKg?: number;
  /** GAS (per kg) or ACCESSORY (fixed price). */
  kind?: 'GAS' | 'ACCESSORY';
  title?: string | null;
  accessoryCategory?: string | null;
  brand?: string | null;
  price?: number | null;
  stockQty?: number | null;
  description?: string | null;
  gasType: GasType;
  customName: string | null;
  pricePerKg: number;
  cylinderSizes: string[];
  otherSizes: string | null;
  inStock: boolean;
  createdAt: string;
  vendor: { id: string; businessName: string; status: VendorStatus };
  _count: { orders: number };
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  emailVerified: boolean;
  isSuspended: boolean;
  createdAt: string;
  vendorProfile: { id: string; status: VendorStatus; businessName: string } | null;
  riderProfile: { id: string; status: RiderStatus } | null;
  _count: { orders: number };
}

/** `GET /api/admin/users/:id` — everything we hold on one account. */
export interface UserDetail {
  /** Data framework §4 (as the customer told us; optional). */
  customerCategory?: string | null;
  state?: string | null;
  lga?: string | null;
  city?: string | null;
  area?: string | null;
  signupChannel?: string | null;
  signupSource?: string | null;
  signupCampaign?: string | null;
  household?: {
    householdSize: number | null; cylinderCount: number | null; cylinderSizesKg: number[]; applianceCount: number | null;
    primaryFuel: string | null; secondaryFuel: string | null; purchaseFrequency: string | null; typicalRefillKg: number | null;
    monthlySpendNaira: number | null; preferredDelivery: string | null; updatedAt: string;
  } | null;
  id: string;
  name: string;
  email: string;
  phone: string | null;
  devicePhone: string | null;
  avatarUrl: string | null;
  role: UserRole;
  emailVerified: boolean;
  isSuspended: boolean;
  pushEnabled: boolean;
  emailNotifEnabled: boolean;
  smsAlertsEnabled: boolean;
  unitPreference: string;
  /** How the person signs in. Absent from API builds before Google/Apple sign-in. */
  signInMethods?: { password: boolean; google: boolean; apple: boolean };
  /** NDPA consents. A marketing yes with no consent time is a legacy opt-in we cannot prove. */
  marketingOptIn?: boolean;
  marketingConsentAt?: string | null;
  marketingConsentSource?: string | null;
  ageConfirmedAt?: string | null;
  analyticsOptIn?: boolean;
  phoneVerifiedAt?: string | null;
  freeDeliveryCredits?: number;
  referralCode?: string | null;
  createdAt: string;
  updatedAt: string;
  totalSpend: number;
  vendorProfile: {
    id: string;
    businessName: string;
    businessAddress: string;
    state: string | null;
    city: string | null;
    phone: string;
    rcNumber: string | null;
    status: VendorStatus;
    bio: string | null;
    logoUrl: string | null;
    lat: number | null;
    lng: number | null;
    plan: VendorPlan;
    planChangedAt: string | null;
    planLockedUntil: string | null;
    customCommissionPercent: number | null;
    createdAt: string;
    documents: { id: string; url: string; fileName: string; createdAt: string }[];
    branches: BranchRow[];
    planChanges: VendorPlanChangeRow[];
    _count: { listings: number; orders: number; documents: number };
  } | null;
  riderProfile: {
    id: string;
    phone: string;
    vehicleType: string | null;
    plateNumber: string | null;
    lat: number | null;
    lng: number | null;
    status: RiderStatus;
    createdAt: string;
    orders: {
      id: string;
      status: OrderStatus;
      deliveryAddress: string;
      assignedAt: string | null;
      createdAt: string;
    }[];
    _count: { orders: number };
  } | null;
  addresses: { id: string; label: string; fullAddress: string; isDefault: boolean }[];
  cylinderProfiles: { id: string; name: string; sizeKg: number; isActive: boolean }[];
  legalAcceptances: {
    id: string;
    document: string;
    version: string;
    ipAddress: string | null;
    acceptedAt: string;
  }[];
  orders: {
    id: string;
    cylinderSize: string;
    quantity: number;
    totalAmount: number;
    status: OrderStatus;
    supplierName: string | null;
    deliveryAddress: string;
    createdAt: string;
  }[];
  _count: { orders: number };
}

export interface CustomerRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  emailVerified: boolean;
  isSuspended: boolean;
  createdAt: string;
  orderCount: number;
  addressCount: number;
  totalSpend: number;
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: AdminRoleValue;
  smosRole: SmosRoleValue | null;
  isActive: boolean;
  mfaEnabled: boolean;
  createdAt: string;
}

export interface AuditRow {
  id: string;
  actorId: string;
  actorName: string;
  actorEmail: string;
  actorRole: AdminRoleValue;
  action: string;
  resource: string;
  resourceId: string | null;
  summary: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface StatsResponse {
  userCount: number;
  vendorPending: number;
  vendorApproved: number;
  vendorRejected: number;
  orderCount: number;
  listingCount: number;
  revenue: number;
  pendingValue: number;
  avgOrderValue: number;
}

export interface AnalyticsResponse {
  totalUsers: number;
  totalVendors: number;
  totalRevenue: number;
  totalOrders: number;
  monthly: { month: string; revenue: number; orders: number }[];
  statusBreakdown: { status: OrderStatus; count: number }[];
  vendorFunnel: { status: VendorStatus; count: number }[];
  topVendors: { id: string; businessName: string; orders: number; revenue: number }[];
}

export interface PlatformSettings {
  id: string;
  maintenanceMode: boolean;
  allowVendorSignups: boolean;
  supportEmail: string | null;
  platformFeePercent: number;
  /** Rider's share of the flat delivery fee on each delivered order; the platform keeps the rest. */
  riderSharePercent: number;
  /** 4FG Monitor terms, whole naira. The backend prices monitor orders from these. */
  monitorUnitPrice: number;
  monitorDeliveryFee: number;
  monitorMinQuantity: number;
  /** Mobile version gate: below min the app is blocked, below latest it only asks. */
  minAppVersion: string;
  latestAppVersion: string;
  storeUrlAndroid: string;
  storeUrlIos: string;
  /** "What's new" for the app's update prompt; first line is the short summary. */
  updateNotes: string;
  /** Where riders collect platform (4FG Monitor) orders. */
  platformPickupAddress: string;
  /** Dispatch watcher thresholds (minutes, and km for the radius). */
  dispatchNotifyAfterMin: number;
  dispatchAssignAfterMin: number;
  dispatchCancelAfterMin: number;
  dispatchRadiusKm: number;
  dispatchVendorStallMin: number;
  dispatchDeliveryStallMin: number;
  /** Vendor escalation: minutes after payment; 0 = that step is off. */
  vendorReminderAfterMin: number;
  vendorUrgentAfterMin: number;
  vendorAutoCancelAfterMin: number;
  /** Subscription billing: free trial on a first plan (0 = none) and grace after a failed renewal, in days. */
  subscriptionTrialDays: number;
  subscriptionGraceDays: number;
  /** Platform's cut of a service call-out fee, percent. */
  serviceCalloutCommissionPercent: number;
  /** Delivery fares (backend lib/deliveryPricing.ts): the default rule; zones override base, per-km and minimum. */
  deliveryBaseFare: number;
  deliveryPerKmFare: number;
  deliveryMinFare: number;
  deliveryFallbackFare: number;
  deliveryRoadFactor: number;
  deliveryRecommendedUpliftPercent: number;
  deliveryMaxFareMultiplier: number;
  deliveryRoundTo: number;
  deliveryMaxDistanceKm: number;
  deliveryBiddingEnabled: boolean;
  deliveryOfferTtlSec: number;
  deliveryNegotiationWindowMin: number;
  deliveryMaxCounterRounds: number;
  deliveryTopUpWindowSec: number;
  updatedAt: string;
}

/* ------------------------------------------------------------- security --- */
/*
 * NOTE: none of the shapes below are backed by an endpoint yet. They describe
 * the contract the backend is expected to implement — see the TODO(admin-os)
 * markers in security.tsx and error-logs.tsx, and ADMIN_DASHBOARD_REPORT.md.
 */

export type BlockScope = 'ALL' | 'AUTH' | 'API';

export interface BlockedIpRow {
  id: string;
  ipAddress: string;
  reason: string | null;
  scope: BlockScope;
  active: boolean;
  /** null = permanent */
  expiresAt: string | null;
  hitCount: number;
  createdAt: string;
  createdByName: string | null;
}

export type ErrorCategory = 'USER_ERROR' | 'SERVER_ERROR' | 'ATTACK' | 'SYSTEM_RISK' | 'UNKNOWN';
export type ErrorSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface ErrorLogRow {
  id: string;
  message: string;
  category: ErrorCategory;
  severity: ErrorSeverity;
  source: string | null;
  path: string | null;
  method: string | null;
  statusCode: number | null;
  ipAddress: string | null;
  userId: string | null;
  stack: string | null;
  context: Record<string, unknown> | null;
  resolved: boolean;
  resolvedAt: string | null;
  escalatedAt: string | null;
  occurrences: number;
  createdAt: string;
}

/* ------------------------------------------------------ payouts & support --- */

export type EarningStatus = 'AVAILABLE' | 'IN_PAYOUT' | 'PAID' | 'SETTLED';

/** A rider's delivery pay: their share of one delivered order's delivery fee. */
export interface RiderPayoutRow {
  id: string;
  orderId: string;
  riderName: string;
  riderPhone: string;
  hasBankAccount: boolean;
  deliveryFee: number;
  sharePercent: number;
  amount: number;
  status: 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED';
  failureReason: string | null;
  createdAt: string;
  paidAt: string | null;
}
export type PayoutStatus = 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED' | 'CANCELLED';

export interface PayoutSummary {
  available: number;
  availableCount: number;
  inPayout: number;
  paid: number;
  commissionEarned: number;
  riderCommissionEarned?: number;
  totalCommissionEarned?: number;
  grossVolume: number;
  payoutsNeedingAttention: number;
  minimumPayout: number;
}

export interface VendorBalanceRow {
  vendorId: string;
  businessName: string;
  plan: VendorPlan | null;
  vendorStatus: VendorStatus | null;
  bankAccount: { bankName: string; accountNumber: string; accountName: string } | null;
  available: number;
  earningsCount: number;
  payable: boolean;
}

export interface EarningRow {
  id: string;
  /** Null for a service call-out fee (backend lib/services.ts). */
  orderId: string | null;
  grossAmount: number;
  commissionPercent: number;
  commissionAmount: number;
  netAmount: number;
  riderCommission?: number;
  status: EarningStatus;
  payoutId: string | null;
  createdAt: string;
  vendor: { id: string; businessName: string };
}

export interface PayoutRow {
  id: string;
  amount: number;
  status: PayoutStatus;
  reference: string;
  paystackTransferCode: string | null;
  failureReason: string | null;
  bankName: string;
  accountNumber: string;
  accountName: string;
  initiatedByName: string;
  paidAt: string | null;
  createdAt: string;
  vendor: { id: string; businessName: string; phone?: string };
  _count?: { earnings: number };
}

export interface BankOption {
  name: string;
  code: string;
}

export type TicketStatus = 'OPEN' | 'PENDING' | 'RESOLVED' | 'CLOSED';
export type TicketPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type TicketCategory = 'ORDER' | 'PAYMENT' | 'DELIVERY' | 'ACCOUNT' | 'VENDOR' | 'DEVICE' | 'MEASUREMENT' | 'ACCESSORY' | 'SERVICE' | 'SAFETY' | 'OTHER';

export interface TicketRow {
  id: string;
  number: number;
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  channel: 'WEB_FORM' | 'EMAIL' | 'ADMIN' | 'BUSINESS';
  requesterName: string;
  /** Business support inbox: the business it is from, and "Owner" or the staff role of whoever opened it. */
  vendorId?: string | null;
  vendor?: { id: string; businessName: string; phone?: string } | null;
  openedByRole?: string | null;
  requesterEmail: string;
  requesterId: string | null;
  orderId: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  firstResponseAt: string | null;
  slaDueAt: string;
  resolvedAt: string | null;
  lastMessageAt: string;
  createdAt: string;
  _count?: { messages: number };
}

export interface TicketMessageRow {
  id: string;
  author: 'REQUESTER' | 'ADMIN' | 'SYSTEM';
  authorName: string;
  body: string;
  internal: boolean;
  createdAt: string;
}

export interface TicketDetail extends TicketRow {
  messages: TicketMessageRow[];
  requester: { id: string; name: string; role: UserRole; phone: string | null; createdAt: string } | null;
  order: {
    id: string;
    status: OrderStatus;
    totalAmount: number;
    cylinderSize: string;
    quantity: number;
    createdAt: string;
  } | null;
}

export interface SupportSummary {
  open: number;
  pending: number;
  unassigned: number;
  slaBreached: number;
  assignedToMe: number;
}

export interface CannedReplyRow {
  id: string;
  title: string;
  body: string;
}

/* ------------------------------------------------------------------- crm --- */

export type LeadType = 'VENDOR' | 'RIDER';
export type LeadStage = 'NEW' | 'CONTACTED' | 'ONBOARDING' | 'WON' | 'LOST';
export type LeadSource = 'REFERRAL' | 'OUTREACH' | 'WEBSITE' | 'SOCIAL' | 'EVENT' | 'OTHER';
export type LeadActivityType = 'NOTE' | 'CALL' | 'MESSAGE' | 'MEETING' | 'STAGE_CHANGE';

export interface LeadRow {
  id: string;
  name: string;
  type: LeadType;
  stage: LeadStage;
  source: LeadSource;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  state: string | null;
  city: string | null;
  lostReason: string | null;
  ownerId: string | null;
  ownerName: string | null;
  nextFollowUpAt: string | null;
  convertedUserId: string | null;
  stageChangedAt: string;
  createdAt: string;
  updatedAt: string;
  _count?: { tasks: number };
}

export interface LeadActivityRow {
  id: string;
  type: LeadActivityType;
  body: string;
  authorName: string;
  createdAt: string;
}

export interface CrmTaskRow {
  id: string;
  title: string;
  status: 'OPEN' | 'DONE';
  dueAt: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  leadId: string | null;
  userId: string | null;
  completedAt: string | null;
  createdByName: string;
  createdAt: string;
  lead?: { id: string; name: string } | null;
  user?: { id: string; name: string } | null;
}

export interface LeadDetail extends LeadRow {
  activities: LeadActivityRow[];
  tasks: CrmTaskRow[];
}

export interface CrmOverview {
  stages: Partial<Record<LeadStage, number>>;
  overdueTasks: number;
  myOpenTasks: number;
  followUpsDue: number;
  newThisWeek: number;
  wonThisWeek: number;
}

export interface CrmProfile {
  notes: { id: string; body: string; authorName: string; createdAt: string }[];
  tags: { id: string; name: string }[];
  tasks: CrmTaskRow[];
}

/* ------------------------------------------------------------- marketing --- */

export interface SegmentFilter {
  roles: UserRole[];
  vendorStatus?: VendorStatus;
  state?: string;
  hasOrdered?: boolean;
  joinedWithinDays?: number;
  tag?: string;
}

export interface SegmentRow {
  id: string;
  name: string;
  description: string | null;
  filter: SegmentFilter;
  createdByName: string;
  createdAt: string;
  _count?: { campaigns: number };
}

export type CampaignStatus = 'DRAFT' | 'SENDING' | 'SENT' | 'CANCELLED';

export interface CampaignRow {
  id: string;
  name: string;
  subject: string;
  body: string;
  segmentId: string | null;
  /** A newsletter issue: sent to confirmed subscribers, no segment. */
  newsletter: boolean;
  status: CampaignStatus;
  audienceSize: number;
  sentCount: number;
  failedCount: number;
  createdByName: string;
  startedAt: string | null;
  sentAt: string | null;
  createdAt: string;
  segment?: { id: string; name: string } | null;
  pendingCount?: number;
}

export interface CampaignRecipientRow {
  id: string;
  email: string;
  name: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  error: string | null;
  sentAt: string | null;
}

export interface SuppressionRow {
  email: string;
  reason: string;
  createdAt: string;
}

export interface MarketingOverview {
  campaigns: number;
  sending: number;
  sent30: number;
  failed30: number;
  suppressed: number;
  segments: number;
  subscribers: number;
  pendingSubscribers: number;
}

export interface NewsletterSubscriberRow {
  id: string;
  email: string;
  name: string | null;
  status: 'PENDING' | 'ACTIVE' | 'UNSUBSCRIBED';
  confirmedAt: string | null;
  unsubscribedAt: string | null;
  createdAt: string;
}

/* --------------------------------------- server logs, usage, briefing --- */

export interface ServerLogRow {
  id: string;
  level: 'WARN' | 'ERROR';
  source: 'console' | 'http';
  message: string;
  stack: string | null;
  path: string | null;
  method: string | null;
  statusCode: number | null;
  createdAt: string;
}

export interface ServerLogSummary {
  errors24h: number;
  warnings24h: number;
  lastErrorAt: string | null;
  retentionDays: number;
}

export interface UsageOverview {
  days: number;
  totals: { events: number; people: number; users: number; devices: number; sessions: number };
  daily: { day: string; active: number; events: number }[];
  topEvents: { name: string; count: number; actors: number }[];
  topScreens: { screen: string; views: number; actors: number }[];
  platforms: { platform: string; events: number; actors: number }[];
  roles: { role: string; actors: number }[];
  versions: { version: string; actors: number }[];
}

export interface OpsFlag {
  key: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  action: string;
  href: string;
}

export interface OpsMetrics {
  day: string;
  generatedAt: string;
  orders: {
    placed: number;
    delivered: number;
    cancelled: number;
    gmv: number;
    avgDeliveryHours: number | null;
    sevenDayAvg: { placed: number; delivered: number; gmv: number };
  };
  live: { awaitingRider: number; oldestAwaitingRiderMin: number | null; stuckOutForDelivery: number; approvedRiders: number };
  growth: {
    signups: { consumers: number; vendors: number; riders: number };
    pendingVendors: number;
    pendingRiders: number;
    oldestPendingDays: number | null;
  };
  support: { opened: number; openNow: number; overdueNow: number };
  money: { owedToVendors: number; paidOut: number; commission: number; payoutsNeedingAttention: number };
  reliability: { serverErrors: number; serverWarnings: number };
  marketing: { campaignsSent: number; emailsSent: number };
  crm: { followUpsOverdue: number; tasksOverdue: number };
}

export interface BriefingDay {
  day: string;
  status: 'ACTION' | 'WATCH' | 'OK';
  sentAt: string | null;
  sendError: string | null;
}

export interface Briefing extends BriefingDay {
  id: string;
  metrics: OpsMetrics;
  flags: OpsFlag[];
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------- waitlist --- */

export interface WaitlistRow {
  id: string;
  name: string | null;
  email: string;
  city: string | null;
  created_at: string;
}

export interface WaitlistSummary {
  total: number;
  last7d: number;
  cityCount: number;
  cities: { city: string; signups: number }[];
}

/** GET /api/admin/audit/users — what customers, vendors, managers, riders and companies did. */
export interface UserActivityRow {
  id: string;
  userId: string;
  actorName: string;
  actorEmail: string;
  actorRole: 'CONSUMER' | 'VENDOR' | 'RIDER' | 'BRANCH_MANAGER' | 'LOGISTICS_COMPANY';
  action: string;
  resource: string;
  resourceId: string | null;
  summary: string;
  metadata: Record<string, unknown> | null;
  client: 'app' | 'web' | null;
  ipAddress: string | null;
  createdAt: string;
}

/** GET /api/admin/sign-in-errors — a failed Google/Apple sign-in with the real reason. */
export interface SignInErrorRow {
  id: string;
  provider: 'google' | 'apple';
  platform: string;
  stage: 'device' | 'server';
  code: string | null;
  message: string;
  detail: string | null;
  appVersion: string | null;
  buildNumber: string | null;
  osVersion: string | null;
  deviceModel: string | null;
  email: string | null;
  userId: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface SignInErrorSummary {
  since: string;
  top: { provider: string; platform: string; stage: string; code: string | null; count: number; lastAt: string }[];
}
