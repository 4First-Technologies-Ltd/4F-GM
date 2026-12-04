import * as crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { decryptSecret, encryptSecret } from './totp';

/**
 * Sign in with Google and Sign in with Apple, server side (ported from GoBuyMe's
 * appleAuth.service.ts). The apps get an ID token straight from Google or Apple and
 * send it here; we check its signature against the provider's published keys, the
 * issuer, the audience (our own client ids) and the expiry. No provider SDK is needed.
 *
 * Env:
 *   GOOGLE_CLIENT_IDS   comma-separated OAuth client ids whose tokens we accept
 *                       (the Web client id, which the Android app also requests
 *                       tokens for, plus the iOS client id). Unset = Google off.
 *   APPLE_CLIENT_IDS    the iOS bundle id, plus the web Services ID. Unset = Apple off.
 *   APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY
 *                       optional: an Apple "Sign in with Apple" key, needed only to
 *                       revoke the Apple grant when an account is deleted.
 */

export type SocialProvider = 'google' | 'apple';

export interface SocialIdentity {
  provider: SocialProvider;
  /** The provider's stable id for this person. */
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  /** Apple "Hide My Email" relay address. */
  isPrivateRelay: boolean;
  /** The client id the token was issued to (bundle id or Services ID for Apple). */
  audience: string;
}

/**
 * `message` is safe to show; `detail` is the real reason for the admin Sign-in errors page
 * (wrong audience, expired, unknown key). Neither ever contains the token itself.
 */
export class SocialAuthError extends Error {
  constructor(message: string, public detail?: string) {
    super(message);
    this.name = 'SocialAuthError';
  }
}

const csv = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
export const googleClientIds = () => csv(process.env.GOOGLE_CLIENT_IDS);
export const appleClientIds = () => csv(process.env.APPLE_CLIENT_IDS);

export const providerEnabled = (p: SocialProvider) =>
  (p === 'google' ? googleClientIds() : appleClientIds()).length > 0;

const PROVIDERS = {
  google: {
    keysUrl: 'https://www.googleapis.com/oauth2/v3/certs',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    audiences: googleClientIds
  },
  apple: {
    keysUrl: 'https://appleid.apple.com/auth/keys',
    issuers: ['https://appleid.apple.com'],
    audiences: appleClientIds
  }
} as const;

export type KeyResolver = (provider: SocialProvider, kid: string) => Promise<crypto.KeyObject | null>;

type Jwk = crypto.JsonWebKey & { kid?: string };
const keyCache = new Map<SocialProvider, { keys: Jwk[]; at: number }>();
const KEY_TTL_MS = 60 * 60 * 1000;

async function loadKeys(provider: SocialProvider, force: boolean): Promise<Jwk[]> {
  const hit = keyCache.get(provider);
  if (!force && hit && Date.now() - hit.at < KEY_TTL_MS) return hit.keys;
  const res = await fetch(PROVIDERS[provider].keysUrl);
  if (!res.ok) throw new SocialAuthError(`Could not fetch ${provider} signing keys (${res.status}).`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = body.keys ?? [];
  keyCache.set(provider, { keys, at: Date.now() });
  return keys;
}

const defaultResolver: KeyResolver = async (provider, kid) => {
  // Keys rotate: an unknown kid means refetch once before giving up.
  for (const force of [false, true]) {
    const jwk = (await loadKeys(provider, force)).find((k) => k.kid === kid);
    if (jwk) return crypto.createPublicKey({ key: jwk, format: 'jwk' });
  }
  return null;
};

const truthy = (v: unknown) => v === true || v === 'true';

/** Verify an ID token from Google or Apple. Throws SocialAuthError when it is not good. */
export async function verifyIdentityToken(
  provider: SocialProvider,
  token: string,
  opts: { resolveKey?: KeyResolver; audiences?: string[] } = {}
): Promise<SocialIdentity> {
  const audiences = opts.audiences ?? PROVIDERS[provider].audiences();
  if (audiences.length === 0) throw new SocialAuthError(`${provider} sign-in is not configured.`);

  const decoded = jwt.decode(token, { complete: true });
  const kid = decoded && typeof decoded === 'object' ? decoded.header.kid : undefined;
  if (!kid) throw new SocialAuthError('Malformed token.');
  const key = await (opts.resolveKey ?? defaultResolver)(provider, kid);
  if (!key) throw new SocialAuthError('Unknown signing key.', `No ${provider} signing key with kid=${kid}`);

  let claims: jwt.JwtPayload;
  try {
    claims = jwt.verify(token, key, {
      algorithms: ['RS256'],
      issuer: [...PROVIDERS[provider].issuers] as [string, ...string[]],
      audience: audiences as [string, ...string[]]
    }) as jwt.JwtPayload;
  } catch (err) {
    // Say why, and what the token claimed, so a wrong client id is obvious to an admin.
    const p = (decoded && typeof decoded === 'object' ? decoded.payload : {}) as jwt.JwtPayload;
    const exp = typeof p.exp === 'number' ? new Date(p.exp * 1000).toISOString() : '?';
    throw new SocialAuthError(
      'Invalid or expired token.',
      `${(err as Error).message}. Token aud=${JSON.stringify(p.aud)} iss=${p.iss ?? '?'} exp=${exp}; accepted aud=${audiences.join(',')}`
    );
  }
  if (!claims.sub) throw new SocialAuthError('Token has no subject.');

  const aud = Array.isArray(claims.aud) ? claims.aud[0] : claims.aud;
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : null;
  return {
    provider,
    sub: String(claims.sub),
    email,
    emailVerified: truthy(claims.email_verified),
    name: typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim().slice(0, 100) : null,
    isPrivateRelay: truthy(claims.is_private_email),
    audience: String(aud ?? '')
  };
}

// ── Apple grant revocation (account deletion) ─────────────────────────────────

const APPLE = 'https://appleid.apple.com';

export const appleRevocationConfigured = () =>
  Boolean(process.env.APPLE_TEAM_ID && process.env.APPLE_KEY_ID && process.env.APPLE_PRIVATE_KEY);

/** The short-lived ES256 "client secret" Apple wants on token and revoke calls. */
function appleClientSecret(clientId: string, now = Math.floor(Date.now() / 1000)): string {
  return jwt.sign(
    { iss: process.env.APPLE_TEAM_ID, iat: now, exp: now + 15 * 60, aud: APPLE, sub: clientId },
    (process.env.APPLE_PRIVATE_KEY as string).replace(/\\n/g, '\n'),
    { algorithm: 'ES256', keyid: process.env.APPLE_KEY_ID }
  );
}

const postForm = (url: string, form: Record<string, string>) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString()
  });

/**
 * Swap the one-time authorization code from Apple for a refresh token, returned
 * encrypted and ready to store. Null when not configured or Apple refuses.
 */
export async function appleRefreshTokenFromCode(code: string, clientId: string): Promise<string | null> {
  if (!appleRevocationConfigured() || !clientId) return null;
  const res = await postForm(`${APPLE}/auth/token`, {
    client_id: clientId,
    client_secret: appleClientSecret(clientId),
    code,
    grant_type: 'authorization_code'
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { refresh_token?: string };
  return body.refresh_token ? encryptSecret(JSON.stringify({ clientId, token: body.refresh_token })) : null;
}

/** End the person's Apple grant. Best effort: returns whether Apple accepted it. */
export async function revokeAppleGrant(stored: string | null | undefined): Promise<boolean> {
  if (!stored || !appleRevocationConfigured()) return false;
  try {
    const { clientId, token } = JSON.parse(decryptSecret(stored)) as { clientId: string; token: string };
    const res = await postForm(`${APPLE}/auth/revoke`, {
      client_id: clientId,
      client_secret: appleClientSecret(clientId),
      token,
      token_type_hint: 'refresh_token'
    });
    return res.ok;
  } catch {
    return false;
  }
}
