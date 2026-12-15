import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { byEmail, issueOtp, issueTokenPair, devOtp } from '../lib/auth';
import { hashOtp, OTP_MAX_ATTEMPTS } from '../lib/otp';
import { REFRESH_REUSE_GRACE_MS, verifyRefreshToken } from '../lib/jwt';
import { requireAuth } from '../middleware/requireAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { LEGAL_VERSION } from '../lib/legal';
import { documentUploadLimiter, exportLimiter, phoneCodeLimiter, loginLimiter, otpSendLimiter, otpVerifyLimiter, registerLimiter, sha256, signInErrorLimiter } from '../lib/security';
import { clientReportSchema, recordSignInError } from '../lib/signInErrors';
import { clientOf, writeUserActivity } from '../lib/userActivity';
import {
  ALLOWED_IMAGE_TYPES,
  deleteImage,
  MAX_IMAGE_BYTES,
  newImageKey,
  presignImageUpload,
  publicImageUrl,
  publicStorageConfigured
} from '../lib/storage';
import { checkOwnImageKey } from '../lib/images';
import { validatePassword } from '../lib/password';
import { DeletionBlocked, deletionPreview, eraseAccount } from '../lib/accountDeletion';
import { HOUSEHOLD_SELECT, customerFieldsSchema, householdSchema, signupAttribution, signupFieldsSchema } from '../lib/customerProfile';
import { claimFleetInvite, effectiveRiderStatus, RIDER_STATUS_SELECT } from '../lib/fleet';
import { ALL_ROLES, canActAs, getRoleStatuses, roleFields } from '../lib/roles';
import { hasProof, proofHint, reauthFields } from '../lib/reauth';
import { signInWithIdentity, SocialSignInError } from '../lib/socialSignIn';
import { marketingChange, signupConsent } from '../lib/consent';
import { exportUserData } from '../lib/dataExport';
import { recordReferral, referralCodeFor, REFERRALS_PER_CREDIT } from '../lib/referrals';
import { PhoneError, sendPhoneCode, verifyPhoneCode } from '../lib/phoneVerification';
import {
  appleRefreshTokenFromCode,
  providerEnabled,
  SocialAuthError,
  verifyIdentityToken,
  type SocialProvider
} from '../lib/socialAuth';

const router = Router();

const registerSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100),
  email: z.string().trim().toLowerCase().email('Invalid email address'),
  password: z.string().superRefine(validatePassword),
  // BRANCH_MANAGER is deliberately absent: managers only join through a vendor's invite email.
  role: z.enum(['CONSUMER', 'VENDOR', 'RIDER', 'LOGISTICS_COMPANY']).optional().default('CONSUMER'),
  acceptedTerms: z.literal(true, { error: 'You must accept the Terms and Privacy Policy' }),
  legalVersion: z.string().refine((v) => v === LEGAL_VERSION, {
    message: 'The Terms have been updated. Please reload and review them again.'
  }),
  /** "I am 18 or older" (NDPA). Optional only so older builds can still sign up. */
  confirmedAdult: z.boolean().optional(),
  /** The unticked "send me offers and news" box. */
  marketingOptIn: z.boolean().optional(),
  /** A friend's referral code (lib/referrals.ts). Unknown codes are ignored. */
  referralCode: z.string().trim().max(20).optional()
}).merge(signupFieldsSchema);

router.post(
  '/register',
  registerLimiter,
  asyncHandler(async (req, res) => {
    const result = registerSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { name, email, password, role, customerCategory, state } = result.data;
    const consent = signupConsent(result.data, 'register');
    // Optional, as the person told us (data framework §4); where they came from is set once.
    const about = { ...(customerCategory ? { customerCategory } : {}), ...(state ? { state } : {}) };
    const origin = signupAttribution(req, result.data);

    const existing = await prisma.user.findFirst(byEmail(email));
    if (existing && existing.emailVerified) {
      // One account can hold several roles: adding one is done signed in, not by signing up again.
      const label = role === 'VENDOR' ? 'a vendor' : role === 'RIDER' ? 'a rider' : role === 'LOGISTICS_COMPANY' ? 'a logistics company' : null;
      return res.status(409).json({
        error: label
          ? `You already have a 4FG account with this email. Sign in with it, then add ${label} to it. You do not need a new account.`
          : 'You already have a 4FG account with this email. Sign in instead.',
        code: 'EMAIL_IN_USE'
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = existing
      ? await prisma.user.update({ where: { id: existing.id }, data: { name, password: hashedPassword, passwordSet: true, role, ...consent, ...about } })
      : await prisma.user.create({ data: { name, email, password: hashedPassword, passwordSet: true, role, ...consent, ...about, ...origin } });

    await prisma.legalAcceptance.createMany({
      data: (['TERMS', 'PRIVACY'] as const).map((document) => ({
        userId: user.id,
        document,
        version: LEGAL_VERSION,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent')?.slice(0, 255) ?? null
      })),
      skipDuplicates: true
    });

    if (result.data.referralCode) await recordReferral(user.id, result.data.referralCode).catch(() => false);

    const { otp, sent } = await issueOtp(user.id, user.email, 'SIGNUP_VERIFICATION');

    return res.status(201).json({
      message: sent
        ? 'Account created. Enter the code we emailed you to verify your address.'
        : 'Account created, but we could not send the code just now. Tap Resend in a minute.',
      email: user.email,
      emailSent: sent,
      ...devOtp(otp)
    });
  })
);

const verifyOtpSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  otp: z.string().length(6, 'Enter the 6-digit code')
});

router.post(
  '/verify-otp',
  otpVerifyLimiter,
  asyncHandler(async (req, res) => {
    const result = verifyOtpSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { email, otp } = result.data;
    const user = await prisma.user.findFirst({
      ...byEmail(email),
      include: {
        vendorProfile: { select: { status: true, rcNumber: true } },
        riderProfile: { select: RIDER_STATUS_SELECT },
        logisticsCompany: { select: { status: true } }
      }
    });

    if (!user || user.otpPurpose !== 'SIGNUP_VERIFICATION' || !user.otpExpiresAt) {
      return res.status(400).json({ error: 'No pending verification for this email', code: 'OTP_NOT_FOUND' });
    }
    if (user.otpExpiresAt < new Date()) {
      return res.status(400).json({ error: 'This code has expired. Request a new one.', code: 'OTP_EXPIRED' });
    }
    if (user.otpAttempts >= OTP_MAX_ATTEMPTS) {
      return res.status(429).json({ error: 'Too many attempts. Request a new code.', code: 'OTP_LOCKED' });
    }
    if (user.otpCodeHash !== hashOtp(otp)) {
      await prisma.user.update({ where: { id: user.id }, data: { otpAttempts: { increment: 1 } } });
      return res.status(400).json({ error: 'Incorrect code', code: 'OTP_INVALID' });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true, otpCodeHash: null, otpPurpose: null, otpExpiresAt: null, otpAttempts: 0 }
    });

    const tokens = await issueTokenPair(user.id, user.email);

    return res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        vendorStatus: user.vendorProfile?.status ?? undefined,
        vendorRcNumberMissing: user.vendorProfile ? !user.vendorProfile.rcNumber : undefined,
        riderStatus: user.riderProfile ? effectiveRiderStatus(user.riderProfile) : undefined,
        companyStatus: user.logisticsCompany?.status ?? undefined,
        createdAt: user.createdAt
      },
      ...tokens
    });
  })
);

const resendOtpSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  purpose: z.enum(['SIGNUP_VERIFICATION', 'PASSWORD_RESET'])
});

router.post(
  '/resend-otp',
  otpSendLimiter,
  asyncHandler(async (req, res) => {
    const result = resendOtpSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { email, purpose } = result.data;
    const user = await prisma.user.findFirst(byEmail(email));

    const generic = { message: 'If an account matches, a new code has been sent.' };

    if (!user) {
      return res.json(generic);
    }
    if (purpose === 'SIGNUP_VERIFICATION' && user.emailVerified) {
      return res.json(generic);
    }

    const { otp, sent } = await issueOtp(user.id, user.email, purpose);
    // Only reached for a real account, so saying the email failed reveals nothing new.
    if (!sent) return res.status(503).json({ error: 'We could not send the code just now. Please try again in a minute.', code: 'EMAIL_NOT_SENT' });
    return res.json({ ...generic, ...devOtp(otp) });
  })
);

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required')
});

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const result = refreshSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { refreshToken } = result.data;

    let payload: { sub: string };
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    const stored = await prisma.refreshToken.findUnique({ where: { token: sha256(refreshToken) } });
    if (!stored || stored.expiresAt < new Date()) {
      return res.status(401).json({ error: 'Refresh token revoked or expired' });
    }

    const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, email: true, isSuspended: true } });
    if (!user || user.isSuspended) {
      return res.status(401).json({ error: 'User not found' });
    }

    // Rotate: issue a new pair and retire the old token. It keeps working for a
    // short grace period instead of dying at once, so two requests refreshing at
    // the same moment (or an app killed before it saved the new pair) don't sign
    // the user out. Sign-out, password change and suspension still delete it outright.
    const graceEnd = new Date(Date.now() + REFRESH_REUSE_GRACE_MS);
    if (stored.expiresAt > graceEnd) {
      await prisma.refreshToken.updateMany({ where: { id: stored.id, expiresAt: { gt: graceEnd } }, data: { expiresAt: graceEnd } });
    }
    const tokens = await issueTokenPair(user.id, user.email);
    // Retired tokens are kept for the grace period only; clear this user's expired ones.
    await prisma.refreshToken.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } }).catch(() => {});

    return res.json(tokens);
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const { refreshToken } = (req.body ?? {}) as { refreshToken?: string };

    if (refreshToken) {
      await prisma.refreshToken.deleteMany({ where: { token: sha256(refreshToken) } });
    }

    return res.json({ message: 'Logged out successfully' });
  })
);

const forgotPasswordSchema = z.object({
  email: z.string().email('Invalid email address')
});

router.post(
  '/forgot-password',
  otpSendLimiter,
  asyncHandler(async (req, res) => {
    const result = forgotPasswordSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { email } = result.data;
    const user = await prisma.user.findFirst(byEmail(email));

    const generic = { message: 'If an account exists for that email, a code has been sent.' };

    if (!user) {
      return res.json(generic);
    }

    const { otp, sent } = await issueOtp(user.id, user.email, 'PASSWORD_RESET');
    if (!sent) console.error('[auth] password reset code could not be emailed', { userId: user.id });
    return res.json({ ...generic, ...devOtp(otp) });
  })
);

const resetPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  otp: z.string().length(6, 'Enter the 6-digit code'),
  password: z.string().superRefine(validatePassword)
});

router.post(
  '/reset-password',
  otpVerifyLimiter,
  asyncHandler(async (req, res) => {
    const result = resetPasswordSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const { email, otp, password } = result.data;
    const user = await prisma.user.findFirst(byEmail(email));

    if (!user || user.otpPurpose !== 'PASSWORD_RESET' || !user.otpExpiresAt) {
      return res.status(400).json({ error: 'No pending reset for this email', code: 'OTP_NOT_FOUND' });
    }
    if (user.otpExpiresAt < new Date()) {
      return res.status(400).json({ error: 'This code has expired. Request a new one.', code: 'OTP_EXPIRED' });
    }
    if (user.otpAttempts >= OTP_MAX_ATTEMPTS) {
      return res.status(429).json({ error: 'Too many attempts. Request a new code.', code: 'OTP_LOCKED' });
    }
    if (user.otpCodeHash !== hashOtp(otp)) {
      await prisma.user.update({ where: { id: user.id }, data: { otpAttempts: { increment: 1 } } });
      return res.status(400).json({ error: 'Incorrect code', code: 'OTP_INVALID' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        // A Google/Apple-only account gets its first password this way.
        passwordSet: true,
        otpCodeHash: null,
        otpPurpose: null,
        otpExpiresAt: null,
        otpAttempts: 0
      }
    });

    // Reset revokes all existing sessions.
    await prisma.refreshToken.deleteMany({ where: { userId: user.id } });

    return res.json({ message: 'Password updated. Please sign in with your new password.' });
  })
);

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1)
});

router.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const result = loginSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: 'Invalid email or password' });
    }

    const { email, password } = result.data;

    const user = await prisma.user.findFirst({
      ...byEmail(email),
      include: {
        vendorProfile: { select: { status: true, rcNumber: true } },
        riderProfile: { select: RIDER_STATUS_SELECT },
        logisticsCompany: { select: { status: true } }
      }
    });
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (!user.emailVerified) {
      // The client opens the code screen next, so make sure a live code is on its way (the old one
      // has usually expired). At most one new code a minute; the password was right, so this is the owner.
      const fresh = user.otpPurpose === 'SIGNUP_VERIFICATION' && user.otpExpiresAt && user.otpExpiresAt.getTime() - Date.now() > 9 * 60_000;
      let sent = true;
      if (!fresh) sent = (await issueOtp(user.id, user.email, 'SIGNUP_VERIFICATION')).sent;
      return res.status(403).json({
        error: sent ? 'Please verify your email. We have sent you a new code.' : 'Please verify your email. Tap Resend to get a code.',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email
      });
    }

    if (user.isSuspended) {
      return res.status(403).json({
        error: user.suspendedReason
          ? `This account has been suspended: ${user.suspendedReason}. Contact support for help.`
          : 'This account has been suspended. Contact support for help.',
        code: 'ACCOUNT_SUSPENDED'
      });
    }

    const tokens = await issueTokenPair(user.id, user.email);

    return res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        ...(await roleFields(user)),
        vendorStatus: user.vendorProfile?.status ?? undefined,
        vendorRcNumberMissing: user.vendorProfile ? !user.vendorProfile.rcNumber : undefined,
        riderStatus: user.riderProfile ? effectiveRiderStatus(user.riderProfile) : undefined,
        companyStatus: user.logisticsCompany?.status ?? undefined,
        createdAt: user.createdAt
      },
      ...tokens
    });
  })
);

// ── Sign in with Google / Apple (lib/socialAuth.ts, lib/socialSignIn.ts) ──────

/** Which buttons the apps should show: a provider the server cannot verify is hidden. */
router.get('/social/config', (_req, res) => {
  res.json({ google: providerEnabled('google'), apple: providerEnabled('apple') });
});

/**
 * The app or website could not get a token from Google/Apple: it reports the real
 * error here so admins see it (lib/signInErrors.ts). Public, small and rate-limited.
 */
router.post(
  '/social/error',
  signInErrorLimiter,
  asyncHandler(async (req, res) => {
    const parsed = clientReportSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid report' });
    await recordSignInError({ ...parsed.data, stage: 'device', ipAddress: req.ip ?? null });
    return res.status(204).end();
  })
);

/** Which platform sent a sign-in token: from the client's report if any, else its user agent. */
function platformOf(req: import('express').Request): string {
  const sent = typeof req.body?.platform === 'string' ? req.body.platform : '';
  if (['android', 'ios', 'web'].includes(sent)) return sent;
  const ua = req.get('user-agent') ?? '';
  if (/okhttp|android/i.test(ua) && !/mozilla/i.test(ua)) return 'android';
  if (/cfnetwork|darwin/i.test(ua)) return 'ios';
  return clientOf(req) === 'web' ? 'web' : 'unknown';
}

/** A token we received and refused, with the reason the person never sees. */
function serverRefusal(
  req: import('express').Request,
  provider: SocialProvider,
  e: { code: string; message: string; detail?: string | null; email?: string | null; userId?: string | null }
) {
  void recordSignInError({
    provider,
    platform: platformOf(req),
    stage: 'server',
    code: e.code,
    message: e.message,
    detail: e.detail ?? null,
    appVersion: typeof req.body?.appVersion === 'string' ? req.body.appVersion : null,
    email: e.email ?? null,
    userId: e.userId ?? null,
    ipAddress: req.ip ?? null
  });
}

const socialTerms = {
  acceptedTerms: z.boolean().optional(),
  legalVersion: z.string().max(40).optional(),
  // Only used when the sign-in creates a new account.
  confirmedAdult: z.boolean().optional(),
  marketingOptIn: z.boolean().optional(),
  referralCode: z.string().trim().max(20).optional(),
  // Where a new account came from (lib/customerProfile.ts).
  signupSource: z.string().trim().max(80).optional(),
  signupCampaign: z.string().trim().max(80).optional()
};
const googleSchema = z.object({ idToken: z.string().min(1).max(8192), ...socialTerms });
const appleSchema = z.object({
  identityToken: z.string().min(1).max(8192),
  authorizationCode: z.string().min(1).max(1024).optional(),
  fullName: z.string().max(100).optional(),
  ...socialTerms
});

async function socialSignIn(provider: SocialProvider, token: string, body: z.infer<typeof appleSchema> | z.infer<typeof googleSchema>, req: import('express').Request, res: import('express').Response) {
  if (!providerEnabled(provider)) {
    serverRefusal(req, provider, { code: 'PROVIDER_DISABLED', message: `No ${provider.toUpperCase()}_CLIENT_IDS set on the server` });
    return res.status(503).json({ error: `${provider === 'google' ? 'Google' : 'Apple'} sign-in is not available right now.`, code: 'PROVIDER_DISABLED' });
  }
  let identity;
  try {
    identity = await verifyIdentityToken(provider, token);
  } catch (err) {
    if (err instanceof SocialAuthError) {
      serverRefusal(req, provider, { code: 'INVALID_TOKEN', message: err.message, detail: err.detail });
      return res.status(401).json({ error: 'Sign-in could not be verified. Please try again.', code: 'INVALID_TOKEN' });
    }
    throw err;
  }

  let result;
  try {
    result = await signInWithIdentity(identity, {
      acceptedTerms: body.acceptedTerms,
      legalVersion: body.legalVersion,
      fullName: 'fullName' in body ? body.fullName : undefined,
      consent: { confirmedAdult: body.confirmedAdult, marketingOptIn: body.marketingOptIn },
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
      origin: signupAttribution(req, body)
    });
  } catch (err) {
    if (err instanceof SocialSignInError) {
      // Asking a new person to accept the Terms is the normal flow, not a failure.
      if (err.code !== 'TERMS_REQUIRED' && err.code !== 'TERMS_OUTDATED') {
        serverRefusal(req, provider, { code: err.code, message: err.message, email: identity.email });
      }
      return res.status(err.status).json({ error: err.message, code: err.code, ...(err.code === 'TERMS_REQUIRED' || err.code === 'TERMS_OUTDATED' ? { legalVersion: LEGAL_VERSION } : {}) });
    }
    throw err;
  }

  // Keep an Apple refresh token so the grant can be revoked on deletion. Never blocks sign-in.
  if (provider === 'apple' && 'authorizationCode' in body && body.authorizationCode) {
    try {
      const stored = await appleRefreshTokenFromCode(body.authorizationCode, identity.audience);
      if (stored) await prisma.user.update({ where: { id: result.user.id }, data: { appleRefreshToken: stored } });
    } catch (err) {
      console.warn('[auth] could not store the Apple refresh token', (err as Error).message);
    }
  }

  if (result.isNewAccount && body.referralCode) await recordReferral(result.user.id, body.referralCode).catch(() => false);

  const user = await prisma.user.findUnique({ where: { id: result.user.id }, select: SELECT });
  if (!user) return res.status(404).json({ error: 'User not found' });
  const tokens = await issueTokenPair(user.id, user.email);
  return res.json({ user: await serialize(user), isNewAccount: result.isNewAccount, ...tokens });
}

router.post(
  '/google',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const parsed = googleSchema.safeParse(req.body);
    if (!parsed.success) {
      serverRefusal(req, 'google', { code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message ?? 'Invalid request' });
      return res.status(400).json({ error: 'Google sign-in failed. Please try again.' });
    }
    return socialSignIn('google', parsed.data.idToken, parsed.data, req, res);
  })
);

router.post(
  '/apple',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const parsed = appleSchema.safeParse(req.body);
    if (!parsed.success) {
      serverRefusal(req, 'apple', { code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message ?? 'Invalid request' });
      return res.status(400).json({ error: 'Apple sign-in failed. Please try again.' });
    }
    return socialSignIn('apple', parsed.data.identityToken, parsed.data, req, res);
  })
);

const SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  avatarUrl: true,
  role: true,
  lastActiveRole: true,
  pushEnabled: true,
  emailNotifEnabled: true,
  smsAlertsEnabled: true,
  unitPreference: true,
  marketingOptIn: true,
  marketingConsentAt: true,
  analyticsOptIn: true,
  ageConfirmedAt: true,
  freeDeliveryCredits: true,
  phoneVerifiedAt: true,
  customerCategory: true,
  state: true,
  lga: true,
  city: true,
  area: true,
  passwordSet: true,
  googleId: true,
  appleId: true,
  createdAt: true,
  updatedAt: true,
  vendorProfile: { select: { status: true, rcNumber: true, businessTypes: true, billingModel: true, subscription: { select: { status: true, accessUntil: true } } } },
  riderProfile: { select: RIDER_STATUS_SELECT },
  logisticsCompany: { select: { status: true } }
} as const;

async function serialize<
  T extends {
    id: string;
    role: Role;
    lastActiveRole: Role | null;
    vendorProfile: {
      status: string;
      rcNumber: string | null;
      businessTypes?: string[];
      billingModel?: string;
      subscription?: { status: string; accessUntil: Date } | null;
    } | null;
    riderProfile: Parameters<typeof effectiveRiderStatus>[0] | null;
    logisticsCompany: { status: string } | null;
  }
>(user: T) {
  const { vendorProfile, riderProfile, logisticsCompany, lastActiveRole: _last, ...rest } = user;
  // Provider ids never leave the server; clients only learn which sign-in methods exist.
  const { googleId, appleId, passwordSet, ...userData } = rest as typeof rest & {
    googleId?: string | null;
    appleId?: string | null;
    passwordSet?: boolean;
  };
  const stored = (userData as { avatarUrl?: string | null }).avatarUrl;
  return {
    ...userData,
    ...(passwordSet !== undefined
      ? { signInMethods: { password: passwordSet, google: !!googleId, apple: !!appleId } }
      : {}),
    // The database holds the image key; clients get a URL they can load.
    ...(stored !== undefined ? { avatarUrl: publicImageUrl(stored) } : {}),
    ...(await roleFields(user)),
    vendorStatus: vendorProfile?.status ?? undefined,
    vendorRcNumberMissing: vendorProfile ? !vendorProfile.rcNumber : undefined,
    // What the business sells and how it pays (lib/billing.ts). billingOk false = a subscription
    // business whose listings are hidden until it starts a trial or pays (shown as a banner).
    vendorBusinessTypes: vendorProfile?.businessTypes,
    vendorBillingModel: vendorProfile?.billingModel,
    vendorBillingOk: vendorProfile?.billingModel
      ? vendorProfile.billingModel === 'COMMISSION' || (!!vendorProfile.subscription && vendorProfile.subscription.accessUntil > new Date())
      : undefined,
    vendorSubscriptionStatus: vendorProfile?.subscription?.status,
    riderStatus: riderProfile ? effectiveRiderStatus(riderProfile) : undefined,
    companyStatus: logisticsCompany?.status ?? undefined
  };
}

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    let user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: SELECT });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // A rider invited to a fleet after signing up joins here, so the approval
    // the invite grants shows on their very next status check.
    if (user.riderProfile) {
      const v = await prisma.user.findUnique({ where: { id: user.id }, select: { emailVerified: true } });
      const joined = await claimFleetInvite({ id: user.id, email: user.email, emailVerified: !!v?.emailVerified });
      if (joined) user = (await prisma.user.findUnique({ where: { id: req.user!.sub }, select: SELECT })) ?? user;
    }

    return res.json({ user: await serialize(user) });
  })
);

/** Every experience this account holds or could register for, and the one it is in now. */
router.get(
  '/roles',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.sub },
      select: { id: true, role: true, lastActiveRole: true }
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    const { role, primaryRole, roles } = await roleFields(user);
    return res.json({ activeRole: role, primaryRole, roles });
  })
);

const switchRoleSchema = z.object({ role: z.enum(ALL_ROLES as [Role, ...Role[]]) });

/**
 * Switch the experience the apps open. Nothing here grants access: every route
 * is still gated by the profile it needs. It is remembered so the next sign-in
 * opens the same experience.
 */
router.post(
  '/switch-role',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = switchRoleSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: 'Invalid role' });

    const id = req.user!.sub;
    if (!(await canActAs(id, result.data.role))) {
      return res.status(403).json({ error: 'You are not registered or approved for that role.', code: 'ROLE_UNAVAILABLE' });
    }

    await prisma.user.update({ where: { id }, data: { lastActiveRole: result.data.role } });
    const user = await prisma.user.findUnique({ where: { id }, select: SELECT });
    if (!user) return res.status(404).json({ error: 'User not found' });
    return res.json({ user: await serialize(user) });
  })
);

// Phone verification by SMS code (lib/phoneVerification.ts).
router.post(
  '/me/phone/send',
  requireAuth,
  phoneCodeLimiter,
  asyncHandler(async (req, res) => {
    const parsed = z.object({ phone: z.string().trim().min(7).max(20) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter your mobile number' });
    try {
      return res.json(await sendPhoneCode(req.user!.sub, parsed.data.phone));
    } catch (err) {
      if (err instanceof PhoneError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
  })
);

router.post(
  '/me/phone/verify',
  requireAuth,
  phoneCodeLimiter,
  asyncHandler(async (req, res) => {
    const parsed = z.object({ code: z.string().trim().max(10) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter the code' });
    try {
      await verifyPhoneCode(req.user!.sub, parsed.data.code);
      const user = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: SELECT });
      return res.json({ user: user ? await serialize(user) : null });
    } catch (err) {
      if (err instanceof PhoneError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
  })
);

// Invite friends: this account's code, free deliveries waiting, and how many joined.
router.get(
  '/me/referral',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = req.user!.sub;
    const [code, me, invited, rewarded] = await Promise.all([
      referralCodeFor(id),
      prisma.user.findUnique({ where: { id }, select: { freeDeliveryCredits: true } }),
      prisma.referral.count({ where: { referrerId: id } }),
      prisma.referral.count({ where: { referrerId: id, status: 'REWARDED' } })
    ]);
    const web = (process.env.WEB_APP_URL ?? 'https://4fgmonitor.com').replace(/\/+$/, '');
    return res.json({
      code,
      freeDeliveryCredits: me?.freeDeliveryCredits ?? 0,
      invited,
      rewarded,
      perCredit: REFERRALS_PER_CREDIT,
      untilNextCredit: REFERRALS_PER_CREDIT - (rewarded % REFERRALS_PER_CREDIT),
      shareUrl: `${web}/sign-up?ref=${code}`,
      shareText: `Get your cooking gas delivered with 4FG Monitor. Sign up with my code ${code} and get a free delivery after your first order: ${web}/sign-up?ref=${code}`
    });
  })
);

// "Download my data" (NDPA access request). See lib/dataExport.ts for what is left out.
router.get(
  '/me/data',
  requireAuth,
  exportLimiter,
  asyncHandler(async (req, res) => {
    const data = await exportUserData(req.user!.sub);
    if (!data) return res.status(404).json({ error: 'User not found' });
    res.setHeader('Content-Disposition', `attachment; filename="4fg-my-data-${new Date().toISOString().slice(0, 10)}.json"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(data);
  })
);

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().min(1).nullable().optional(),
  // Profile picture: a key issued by POST /me/avatar/upload-url, or null to remove it.
  avatarKey: z.string().min(1).nullable().optional(),
  // Older clients could send any URL here; only removal (null) is still accepted.
  avatarUrl: z.null().optional(),
  pushEnabled: z.boolean().optional(),
  emailNotifEnabled: z.boolean().optional(),
  smsAlertsEnabled: z.boolean().optional(),
  unitPreference: z.enum(['KG', 'LBS']).optional(),
  /** Promotional email consent (NDPA): a yes records when, a no clears it. */
  marketingOptIn: z.boolean().optional(),
  /** Product-usage analytics consent. */
  analyticsOptIn: z.boolean().optional()
}).merge(customerFieldsSchema);

router.patch(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = updateSchema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }

    const id = req.user!.sub;
    const { avatarKey, avatarUrl: _legacy, marketingOptIn, ...fields } = result.data;
    const avatarChange = avatarKey !== undefined ? avatarKey : _legacy === null ? null : undefined;
    if (avatarChange) {
      // Only a key issued to this user, under their own prefix, that was actually uploaded.
      const problem = await checkOwnImageKey('avatar', id, avatarChange);
      if (problem) return res.status(400).json({ error: problem });
    }

    const before = avatarChange !== undefined || fields.phone !== undefined
      ? await prisma.user.findUnique({ where: { id }, select: { avatarUrl: true, phone: true } })
      : null;
    const phoneChanged = fields.phone !== undefined && (fields.phone ?? null) !== (before?.phone ?? null);
    const user = await prisma.user.update({
      where: { id },
      data: {
        ...fields,
        // A typed-in number is no longer the verified one.
        ...(phoneChanged ? { phoneVerifiedAt: null } : {}),
        ...(marketingOptIn !== undefined ? marketingChange(marketingOptIn, 'settings') : {}),
        ...(avatarChange !== undefined ? { avatarUrl: avatarChange } : {})
      },
      select: SELECT
    });
    // Replacing or removing the picture deletes the old file (best effort).
    if (avatarChange !== undefined && before?.avatarUrl && before.avatarUrl !== avatarChange) await deleteImage(before.avatarUrl);

    return res.json({ user: await serialize(user) });
  })
);

/** The optional household profile (data framework §4.2): what the customer chose to tell us. */
router.get(
  '/me/household',
  requireAuth,
  asyncHandler(async (req, res) => {
    const household = await prisma.householdProfile.findUnique({ where: { userId: req.user!.sub }, select: HOUSEHOLD_SELECT });
    return res.json({ household });
  })
);

router.put(
  '/me/household',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = householdSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
    const userId = req.user!.sub;
    const household = await prisma.householdProfile.upsert({
      where: { userId },
      create: { userId, ...result.data },
      update: result.data,
      select: HOUSEHOLD_SELECT
    });
    return res.json({ household });
  })
);

router.delete(
  '/me/household',
  requireAuth,
  asyncHandler(async (req, res) => {
    await prisma.householdProfile.deleteMany({ where: { userId: req.user!.sub } });
    return res.json({ household: null });
  })
);

const avatarUploadSchema = z.object({ contentType: z.string(), size: z.number().int().positive() });

/**
 * Step 1 of changing the profile picture (any account type): a 5-minute
 * presigned PUT to the public image bucket. The client uploads the bytes, then
 * saves the returned key with PATCH /me { avatarKey }.
 */
router.post(
  '/me/avatar/upload-url',
  requireAuth,
  documentUploadLimiter,
  asyncHandler(async (req, res) => {
    if (!publicStorageConfigured()) {
      return res.status(503).json({ error: 'Photo upload is not available right now. Please try again later.' });
    }
    const result = avatarUploadSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: 'Invalid image details' });
    const { contentType, size } = result.data;
    if (!ALLOWED_IMAGE_TYPES[contentType]) {
      return res.status(400).json({ error: 'Only JPG, PNG or WebP images are accepted.' });
    }
    if (size > MAX_IMAGE_BYTES) {
      return res.status(400).json({ error: 'Image is too large. The limit is 5 MB.' });
    }
    const key = newImageKey('avatar', req.user!.sub, contentType);
    const uploadUrl = await presignImageUpload(key, contentType, size);
    return res.json({ key, uploadUrl, publicUrl: publicImageUrl(key), contentType, expiresInSeconds: 300 });
  })
);

// ── Data rights: export and erasure (Nigeria Data Protection Act 2023) ─────────

/** A copy of everything we hold about the signed-in user. */
router.get(
  '/me/export',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = req.user!.sub;
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true, email: true, name: true, phone: true, devicePhone: true, avatarUrl: true, role: true,
        emailVerified: true, pushEnabled: true, emailNotifEnabled: true, smsAlertsEnabled: true,
        unitPreference: true, createdAt: true,
        addresses: true,
        cylinderProfiles: true,
        legalAcceptances: true,
        orders: {
          select: {
            id: true, supplierName: true, cylinderSize: true, quantity: true, totalAmount: true,
            deliveryAddress: true, status: true, createdAt: true
          }
        },
        tickets: { include: { messages: true } }
      }
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.setHeader('Content-Disposition', 'attachment; filename="4fg-monitor-my-data.json"');
    return res.json({ exportedAt: new Date().toISOString(), data: user });
  })
);

// A password, or for Google/Apple-only accounts a fresh token from the same provider.
const deleteAccountSchema = z.object(reauthFields);

/**
 * Self-service erasure for every account type. What is removed, and what blocks
 * it (open orders, unpaid earnings, deliveries in progress), lives in
 * `lib/accountDeletion.ts`.
 */
/** Read before deleting: what would go, and whether something stops it now. Changes nothing. */
router.get(
  '/me/deletion-check',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
    if (!user) return res.status(404).json({ error: 'User not found' });
    return res.json(await deletionPreview(user));
  })
);

router.delete(
  '/me',
  requireAuth,
  loginLimiter,
  asyncHandler(async (req, res) => {
    const result = deleteAccountSchema.safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });

    const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!hasProof(result.data)) return res.status(400).json({ error: proofHint(user), code: 'REAUTH_REQUIRED' });

    // Recorded the way erasure leaves every other entry of theirs: without the name or email.
    const who = { name: 'Deleted user', email: `deleted-${user.id}@deleted.invalid`, role: user.lastActiveRole ?? user.role };
    try {
      await eraseAccount(user, result.data);
    } catch (err) {
      if (err instanceof DeletionBlocked) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
    await writeUserActivity(
      { userId: user.id, action: 'ACCOUNT_DELETED', resource: 'account', resourceId: user.id, summary: 'Deleted their account', client: clientOf(req), ipAddress: req.ip ?? null },
      who
    );

    return res.json({ message: 'Your account has been deleted.' });
  })
);

export default router;
