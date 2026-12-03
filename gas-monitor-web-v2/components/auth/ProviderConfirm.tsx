'use client';

import { useEffect, useRef } from 'react';
import type { ApiUser, ReauthProof } from '@/lib/api';
import { appleSignIn, APPLE_SERVICES_ID, GOOGLE_CLIENT_ID, renderGoogleButton, SignInCancelled } from '@/lib/social-auth';
import { AppleLogo } from './SocialSignIn';

/** The account was made with Google or Apple and has no password yet. */
export const needsProviderConfirm = (user: Pick<ApiUser, 'signInMethods'> | null | undefined) =>
  user?.signInMethods?.password === false && (user.signInMethods.google || user.signInMethods.apple);

/**
 * In place of "enter your password" for accounts without one: the person signs in
 * with the same Google account or Apple ID again, and the fresh token is the proof.
 */
export function ProviderConfirm({
  user,
  onProof,
  onError,
  disabled
}: {
  user: Pick<ApiUser, 'signInMethods'>;
  onProof: (proof: ReauthProof) => void;
  onError: (message: string) => void;
  disabled?: boolean;
}) {
  const googleEl = useRef<HTMLDivElement>(null);
  const handler = useRef(onProof);
  handler.current = onProof;
  const google = !!user.signInMethods?.google && !!GOOGLE_CLIENT_ID;
  const apple = !!user.signInMethods?.apple && !!APPLE_SERVICES_ID;

  useEffect(() => {
    if (!google || !googleEl.current) return;
    renderGoogleButton(googleEl.current, (idToken) => handler.current({ googleIdToken: idToken }), 'signin_with').catch(
      (e: Error) => onError(e.message)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google]);

  async function confirmApple() {
    try {
      const cred = await appleSignIn();
      handler.current({ appleIdentityToken: cred.identityToken });
    } catch (err) {
      if (!(err instanceof SignInCancelled)) onError(err instanceof Error ? err.message : 'Sign in with Apple failed.');
    }
  }

  if (!google && !apple) {
    return (
      <p className="text-sm text-muted-foreground">
        This account has no password. Set one with{' '}
        <a href="/forgot-password" className="font-medium text-primary">Forgot password</a>, then come back.
      </p>
    );
  }

  return (
    <div className={`space-y-3 ${disabled ? 'pointer-events-none opacity-60' : ''}`}>
      <p className="text-sm text-muted-foreground">
        You sign in with {apple && google ? 'Apple or Google' : apple ? 'Apple' : 'Google'}. Sign in again to confirm it is you.
      </p>
      {apple && (
        <button
          type="button"
          onClick={confirmApple}
          className="flex h-11 w-full max-w-sm items-center justify-center gap-2 rounded-full bg-black text-sm font-medium text-white hover:opacity-90"
        >
          <AppleLogo />
          Confirm with Apple
        </button>
      )}
      {google && <div ref={googleEl} className="flex min-h-11 w-full max-w-sm" />}
    </div>
  );
}
