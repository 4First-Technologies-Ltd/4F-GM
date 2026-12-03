import { randomInt } from 'crypto';
import { prisma } from './prisma';
import { sha256, safeEqual } from './security';
import { nigerianMobile } from './phone';
import { sendSms, smsConfigured } from './sms';

/**
 * Phone verification by SMS code (GoBuyMe's phoneVerification.service). A 6-digit code,
 * 10 minutes, 5 tries; one resend per minute and at most 5 codes an hour per account.
 * Only the hash is stored. Entering the right code saves the number as the account's
 * phone, marked verified. Needs Termii (lib/sms.ts); without it the API says so.
 */

export const CODE_TTL_MS = 10 * 60_000;
export const RESEND_COOLDOWN_MS = 60_000;
export const HOURLY_CAP = 5;
export const MAX_ATTEMPTS = 5;

export class PhoneError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code?: string
  ) {
    super(message);
  }
}

/** "+234 803 123 4567" for display. */
export const displayPhone = (n: string) => `+${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 9)} ${n.slice(9)}`;

export async function sendPhoneCode(userId: string, rawPhone: string, now = new Date()) {
  if (!smsConfigured()) throw new PhoneError('Phone verification is not available right now.', 503, 'SMS_UNAVAILABLE');
  const phone = nigerianMobile(rawPhone);
  if (!phone) throw new PhoneError('Enter a Nigerian mobile number, e.g. 0803 123 4567');
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { phoneOtpSentAt: true, phoneOtpHourStart: true, phoneOtpHourCount: true }
  });
  if (!user) throw new PhoneError('User not found', 404);
  if (user.phoneOtpSentAt && now.getTime() - user.phoneOtpSentAt.getTime() < RESEND_COOLDOWN_MS) {
    throw new PhoneError('Wait a minute before asking for another code', 429, 'RESEND_TOO_SOON');
  }
  const windowOpen = user.phoneOtpHourStart && now.getTime() - user.phoneOtpHourStart.getTime() < 3_600_000;
  const count = windowOpen ? user.phoneOtpHourCount : 0;
  if (count >= HOURLY_CAP) throw new PhoneError('Too many codes. Try again in an hour.', 429, 'HOURLY_CAP');

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.user.update({
    where: { id: userId },
    data: {
      pendingPhone: phone,
      phoneOtpHash: sha256(code),
      phoneOtpExpiresAt: new Date(now.getTime() + CODE_TTL_MS),
      phoneOtpAttempts: 0,
      phoneOtpSentAt: now,
      phoneOtpHourStart: windowOpen ? user.phoneOtpHourStart : now,
      phoneOtpHourCount: count + 1
    }
  });
  const ok = await sendSms(phone, `Your 4FG verification code is ${code}. It expires in 10 minutes. Do not share it.`, 'dnd');
  if (!ok) throw new PhoneError('We could not send the SMS. Check the number and try again.', 502, 'SMS_FAILED');
  return { phone: displayPhone(phone), expiresInSeconds: CODE_TTL_MS / 1000 };
}

export async function verifyPhoneCode(userId: string, code: string, now = new Date()) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { pendingPhone: true, phoneOtpHash: true, phoneOtpExpiresAt: true, phoneOtpAttempts: true }
  });
  if (!user?.pendingPhone || !user.phoneOtpHash || !user.phoneOtpExpiresAt) throw new PhoneError('Ask for a code first', 400, 'NO_CODE');
  if (user.phoneOtpExpiresAt < now) throw new PhoneError('That code has expired. Ask for a new one.', 400, 'CODE_EXPIRED');
  if (user.phoneOtpAttempts >= MAX_ATTEMPTS) throw new PhoneError('Too many wrong codes. Ask for a new one.', 429, 'TOO_MANY_ATTEMPTS');
  if (!/^\d{6}$/.test(code) || !safeEqual(sha256(code), user.phoneOtpHash)) {
    await prisma.user.update({ where: { id: userId }, data: { phoneOtpAttempts: { increment: 1 } } });
    throw new PhoneError('That code is not right', 400, 'WRONG_CODE');
  }
  const phone = displayPhone(user.pendingPhone);
  await prisma.user.update({
    where: { id: userId },
    data: { phone, phoneVerifiedAt: now, pendingPhone: null, phoneOtpHash: null, phoneOtpExpiresAt: null, phoneOtpAttempts: 0 }
  });
  return { phone, phoneVerifiedAt: now };
}
