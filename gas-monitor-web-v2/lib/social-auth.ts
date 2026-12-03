'use client';

/**
 * Sign in with Google / Apple on the website. The browser gets an ID token from the
 * provider's own script and the backend verifies it (gas-monitor-backend/src/lib/socialAuth.ts).
 *
 * Env (public, build time):
 *   NEXT_PUBLIC_GOOGLE_CLIENT_ID   the OAuth Web client id (also in the backend's GOOGLE_CLIENT_IDS).
 *                                  Authorised JavaScript origins must list the site origins.
 *   NEXT_PUBLIC_APPLE_SERVICES_ID  the Apple Services ID for the website (also in APPLE_CLIENT_IDS).
 *                                  Its domain and return URL must be registered with Apple.
 *   NEXT_PUBLIC_APPLE_REDIRECT_URI optional; defaults to <origin>/sign-in. Must match Apple's list.
 * A provider without its id is not shown.
 */

export const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';
export const APPLE_SERVICES_ID = process.env.NEXT_PUBLIC_APPLE_SERVICES_ID ?? '';

const GOOGLE_SRC = 'https://accounts.google.com/gsi/client';
const APPLE_SRC = 'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js';

export class SignInCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'SignInCancelled';
  }
}

const loading = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  let p = loading.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => {
        loading.delete(src);
        reject(new Error('Could not load the sign-in service. Check your connection and try again.'));
      };
      document.head.appendChild(el);
    });
    loading.set(src, p);
  }
  return p;
}

// Minimal typings for the two provider scripts.
type GoogleId = {
  initialize(opts: { client_id: string; callback: (r: { credential?: string }) => void; ux_mode?: 'popup'; auto_select?: boolean; cancel_on_tap_outside?: boolean }): void;
  renderButton(el: HTMLElement, opts: Record<string, unknown>): void;
};
type AppleIdAuth = {
  init(opts: { clientId: string; scope: string; redirectURI: string; usePopup: boolean; state?: string }): void;
  signIn(): Promise<{
    authorization: { id_token: string; code?: string; state?: string };
    user?: { name?: { firstName?: string; lastName?: string } };
  }>;
};
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
    AppleID?: { auth: AppleIdAuth };
  }
}

/**
 * Draws Google's own "Continue with Google" button into `el`. Google requires its
 * button (no custom styling) and hands the ID token to `onToken`.
 */
export async function renderGoogleButton(el: HTMLElement, onToken: (idToken: string) => void, text: 'continue_with' | 'signin_with' = 'continue_with') {
  if (!GOOGLE_CLIENT_ID) throw new Error('Google sign-in is not set up.');
  await loadScript(GOOGLE_SRC);
  const id = window.google?.accounts.id;
  if (!id) throw new Error('Google sign-in did not load.');
  id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    ux_mode: 'popup',
    auto_select: false,
    callback: (r) => r.credential && onToken(r.credential)
  });
  el.innerHTML = '';
  id.renderButton(el, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    shape: 'pill',
    text,
    logo_alignment: 'center',
    width: Math.min(400, Math.max(200, Math.round(el.getBoundingClientRect().width) || 320))
  });
}

export interface AppleWebCredential {
  identityToken: string;
  authorizationCode?: string;
  fullName?: string;
}

/** Opens Apple's sign-in popup. Throws SignInCancelled when the person closes it. */
export async function appleSignIn(): Promise<AppleWebCredential> {
  if (!APPLE_SERVICES_ID) throw new Error('Sign in with Apple is not set up.');
  await loadScript(APPLE_SRC);
  const auth = window.AppleID?.auth;
  if (!auth) throw new Error('Sign in with Apple did not load.');
  auth.init({
    clientId: APPLE_SERVICES_ID,
    scope: 'name email',
    redirectURI: process.env.NEXT_PUBLIC_APPLE_REDIRECT_URI || `${window.location.origin}/sign-in`,
    usePopup: true
  });
  try {
    const res = await auth.signIn();
    const name = [res.user?.name?.firstName, res.user?.name?.lastName].filter(Boolean).join(' ').trim();
    return {
      identityToken: res.authorization.id_token,
      ...(res.authorization.code ? { authorizationCode: res.authorization.code } : {}),
      ...(name ? { fullName: name } : {})
    };
  } catch (err) {
    const code = (err as { error?: string })?.error;
    if (code === 'popup_closed_by_user' || code === 'user_cancelled_authorize') throw new SignInCancelled();
    throw new Error('Sign in with Apple failed. Please try again.');
  }
}
