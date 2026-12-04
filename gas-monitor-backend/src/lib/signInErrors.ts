import { z } from 'zod';
import { prisma } from './prisma';

/**
 * Failed Google / Apple sign-ins, with the real reason, for the admin "Sign-in
 * errors" page. People only ever see a short message ("Google sign-in failed");
 * the provider's code (e.g. DEVELOPER_ERROR 10 on Android, which means the app's
 * signing certificate is not registered) lands here.
 *
 * Two sources:
 *  - stage 'device': the phone or browser could not get a token from Google/Apple.
 *    Reported by the client to POST /api/auth/social/error (public, rate-limited).
 *  - stage 'server': we received a token and refused it (wrong client id, expired,
 *    email not verified, suspended account, …). Recorded by routes/auth.ts.
 *
 * Never stores a token, code or password: anything that looks like a JWT is
 * blanked before saving. Writing never throws. Kept 90 days (lib/retention.ts).
 */

export type SignInStage = 'device' | 'server';

export interface SignInErrorInput {
  provider: 'google' | 'apple';
  platform: string;
  stage: SignInStage;
  code?: string | null;
  message: string;
  detail?: string | null;
  appVersion?: string | null;
  buildNumber?: string | null;
  osVersion?: string | null;
  deviceModel?: string | null;
  email?: string | null;
  userId?: string | null;
  ipAddress?: string | null;
}

const JWT_LIKE = /eyJ[\w-]+\.[\w-]+\.[\w-]*/g;

/** Pure, tested: trim, cap and remove anything token-shaped. */
export function scrub(v: string | null | undefined, max: number): string | null {
  if (v == null) return null;
  const s = String(v).replace(JWT_LIKE, '[token removed]').trim();
  return s ? s.slice(0, max) : null;
}

export async function recordSignInError(e: SignInErrorInput): Promise<void> {
  try {
    await prisma.signInError.create({
      data: {
        provider: e.provider,
        platform: scrub(e.platform, 20) ?? 'unknown',
        stage: e.stage,
        code: scrub(e.code, 80),
        message: scrub(e.message, 500) ?? 'Unknown error',
        detail: scrub(e.detail, 2000),
        appVersion: scrub(e.appVersion, 20),
        buildNumber: scrub(e.buildNumber, 20),
        osVersion: scrub(e.osVersion, 40),
        deviceModel: scrub(e.deviceModel, 80),
        email: scrub(e.email, 200),
        userId: e.userId ?? null,
        ipAddress: e.ipAddress ?? null
      }
    });
  } catch (err) {
    console.error('[sign-in-errors] could not record', (err as Error).message);
  }
}

/** What a client may report. Strict and small: this endpoint is public. */
export const clientReportSchema = z.object({
  provider: z.enum(['google', 'apple']),
  platform: z.enum(['android', 'ios', 'web']),
  code: z.string().max(80).optional().nullable(),
  message: z.string().min(1).max(500),
  detail: z.string().max(2000).optional().nullable(),
  appVersion: z.string().max(20).optional().nullable(),
  buildNumber: z.string().max(20).optional().nullable(),
  osVersion: z.string().max(40).optional().nullable(),
  deviceModel: z.string().max(80).optional().nullable()
});
