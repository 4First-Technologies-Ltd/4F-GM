import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as crypto from 'crypto';
import jwt from 'jsonwebtoken';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

process.env.JWT_ACCESS_SECRET = 'access-secret-for-tests';
process.env.JWT_REFRESH_SECRET = 'refresh-secret-for-tests';
process.env.GOOGLE_CLIENT_IDS = 'web-client.apps.googleusercontent.com,ios-client.apps.googleusercontent.com';
process.env.APPLE_CLIENT_IDS = 'com.fourfirsttechnologies.gasmonitor,com.fourfgmonitor.web';
delete process.env.APPLE_TEAM_ID;

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  legalAcceptance: { createMany: vi.fn() },
  refreshToken: { create: vi.fn() },
  vendorProfile: { findUnique: vi.fn() },
  riderProfile: { findUnique: vi.fn() },
  logisticsCompany: { findUnique: vi.fn() },
  branchStaff: { findMany: vi.fn(), count: vi.fn() }
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/roles', async (orig) => ({
  ...(await orig<typeof import('../src/lib/roles')>()),
  roleFields: vi.fn(async (u: { role: string }) => ({ role: u.role, primaryRole: u.role, roles: [] }))
}));

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'test-kid';
const jwk = { ...(publicKey.export({ format: 'jwk' }) as object), kid: KID, alg: 'RS256', use: 'sig' };

// Google's and Apple's key endpoints both answer with our test key.
const fetchMock = vi.fn(async (url: string) => {
  if (url.includes('googleapis.com') || url.includes('appleid.apple.com/auth/keys')) {
    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
  }
  return new Response('not found', { status: 404 });
});

function token(claims: Record<string, unknown>, opts: jwt.SignOptions = {}) {
  return jwt.sign(claims, privateKey, { algorithm: 'RS256', keyid: KID, ...('exp' in claims ? {} : { expiresIn: '10m' }), ...opts });
}
const google = (c: Record<string, unknown> = {}) =>
  token({ sub: 'g-123', email: 'Ada@Example.com', email_verified: true, name: 'Ada Lovelace', ...c }, {
    issuer: 'https://accounts.google.com',
    audience: 'web-client.apps.googleusercontent.com'
  });
const apple = (c: Record<string, unknown> = {}) =>
  token({ sub: 'a-456', email: 'x1y2@privaterelay.appleid.com', email_verified: 'true', is_private_email: 'true', ...c }, {
    issuer: 'https://appleid.apple.com',
    audience: 'com.fourfirsttechnologies.gasmonitor'
  });

let social: typeof import('../src/lib/socialAuth');
let signIn: typeof import('../src/lib/socialSignIn');
let reauth: typeof import('../src/lib/reauth');
let legal: typeof import('../src/lib/legal');
let server: Server;
let base: string;

beforeAll(async () => {
  // The real fetch is restored after the suite; only key lookups go through the stub.
  vi.stubGlobal('fetch', ((input: unknown, init?: unknown) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1')) return (globalThis as any).__realFetch(input, init);
    return fetchMock(url);
  }) as typeof fetch);
  social = await import('../src/lib/socialAuth');
  signIn = await import('../src/lib/socialSignIn');
  reauth = await import('../src/lib/reauth');
  legal = await import('../src/lib/legal');
  const { default: auth } = await import('../src/routes/auth');
  const app = express();
  app.use(express.json());
  app.use('/auth', auth);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
(globalThis as any).__realFetch = globalThis.fetch;

afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.clearAllMocks();
  db.refreshToken.create.mockResolvedValue({});
  db.legalAcceptance.createMany.mockResolvedValue({ count: 2 });
});

describe('verifyIdentityToken', () => {
  it('accepts a good Google token and normalises the email', async () => {
    const id = await social.verifyIdentityToken('google', google());
    expect(id).toMatchObject({ provider: 'google', sub: 'g-123', email: 'ada@example.com', emailVerified: true, name: 'Ada Lovelace' });
    expect(id.audience).toBe('web-client.apps.googleusercontent.com');
  });

  it('reads Apple string booleans', async () => {
    const id = await social.verifyIdentityToken('apple', apple());
    expect(id.emailVerified).toBe(true);
    expect(id.isPrivateRelay).toBe(true);
  });

  it('refuses another app\'s token, a wrong issuer and an expired token', async () => {
    const otherApp = token({ sub: 'g' }, { issuer: 'https://accounts.google.com', audience: 'someone-else' });
    await expect(social.verifyIdentityToken('google', otherApp)).rejects.toBeInstanceOf(social.SocialAuthError);
    const appleAsGoogle = apple();
    await expect(social.verifyIdentityToken('google', appleAsGoogle)).rejects.toBeInstanceOf(social.SocialAuthError);
    const expired = google({ exp: Math.floor(Date.now() / 1000) - 60 });
    await expect(social.verifyIdentityToken('google', expired)).rejects.toBeInstanceOf(social.SocialAuthError);
  });

  it('refuses a token signed with a different key', async () => {
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const forged = jwt.sign({ sub: 'g-123' }, other, {
      algorithm: 'RS256', keyid: KID, issuer: 'https://accounts.google.com', audience: 'web-client.apps.googleusercontent.com'
    });
    await expect(social.verifyIdentityToken('google', forged)).rejects.toBeInstanceOf(social.SocialAuthError);
  });
});

const identity = (over: Partial<import('../src/lib/socialAuth').SocialIdentity> = {}) => ({
  provider: 'google' as const, sub: 'g-123', email: 'ada@example.com', emailVerified: true, name: 'Ada',
  isPrivateRelay: false, audience: 'web', ...over
});

describe('signInWithIdentity', () => {
  it('signs into the account already linked to the provider id', async () => {
    db.user.findUnique.mockResolvedValueOnce({ id: 'u1', isSuspended: false });
    const r = await signIn.signInWithIdentity(identity());
    expect(r).toEqual({ user: { id: 'u1', isSuspended: false }, isNewAccount: false });
    expect(db.user.findUnique.mock.calls[0][0]).toEqual({ where: { googleId: 'g-123' } });
  });

  it('links a verified email to an existing account without touching its password', async () => {
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'u2', email: 'ada@example.com', emailVerified: true, isSuspended: false, googleId: null, legalAcceptances: [{ id: 'l' }]
    });
    db.user.update.mockResolvedValue({ id: 'u2' });
    await signIn.signInWithIdentity(identity());
    expect(db.user.update.mock.calls[0][0].data).toEqual({ googleId: 'g-123' });
    expect(db.legalAcceptance.createMany).not.toHaveBeenCalled();
  });

  it('replaces the password of an account that never verified its email', async () => {
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'u3', emailVerified: false, isSuspended: false, googleId: null, legalAcceptances: [{ id: 'l' }]
    });
    db.user.update.mockResolvedValue({ id: 'u3' });
    await signIn.signInWithIdentity(identity());
    const data = db.user.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ googleId: 'g-123', emailVerified: true, passwordSet: false, otpCodeHash: null });
    expect(typeof data.password).toBe('string');
  });

  it('refuses an email the provider has not verified', async () => {
    db.user.findUnique.mockResolvedValueOnce(null);
    await expect(signIn.signInWithIdentity(identity({ emailVerified: false }))).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('refuses a suspended account', async () => {
    db.user.findUnique.mockResolvedValueOnce({ id: 'u4', isSuspended: true, suspendedReason: 'fraud' });
    await expect(signIn.signInWithIdentity(identity())).rejects.toMatchObject({ code: 'ACCOUNT_SUSPENDED', status: 403 });
  });

  it('asks for the Terms before creating an account, then creates a consumer with no password', async () => {
    db.user.findUnique.mockResolvedValue(null);
    await expect(signIn.signInWithIdentity(identity())).rejects.toMatchObject({ code: 'TERMS_REQUIRED' });
    expect(db.user.create).not.toHaveBeenCalled();

    db.user.create.mockResolvedValue({ id: 'new' });
    const r = await signIn.signInWithIdentity(identity(), { acceptedTerms: true, legalVersion: legal.LEGAL_VERSION });
    expect(r.isNewAccount).toBe(true);
    expect(db.user.create.mock.calls[0][0].data).toMatchObject({
      email: 'ada@example.com', googleId: 'g-123', role: 'CONSUMER', emailVerified: true, passwordSet: false, name: 'Ada'
    });
    expect(db.legalAcceptance.createMany).toHaveBeenCalledTimes(1);
  });

  it('does not use an Apple relay address as a name', async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue({ id: 'new' });
    await signIn.signInWithIdentity(
      identity({ provider: 'apple', sub: 'a-1', email: 'x1y2@privaterelay.appleid.com', name: null, isPrivateRelay: true }),
      { acceptedTerms: true, legalVersion: legal.LEGAL_VERSION }
    );
    expect(db.user.create.mock.calls[0][0].data.name).toBe('4FG customer');
    expect(db.user.create.mock.calls[0][0].data.appleId).toBe('a-1');
  });
});

describe('confirmIdentity', () => {
  it('accepts a fresh token from the linked account only', async () => {
    const user = { password: 'x', passwordSet: false, googleId: 'g-123', appleId: null };
    expect(await reauth.confirmIdentity(user, { googleIdToken: google() })).toBe(true);
    expect(await reauth.confirmIdentity(user, { googleIdToken: google({ sub: 'someone-else' }) })).toBe(false);
    expect(await reauth.confirmIdentity(user, { appleIdentityToken: apple() })).toBe(false);
    expect(await reauth.confirmIdentity(user, { googleIdToken: 'garbage' })).toBe(false);
  });
});

describe('POST /auth/google', () => {
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('reports which providers are on', async () => {
    const res = await fetch(`${base}/auth/social/config`);
    expect(await res.json()).toEqual({ google: true, apple: true });
  });

  it('answers TERMS_REQUIRED with the current version for a new person', async () => {
    db.user.findUnique.mockResolvedValue(null);
    const res = await post('/auth/google', { idToken: google() });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'TERMS_REQUIRED', legalVersion: legal.LEGAL_VERSION });
  });

  it('signs in and never returns provider ids', async () => {
    const row = {
      id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'CONSUMER', lastActiveRole: null, avatarUrl: null,
      passwordSet: false, googleId: 'g-123', appleId: null, isSuspended: false,
      vendorProfile: null, riderProfile: null, logisticsCompany: null
    };
    db.user.findUnique.mockResolvedValue(row);
    const res = await post('/auth/google', { idToken: google() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeTruthy();
    expect(body.user.signInMethods).toEqual({ password: false, google: true, apple: false });
    expect(JSON.stringify(body)).not.toContain('g-123');
  });

  it('refuses a bad token with 401', async () => {
    const res = await post('/auth/google', { idToken: 'not-a-token' });
    expect(res.status).toBe(401);
  });
});
