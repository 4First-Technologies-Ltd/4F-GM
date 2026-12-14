import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import type { User } from '@prisma/client';
import { prisma } from './prisma';
import { LEGAL_VERSION } from './legal';
import type { SocialIdentity } from './socialAuth';
import { signupConsent, type SignupConsentInput } from './consent';

/**
 * Which account a verified Google/Apple identity signs into.
 *
 *  1. The account already linked to this provider id.
 *  2. Otherwise the account with the same email, linked now, but only if the
 *     provider says it verified that address (Apple always does; Google does for
 *     Gmail and most workspace addresses). That is the same proof as the emailed
 *     reset code, so it may join any account type (multi-role accounts).
 *     An account that never verified its email may have been registered by
 *     someone else with this address, so its password is replaced: whoever set
 *     it never proved they own the inbox.
 *  3. Otherwise a new CONSUMER account. Vendors, riders and companies add their
 *     role afterwards through the normal profile forms (`/become`), so there is
 *     one sign-up path per role. A new account needs the Terms accepted.
 */

export class SocialSignInError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

export interface SignInOptions {
  acceptedTerms?: boolean;
  legalVersion?: string;
  /** Apple sends the name only the very first time, and only to the app. */
  fullName?: string;
  /** Age declaration and marketing choice, recorded only on a new account. */
  consent?: SignupConsentInput;
  ipAddress?: string | null;
  userAgent?: string | null;
  /** How a new account came to us (lib/customerProfile.ts), written only on creation. */
  origin?: { signupChannel: string | null; signupSource: string | null; signupCampaign: string | null };
}

const randomHash = () => bcrypt.hash(randomBytes(32).toString('hex'), 10);

const PROVIDER_LABEL = { google: 'Google', apple: 'Apple' } as const;

function termsOk(opts: SignInOptions) {
  if (opts.acceptedTerms !== true) {
    throw new SocialSignInError('Please accept the Terms and Privacy Policy to create your account.', 400, 'TERMS_REQUIRED');
  }
  if (opts.legalVersion !== LEGAL_VERSION) {
    throw new SocialSignInError('The Terms have been updated. Please reload and review them again.', 400, 'TERMS_OUTDATED');
  }
}

async function recordTerms(userId: string, opts: SignInOptions) {
  await prisma.legalAcceptance.createMany({
    data: (['TERMS', 'PRIVACY'] as const).map((document) => ({
      userId,
      document,
      version: LEGAL_VERSION,
      ipAddress: opts.ipAddress ?? null,
      userAgent: opts.userAgent?.slice(0, 255) ?? null
    })),
    skipDuplicates: true
  });
}

function suspendedError(user: User): SocialSignInError {
  return new SocialSignInError(
    user.suspendedReason
      ? `This account has been suspended: ${user.suspendedReason}. Contact support for help.`
      : 'This account has been suspended. Contact support for help.',
    403,
    'ACCOUNT_SUSPENDED'
  );
}

export async function signInWithIdentity(
  identity: SocialIdentity,
  opts: SignInOptions = {}
): Promise<{ user: User; isNewAccount: boolean }> {
  const idField = identity.provider === 'google' ? 'googleId' : 'appleId';
  const label = PROVIDER_LABEL[identity.provider];

  const linked = await prisma.user.findUnique({ where: { [idField]: identity.sub } as never });
  if (linked) {
    if (linked.isSuspended) throw suspendedError(linked);
    return { user: linked, isNewAccount: false };
  }

  if (!identity.email) {
    throw new SocialSignInError(
      identity.provider === 'apple'
        ? 'Apple did not share an email address. In Settings > Apple ID > Sign-In & Security > Sign in with Apple, remove 4FG Monitor and try again.'
        : 'Your Google account has no email address.',
      400,
      'EMAIL_MISSING'
    );
  }
  if (!identity.emailVerified) {
    throw new SocialSignInError(`Your ${label} email address is not verified.`, 401, 'EMAIL_NOT_VERIFIED');
  }
  const email = identity.email;

  const existing = await prisma.user.findUnique({
    where: { email },
    include: { legalAcceptances: { select: { id: true }, take: 1 } }
  });

  if (existing) {
    if (existing.isSuspended) throw suspendedError(existing);
    // Someone else's account already uses this provider id? (Should not happen: the id lookup above would have found it.)
    if (existing[idField] && existing[idField] !== identity.sub) {
      throw new SocialSignInError(
        `This email is already linked to a different ${label} account. Sign in with your password instead.`,
        409,
        'PROVIDER_MISMATCH'
      );
    }
    // A guest-checkout account has never agreed to the Terms.
    const needsTerms = existing.legalAcceptances.length === 0;
    if (needsTerms) termsOk(opts);

    const user = await prisma.user.update({
      where: { id: existing.id },
      data: {
        [idField]: identity.sub,
        ...(existing.emailVerified
          ? {}
          : {
              emailVerified: true,
              password: await randomHash(),
              passwordSet: false,
              otpCodeHash: null,
              otpPurpose: null,
              otpExpiresAt: null,
              otpAttempts: 0
            })
      }
    });
    if (needsTerms) await recordTerms(user.id, opts);
    return { user, isNewAccount: false };
  }

  termsOk(opts);
  // A "Hide My Email" address has a meaningless local part, so it is no name.
  const name =
    opts.fullName?.trim().slice(0, 100) ||
    identity.name ||
    (identity.isPrivateRelay ? '4FG customer' : email.split('@')[0].slice(0, 100));

  const user = await prisma.user.create({
    data: {
      email,
      name,
      [idField]: identity.sub,
      password: await randomHash(),
      passwordSet: false,
      role: 'CONSUMER',
      emailVerified: true,
      ...signupConsent(opts.consent ?? {}, `${identity.provider}_sign_in`),
      ...(opts.origin ?? {})
    }
  });
  await recordTerms(user.id, opts);
  return { user, isNewAccount: true };
}
