import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { SocialAuthError, verifyIdentityToken } from './socialAuth';

/**
 * Proof that the person holding a session is the account owner, for the few
 * actions a hijacked session must not be able to do alone (deleting the account,
 * changing the payout bank account). A password, or for accounts created with
 * Google or Apple, a fresh ID token from the same Google/Apple account.
 */
export const reauthFields = {
  password: z.string().min(1).optional(),
  googleIdToken: z.string().min(1).optional(),
  appleIdentityToken: z.string().min(1).optional()
};

export type ReauthProof = { password?: string; googleIdToken?: string; appleIdentityToken?: string };

export const hasProof = (p: ReauthProof) => Boolean(p.password || p.googleIdToken || p.appleIdentityToken);

export interface ReauthUser {
  password: string;
  passwordSet?: boolean;
  googleId?: string | null;
  appleId?: string | null;
}

export async function confirmIdentity(user: ReauthUser, proof: ReauthProof): Promise<boolean> {
  try {
    if (proof.password) return await bcrypt.compare(proof.password, user.password);
    if (proof.googleIdToken && user.googleId) {
      return (await verifyIdentityToken('google', proof.googleIdToken)).sub === user.googleId;
    }
    if (proof.appleIdentityToken && user.appleId) {
      return (await verifyIdentityToken('apple', proof.appleIdentityToken)).sub === user.appleId;
    }
  } catch (err) {
    if (!(err instanceof SocialAuthError)) throw err;
  }
  return false;
}

/** What to ask the person for, worded for an error message. */
export function proofHint(user: ReauthUser): string {
  if (user.passwordSet === false) {
    if (user.appleId && !user.googleId) return 'Confirm by signing in with Apple again';
    if (user.googleId && !user.appleId) return 'Confirm by signing in with Google again';
    if (user.googleId || user.appleId) return 'Confirm by signing in with Google or Apple again';
    return 'Set a password first with "Forgot password"';
  }
  return 'Enter your password to confirm';
}
