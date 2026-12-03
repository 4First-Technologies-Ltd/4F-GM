import { prisma } from './prisma';
import { signAccessToken, signRefreshToken, refreshTokenExpiresAt } from './jwt';
import { generateOtp, hashOtp, otpExpiresAt } from './otp';
import { sendOtpEmail } from './email';
import { sha256 } from './security';

export async function issueTokenPair(userId: string, email: string) {
  const accessToken = signAccessToken({ sub: userId, email });
  const rawRefresh = signRefreshToken({ sub: userId });

  await prisma.refreshToken.create({
    data: {
      token: sha256(rawRefresh), // only the hash is stored; the raw token lives on the device
      userId,
      expiresAt: refreshTokenExpiresAt()
    }
  });

  return { accessToken, refreshToken: rawRefresh };
}

export async function issueOtp(userId: string, email: string, purpose: 'SIGNUP_VERIFICATION' | 'PASSWORD_RESET') {
  const otp = generateOtp();
  await prisma.user.update({
    where: { id: userId },
    data: {
      otpCodeHash: hashOtp(otp),
      otpPurpose: purpose,
      otpExpiresAt: otpExpiresAt(),
      otpAttempts: 0
    }
  });
  const sent = await sendOtpEmail(email, otp, purpose);
  return { otp, sent };
}

/**
 * Emails are stored lower-cased from now on, but accounts created before that may have capitals,
 * so lookups by email ignore case. The oldest account wins if two differ only by case.
 */
export const byEmail = (email: string) => ({ where: { email: { equals: email.trim(), mode: 'insensitive' as const } }, orderBy: { createdAt: 'asc' as const } });

/** Lower-cased, trimmed email for every auth form. */
export const normaliseEmail = (email: string) => email.trim().toLowerCase();

export function devOtp(otp: string): { otp?: string } {
  return process.env.NODE_ENV !== 'production' ? { otp } : {};
}
