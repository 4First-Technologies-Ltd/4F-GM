import crypto from 'crypto';
import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

/** Constant-time string comparison that tolerates different lengths. */
export function safeEqual(a: string, b: string): boolean {
  const ah = crypto.createHash('sha256').update(a).digest();
  const bh = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ah, bh);
}

/** One-way hash for values we only ever need to look up (refresh tokens). */
export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Client IP as a rate-limit key. IPv6 clients are grouped by /56 so one machine cannot rotate through its own addresses. */
const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? '');

const json429 = { error: 'Too many requests. Please wait a few minutes and try again.' };

function limiter(windowMs: number, limit: number, key?: (req: Request) => string) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: json429,
    ...(key ? { keyGenerator: key } : {})
  });
}

const emailOf = (req: Request) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
  return `${ipKey(req)}|${email}`;
};

const MIN = 60 * 1000;

/** Password guessing: customer and admin sign-in. */
export const loginLimiter = limiter(15 * MIN, 10, emailOf);
export const adminLoginLimiter = limiter(15 * MIN, 5);
/** Guessing six-digit second-factor codes. */
export const adminMfaLimiter = limiter(15 * MIN, 10);
/** Anything that sends an email or SMS costs money and can be used to harass. */
export const otpSendLimiter = limiter(10 * MIN, 3, emailOf);
/** Guessing codes. */
export const otpVerifyLimiter = limiter(15 * MIN, 10, emailOf);
export const registerLimiter = limiter(60 * MIN, 10);
/**
 * Opening and accepting an invite link. The token is 256 random bits so guessing is
 * hopeless; this only stops hammering, and is generous enough for several managers
 * accepting from one shop's shared connection.
 */
export const inviteLimiter = limiter(15 * MIN, 60);
/** Each invite sends an email, so cap how many one vendor can send (and spam someone with). */
export const inviteSendLimiter = limiter(60 * MIN, 30, (req: Request) => (req.user?.sub ?? (ipKey(req) || 'anon')));
export const contactLimiter = limiter(60 * MIN, 5);
/** Business support tickets (routes/vendorSupport.ts): 10 new ones an hour per account, not per IP (a shop shares one). */
export const supportTicketLimiter = limiter(60 * MIN, 10, (req: Request) => (req.user?.sub ?? (ipKey(req) || 'anon')));
export const guestOrderLimiter = limiter(15 * MIN, 20);
/** Delivery fare quotes (public, each may geocode an address): 60 per 15 min per IP. */
export const deliveryQuoteLimiter = limiter(15 * MIN, 60);
/** Map pickers' address search (routes/geocode.ts): each miss is a paid Google lookup. */
export const geocodeLimiter = limiter(15 * MIN, 30);
/** "Download my data": 5 an hour per account (the export reads every table). */
/** Chat messages: 30 a minute per account. */
export const chatLimiter = limiter(MIN, 30, (req: Request) => (req.user?.sub ?? (ipKey(req) || 'anon')));
/** Phone codes: on top of the per-account rules in lib/phoneVerification.ts. */
export const phoneCodeLimiter = limiter(60 * MIN, 10, (req: Request) => (req.user?.sub ?? (ipKey(req) || 'anon')));
export const exportLimiter = limiter(60 * MIN, 5, (req: Request) => (req.user?.sub ?? (ipKey(req) || "anon")));
/** Each call mints an upload link, so cap how many a vendor can request. */
export const documentUploadLimiter = limiter(60 * MIN, 30);
/** Each newsletter sign-up sends an email to an address the caller chose. */
/** Changing a payout account needs the password, so this also caps password guessing from a stolen session. */
/** Claiming a device checks a short code printed on the unit, so cap guessing per signed-in user. */
export const deviceClaimLimiter = limiter(15 * MIN, 10, (req: Request) => (req.user?.sub ?? (ipKey(req) || 'anon')));
export const bankAccountLimiter = limiter(60 * MIN, 10, (req: Request) => (req.user?.sub ?? (ipKey(req) || 'anon')));
export const newsletterLimiter = limiter(60 * MIN, 8);
/** Each call mints an upload link for a tester's screenshot or recording. */
export const testerUploadLimiter = limiter(60 * MIN, 60, (req: Request) => (req.tester?.id ?? (ipKey(req) || 'anon')));
/** Filing reports and comments: generous for real testers, stops a runaway script. */
export const testerWriteLimiter = limiter(60 * MIN, 60, (req: Request) => (req.tester?.id ?? (ipKey(req) || 'anon')));
/** Public sign-in error reports from the apps: enough for real retries, not a flood. */
export const signInErrorLimiter = limiter(15 * MIN, 20);

/** Help centre: each question to the assistant costs money, and search/feedback are public writes. */
export const helpAskLimiter = limiter(60 * MIN, 20);
export const helpSearchLimiter = limiter(MIN, 60);
export const helpFeedbackLimiter = limiter(60 * MIN, 30);
