'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { authApi, ApiRequestError, type ApiUser, type UserRole } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { homeRouteFor } from '@/lib/home-route';
import { appleSignIn, APPLE_SERVICES_ID, GOOGLE_CLIENT_ID, renderGoogleButton, SignInCancelled, type AppleWebCredential } from '@/lib/social-auth';
import { LegalConsent } from '@/components/legal/LegalConsent';
import { consentChoices } from '@/lib/consent-choices';
import { Button } from '@/components/motion/button/base';

/** Apple's logo, as Apple's guidelines ask for on a "Continue with Apple" button. */
export function AppleLogo({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}

type Tab = Extract<UserRole, 'CONSUMER' | 'VENDOR' | 'RIDER'>;
const TAB_ROLES: Record<Tab, UserRole[]> = {
  CONSUMER: ['CONSUMER'],
  VENDOR: ['VENDOR', 'BRANCH_MANAGER'],
  RIDER: ['RIDER', 'LOGISTICS_COMPANY']
};

type Pending =
  | { provider: 'google'; payload: { idToken: string } }
  | { provider: 'apple'; payload: AppleWebCredential };

/**
 * "Continue with Apple" / "Continue with Google" on /sign-in and /sign-up. A
 * first-time person accepts the Terms here before an account is made (the server
 * answers TERMS_REQUIRED), then the same token is sent again. Afterwards it opens
 * the tab's experience: the account's role, a role it holds, or /become to add it.
 */
export function SocialSignIn({
  tab,
  onError,
  termsAccepted = false,
  withDivider = false
}: {
  tab: Tab;
  onError: (message: string | null) => void;
  /** True on the sign-up page once both documents are accepted there. */
  termsAccepted?: boolean;
  /** Draw an "or" rule above, only when there are buttons to show. */
  withDivider?: boolean;
}) {
  const router = useRouter();
  const { socialSignIn, switchRole } = useAuth();
  const [server, setServer] = useState<{ google: boolean; apple: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsTerms, setNeedsTerms] = useState(false);
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [termsInvalid, setTermsInvalid] = useState(false);
  const pending = useRef<Pending | null>(null);
  const googleEl = useRef<HTMLDivElement>(null);
  // Read inside the Google callback, which is registered once.
  const latest = useRef({ tab, termsAccepted });
  latest.current = { tab, termsAccepted };

  useEffect(() => {
    authApi.socialConfig().then(setServer).catch(() => setServer({ google: false, apple: false }));
  }, []);

  const showGoogle = !!server?.google && !!GOOGLE_CLIENT_ID;
  const showApple = !!server?.apple && !!APPLE_SERVICES_ID;

  async function routeFor(user: ApiUser) {
    const wanted = TAB_ROLES[latest.current.tab];
    if (wanted.includes(user.role)) return router.push(homeRouteFor(user));
    const held = wanted.find((r) => user.roles?.some((x) => x.role === r && x.canSwitch));
    if (held) {
      const switched = await switchRole(held).catch(() => user);
      return router.push(homeRouteFor(switched));
    }
    if (latest.current.tab !== 'CONSUMER') return router.push(`/become?role=${latest.current.tab}`);
    router.push(homeRouteFor(user));
  }

  async function finish(p: Pending, acceptedTerms: boolean) {
    setBusy(true);
    try {
      const user = await socialSignIn(p.provider, p.payload, acceptedTerms);
      pending.current = null;
      setNeedsTerms(false);
      await routeFor(user);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.code === 'TERMS_REQUIRED' || err.code === 'TERMS_OUTDATED')) {
        pending.current = p;
        setNeedsTerms(true);
        return;
      }
      onError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!showGoogle || needsTerms || !googleEl.current) return;
    renderGoogleButton(googleEl.current, (idToken) => {
      onError(null);
      void finish({ provider: 'google', payload: { idToken } }, latest.current.termsAccepted);
    }).catch((e: Error) => onError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showGoogle, needsTerms]);

  async function startApple() {
    onError(null);
    try {
      const cred = await appleSignIn();
      await finish({ provider: 'apple', payload: cred }, termsAccepted);
    } catch (err) {
      if (!(err instanceof SignInCancelled)) onError(err instanceof Error ? err.message : 'Sign in with Apple failed.');
    }
  }

  async function agree() {
    if (!(terms && privacy && consentChoices().confirmedAdult)) return setTermsInvalid(true);
    if (pending.current) await finish(pending.current, true);
  }

  if (!showGoogle && !showApple) return null;

  const divider = withDivider && (
    <div className="mb-4 mt-6 flex items-center gap-3 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" />
    </div>
  );

  if (needsTerms) {
    return (
      <>
      {divider}
      <div className="rounded-xl border border-border bg-muted/30 p-4">
        <p className="text-sm font-semibold text-foreground">One more step</p>
        <p className="mt-1 text-sm text-muted-foreground">
          There is no 4FG account for this {pending.current?.provider === 'apple' ? 'Apple ID' : 'Google account'} yet. Read
          and accept the Terms and Privacy Policy to create one.
        </p>
        <div className="mt-4">
          <LegalConsent
            termsAccepted={terms}
            privacyAccepted={privacy}
            onTermsChange={setTerms}
            onPrivacyChange={setPrivacy}
            invalid={termsInvalid}
            disabled={busy}
          />
        </div>
        <Button type="button" variant="primary" size="lg" className="mt-4 w-full font-semibold" disabled={busy} onClick={agree}>
          {busy ? 'Creating your account…' : 'Agree and create account'}
        </Button>
        <button
          type="button"
          className="mt-2 w-full py-2 text-sm font-medium text-muted-foreground hover:text-foreground"
          onClick={() => { pending.current = null; setNeedsTerms(false); }}
        >
          Cancel
        </button>
      </div>
      </>
    );
  }

  return (
    <>
    {divider}
    <div className={`space-y-3 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
      {showApple && (
        <button
          type="button"
          onClick={startApple}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-black text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          <AppleLogo />
          Continue with Apple
        </button>
      )}
      {/* Google's button is a light-scheme iframe; in dark mode a scheme mismatch makes the
          browser paint an opaque white box behind it. Matching the scheme keeps it transparent. */}
      {showGoogle && <div ref={googleEl} className="flex min-h-11 w-full justify-center" style={{ colorScheme: 'light' }} />}
    </div>
    </>
  );
}
