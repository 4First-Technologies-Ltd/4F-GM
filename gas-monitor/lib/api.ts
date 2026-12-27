import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { getAccessToken, getRefreshToken, saveSession, saveTokens, clearSession } from './storage';
import { LEGAL_VERSION } from './legal';
import { consentChoices } from './legal-consent';
import { takeSignupAbout, type CustomerCategory, type HouseholdProfile } from './customerProfile';

// ── Base URL ──────────────────────────────────────────────────────────────────
// The API lives in the standalone gas-monitor-backend service (Express + Prisma),
// run via `npm run dev` there (port 9000). Android emulator routes "localhost" to
// the emulator itself — use 10.0.2.2 to reach the host machine.

/** Sent with Google/Apple sign-in so a refused token shows the platform and version in admin. */
const signInClient = () => ({ platform: Platform.OS, appVersion: Constants.expoConfig?.version });

export const API_BASE_URL = __DEV__
  ? Platform.OS === 'android'
    ? 'http://10.0.2.2:9000'
    : 'http://localhost:9000'
  : 'https://ugo.4fgmonitor.com';

// ── Types ─────────────────────────────────────────────────────────────────────

export type UserRole = 'CONSUMER' | 'VENDOR' | 'RIDER' | 'BRANCH_MANAGER' | 'LOGISTICS_COMPANY';
export type CompanyStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type VendorStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type RiderStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type GasType = 'COOKING' | 'MEDICAL' | 'INDUSTRIAL' | 'BULK' | 'OTHER';

/** What a business sells. Anyone selling gas pays commission; others pay a subscription. */
export type BusinessType = 'GAS' | 'ACCESSORIES' | 'SERVICES';
export type BillingModel = 'COMMISSION' | 'SUBSCRIPTION';
export type SubscriptionStatus = 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';

export interface SubscriptionPlan {
  id: string;
  name: string;
  description: string;
  /** Whole naira per interval. */
  price: number;
  interval: 'MONTHLY' | 'YEARLY';
  maxListings: number | null;
  maxBranches: number;
  featured: boolean;
  isActive: boolean;
}

export interface SubscriptionInvoice {
  id: string;
  amount: number;
  reference: string;
  kind: 'CHECKOUT' | 'RENEWAL';
  status: 'PAID' | 'FAILED';
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  failureReason: string | null;
  createdAt: string;
  plan: { name: string };
}

export interface BillingView {
  billingModel: BillingModel;
  businessTypes: BusinessType[];
  /** True when billing is not what is keeping the business's listings hidden. */
  billingOk: boolean;
  trialDays: number;
  graceDays: number;
  trialAvailable: boolean;
  plans: SubscriptionPlan[];
  subscription: {
    status: SubscriptionStatus;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    accessUntil: string;
    trialUsed: boolean;
    cancelAtPeriodEnd: boolean;
    pastDueSince: string | null;
    cardLast4: string | null;
    cardBrand: string | null;
    cardExpiry: string | null;
    hasCard: boolean;
    live: boolean;
    plan: SubscriptionPlan;
    pendingPlan: SubscriptionPlan | null;
  } | null;
  invoices: SubscriptionInvoice[];
}
/**
 * PENDING (unpaid) → CONFIRMED (paid, waiting for the vendor) → ACCEPTED (vendor
 * accepted; in the rider job pool until a rider takes it) → OUT_FOR_DELIVERY →
 * DELIVERED (the rider entered the customer's PIN).
 */
export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'ACCEPTED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export type UnitPreference = 'KG' | 'LBS';

/** One experience an account holds or could register for. */
export interface RoleInfo {
  role: UserRole;
  /** NOT_REGISTERED = no profile yet; otherwise the profile's approval status. */
  status: 'NOT_REGISTERED' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'ACTIVE';
  canSwitch: boolean;
}

export interface ApiUser {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  avatarUrl?: string | null;
  /** The ACTIVE role: what the app is showing right now (and what the next sign-in opens). */
  role: UserRole;
  /** What the account signed up as. */
  primaryRole?: UserRole;
  /** Every role the account holds or could register for. Absent from older API builds. */
  roles?: RoleInfo[];
  vendorStatus?: VendorStatus;
  /** True for a vendor who has not yet supplied the RC number admins need to approve them. */
  vendorRcNumberMissing?: boolean;
  /** What the business sells and how it pays 4FG. Absent from older API builds. */
  vendorBusinessTypes?: BusinessType[];
  vendorBillingModel?: BillingModel;
  /** False for a subscription business whose listings are hidden until it starts a trial or pays. */
  vendorBillingOk?: boolean;
  vendorSubscriptionStatus?: SubscriptionStatus;
  riderStatus?: RiderStatus;
  companyStatus?: CompanyStatus;
  pushEnabled: boolean;
  emailNotifEnabled: boolean;
  smsAlertsEnabled: boolean;
  unitPreference: UnitPreference;
  /** Promotional email consent (NDPA). */
  marketingOptIn?: boolean;
  /** Free deliveries earned through referrals. */
  freeDeliveryCredits?: number;
  /** Set once the phone number was confirmed by an SMS code. */
  phoneVerifiedAt?: string | null;
  /** Product-usage analytics consent. */
  analyticsOptIn?: boolean;
  /** How this account can sign in. `password: false` = created with Google/Apple, no password yet. */
  signInMethods?: { password: boolean; google: boolean; apple: boolean };
  /** What kind of customer and where, as they told us (optional; lib/customerProfile.ts). */
  customerCategory?: CustomerCategory | null;
  state?: string | null;
  lga?: string | null;
  city?: string | null;
  area?: string | null;
  createdAt: string;
}

/**
 * Proof the owner is present, for deleting the account or changing the bank account:
 * a password, or for Google/Apple-only accounts a fresh token from that provider.
 */
export type ReauthProof = { password?: string; googleIdToken?: string; appleIdentityToken?: string };

export interface SocialSignInResult extends AuthResponse {
  isNewAccount: boolean;
}


export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
/** Lagos-time weekly hours. A day set to null is closed; a day left out is open all day. */
export type OpeningHours = Partial<Record<DayKey, { open: string; close: string } | null>>;

export interface Branch {
  id: string;
  name: string;
  address: string;
  state?: string | null;
  city?: string | null;
  /** Local government area (optional). */
  lga?: string | null;
  lat?: number | null;
  lng?: number | null;
  phone: string;
  isMain: boolean;
  isActive: boolean;
  /** Set when an admin suspended the branch; the vendor cannot undo it. */
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  openingHours?: OpeningHours | null;
  /** The "pause orders" switch: false = customers cannot order from this branch right now. */
  acceptingOrders?: boolean;
}

export type BranchInput = {
  name: string;
  address: string;
  state?: string;
  city?: string;
  /** Local government area; empty clears it. */
  lga?: string;
  phone: string;
  lat?: number;
  lng?: number;
  /** Null clears the hours (open all day). */
  openingHours?: OpeningHours | null;
  acceptingOrders?: boolean;
};

/** A branch a manager was invited to run. */
export interface StaffBranch {
  id: string;
  name: string;
  address: string;
  city?: string | null;
  state?: string | null;
  phone: string;
  isActive: boolean;
  suspendedAt?: string | null;
  acceptingOrders?: boolean;
  openingHours?: OpeningHours | null;
  vendor: { businessName: string };
}

/** Order as a branch manager sees it — customer name and phone, never email. */
export interface ManagerOrder {
  id: string;
  consumer: { id: string; name: string; phone?: string | null };
  listing: { id: string; gasType: GasType; customName?: string | null } | null;
  branch: { id: string; name: string } | null;
  assignedAt?: string | null;
  rider?: { id: string; phone: string; user: { name: string } } | null;
  cylinderSize: string;
  quantity: number;
  totalAmount: number;
  deliveryAddress: string;
  status: OrderStatus;
  createdAt: string;
}

export interface StaffMember {
  id: string;
  email: string;
  status: 'INVITED' | 'ACTIVE';
  expiresAt: string;
  user?: { name: string } | null;
}

export interface VendorProfile {
  id: string;
  businessName: string;
  businessAddress: string;
  bio?: string | null;
  logoUrl?: string | null;
  lat?: number;
  lng?: number;
  phone: string;
  status: VendorStatus;
  plan?: VendorPlan;
  planChangedAt?: string | null;
  planLockedUntil?: string | null;
  /** Newest first, capped server-side. */
  planChanges?: VendorPlanChange[];
  /** CAC registration number ("RC1234567"); admins need it to approve the vendor. */
  rcNumber?: string | null;
  branches?: Branch[];
  createdAt: string;
  updatedAt: string;
}

export type VendorPlan = 'BASIC' | 'GROWTH' | 'PRO';

export interface VendorPlanChange {
  id: string;
  fromPlan: VendorPlan;
  toPlan: VendorPlan;
  actor: 'VENDOR' | 'ADMIN';
  createdAt: string;
}

export interface GasListing {
  /** Copies of one product added for several branches share this (own stock and price each). */
  copyGroupId?: string | null;
  /** Vendor reads only: entries customers cannot order (not a weight, or out of range). */
  unorderableSizes?: string[];
  id: string;
  /** GAS (per kg) or ACCESSORY (fixed price). Older servers omit it: gas. */
  kind?: 'GAS' | 'ACCESSORY';
  branchId?: string | null;
  gasType: GasType;
  /** ── Accessories ── */
  title?: string | null;
  accessoryCategory?: AccessoryCategory | null;
  brand?: string | null;
  price?: number | null;
  /** Units in stock; null = not counted. */
  stockQty?: number | null;
  description?: string | null;
  specs?: { label: string; value: string }[] | null;
  /** Extra photos after imageUrl, and their keys (sent back unchanged when editing). */
  imageUrls?: string[];
  imageKeys?: string[];
  customName?: string;
  pricePerKg: number;
  cylinderSizes: string[];
  otherSizes?: string;
  /** Vendor can fill any quantity: customers may order by kg or by amount, not only by cylinder size. */
  sellsLoose: boolean;
  /** Cylinder swap: the customer hands back an empty of the same size; the discount is naira per kg off the price per kg. */
  swapEnabled?: boolean;
  swapDiscountPerKg?: number;
  inStock: boolean;
  /** Product photo as a public URL (null = none). Set via `imageKey` on create/update. */
  imageUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccessoryPayload {
  branchId?: string;
  /** Add the product to several branches at once: one copy each. Wins over branchId. */
  branchIds?: string[];
  /** On an edit: repeat it on the other branches' copies (never their stock or branch). */
  applyToCopies?: boolean;
  title: string;
  accessoryCategory: AccessoryCategory;
  brand?: string;
  price: number;
  /** null = do not count stock. */
  stockQty?: number | null;
  description?: string;
  inStock?: boolean;
  imageKey?: string | null;
  imageKeys?: string[];
  specs?: { label: string; value: string }[];
}

export interface CompanyProfile {
  id: string;
  companyName: string;
  address: string;
  state?: string | null;
  city?: string | null;
  phone: string;
  status: CompanyStatus;
}

export interface FleetRider {
  id: string;
  phone: string;
  vehicleType?: string | null;
  plateNumber?: string | null;
  status: RiderStatus;
  user: { name: string; email: string };
  activeOrders: number;
}

export interface FleetInvite {
  id: string;
  email: string;
  expiresAt: string;
}

export interface FleetDelivery {
  id: string;
  status: OrderStatus;
  cylinderSize: string;
  quantity: number;
  deliveryAddress: string;
  assignedAt?: string | null;
  createdAt: string;
  consumer: { name: string };
  vendor?: { businessName: string } | null;
  rider?: { id: string; user: { name: string } } | null;
}

export interface VendorOrder {
  id: string;
  /** The branch fulfilling the order; null for orders that predate branches. */
  branchId?: string | null;
  /** Staff never see the customer (vendor staff roles): `consumer` is then a placeholder. */
  consumer: { id: string | null; name: string; email: string | null };
  customerHidden?: boolean;
  branch?: { id: string; name: string } | null;
  listing: GasListing;
  assignedAt?: string | null;
  rider?: { id: string; phone: string; user: { name: string } } | null;
  cylinderSize: string;
  quantity: number;
  totalAmount: number;
  deliveryAddress: string;
  status: OrderStatus;
  paystackRef?: string;
  createdAt: string;
  updatedAt: string;
}

export type CylinderImageKey = '6kg' | '12.5kg' | '50kg';

export interface CylinderProfile {
  id: string;
  name: string;
  sizeKg: number;
  customSizeLabel?: string;
  imageKey: CylinderImageKey;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  user: ApiUser;
  accessToken: string;
  refreshToken: string;
}

export interface RegisterResult {
  message: string;
  email: string;
  otp?: string;
}

export interface OtpSentResult {
  message: string;
  otp?: string;
}

export interface ApiError {
  error: string;
  code?: string;
}

export class ApiRequestError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
  }
}

// ── Core fetch wrapper ────────────────────────────────────────────────────────

// ── Session ───────────────────────────────────────────────────────────────────
//
// The access token lasts 15 minutes; the refresh token 90 days and is renewed on
// every use, so a session only ends after 90 days without opening the app, or when
// the server ends it (sign-out elsewhere, password change, suspension, deletion).
//
// - One refresh at a time: screens fire several requests at once, and they all
//   wait on the same refresh instead of racing with the same refresh token.
// - A token about to expire is refreshed before the request, not after a 401.
// - A network failure never ends the session: only the server refusing the
//   refresh token does. Then the session is cleared and the app goes to sign-in.

type RefreshOutcome = 'ok' | 'rejected' | 'offline';

let refreshInFlight: Promise<RefreshOutcome> | null = null;
let sessionExpiredHandler: (() => void) | null = null;

/** Called once when the server ends the session (the root layout sends the user to sign-in). */
export function onSessionExpired(handler: () => void): () => void {
  sessionExpiredHandler = handler;
  return () => {
    if (sessionExpiredHandler === handler) sessionExpiredHandler = null;
  };
}

/** Seconds until the JWT's `exp`, or null if it can't be read. */
function secondsLeft(token: string): number | null {
  try {
    const part = token.split('.')[1];
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return typeof json.exp === 'number' ? json.exp - Date.now() / 1000 : null;
  } catch {
    return null;
  }
}

async function doRefresh(): Promise<RefreshOutcome> {
  const refreshToken = await getRefreshToken();
  if (!refreshToken) return 'rejected';
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    return 'offline';
  }
  if (res.status === 401 || res.status === 403) {
    // Another refresh may have replaced the token while this one was out.
    const current = await getRefreshToken();
    return current && current !== refreshToken ? 'ok' : 'rejected';
  }
  if (!res.ok) return 'offline'; // server trouble: keep the session and try again later
  try {
    const tokens = (await res.json()) as { accessToken: string; refreshToken: string };
    await saveTokens(tokens.accessToken, tokens.refreshToken);
    return 'ok';
  } catch {
    return 'offline';
  }
}

/** Refreshes the access token, sharing one refresh between every caller. */
export function refreshSession(): Promise<RefreshOutcome> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function endSession(): Promise<never> {
  await clearSession();
  sessionExpiredHandler?.();
  throw new ApiRequestError('Your session has ended. Please sign in again.', 'SESSION_EXPIRED');
}

const OFFLINE_MESSAGE = "Couldn't reach 4FG. Check your connection and try again.";

async function request<T>(
  path: string,
  options: RequestInit & { auth?: boolean; _retry?: boolean } = {},
): Promise<T> {
  const { auth = false, _retry = false, headers = {}, ...rest } = options;

  const reqHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(headers as Record<string, string>),
  };

  let sentToken: string | null = null;
  if (auth) {
    sentToken = await getAccessToken();
    // Refresh ahead of time (e.g. the app was in the background for hours).
    const left = sentToken ? secondsLeft(sentToken) : null;
    if (sentToken && left !== null && left < 30 && (await getRefreshToken())) {
      const outcome = await refreshSession();
      if (outcome === 'rejected') return endSession();
      if (outcome === 'ok') sentToken = await getAccessToken();
    }
    if (sentToken) reqHeaders['Authorization'] = `Bearer ${sentToken}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { headers: reqHeaders, ...rest });
  } catch {
    throw new ApiRequestError(OFFLINE_MESSAGE, 'NETWORK');
  }

  // An HTML error page from a proxy must not crash the caller.
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    // 401 on a signed-in request: refresh once (shared with any other request), then retry.
    if (res.status === 401 && auth && !_retry && (await getRefreshToken())) {
      const current = await getAccessToken();
      // Someone else already refreshed while this request was out: just retry.
      if (current && current !== sentToken) return request<T>(path, { ...options, _retry: true });
      const outcome = await refreshSession();
      if (outcome === 'ok') return request<T>(path, { ...options, _retry: true });
      if (outcome === 'rejected') return endSession();
      throw new ApiRequestError(OFFLINE_MESSAGE, 'NETWORK');
    }
    throw new ApiRequestError((data as ApiError).error ?? `HTTP ${res.status}`, (data as ApiError).code);
  }

  return data as T;
}

// ── Auth API ──────────────────────────────────────────────────────────────────

export const authApi = {
  async register(name: string, email: string, password: string, role: UserRole = 'CONSUMER', referralCode?: string): Promise<RegisterResult> {
    return request<RegisterResult>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name, email, password, role, acceptedTerms: true, legalVersion: LEGAL_VERSION, ...consentChoices(),
        ...(referralCode?.trim() ? { referralCode: referralCode.trim() } : {}),
        // Optional answers from the sign-up form (data framework §4.1).
        ...(role === 'CONSUMER' ? takeSignupAbout() : {}),
      }),
    });
  },

  /** The optional household profile (null until filled in). */
  async getHousehold(): Promise<HouseholdProfile | null> {
    return (await request<{ household: HouseholdProfile | null }>('/api/auth/me/household', { auth: true })).household;
  },
  async saveHousehold(h: Partial<HouseholdProfile>): Promise<HouseholdProfile> {
    return (await request<{ household: HouseholdProfile }>('/api/auth/me/household', { method: 'PUT', auth: true, body: JSON.stringify(h) })).household;
  },
  async clearHousehold(): Promise<void> {
    await request('/api/auth/me/household', { method: 'DELETE', auth: true });
  },

  async verifyOtp(email: string, otp: string): Promise<AuthResponse> {
    const data = await request<AuthResponse>('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp }),
    });
    await saveSession(data.accessToken, data.refreshToken, data.user);
    return data;
  },

  async resendOtp(email: string, purpose: 'SIGNUP_VERIFICATION' | 'PASSWORD_RESET'): Promise<OtpSentResult> {
    return request('/api/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email, purpose }),
    });
  },

  async forgotPassword(email: string): Promise<OtpSentResult> {
    return request('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  async resetPassword(email: string, otp: string, password: string): Promise<{ message: string }> {
    return request('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email, otp, password }),
    });
  },

  async login(email: string, password: string): Promise<AuthResponse> {
    const data = await request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    await saveSession(data.accessToken, data.refreshToken, data.user);
    return data;
  },

  /** Which sign-in buttons to show: the server hides providers it cannot verify. */
  async socialConfig(): Promise<{ google: boolean; apple: boolean }> {
    return request('/api/auth/social/config');
  },

  /**
   * Google / Apple sign-in. A new account needs the Terms: without `acceptedTerms` the
   * server answers code `TERMS_REQUIRED`, and the caller asks and sends the same token again.
   */
  async signInWithGoogle(idToken: string, acceptedTerms = false): Promise<SocialSignInResult> {
    const data = await request<SocialSignInResult>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken, ...signInClient(), ...(acceptedTerms ? { acceptedTerms: true, legalVersion: LEGAL_VERSION, ...consentChoices() } : {}) }),
    });
    await saveSession(data.accessToken, data.refreshToken, data.user);
    return data;
  },

  async signInWithApple(
    payload: { identityToken: string; authorizationCode?: string | null; fullName?: string | null },
    acceptedTerms = false,
  ): Promise<SocialSignInResult> {
    const data = await request<SocialSignInResult>('/api/auth/apple', {
      method: 'POST',
      body: JSON.stringify({
        identityToken: payload.identityToken,
        ...signInClient(),
        ...(payload.authorizationCode ? { authorizationCode: payload.authorizationCode } : {}),
        ...(payload.fullName ? { fullName: payload.fullName } : {}),
        ...(acceptedTerms ? { acceptedTerms: true, legalVersion: LEGAL_VERSION, ...consentChoices() } : {}),
      }),
    });
    await saveSession(data.accessToken, data.refreshToken, data.user);
    return data;
  },

  /** Refreshes the token pair (shared with any refresh already running). Null if it could not. */
  async refresh(): Promise<{ accessToken: string; refreshToken: string } | null> {
    const outcome = await refreshSession();
    if (outcome !== 'ok') return null;
    const [accessToken, refreshToken] = await Promise.all([getAccessToken(), getRefreshToken()]);
    return accessToken && refreshToken ? { accessToken, refreshToken } : null;
  },

  async logout(): Promise<void> {
    const refreshToken = await getRefreshToken();
    // While the session still exists: stop pushing to this phone for the account leaving it.
    // Imported here because lib/push.ts itself uses this file.
    await import('./push').then((m) => m.unregisterPush()).catch(() => {});
    try {
      await request('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    } finally {
      await clearSession();
    }
  },

  /** Text a 6-digit code to this number (needs SMS on the server). */
  async sendPhoneCode(phone: string): Promise<{ phone: string; expiresInSeconds: number }> {
    return request('/api/auth/me/phone/send', { method: 'POST', auth: true, body: JSON.stringify({ phone }) });
  },

  /** Check the code; the number becomes the account's verified phone. */
  async verifyPhone(code: string): Promise<ApiUser> {
    const data = await request<{ user: ApiUser }>('/api/auth/me/phone/verify', { method: 'POST', auth: true, body: JSON.stringify({ code }) });
    const [accessToken, refreshToken] = await Promise.all([getAccessToken(), getRefreshToken()]);
    if (accessToken && refreshToken) await saveSession(accessToken, refreshToken, data.user);
    return data.user;
  },

  /** This account's referral code, free deliveries waiting, and how many friends joined. */
  async referral(): Promise<ReferralInfo> {
    return request<ReferralInfo>('/api/auth/me/referral', { auth: true });
  },

  /** "Download my data": everything held about this account, as JSON text (NDPA access request). */
  async exportMyData(): Promise<string> {
    const data = await request<unknown>('/api/auth/me/data', { auth: true });
    return JSON.stringify(data, null, 2);
  },

  async me(): Promise<ApiUser> {
    const data = await request<{ user: ApiUser }>('/api/auth/me', { auth: true });
    return data.user;
  },

  /** Switch the experience the app opens. Nothing is granted: every route still checks the profile. */
  async switchRole(role: UserRole): Promise<ApiUser> {
    const data = await request<{ user: ApiUser }>('/api/auth/switch-role', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ role }),
    });
    const [accessToken, refreshToken] = await Promise.all([getAccessToken(), getRefreshToken()]);
    if (accessToken && refreshToken) await saveSession(accessToken, refreshToken, data.user);
    return data.user;
  },

  /** Re-fetches the user and persists it, so role-status changes (e.g. rider approval) reach routing. */
  async refreshUser(): Promise<ApiUser> {
    const user = await authApi.me();
    const [accessToken, refreshToken] = await Promise.all([getAccessToken(), getRefreshToken()]);
    if (accessToken && refreshToken) await saveSession(accessToken, refreshToken, user);
    return user;
  },

  /**
   * Uploads a profile picture to the public image bucket and returns the key to
   * save with `updateProfile({ avatarKey })`. Any account type.
   */
  async uploadAvatar(file: { uri: string; mimeType?: string | null }): Promise<{ key: string }> {
    const blob = await (await fetch(file.uri)).blob();
    const contentType = blob.type || file.mimeType || 'image/jpeg';
    const { key, uploadUrl } = await request<{ key: string; uploadUrl: string }>('/api/auth/me/avatar/upload-url', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ contentType, size: blob.size }),
    });
    const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: blob });
    if (!put.ok) throw new Error('Photo upload failed. Please try again.');
    return { key };
  },

  async updateProfile(patch: Partial<{
    name: string;
    phone: string | null;
    /** Key from `uploadAvatar`, or null to remove the picture. */
    avatarKey: string | null;
    pushEnabled: boolean;
    emailNotifEnabled: boolean;
    smsAlertsEnabled: boolean;
    unitPreference: UnitPreference;
    marketingOptIn: boolean;
    analyticsOptIn: boolean;
    customerCategory: CustomerCategory | null;
    state: string | null;
    lga: string | null;
    city: string | null;
    area: string | null;
  }>): Promise<ApiUser> {
    const data = await request<{ user: ApiUser }>('/api/auth/me', {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(patch),
    });
    const [accessToken, refreshToken] = await Promise.all([getAccessToken(), getRefreshToken()]);
    if (accessToken && refreshToken) await saveSession(accessToken, refreshToken, data.user);
    return data.user;
  },

  /**
   * Self-service erasure for every account type. The backend answers 409 while
   * orders or deliveries are in flight (and `CONTACT_SUPPORT` for vendors with
   * unpaid earnings). On success the account is anonymised, so the local session goes too.
   */
  /** What deleting would remove, and anything stopping it now. Changes nothing. */
  deletionCheck(): Promise<DeletionCheck> {
    return request<DeletionCheck>('/api/auth/me/deletion-check', { auth: true });
  },

  async deleteAccount(proof: string | ReauthProof): Promise<void> {
    await request('/api/auth/me', {
      method: 'DELETE',
      auth: true,
      body: JSON.stringify(typeof proof === 'string' ? { password: proof } : proof),
    });
    await clearSession();
  },
};

// ── Vendor API ────────────────────────────────────────────────────────────────

export type VendorEarningStatus = 'AVAILABLE' | 'IN_PAYOUT' | 'PAID' | 'SETTLED';

export interface VendorEarningRow {
  id: string;
  orderId: string;
  grossAmount: number;
  commissionPercent: number;
  commissionAmount: number;
  netAmount: number;
  status: VendorEarningStatus;
  createdAt: string;
  order: { cylinderSize: string; quantity: number } | null;
  /** Set instead of order for a service call-out fee. */
  serviceRequest?: { id: string; service: { title: string } } | null;
}

export interface VendorEarningsResponse {
  totals: { settled: number; paidOut: number; awaitingPayout: number; commission: number; orders: number };
  payoutAccount: { bankName: string; accountName: string; last4: string } | null;
  earnings: VendorEarningRow[];
}

export const vendorApi = {
  /** What customers said about this business: the average and the latest reviews. */
  async reviews(): Promise<{ rating: RatingSummary; reviews: (PublicReview & { orderId: string })[] }> {
    return request('/api/vendor/reviews', { auth: true });
  },

  /** What delivered orders paid the vendor after commission, and how each reaches them. */
  async earnings(): Promise<VendorEarningsResponse> {
    return request<VendorEarningsResponse>('/api/vendor/earnings', { auth: true });
  },

  async createProfile(data: {
    businessName: string;
    businessAddress: string;
    phone: string;
    rcNumber: string;
    /** What the business sells; decides commission vs subscription. Omitted = gas. */
    businessTypes?: BusinessType[];
    lat?: number;
    lng?: number;
    /** Extra branches besides the main one, which is seeded from the business address. */
    branches?: BranchInput[];
  }): Promise<VendorProfile> {
    const res = await request<{ profile: VendorProfile }>('/api/vendor/profile', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.profile;
  },

  async getProfile(): Promise<VendorProfile> {
    const res = await request<{ profile: VendorProfile }>('/api/vendor/me', { auth: true });
    return res.profile;
  },

  async updateProfile(data: Partial<{
    businessName: string;
    businessAddress: string;
    phone: string;
    rcNumber: string;
    bio: string | null;
    /** Key from `vendorApi.uploadImage('logo', …)`; null removes the logo. */
    logoKey: string | null;
    lat: number;
    lng: number;
  }>): Promise<VendorProfile> {
    const res = await request<{ profile: VendorProfile }>('/api/vendor/profile', {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.profile;
  },

  /** Applies immediately and starts a cooldown; 409 `PLAN_LOCKED` while one is running. */
  async changePlan(plan: VendorPlan): Promise<VendorProfile> {
    const res = await request<{ profile: VendorProfile }>('/api/vendor/plan', {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify({ plan }),
    });
    return res.profile;
  },

  /**
   * Uploads a logo or listing photo to the public image bucket and returns the
   * key to save (`logoKey` / `imageKey`) plus a URL to preview it with. Same steps
   * as documents: ask for a link, PUT the bytes to R2, then the caller saves the
   * key — the server checks that it exists and belongs to this vendor.
   */
  async uploadImage(
    kind: 'logo' | 'listing',
    file: { uri: string; mimeType?: string | null },
  ): Promise<{ key: string; publicUrl: string | null }> {
    const blob = await (await fetch(file.uri)).blob();
    const contentType = blob.type || file.mimeType || 'image/jpeg';

    const { key, uploadUrl, publicUrl } = await request<{ key: string; uploadUrl: string; publicUrl: string | null }>(
      '/api/vendor/images/upload-url',
      { method: 'POST', auth: true, body: JSON.stringify({ kind, contentType, size: blob.size }) },
    );

    const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: blob });
    if (!put.ok) throw new Error('Image upload failed. Please try again.');
    return { key, publicUrl };
  },

  async getListings(branchId?: string): Promise<GasListing[]> {
    const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    const res = await request<{ listings: GasListing[] }>(`/api/vendor/listings${qs}`, { auth: true });
    return res.listings;
  },

  async getBranchStaff(branchId: string): Promise<StaffMember[]> {
    const res = await request<{ staff: StaffMember[] }>(`/api/vendor/branches/${branchId}/staff`, { auth: true });
    return res.staff;
  },

  /** `emailSent` is false when the invite was saved but the email could not be delivered. */
  async inviteStaff(branchId: string, email: string): Promise<{ emailSent: boolean }> {
    return request(`/api/vendor/branches/${branchId}/staff`, {
      method: 'POST', auth: true, body: JSON.stringify({ email }),
    });
  },

  async revokeStaff(branchId: string, staffId: string): Promise<void> {
    await request(`/api/vendor/branches/${branchId}/staff/${staffId}`, { method: 'DELETE', auth: true });
  },

  async getBranches(): Promise<{ branches: Branch[]; maxBranches: number }> {
    return request('/api/vendor/branches', { auth: true });
  },

  async createBranch(data: BranchInput): Promise<Branch> {
    const res = await request<{ branch: Branch }>('/api/vendor/branches', {
      method: 'POST', auth: true, body: JSON.stringify(data),
    });
    return res.branch;
  },

  async updateBranch(id: string, data: Partial<BranchInput>): Promise<Branch> {
    const res = await request<{ branch: Branch }>(`/api/vendor/branches/${id}`, {
      method: 'PATCH', auth: true, body: JSON.stringify(data),
    });
    return res.branch;
  },

  /** What closing a branch would hide and who it leaves with no open branch. Changes nothing. Owner only. */
  branchCloseCheck(id: string): Promise<BranchCloseCheck> {
    return request<BranchCloseCheck>(`/api/vendor/branches/${id}/close-check`, { auth: true });
  },

  async branchAction(id: string, action: 'make-main' | 'deactivate' | 'reactivate'): Promise<Branch> {
    const res = await request<{ branch: Branch }>(`/api/vendor/branches/${id}/${action}`, {
      method: 'POST', auth: true,
    });
    return res.branch;
  },

  /** Every copy created (one per branch in `branchIds`). */
  async createListing(data: {
    branchId?: string;
    /** Add to several branches at once: one copy each, own stock and price. */
    branchIds?: string[];
    sellsLoose?: boolean;
    swapEnabled?: boolean;
    swapDiscountPerKg?: number;
    gasType: GasType;
    customName?: string;
    pricePerKg: number;
    cylinderSizes: string[];
    otherSizes?: string;
    inStock?: boolean;
    /** Key from `vendorApi.uploadImage('listing', …)`. */
    imageKey?: string | null;
  }): Promise<GasListing[]> {
    const res = await request<{ listing: GasListing; listings?: GasListing[] }>('/api/vendor/listings', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.listings ?? [res.listing];
  },

  /** An accessory: fixed price, optional stock, gallery and details (backend lib/accessories.ts). Every copy created. */
  async createAccessory(data: AccessoryPayload): Promise<GasListing[]> {
    const res = await request<{ listing: GasListing; listings?: GasListing[] }>('/api/vendor/listings', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ ...data, kind: 'ACCESSORY' }),
    });
    return res.listings ?? [res.listing];
  },

  async updateAccessory(id: string, data: Partial<AccessoryPayload>): Promise<GasListing> {
    const res = await request<{ listing: GasListing }>(`/api/vendor/listings/${id}`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.listing;
  },

  async updateListing(id: string, data: Partial<{
    gasType: GasType;
    customName: string;
    pricePerKg: number;
    cylinderSizes: string[];
    otherSizes: string;
    inStock: boolean;
    sellsLoose: boolean;
    swapEnabled: boolean;
    swapDiscountPerKg: number;
    branchId: string;
    /** Key from `vendorApi.uploadImage('listing', …)`; null removes the photo. */
    imageKey: string | null;
    /** Repeat the edit on the other branches' copies (never their stock or branch). */
    applyToCopies: boolean;
  }>): Promise<GasListing> {
    const res = await request<{ listing: GasListing }>(`/api/vendor/listings/${id}`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.listing;
  },

  async deleteListing(id: string): Promise<void> {
    await request(`/api/vendor/listings/${id}`, { method: 'DELETE', auth: true });
  },

  async getOrders(): Promise<VendorOrder[]> {
    const res = await request<{ orders: VendorOrder[] }>('/api/vendor/orders', { auth: true });
    return res.orders;
  },

  /** Accept a paid order: it goes to riders, who choose their own jobs. */
  async acceptOrder(id: string): Promise<void> {
    await request(`/api/vendor/orders/${id}/accept`, { method: 'POST', auth: true });
  },

  /** Reject a paid order before pickup. It is cancelled and 4FG refunds the customer. */
  async rejectOrder(id: string, reason?: string): Promise<void> {
    await request(`/api/vendor/orders/${id}/reject`, { method: 'POST', auth: true, body: JSON.stringify({ reason }) });
  },
};

// ── Rider API ─────────────────────────────────────────────────────────────────

export interface RiderProfile {
  id: string;
  phone: string;
  vehicleType?: string | null;
  plateNumber?: string | null;
  status: RiderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface RiderOrder {
  id: string;
  status: OrderStatus;
  supplierName?: string | null;
  cylinderSize: string;
  quantity: number;
  /** A cylinder swap: collect the customer's empty before handing over the full cylinder. */
  hasSwap?: boolean;
  totalAmount: number;
  deliveryAddress: string;
  assignedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  consumer: { id: string; name: string; email: string; phone?: string | null };
  vendor?: { id: string; businessName: string; businessAddress?: string | null; phone: string } | null;
  /** Where to collect the order. */
  branch?: { id: string; name: string; address: string; phone: string; lat: number | null; lng: number | null } | null;
  /** Open bidding: AWAITING_TOPUP = the customer still has to pay the agreed fare; no pickup until then. */
  fareStatus?: DeliveryFareStatus | null;
  agreedFare?: number | null;
  topUpDueAt?: string | null;
}

export type DeliveryFareStatus = 'NEGOTIATING' | 'AWAITING_TOPUP' | 'LOCKED' | 'EXPIRED';

// ── Payout account (vendors and riders) ─────────────────────────────────────

export interface BankOption {
  name: string;
  code: string;
}

/** The saved payout account. The full number is never returned. */
export interface PayoutAccount {
  bankName: string;
  accountName: string;
  last4: string;
  updatedAt: string;
}

/** The request helper (token refresh, error codes), for API clients kept in other files (lib/services.ts). */
export const apiRequest = request;

/** The signed-in business's own subscription (accessory and service businesses). */
export const billingApi = {
  get(): Promise<BillingView> {
    return request<BillingView>('/api/vendor/billing', { auth: true });
  },
  startTrial(planId: string): Promise<BillingView> {
    return request<BillingView>('/api/vendor/billing/trial', { method: 'POST', auth: true, body: JSON.stringify({ planId }) });
  },
  /** Paystack checkout for the in-app WebView (the app intercepts the callback URL). */
  checkout(planId?: string): Promise<{ reference: string; authorizationUrl: string; amount: number; plan: string }> {
    return request('/api/vendor/billing/checkout', { method: 'POST', auth: true, body: JSON.stringify({ planId, platform: 'app' }) });
  },
  verify(reference: string): Promise<{ state: 'paid' | 'pending' | 'failed'; billing: BillingView }> {
    return request('/api/vendor/billing/verify', { method: 'POST', auth: true, body: JSON.stringify({ reference }) });
  },
  changePlan(planId: string): Promise<BillingView> {
    return request<BillingView>('/api/vendor/billing/plan', { method: 'POST', auth: true, body: JSON.stringify({ planId }) });
  },
  cancel(): Promise<BillingView> {
    return request<BillingView>('/api/vendor/billing/cancel', { method: 'POST', auth: true });
  },
  resume(): Promise<BillingView> {
    return request<BillingView>('/api/vendor/billing/resume', { method: 'POST', auth: true });
  },
  removeCard(): Promise<BillingView> {
    return request<BillingView>('/api/vendor/billing/remove-card', { method: 'POST', auth: true });
  },
};

export const bankApi = {
  async banks(): Promise<BankOption[]> {
    const data = await request<{ banks: BankOption[] }>('/api/bank/banks', { auth: true });
    return data.banks;
  },

  /** `managedByCompany`: a fleet rider is paid through their company, so this is the company's account, read only. */
  async getAccount(): Promise<{ account: PayoutAccount | null; managedByCompany: boolean; companyName: string | null }> {
    const data = await request<{ account: PayoutAccount | null; managedByCompany?: boolean; companyName?: string | null }>(
      '/api/bank/account',
      { auth: true },
    );
    return { account: data.account, managedByCompany: !!data.managedByCompany, companyName: data.companyName ?? null };
  },

  /** The account name is resolved by the bank; the password (or a fresh Google/Apple sign-in) confirms it is the owner. */
  async saveAccount(payload: { bankCode: string; accountNumber: string } & ReauthProof): Promise<PayoutAccount> {
    const data = await request<{ account: PayoutAccount }>('/api/bank/account', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(payload),
    });
    return data.account;
  },
};

export interface RiderEarningRow {
  id: string;
  orderId: string;
  amount: number;
  status: 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED';
  failureReason: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface RiderEarningsResponse {
  earnings: RiderEarningRow[];
  totals: { paid: number; pending: number };
}

export const riderApi = {
  async messages(orderId: string): Promise<ChatThread> {
    return request<ChatThread>(`/api/rider/orders/${orderId}/messages`, { auth: true });
  },

  async sendMessage(orderId: string, body: string): Promise<ChatMessage> {
    const data = await request<{ message: ChatMessage }>(`/api/rider/orders/${orderId}/messages`, {
      method: 'POST', auth: true, body: JSON.stringify({ body }),
    });
    return data.message;
  },

  /** The rider's average rating from customers. */
  async reviews(): Promise<{ rating: RatingSummary }> {
    return request('/api/rider/reviews', { auth: true });
  },

  /** The rider's share of each delivered order's delivery fee. */
  async earnings(): Promise<RiderEarningsResponse> {
    return request<RiderEarningsResponse>('/api/rider/earnings', { auth: true });
  },

  async createProfile(data: { phone: string; vehicleType?: string; plateNumber?: string }): Promise<RiderProfile> {
    const res = await request<{ profile: RiderProfile }>('/api/rider/profile', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.profile;
  },

  async getProfile(): Promise<RiderProfile> {
    const res = await request<{ profile: RiderProfile }>('/api/rider/me', { auth: true });
    return res.profile;
  },

  async updateProfile(data: Partial<{ phone: string; vehicleType: string; plateNumber: string }>): Promise<RiderProfile> {
    const res = await request<{ profile: RiderProfile }>('/api/rider/profile', {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.profile;
  },

  async getOrders(): Promise<RiderOrder[]> {
    const res = await request<{ orders: RiderOrder[] }>('/api/rider/orders', { auth: true });
    return res.orders;
  },

  /** DELIVERED needs the 4-digit PIN the customer gives the rider. */
  async updateOrderStatus(id: string, status: 'OUT_FOR_DELIVERY' | 'DELIVERED', pin?: string, emptiesCollected?: boolean): Promise<void> {
    await request(`/api/rider/orders/${id}`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify({ status, pin, ...(emptiesCollected ? { emptiesCollected: true } : {}) }),
    });
  },

  /** A cylinder swap where the customer has no empty to hand back: nothing is left, the order is cancelled and the gas refunded. */
  async swapFailed(id: string, note?: string): Promise<void> {
    await request(`/api/rider/orders/${id}/swap-failed`, { method: 'POST', auth: true, body: JSON.stringify({ note }) });
  },

  /** Online riders see the job pool and get job alerts. */
  async setOnline(online: boolean, coords?: { lat: number; lng: number }): Promise<{ isOnline: boolean }> {
    return request('/api/rider/online', { method: 'PATCH', auth: true, body: JSON.stringify({ online, ...coords }) });
  },

  async updateLocation(coords: { lat: number; lng: number }): Promise<void> {
    await request('/api/rider/location', { method: 'PATCH', auth: true, body: JSON.stringify(coords) });
  },

  async getJobs(): Promise<RiderJobsResponse> {
    return request<RiderJobsResponse>('/api/rider/jobs', { auth: true });
  },

  /** Take a job from the pool. 409 JOB_TAKEN if another rider got there first. */
  async acceptJob(id: string): Promise<void> {
    await request(`/api/rider/jobs/${id}/accept`, { method: 'POST', auth: true });
  },

  /** Give a job back before pickup. */
  async releaseJob(id: string): Promise<void> {
    await request(`/api/rider/jobs/${id}/release`, { method: 'POST', auth: true });
  },

  /** Open bidding: no amount = accept the customer's fare; an amount = ask for more. `locked` = the job is yours. */
  async makeOffer(jobId: string, amount?: number): Promise<{ offer: RiderOffer; locked: unknown | null }> {
    return request(`/api/rider/jobs/${jobId}/offers`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify(amount != null ? { amount } : {}),
    });
  },

  /** Answer a customer's counteroffer. Accepting it gives the rider the job. */
  async respondToOffer(offerId: string, action: 'accept' | 'decline'): Promise<{ locked: unknown | null }> {
    return request(`/api/rider/offers/${offerId}/${action}`, { method: 'POST', auth: true });
  },

  async withdrawOffer(offerId: string): Promise<void> {
    await request(`/api/rider/offers/${offerId}/withdraw`, { method: 'POST', auth: true });
  },
};

/** A rider's open offer on a job, or the customer's counter to it (`fromCustomer`). */
export interface RiderOffer {
  id: string;
  kind: 'ACCEPT_CUSTOMER_FARE' | 'RIDER_COUNTER' | 'CUSTOMER_COUNTER';
  amount: number;
  round: number;
  expiresAt: string;
  fromCustomer?: boolean;
}

/** One job in the pool. Customer details are only shown once the rider takes it. */
export interface RiderJob {
  id: string;
  ref: string;
  /** A cylinder swap: collect the customer's empty cylinder before handing over the full one. */
  hasSwap?: boolean;
  vendorName: string;
  branchName: string | null;
  pickupAddress: string;
  pickupCity: string | null;
  pickupLat: number | null;
  pickupLng: number | null;
  deliveryAddress: string;
  cylinderSize: string;
  quantity: number;
  riderPay: number;
  distanceKm: number | null;
  waitingSince: string;
  /** Open bidding (absent on an older server). fare = the delivery fare on offer; the rider earns riderSharePercent of it. */
  fare?: number;
  riderSharePercent?: number;
  fareMode?: 'FIXED' | 'OFFER' | 'OPEN' | null;
  negotiating?: boolean;
  /** CLAIM: take it now. AUTO_LOCK: accepting the fare takes it. OFFER_REQUIRED: the customer chooses. */
  takeMode?: 'CLAIM' | 'AUTO_LOCK' | 'OFFER_REQUIRED';
  maxFare?: number | null;
  tripKm?: number | null;
  negotiationEndsAt?: string | null;
  myOffer?: RiderOffer | null;
  countersLeft?: number;
}

export interface RiderJobsResponse {
  online: boolean;
  approved: boolean;
  activeJob: { id: string; status: OrderStatus; fareStatus?: DeliveryFareStatus | null; agreedFare?: number | null; topUpDueAt?: string | null } | null;
  jobs: RiderJob[];
}

// ── Orders API ────────────────────────────────────────────────────────────────

/** An order as the consumer's own list/detail endpoints return it. */
/** One line of an order (cart orders have several; older orders none). */
export interface OrderItemLine {
  id: string;
  listingId: string | null;
  kind: 'GAS' | 'ACCESSORY';
  label: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  /** A cylinder swap line: the customer hands back an empty of the same size. */
  swap?: boolean;
}

export interface ConsumerOrder {
  id: string;
  /** A cylinder swap order: have the empty cylinder ready for the rider. */
  hasSwap?: boolean;
  swapOutcome?: 'COLLECTED' | 'NOT_RETURNED' | null;
  supplierName?: string | null;
  cylinderSize: string;
  quantity: number;
  /** Cart lines. Empty or absent on orders placed before carts. */
  items?: OrderItemLine[];
  /** The customer's ratings of accessories in this order. */
  productReviews?: { listingId: string; rating: number }[];
  listingId?: string | null;
  vendorId?: string | null;
  branchId?: string | null;
  totalAmount: number;
  deliveryAddress: string;
  status: OrderStatus;
  paystackRef?: string | null;
  /** Gateway status; "expired_unpaid" when the server cancelled it because payment never completed. */
  paystackStatus?: string | null;
  /** Promo and/or free delivery taken off `totalAmount`. */
  discountAmount?: number;
  freeDeliveryUsed?: boolean;
  /** The customer's rating, once they rated the delivered order. */
  review?: OrderReview | null;
  /** The customer gives it to the rider at the door; the delivery can't be completed without it. */
  deliveryPin?: string | null;
  riderId?: string | null;
  /** Open bidding (backend lib/deliveryNegotiation.ts). FIXED/null = no negotiation. */
  fareMode?: 'FIXED' | 'OFFER' | 'OPEN' | null;
  fareStatus?: DeliveryFareStatus | null;
  customerFare?: number | null;
  paidFare?: number | null;
  agreedFare?: number | null;
  autoAcceptFare?: boolean;
  negotiationExpiresAt?: string | null;
  topUpDueAt?: string | null;
  acceptedAt?: string | null;
  pickedUpAt?: string | null;
  deliveredAt?: string | null;
  createdAt: string;
  updatedAt: string;
  vendor?: { businessName: string; businessAddress: string } | null;
  rider?: { phone: string; user: { name: string } } | null;
}

export interface InitializeOrderPayload {
  /** Marketplace listing being bought (a single item). The server prices the order from it. */
  listingId?: string;
  cylinderSize?: string;
  quantity?: number;
  /** Cylinder swap: hand back an empty of the same size (the listing must offer it). Sent with a plain cylinderSize. */
  swap?: boolean;
  /** A cart: several listings from ONE supplier branch, one delivery (lib/cart.ts). Send instead of the three above. */
  items?: { listingId: string; cylinderSize: string; quantity: number; swap?: boolean }[];
  deliveryAddress: string;
  /** With cylinderSize "Loose" (and quantity 1): exactly one of these. */
  looseKg?: number;
  looseAmount?: number;
  /** The gateway the customer chose from `ordersApi.paymentProviders()`; omitted = the server default. */
  paymentProvider?: string;
  /** A promo code; the server checks it and works out the discount. */
  promoCode?: string;
  /** Use one referral free-delivery credit. */
  useFreeDelivery?: boolean;
  /** Where the delivery goes (the saved address's point). Omitted: the server looks the address up. */
  deliveryLat?: number;
  deliveryLng?: number;
  /** The customer's delivery fare offer, between the quote's minimum and maximum. Omitted: the minimum. */
  deliveryOffer?: number;
  /** Open bidding (only while switched on): OFFER = riders see deliveryOffer; OPEN = riders name their price, the minimum is paid now. */
  fareMode?: 'OFFER' | 'OPEN';
  /** OFFER only: the first rider to accept the fare gets the job (default true). */
  autoAcceptRider?: boolean;
}

/** Delivery fare for a trip (backend lib/deliveryPricing.ts). FALLBACK = the location was unknown. */
export interface DeliveryQuote {
  minFare: number;
  recommendedFare: number;
  maxFare: number;
  distanceKm: number | null;
  basis: 'DISTANCE' | 'FALLBACK';
  zone: string | null;
  /** Open bidding is switched on: checkout offers the fare choices. */
  bidding?: boolean;
}

/** A rider's offer as the customer sees it (GET /api/orders/:id/negotiation). */
export interface FareOffer {
  id: string;
  kind: 'ACCEPT_CUSTOMER_FARE' | 'RIDER_COUNTER' | 'CUSTOMER_COUNTER';
  /** The customer's own counter, waiting for the rider. */
  fromCustomer: boolean;
  amount: number;
  round: number;
  expiresAt: string;
  rider: {
    id: string;
    name: string;
    vehicleType: string | null;
    rating: { average: number | null; count: number } | null;
    deliveries: number;
    distanceKm: number | null;
  };
}

export interface Negotiation {
  fare: {
    mode: 'FIXED' | 'OFFER' | 'OPEN' | null;
    status: DeliveryFareStatus | null;
    customerFare: number;
    paidFare: number;
    agreedFare: number | null;
    minFare: number;
    recommendedFare: number | null;
    maxFare: number;
    autoAccept: boolean;
    freeDelivery: boolean;
    negotiationExpiresAt: string | null;
    topUpDueAt: string | null;
    /** What is left to pay on the agreed fare (0 when nothing is due). */
    topUpDue: number;
    lockedAt: string | null;
    maxCounterRounds: number;
  };
  offers: FareOffer[];
  pendingTopUp: { id: string; amount: number; reference: string; createdAt: string } | null;
  history: { actor: string; type: string; amount: number | null; note: string | null; createdAt: string }[];
}

/** The customer's side of open bidding: choose a rider, counter, raise the fare, pay the difference. */
export const fareApi = {
  async view(orderId: string): Promise<Negotiation> {
    return request<Negotiation>(`/api/orders/${orderId}/negotiation`, { auth: true });
  },
  /** Raise the fare every rider sees (nothing is charged until a rider is agreed), or switch first-come on or off. */
  async update(orderId: string, input: { amount?: number; autoAccept?: boolean }): Promise<Negotiation> {
    return request<Negotiation>(`/api/orders/${orderId}/fare`, { method: 'PATCH', auth: true, body: JSON.stringify(input) });
  },
  async accept(orderId: string, offerId: string): Promise<unknown> {
    return request(`/api/orders/${orderId}/offers/${offerId}/accept`, { method: 'POST', auth: true });
  },
  async decline(orderId: string, offerId: string): Promise<void> {
    await request(`/api/orders/${orderId}/offers/${offerId}/decline`, { method: 'POST', auth: true });
  },
  async counter(orderId: string, offerId: string, amount: number): Promise<void> {
    await request(`/api/orders/${orderId}/offers/${offerId}/counter`, { method: 'POST', auth: true, body: JSON.stringify({ amount }) });
  },
  /** Start paying the difference (the app intercepts CALLBACK_URL). `paid` = nothing left to pay. */
  async startTopUp(
    orderId: string,
    input: { paymentProvider?: string; platform: 'web' | 'app' },
  ): Promise<{ paid: true } | { paid: false; topUpId: string; reference: string; authorizationUrl: string; amount: number }> {
    return request(`/api/orders/${orderId}/topups`, { method: 'POST', auth: true, body: JSON.stringify(input) });
  },
  async verifyTopUp(orderId: string, reference: string): Promise<Negotiation & { state: 'paid' | 'pending' | 'failed' }> {
    return request(`/api/orders/${orderId}/topups/verify`, { method: 'POST', auth: true, body: JSON.stringify({ reference }) });
  },
};

/** "4.2 km" next to the delivery fee, or a note that the address was not located. */
export function fareNote(q: DeliveryQuote | null | undefined): string | null {
  if (!q) return null;
  return q.distanceKm != null ? `${q.distanceKm} km` : 'standard fare';
}

/** What checkout will charge (POST /api/orders/quote). `promoError` explains a code that does not apply. */
export interface OrderQuote {
  subtotal: number;
  deliveryFee: number;
  promoDiscount: number;
  freeDelivery: boolean;
  discountAmount: number;
  totalAmount: number;
  freeDeliveryCredits: number;
  promoError: string | null;
  /** Vendor orders: the delivery fare range for this trip and the fee charged. */
  delivery?: (DeliveryQuote & { fee: number }) | null;
}

export interface OrderReview {
  vendorRating: number;
  riderRating?: number | null;
  comment?: string | null;
  createdAt: string;
}

export interface RatingSummary {
  average: number;
  count: number;
}

export interface PublicReview {
  id: string;
  vendorRating: number;
  comment: string | null;
  createdAt: string;
  reviewer: string;
}

export interface ChatMessage {
  id: string;
  senderRole: 'CUSTOMER' | 'RIDER';
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface ChatThread {
  /** False before a rider has the order and after delivery: read-only then. */
  open: boolean;
  messages: ChatMessage[];
}

/** Where the rider is, during the customer's own delivery only. */
export interface OrderTracking {
  live: boolean;
  status: OrderStatus;
  rider?: { name: string; vehicleType: string | null };
  position?: { lat: number; lng: number; at: string } | null;
  kmFromPickup?: number | null;
  pickedUpAt?: string | null;
}

export interface ReferralInfo {
  code: string;
  freeDeliveryCredits: number;
  invited: number;
  rewarded: number;
  /** Invited people who must order for each free delivery you earn. */
  perCredit?: number;
  /** How many more invited people need to order for your next free delivery. */
  untilNextCredit?: number;
  shareUrl: string;
  shareText: string;
}

export interface PaymentProviderOption {
  id: string;
  label: string;
}

export type AccessoryCategory = 'CYLINDER' | 'REGULATOR' | 'HOSE' | 'BURNER' | 'COOKER' | 'VALVE' | 'SAFETY' | 'OTHER';

export interface MarketplaceListing {
  id: string;
  /** GAS (per kg) or ACCESSORY (fixed price). Older servers omit it: gas. */
  kind?: 'GAS' | 'ACCESSORY';
  gasType: 'COOKING' | 'MEDICAL' | 'INDUSTRIAL' | 'BULK' | 'OTHER';
  /** ── Accessories ── */
  title?: string | null;
  accessoryCategory?: AccessoryCategory | null;
  brand?: string | null;
  price?: number | null;
  /** Units left; null = not counted. */
  stockQty?: number | null;
  description?: string | null;
  specs?: { label: string; value: string }[] | null;
  imageUrls?: string[];
  /** Accessories: the product's own rating (visible reviews). */
  productRating?: { average: number; count: number };
  /** Featured by 4FG or by the business's plan. */
  featured?: boolean;
  customName: string | null;
  pricePerKg: number;
  cylinderSizes: string[];
  otherSizes: string | null;
  /** Vendor can fill any quantity, so customers may order by kg or by amount. */
  sellsLoose: boolean;
  /** Cylinder swap offered (the customer hands back an empty of the same size), and the naira per kg it takes off. */
  swapEnabled?: boolean;
  swapDiscountPerKg?: number;
  inStock: boolean;
  imageUrl: string | null;
  /** When the vendor listed it (the public feed sends it). */
  createdAt?: string;
  /** Km from the customer, when the feed was asked with their location. */
  distanceKm?: number | null;
  /** Open right now (opening hours + the vendor's pause switch), decided by the server. Older servers omit it. */
  availability?: { status: 'OPEN' | 'CLOSED' | 'PAUSED'; openNow: boolean; label: string; opensAt?: string };
  branch?: {
    id: string;
    name: string;
    /** The branch seeded from the business address. */
    isMain?: boolean;
    address?: string;
    lat?: number | null;
    lng?: number | null;
    hours?: { day: string; hours: string }[] | null;
  } | null;
  vendor: {
    id: string;
    logoUrl: string | null;
    /** Average customer rating (visible reviews). Older servers omit it. */
    rating?: RatingSummary;
    businessName: string;
    businessAddress: string;
    state: string | null;
    city: string | null;
    lat: number | null;
    lng: number | null;
    phone: string | null;
    /** A CAC RC number is on file (the number is never public). Older servers omit it. */
    verified?: boolean;
  };
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  /** Where tapping it leads: REFILL or MONITOR (the device id is in `refId`). Null for plain messages. */
  kind?: 'REFILL' | 'MONITOR' | 'ORDER' | 'LISTING' | 'BILLING' | 'SERVICE' | 'SUPPORT' | null;
  refId?: string | null;
  readAt: string | null;
  createdAt: string;
}

/** Messages from the 4FG team, and this phone's push token. */
export const notificationsApi = {
  async list(): Promise<{ notifications: AppNotification[]; unread: number }> {
    return request('/api/notifications', { auth: true });
  },
  async unreadCount(): Promise<number> {
    const data = await request<{ unread: number }>('/api/notifications/unread-count', { auth: true });
    return data.unread;
  },
  async markRead(id: string): Promise<void> {
    await request(`/api/notifications/${id}/read`, { method: 'POST', auth: true });
  },
  async markAllRead(): Promise<void> {
    await request('/api/notifications/read-all', { method: 'POST', auth: true });
  },
  async registerPushToken(token: string, platform: 'android' | 'ios'): Promise<void> {
    await request('/api/notifications/push-token', { method: 'PUT', auth: true, body: JSON.stringify({ token, platform }) });
  },
  async removePushToken(token: string): Promise<void> {
    await request('/api/notifications/push-token', { method: 'DELETE', auth: true, body: JSON.stringify({ token }) });
  },
};

export const marketplaceApi = {
  /**
   * The public feed. With `near` (from `lib/location.tsx`) the server sorts nearest
   * first and adds `distanceKm`; with only a state, that state's suppliers come first.
   */
  async listings(
    near?: { lat?: number; lng?: number; state?: string | null } | null,
    /** Accessories too (this build can price them). Without it the server sends gas only. */
    opts?: { accessories?: boolean },
  ): Promise<{ listings: MarketplaceListing[] }> {
    const q = new URLSearchParams();
    if (opts?.accessories) q.set('kinds', 'GAS,ACCESSORY');
    if (near?.lat != null && near?.lng != null) {
      q.set('lat', near.lat.toFixed(4));
      q.set('lng', near.lng.toFixed(4));
    } else if (near?.state) {
      q.set('state', near.state);
    }
    const qs = q.toString();
    // Signed in or not: a token only lets app-store reviewer accounts see the demo store.
    return request(`/api/marketplace/listings${qs ? `?${qs}` : ''}`, { auth: true });
  },
};

export type ListingAlertKind = 'BACK_IN_STOCK' | 'PRICE_DROP';

export interface ListingAlertRow {
  id: string;
  kind: ListingAlertKind;
  priceAtSubscribe: number;
  createdAt: string;
  notifiedAt: string | null;
  listingId: string;
  listing: MarketplaceListing;
}

/** Back-in-stock and price-drop alerts on marketplace listings (backend lib/listingAlerts.ts). */
export const alertsApi = {
  async list(): Promise<ListingAlertRow[]> {
    return (await request<{ alerts: ListingAlertRow[] }>('/api/alerts', { auth: true })).alerts;
  },
  async forListing(listingId: string): Promise<ListingAlertKind[]> {
    return (await request<{ kinds: ListingAlertKind[] }>(`/api/alerts/listing/${listingId}`, { auth: true })).kinds;
  },
  async add(listingId: string, kind: ListingAlertKind): Promise<void> {
    await request(`/api/alerts/${listingId}`, { method: 'PUT', auth: true, body: JSON.stringify({ kind }) });
  },
  async remove(listingId: string, kind: ListingAlertKind): Promise<void> {
    await request(`/api/alerts/${listingId}/${kind}`, { method: 'DELETE', auth: true });
  },
};

/** An accessory's product reviews and the customer's own ratings (backend lib/productReviews.ts). */
export const productReviewsApi = {
  async forListing(listingId: string): Promise<{ rating: { average: number; count: number }; reviews: { id: string; rating: number; comment: string | null; createdAt: string; reviewer: string }[] }> {
    return request(`/api/marketplace/listings/${listingId}/reviews`);
  },
  async rate(orderId: string, ratings: { listingId: string; rating: number; comment?: string }[]): Promise<number> {
    return (await request<{ saved: number }>(`/api/orders/${orderId}/product-reviews`, { method: 'POST', auth: true, body: JSON.stringify({ ratings }) })).saved;
  },
};

/** A saved marketplace listing: the public listing plus when it was saved. */
export type SavedListing = MarketplaceListing & { savedAt: string };

/** A signed-in customer's saved listings ("Save & continue shopping"). */
/** In-app tours: what the server says about each one for this account (steps are admin-editable). */
export interface TourStepDto { target?: string; optional?: boolean; title: string; body: string }
export interface TourStateDto {
  tourId: string;
  enabled: boolean;
  status: 'NEW' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
  step: number;
  autoStart: boolean;
  steps: TourStepDto[];
}

export interface ChecklistItemDto { key: string; title: string; hint: string; done: boolean; target: string }
export interface ChecklistDto { role: 'VENDOR' | 'RIDER'; items: ChecklistItemDto[]; doneCount: number; total: number; complete: boolean }

export const toursApi = {
  async checklist(): Promise<ChecklistDto | null> {
    return (await request<{ checklist: ChecklistDto | null }>('/api/tours/checklist', { auth: true })).checklist;
  },
  async list(): Promise<TourStateDto[]> {
    return (await request<{ tours: TourStateDto[] }>('/api/tours', { auth: true })).tours;
  },
  async save(tourId: string, status: 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED', step?: number): Promise<void> {
    await request(`/api/tours/${encodeURIComponent(tourId)}`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(step === undefined ? { status } : { status, step }),
    });
  },
};

export const savedApi = {
  /** Ids only, to show "saved" on an order screen without loading the list. */
  async ids(): Promise<string[]> {
    const data = await request<{ ids: string[] }>('/api/saved/ids', { auth: true });
    return data.ids;
  },
  /** Newest first. Listings that have left the marketplace are left out until they are back. */
  async list(): Promise<SavedListing[]> {
    const data = await request<{ listings: SavedListing[] }>('/api/saved', { auth: true });
    return data.listings;
  },
  async save(listingId: string): Promise<void> {
    await request(`/api/saved/${encodeURIComponent(listingId)}`, { method: 'PUT', auth: true });
  },
  async remove(listingId: string): Promise<void> {
    await request(`/api/saved/${encodeURIComponent(listingId)}`, { method: 'DELETE', auth: true });
  },
};

/** One suggested way to refill a monitor's cylinder (`GET /api/devices/:id/reorder`). */
export interface ReorderOption {
  listingId: string;
  vendorName: string;
  branchName: string | null;
  city: string | null;
  cylinderSize: string;
  unitPrice: number;
  total: number;
  previous: boolean;
}

export interface ReorderSuggestion {
  sizeKg: number | null;
  options: ReorderOption[];
  hasOpenOrder: boolean;
  needsCylinder: boolean;
}

export interface Monitor {
  id: string;
  nickname: string | null;
  role: 'OWNER' | 'MEMBER' | 'VIEWER';
  cylinder: { id: string; name: string; sizeKg: number } | null;
  emptyWeightKg: number | null;
  alerts: { lowPercent: number; lowKg: number | null; lowDays: number | null };
  fw: string | null;
  state: {
    online: boolean;
    lastSeenAt: string | null;
    lastReadingAt: string | null;
    readingAgeSec: number | null;
    stale: boolean;
    grossKg: number | null;
    netKg: number | null;
    percent: number | null;
    calibrating: boolean;
    tempC: number | null;
    batteryPct: number | null;
    externalPower: boolean;
    rssi: number | null;
  };
  config: { version: number; applied: number; pending: boolean };
}

export interface MonitorDayPoint {
  day: string;
  startKg: number;
  endKg: number;
  minKg: number;
  maxKg: number;
  /** Gas used that day, in kg. */
  consumedKg: number;
  readings: number;
}

export interface MonitorHourPoint {
  t: string;
  percent: number | null;
  netKg: number | null;
}

export type MonitorCommandStatus = 'QUEUED' | 'SENT' | 'ACKED' | 'FAILED' | 'EXPIRED';
export interface MonitorCommand {
  id: string;
  type: string;
  status: MonitorCommandStatus;
  result: string | null;
  detail: string | null;
}

export interface MonitorSettingsPatch {
  nickname?: string | null;
  cylinderId?: string | null;
  emptyWeightKg?: number | null;
  lowPercent?: number;
  lowKg?: number | null;
  lowDays?: number | null;
}

/** The cloud-connected monitor endpoints (distinct from the older USSD `deviceApi`). */
export const monitorApi = {
  async list(): Promise<{ devices: Monitor[] }> {
    return request('/api/devices', { auth: true });
  },
  async claim(deviceId: string, claimCode: string, nickname?: string): Promise<{ device: Monitor }> {
    return request('/api/devices/claim', { method: 'POST', auth: true, body: JSON.stringify({ deviceId, claimCode, ...(nickname ? { nickname } : {}) }) });
  },
  async get(deviceId: string): Promise<{ device: Monitor }> {
    return request(`/api/devices/${encodeURIComponent(deviceId)}`, { auth: true });
  },
  async hourly(deviceId: string, hours = 24): Promise<{ points: MonitorHourPoint[] }> {
    const from = new Date(Date.now() - hours * 3600_000).toISOString();
    return request(`/api/devices/${encodeURIComponent(deviceId)}/readings?bucket=hour&from=${encodeURIComponent(from)}`, { auth: true });
  },
  /** One point per Lagos day. `day` is the start of that day as a UTC timestamp. */
  async daily(deviceId: string, days = 7): Promise<{ points: MonitorDayPoint[] }> {
    const from = new Date(Date.now() - days * 24 * 3600_000).toISOString();
    return request(`/api/devices/${encodeURIComponent(deviceId)}/readings?bucket=day&from=${encodeURIComponent(from)}`, { auth: true });
  },
  async command(deviceId: string, type: 'REPORT_NOW' | 'TARE' | 'REBOOT', idempotencyKey: string): Promise<{ command: MonitorCommand }> {
    return request(`/api/devices/${encodeURIComponent(deviceId)}/commands`, { method: 'POST', auth: true, headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify({ type }) });
  },
  async getCommand(deviceId: string, commandId: string): Promise<{ command: MonitorCommand }> {
    return request(`/api/devices/${encodeURIComponent(deviceId)}/commands/${encodeURIComponent(commandId)}`, { auth: true });
  },
  async settings(deviceId: string, patch: MonitorSettingsPatch): Promise<{ device: Monitor }> {
    return request(`/api/devices/${encodeURIComponent(deviceId)}/settings`, { method: 'PATCH', auth: true, body: JSON.stringify(patch) });
  },
  async reorder(deviceId: string): Promise<ReorderSuggestion> {
    return request(`/api/devices/${encodeURIComponent(deviceId)}/reorder`, { auth: true });
  }
};

export interface InitializeOrderResult {
  orderId: string;
  reference: string;
  authorizationUrl: string;
  amount: number;
  email: string;
}

export const ordersApi = {
  /** The price with a promo code / free delivery, before paying. */
  async quote(payload: Omit<InitializeOrderPayload, 'deliveryAddress'> & { deliveryAddress?: string }): Promise<OrderQuote> {
    return request<OrderQuote>('/api/orders/quote', { method: 'POST', auth: true, body: JSON.stringify(payload) });
  },

  async messages(orderId: string): Promise<ChatThread> {
    return request<ChatThread>(`/api/orders/${orderId}/messages`, { auth: true });
  },

  async sendMessage(orderId: string, body: string): Promise<ChatMessage> {
    const data = await request<{ message: ChatMessage }>(`/api/orders/${orderId}/messages`, {
      method: 'POST', auth: true, body: JSON.stringify({ body }),
    });
    return data.message;
  },

  async tracking(orderId: string): Promise<OrderTracking> {
    return request<OrderTracking>(`/api/orders/${orderId}/tracking`, { auth: true });
  },

  /** Rate a delivered order: the supplier (required) and the rider (optional). */
  async review(orderId: string, input: { vendorRating: number; riderRating?: number; comment?: string }): Promise<OrderReview> {
    const data = await request<{ review: OrderReview }>(`/api/orders/${orderId}/review`, {
      method: 'POST', auth: true, body: JSON.stringify(input),
    });
    return data.review;
  },

  /** Gateways enabled for checkout. Show a picker only when there is more than one. */
  async paymentProviders(): Promise<{ default: string; providers: PaymentProviderOption[] }> {
    return request('/api/orders/payment-providers');
  },

  async initialize(payload: InitializeOrderPayload): Promise<InitializeOrderResult> {
    return request<InitializeOrderResult>('/api/orders/initialize', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  async verify(reference: string): Promise<{ success: boolean; orderId: string; status: string; deliveryPin?: string | null }> {
    return request('/api/orders/verify', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ reference }),
    });
  },

  async list(): Promise<ConsumerOrder[]> {
    const data = await request<{ orders: ConsumerOrder[] }>('/api/orders', { auth: true });
    return data.orders;
  },

  async get(id: string): Promise<ConsumerOrder> {
    const data = await request<{ order: ConsumerOrder }>(`/api/orders/${id}`, { auth: true });
    return data.order;
  },
};

// ── Saved addresses API ───────────────────────────────────────────────────────

export interface SavedAddress {
  id: string;
  label: string;
  fullAddress: string;
  /** Where it is, for delivery pricing by distance; null = not known. */
  lat?: number | null;
  lng?: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

/** The order fields for delivering to a saved address: its text and, when known, its point. */
export function deliveryTo(a: SavedAddress) {
  return {
    deliveryAddress: a.fullAddress,
    ...(a.lat != null && a.lng != null ? { deliveryLat: a.lat, deliveryLng: a.lng } : {}),
  };
}

/**
 * Address search for the map picker (components/location-picker.tsx). Public, so it works
 * during vendor sign-up before there is a session. `available: false` = the server has
 * no geocoding key: hide the search and let people move the map themselves.
 */
export const geoApi = {
  async config(): Promise<{ available: boolean }> {
    return request('/api/geocode/config');
  },
  async search(q: string, near?: { city?: string; state?: string }): Promise<{ available: boolean; point: { lat: number; lng: number } | null }> {
    return request('/api/geocode', { method: 'POST', body: JSON.stringify({ q, ...near }) });
  },
};

export const addressApi = {
  async list(): Promise<SavedAddress[]> {
    const data = await request<{ addresses: SavedAddress[] }>('/api/addresses', { auth: true });
    return data.addresses;
  },

  /** lat/lng: both or neither (omitted: the server looks the address up). */
  async create(payload: { label: string; fullAddress: string; isDefault?: boolean; lat?: number; lng?: number }): Promise<SavedAddress> {
    const data = await request<{ address: SavedAddress }>('/api/addresses', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(payload),
    });
    return data.address;
  },

  async update(
    id: string,
    payload: Partial<{ label: string; fullAddress: string; isDefault: boolean; lat: number | null; lng: number | null }>,
  ): Promise<SavedAddress> {
    const data = await request<{ address: SavedAddress }>(`/api/addresses/${id}`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(payload),
    });
    return data.address;
  },

  async remove(id: string): Promise<void> {
    await request(`/api/addresses/${id}`, { method: 'DELETE', auth: true });
  },
};

// ── Analytics API ─────────────────────────────────────────────────────────────

export interface StatusBreakdownEntry {
  status: OrderStatus;
  count: number;
}

export interface ConsumerAnalytics {
  role: 'CONSUMER';
  totalSpend: number;
  totalOrders: number;
  avgOrderValue: number;
  statusBreakdown: StatusBreakdownEntry[];
  monthly: { month: string; spend: number; orders: number }[];
}

export interface VendorAnalytics {
  role: 'VENDOR';
  totalRevenue: number;
  totalOrders: number;
  avgOrderValue: number;
  statusBreakdown: StatusBreakdownEntry[];
  monthly: { month: string; revenue: number; orders: number }[];
  topListings: { id: string; name: string; orders: number; revenue: number }[];
}

export type Analytics = ConsumerAnalytics | VendorAnalytics;

export const analyticsApi = {
  async get(): Promise<Analytics> {
    return request<Analytics>('/api/analytics', { auth: true });
  },
};

// ── Cylinder Profile API ──────────────────────────────────────────────────────

export const cylinderApi = {
  async list(): Promise<CylinderProfile[]> {
    const res = await request<{ profiles: CylinderProfile[] }>('/api/cylinders', { auth: true });
    return res.profiles;
  },

  async create(data: {
    name: string;
    sizeKg: number;
    customSizeLabel?: string;
    imageKey: CylinderImageKey;
  }): Promise<CylinderProfile> {
    const res = await request<{ profile: CylinderProfile }>('/api/cylinders', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.profile;
  },

  async update(id: string, data: Partial<{
    name: string;
    sizeKg: number;
    customSizeLabel: string;
    imageKey: CylinderImageKey;
  }>): Promise<CylinderProfile> {
    const res = await request<{ profile: CylinderProfile }>(`/api/cylinders/${id}`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(data),
    });
    return res.profile;
  },

  async remove(id: string): Promise<void> {
    await request(`/api/cylinders/${id}`, { method: 'DELETE', auth: true });
  },

  async activate(id: string): Promise<CylinderProfile> {
    const res = await request<{ profile: CylinderProfile }>(`/api/cylinders/${id}/activate`, {
      method: 'PATCH',
      auth: true,
    });
    return res.profile;
  },
};


// ── Sensor API ────────────────────────────────────────────────────────────────

export interface SensorReading {
  weight: number;
  temperature?: number;
  pressure?: number;
  timestamp: string;
  status: 'success' | 'timeout' | 'error';
  rawResponse?: string;
}

export interface DeviceCommandResult {
  success: boolean;
  message: string;
  rawResponse?: string;
  data?: Record<string, any>;
}

export interface DeviceConfig {
  phoneNumber?: string;
  location?: string;
  minimumLevel?: number;
  currentPassword?: string;
}

export const sensorApi = {
  /**
   * Get current weight sensor reading from device
   * Sends USSD: *1234*INFO#
   * Returns weight in kg, temperature, pressure, etc.
   */
  async getReading(): Promise<SensorReading> {
    return request<SensorReading>('/api/device/sensor/reading', {
      auth: true,
    });
  },

  /**
   * Calibrate (tare) the weight scale to zero
   * Sends USSD: *1234*TARE#
   */
  async tare(): Promise<DeviceCommandResult> {
    return request<DeviceCommandResult>('/api/device/sensor/tare', {
      method: 'POST',
      auth: true,
    });
  },

  /**
   * Set critical low-level threshold for alerts
   * Sends USSD: *1234*MINIMUM*{level}#
   * @param level Critical level in kg (1-9, integers only, no decimals)
   */
  async setMinimumLevel(level: number): Promise<DeviceCommandResult> {
    if (!Number.isInteger(level) || level < 1 || level > 9) {
      throw new ApiRequestError(
        'Minimum level must be an integer between 1 and 9 kg',
        'INVALID_MINIMUM_LEVEL'
      );
    }

    return request<DeviceCommandResult>('/api/device/sensor/minimum-level', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ level }),
    });
  },

  /**
   * Query device configuration and status
   * Sends USSD: *1234*INFO#
   */
  async queryDeviceInfo(): Promise<DeviceCommandResult> {
    return request<DeviceCommandResult>('/api/device/info', {
      auth: true,
    });
  },
};

// ── Device Configuration API ──────────────────────────────────────────────────

export const deviceApi = {
  /**
   * Set device's phone number for notifications
   * Sends USSD: *1234*USER*number*number#
   */
  async setPhoneNumber(phoneNumber: string): Promise<DeviceCommandResult> {
    return request<DeviceCommandResult>('/api/device/config/phone', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ phoneNumber }),
    });
  },

  /**
   * Set device's physical location
   * Sends USSD: *1234*ADDRESS*location#
   */
  async setLocation(locationName: string): Promise<DeviceCommandResult> {
    return request<DeviceCommandResult>('/api/device/config/location', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ locationName }),
    });
  },

  /**
   * Change device password
   * Sends USSD: *old_password*PASSWORD*new_password#
   * Password must be 1-4 alphanumeric characters
   */
  async changePassword(oldPassword: string, newPassword: string): Promise<DeviceCommandResult> {
    if (newPassword.length > 4 || !/^[a-zA-Z0-9]{1,4}$/.test(newPassword)) {
      throw new ApiRequestError(
        'Password must be 1-4 alphanumeric characters',
        'INVALID_PASSWORD'
      );
    }

    return request<DeviceCommandResult>('/api/device/config/password', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ oldPassword, newPassword }),
    });
  },

  /**
   * Factory reset device (manufacturer only)
   * WARNING: Clears all logs and resets to default password
   */
  async factoryReset(): Promise<DeviceCommandResult> {
    return request<DeviceCommandResult>('/api/device/factory-reset', {
      method: 'POST',
      auth: true,
    });
  },

  /**
   * Get device configuration (saved settings)
   */
  async getConfig(): Promise<DeviceConfig> {
    return request<DeviceConfig>('/api/device/config', {
      auth: true,
    });
  },

  /**
   * Save device configuration locally
   */
  async saveConfig(config: DeviceConfig): Promise<DeviceConfig> {
    return request<DeviceConfig>('/api/device/config', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(config),
    });
  },
};

// ── Branch manager API ────────────────────────────────────────────────────────

// ── Vendor staff roles (backend lib/vendorAccess.ts) ───────────────────────────

export type VendorPermission =
  | 'orders.view' | 'orders.respond' | 'stock.update' | 'products.edit' | 'prices.edit'
  | 'branches.pause' | 'branches.hours' | 'services.view' | 'services.handle' | 'services.edit'
  | 'earnings.view' | 'reviews.view' | 'support.tickets';

export interface PermissionInfo {
  key: VendorPermission;
  group: string;
  label: string;
  description: string;
  implies: VendorPermission[];
}

export interface StaffRole {
  id: string;
  name: string;
  description: string | null;
  permissions: VendorPermission[];
  presetKey: string | null;
  staffCount: number;
}

export interface TeamMember {
  id: string;
  email: string;
  userId: string | null;
  name: string | null;
  lastActiveAt: string | null;
  status: 'INVITED' | 'EXPIRED' | 'ACTIVE' | 'REVOKED';
  role: { id: string; name: string };
  allBranches: boolean;
  branches: { id: string; name: string }[];
  scope: string;
}

export interface TeamActivityEntry {
  id: string;
  userId: string;
  actorName: string;
  asOwner: boolean;
  action: string;
  summary: string;
  client: 'app' | 'web' | null;
  createdAt: string;
}

export interface VendorAccess {
  business: { id: string; businessName: string; status: VendorStatus; billingModel: 'COMMISSION' | 'SUBSCRIPTION' };
  isOwner: boolean;
  staffId: string | null;
  role: { id: string; name: string } | null;
  permissions: VendorPermission[];
  allBranches: boolean;
  branches: {
    id: string;
    name: string;
    address: string;
    isActive: boolean;
    suspendedAt: string | null;
    acceptingOrders: boolean;
    openingHours: OpeningHours | null;
  }[];
  memberships: { staffId: string; businessName: string; roleName: string }[];
}

export type StaffScopeInput = { allBranches?: boolean; branchIds?: string[] };

export const accessApi = {
  get(): Promise<VendorAccess> {
    return request('/api/vendor/access', { auth: true });
  },
  async switchBusiness(staffId: string): Promise<void> {
    await request('/api/vendor/access/switch', { method: 'POST', auth: true, body: JSON.stringify({ staffId }) });
  },
};

/** The owner's team: roles, staff and activity (owner only on the server). */
export const teamApi = {
  permissions(): Promise<{ permissions: PermissionInfo[] }> {
    return request('/api/vendor/team/permissions', { auth: true });
  },
  async roles(): Promise<StaffRole[]> {
    return (await request<{ roles: StaffRole[] }>('/api/vendor/team/roles', { auth: true })).roles;
  },
  async saveRole(id: string | null, input: { name: string; description?: string | null; permissions: VendorPermission[] }): Promise<StaffRole> {
    const res = await request<{ role: StaffRole }>(id ? `/api/vendor/team/roles/${id}` : '/api/vendor/team/roles', {
      method: id ? 'PATCH' : 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
    return res.role;
  },
  async copyRole(id: string): Promise<StaffRole> {
    return (await request<{ role: StaffRole }>(`/api/vendor/team/roles/${id}/copy`, { method: 'POST', auth: true, body: '{}' })).role;
  },
  async removeRole(id: string): Promise<void> {
    await request(`/api/vendor/team/roles/${id}`, { method: 'DELETE', auth: true });
  },
  async staff(): Promise<TeamMember[]> {
    return (await request<{ staff: TeamMember[] }>('/api/vendor/team/staff', { auth: true })).staff;
  },
  invite(input: { email: string; roleId: string } & StaffScopeInput): Promise<{ staff: TeamMember; emailSent: boolean }> {
    return request('/api/vendor/team/staff', { method: 'POST', auth: true, body: JSON.stringify(input) });
  },
  resend(id: string): Promise<{ staff: TeamMember; emailSent: boolean }> {
    return request(`/api/vendor/team/staff/${id}/resend`, { method: 'POST', auth: true });
  },
  async update(id: string, input: { roleId?: string } & StaffScopeInput): Promise<TeamMember> {
    return (await request<{ staff: TeamMember }>(`/api/vendor/team/staff/${id}`, { method: 'PATCH', auth: true, body: JSON.stringify(input) })).staff;
  },
  async remove(id: string): Promise<void> {
    await request(`/api/vendor/team/staff/${id}`, { method: 'DELETE', auth: true });
  },
  activity(before?: string): Promise<{ entries: TeamActivityEntry[]; nextBefore: string | null }> {
    return request(`/api/vendor/team/activity${before ? `?before=${encodeURIComponent(before)}` : ''}`, { auth: true });
  },
};

// ── Business support inbox (backend routes/vendorSupport.ts) ───────────────────

export type SupportCategory = 'ORDER' | 'PAYMENT' | 'DELIVERY' | 'ACCOUNT' | 'VENDOR' | 'ACCESSORY' | 'SERVICE' | 'SAFETY' | 'DEVICE' | 'MEASUREMENT' | 'OTHER';
export type SupportStatus = 'OPEN' | 'PENDING' | 'RESOLVED' | 'CLOSED';

export interface SupportTicket {
  id: string;
  number: number;
  subject: string;
  category: SupportCategory;
  status: SupportStatus;
  orderId: string | null;
  requesterName: string;
  openedByRole: string | null;
  createdAt: string;
  lastMessageAt: string;
}

export interface SupportThread extends SupportTicket {
  messages: { id: string; author: 'REQUESTER' | 'ADMIN' | 'SYSTEM'; authorName: string; body: string; createdAt: string; fromBusiness: boolean }[];
}

export const supportApi = {
  async list(status?: 'open' | 'closed'): Promise<SupportTicket[]> {
    return (await request<{ tickets: SupportTicket[] }>(`/api/vendor/support${status ? `?status=${status}` : ''}`, { auth: true })).tickets;
  },
  async open(input: { subject: string; category: SupportCategory; message: string; orderId?: string }): Promise<SupportThread> {
    return (await request<{ ticket: SupportThread }>('/api/vendor/support', { method: 'POST', auth: true, body: JSON.stringify(input) })).ticket;
  },
  async get(id: string): Promise<SupportThread> {
    return (await request<{ ticket: SupportThread }>(`/api/vendor/support/${id}`, { auth: true })).ticket;
  },
  async reply(id: string, body: string): Promise<SupportThread> {
    return (await request<{ ticket: SupportThread }>(`/api/vendor/support/${id}/messages`, { method: 'POST', auth: true, body: JSON.stringify({ body }) })).ticket;
  },
};

export const staffApi = {
  async me(): Promise<StaffBranch[]> {
    const res = await request<{ branches: StaffBranch[] }>('/api/staff/me', { auth: true });
    return res.branches;
  },

  async getOrders(branchId?: string): Promise<ManagerOrder[]> {
    const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    const res = await request<{ orders: ManagerOrder[] }>(`/api/staff/orders${qs}`, { auth: true });
    return res.orders;
  },

  async acceptOrder(id: string): Promise<void> {
    await request(`/api/staff/orders/${id}/accept`, { method: 'POST', auth: true });
  },

  async rejectOrder(id: string, reason?: string): Promise<void> {
    await request(`/api/staff/orders/${id}/reject`, { method: 'POST', auth: true, body: JSON.stringify({ reason }) });
  },

  async getListings(branchId?: string): Promise<GasListing[]> {
    const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    const res = await request<{ listings: GasListing[] }>(`/api/staff/listings${qs}`, { auth: true });
    return res.listings;
  },

  /** Pause or resume orders for a branch the manager runs. */
  async setAccepting(branchId: string, acceptingOrders: boolean): Promise<void> {
    await request(`/api/staff/branches/${branchId}/accepting`, {
      method: 'PATCH', auth: true, body: JSON.stringify({ acceptingOrders }),
    });
  },

  async setStock(id: string, inStock: boolean): Promise<GasListing> {
    const res = await request<{ listing: GasListing }>(`/api/staff/listings/${id}`, {
      method: 'PATCH', auth: true, body: JSON.stringify({ inStock }),
    });
    return res.listing;
  },
};

// ── Logistics company API ─────────────────────────────────────────────────────

export const companyApi = {
  async createProfile(data: {
    companyName: string;
    address: string;
    phone: string;
    state?: string;
    city?: string;
  }): Promise<CompanyProfile> {
    const res = await request<{ company: CompanyProfile }>('/api/company/profile', {
      method: 'POST', auth: true, body: JSON.stringify(data),
    });
    return res.company;
  },

  async getProfile(): Promise<CompanyProfile> {
    const res = await request<{ company: CompanyProfile }>('/api/company/me', { auth: true });
    return res.company;
  },

  async getFleet(): Promise<{ riders: FleetRider[]; invites: FleetInvite[] }> {
    return request('/api/company/riders', { auth: true });
  },

  /** `emailSent` is false when the invite was saved but the email could not be delivered. */
  async inviteRider(email: string): Promise<{ emailSent: boolean }> {
    const res = await request<{ emailSent?: boolean }>('/api/company/riders/invite', { method: 'POST', auth: true, body: JSON.stringify({ email }) });
    return { emailSent: res?.emailSent === true };
  },

  async withdrawInvite(id: string): Promise<void> {
    await request(`/api/company/invites/${id}`, { method: 'DELETE', auth: true });
  },

  async removeRider(id: string): Promise<void> {
    await request(`/api/company/riders/${id}`, { method: 'DELETE', auth: true });
  },

  async getDeliveries(): Promise<FleetDelivery[]> {
    const res = await request<{ orders: FleetDelivery[] }>('/api/company/deliveries', { auth: true });
    return res.orders;
  },
};

/** GET /api/auth/me/deletion-check */
export interface DeletionCheck {
  canDelete: boolean;
  blocker: { message: string; code: string | null } | null;
  business: { name: string; branches: number; listings: number; services: number; staff: number } | null;
  rider: boolean;
  company: { name: string; riders: number } | null;
  /** Businesses this person works in as staff. */
  staffPlaces: number;
}

/** GET /api/vendor/branches/:id/close-check */
export interface BranchCloseCheck {
  branch: { id: string; name: string };
  canClose: boolean;
  reason: { message: string; code: string } | null;
  openOrders: number;
  listings: number;
  inStockListings: number;
  servicesOnlyHere: number;
  servicesAlsoElsewhere: number;
  staffOnlyHere: number;
  staffAlsoElsewhere: number;
}

// ── Safety reports (data framework §16) ────────────────────────────────────────
export type SafetyCategory = 'LEAK_SUSPECTED' | 'FIRE' | 'EXPLOSION' | 'CYLINDER_DAMAGE' | 'REGULATOR_FAULT' | 'HOSE_FAULT' | 'APPLIANCE_FAULT' | 'INJURY' | 'NEAR_MISS' | 'OTHER';
export type SafetySeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type SafetyStatus = 'REPORTED' | 'UNDER_INVESTIGATION' | 'INSPECTED' | 'CONFIRMED' | 'UNCONFIRMED' | 'RESOLVED';
export interface SafetyReport {
  id: string;
  number: number;
  category: SafetyCategory;
  reportedSeverity: SafetySeverity;
  description: string;
  status: SafetyStatus;
  location: string | null;
  state: string | null;
  city: string | null;
  correctiveAction: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export const safetyApi = {
  async report(input: { category: SafetyCategory; severity: SafetySeverity; description: string; equipment?: string; location?: string; state?: string; city?: string }): Promise<SafetyReport> {
    return (await request<{ incident: SafetyReport }>('/api/safety/incidents', { method: 'POST', auth: true, body: JSON.stringify(input) })).incident;
  },
  async mine(): Promise<SafetyReport[]> {
    return (await request<{ incidents: SafetyReport[] }>('/api/safety/incidents', { auth: true })).incidents;
  },
};

// ── Help centre (public; backend routes/help.ts) ─────────────────────────────

export type HelpAudience = 'ALL' | 'CONSUMER' | 'VENDOR' | 'STAFF' | 'RIDER' | 'COMPANY';
export interface HelpCard {
  slug: string;
  title: string;
  summary: string;
  category: string;
  audience: HelpAudience;
  screen: string | null;
}
export interface HelpArticleFull extends HelpCard {
  body: string;
  updatedAt: string;
}
export interface HelpAnswer {
  /** True when the assistant answered from the articles; false = not covered, or the assistant is off. */
  answered: boolean;
  /** Empty when the assistant is off: show `articles` instead. */
  answer: string;
  ai: boolean;
  sources: string[];
  articles: HelpCard[];
}

export const helpApi = {
  async list(audience?: HelpAudience, screen?: string): Promise<{ articles: HelpCard[]; categories: string[] }> {
    const params = new URLSearchParams();
    if (audience && audience !== 'ALL') params.set('audience', audience);
    if (screen) params.set('screen', screen);
    const qs = params.toString();
    return request(`/api/help${qs ? `?${qs}` : ''}`);
  },
  async search(q: string, audience?: HelpAudience): Promise<HelpCard[]> {
    const params = new URLSearchParams({ q });
    if (audience && audience !== 'ALL') params.set('audience', audience);
    return (await request<{ articles: HelpCard[] }>(`/api/help?${params}`)).articles;
  },
  async article(slug: string): Promise<{ article: HelpArticleFull; related: HelpCard[] }> {
    return request(`/api/help/${encodeURIComponent(slug)}`);
  },
  async feedback(slug: string, helpful: boolean): Promise<void> {
    await request(`/api/help/${encodeURIComponent(slug)}/feedback`, { method: 'POST', body: JSON.stringify({ helpful }) });
  },
  async ask(question: string, audience?: HelpAudience): Promise<HelpAnswer> {
    return request('/api/help/ask', { method: 'POST', body: JSON.stringify({ question, audience }) });
  },
};
