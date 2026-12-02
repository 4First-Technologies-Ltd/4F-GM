import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import bcrypt from 'bcryptjs';

const db = vi.hoisted(() => ({
  user: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  legalAcceptance: { createMany: vi.fn() },
  refreshToken: { create: vi.fn() }
}));
const sendOtpEmail = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/email', async (orig) => ({ ...(await orig<object>()), sendOtpEmail }));
vi.setConfig({ testTimeout: 30_000 });

let server: Server;
let base: string;

beforeAll(async () => {
  const { default: authRoutes } = await import('../src/routes/auth');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ error: String(err?.message ?? err) }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  vi.clearAllMocks();
  sendOtpEmail.mockResolvedValue(true);
  db.user.update.mockImplementation(({ where, data }) => Promise.resolve({ id: where.id, email: 'ada@example.com', ...data }));
  db.legalAcceptance.createMany.mockResolvedValue({ count: 2 });
});

let ip = 1;
const post = (path: string, body: unknown) =>
  fetch(base + path, {
    method: 'POST',
    // A fresh "client" per call so the in-memory rate limits never get in the way.
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ip++}` },
    body: JSON.stringify(body)
  });

const signUp = (email: string, role = 'VENDOR') => ({
  name: 'Ada',
  email,
  password: 'Str0ng!pass',
  role,
  acceptedTerms: true,
  legalVersion: undefined as unknown as string
});

describe('sign-up', () => {
  it('stores the email lower-cased and looks up without regard to case', async () => {
    const { LEGAL_VERSION } = await import('../src/lib/legal');
    db.user.findFirst.mockResolvedValue(null);
    db.user.create.mockImplementation(({ data }) => Promise.resolve({ id: 'u1', ...data }));
    const res = await post('/api/auth/register', { ...signUp('  Ada@Example.COM '), legalVersion: LEGAL_VERSION });
    expect(res.status).toBe(201);
    expect(db.user.create.mock.calls[0][0].data.email).toBe('ada@example.com');
    expect(db.user.findFirst.mock.calls[0][0].where).toEqual({ email: { equals: 'ada@example.com', mode: 'insensitive' } });
    expect(sendOtpEmail).toHaveBeenCalledWith('ada@example.com', expect.stringMatching(/^\d{6}$/), 'SIGNUP_VERIFICATION');
  });

  it('says when the code could not be emailed', async () => {
    const { LEGAL_VERSION } = await import('../src/lib/legal');
    sendOtpEmail.mockResolvedValue(false);
    db.user.findFirst.mockResolvedValue(null);
    db.user.create.mockImplementation(({ data }) => Promise.resolve({ id: 'u1', ...data }));
    const res = await post('/api/auth/register', { ...signUp('ada@example.com'), legalVersion: LEGAL_VERSION });
    const body = await res.json();
    expect(res.status).toBe(201);
    expect(body.emailSent).toBe(false);
    expect(body.message).toMatch(/could not send/);
  });

  it('tells an existing customer to sign in and add the role, instead of a dead end', async () => {
    const { LEGAL_VERSION } = await import('../src/lib/legal');
    db.user.findFirst.mockResolvedValue({ id: 'u1', email: 'ada@example.com', emailVerified: true });
    const res = await post('/api/auth/register', { ...signUp('ADA@example.com', 'VENDOR'), legalVersion: LEGAL_VERSION });
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.code).toBe('EMAIL_IN_USE');
    expect(body.error).toMatch(/Sign in with it, then add a vendor/);
    expect(sendOtpEmail).not.toHaveBeenCalled();
  });
});

describe('resend', () => {
  it('reports a code that could not be emailed instead of claiming it was sent', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'u1', email: 'ada@example.com', emailVerified: false });
    sendOtpEmail.mockResolvedValue(false);
    const res = await post('/api/auth/resend-otp', { email: 'Ada@Example.com', purpose: 'SIGNUP_VERIFICATION' });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('EMAIL_NOT_SENT');
  });

  it('answers the same for unknown addresses and sends nothing', async () => {
    db.user.findFirst.mockResolvedValue(null);
    const res = await post('/api/auth/resend-otp', { email: 'nobody@example.com', purpose: 'SIGNUP_VERIFICATION' });
    expect(res.status).toBe(200);
    expect(sendOtpEmail).not.toHaveBeenCalled();
  });
});

describe('signing in before verifying', () => {
  const hash = bcrypt.hashSync('Str0ng!pass', 4);
  const unverified = (otpExpiresAt: Date | null) => ({
    id: 'u1',
    email: 'ada@example.com',
    password: hash,
    emailVerified: false,
    otpPurpose: otpExpiresAt ? 'SIGNUP_VERIFICATION' : null,
    otpExpiresAt,
    vendorProfile: null,
    riderProfile: null,
    logisticsCompany: null
  });

  it('sends a fresh code, since the old one has usually expired', async () => {
    db.user.findFirst.mockResolvedValue(unverified(new Date(Date.now() - 60_000)));
    const res = await post('/api/auth/login', { email: 'ada@example.com', password: 'Str0ng!pass' });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('EMAIL_NOT_VERIFIED');
    expect(sendOtpEmail).toHaveBeenCalledTimes(1);
  });

  it('does not send another if one went out in the last minute', async () => {
    db.user.findFirst.mockResolvedValue(unverified(new Date(Date.now() + 9.5 * 60_000)));
    await post('/api/auth/login', { email: 'ada@example.com', password: 'Str0ng!pass' });
    expect(sendOtpEmail).not.toHaveBeenCalled();
  });

  it('sends nothing for a wrong password', async () => {
    db.user.findFirst.mockResolvedValue(unverified(null));
    const res = await post('/api/auth/login', { email: 'ada@example.com', password: 'wrong-password' });
    expect(res.status).toBe(401);
    expect(sendOtpEmail).not.toHaveBeenCalled();
  });
});
