import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  order: { findUnique: vi.fn(), findFirst: vi.fn() },
  orderMessage: { findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn(), update: vi.fn() }
}));
const notify = vi.hoisted(() => vi.fn());
const sms = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/dispatch', async () => {
  const real = await vi.importActual<typeof import('../src/lib/dispatch')>('../src/lib/dispatch');
  return { ...real, notifyUsers: notify };
});
vi.mock('../src/lib/sms', () => ({ sendSms: sms, smsConfigured: () => true }));

const { listMessages, sendMessage, trackingFor } = await import('../src/lib/orderChat');
const { sendPhoneCode, verifyPhoneCode } = await import('../src/lib/phoneVerification');
const { sha256 } = await import('../src/lib/security');

const NOW = new Date('2026-12-02T12:00:00Z');
const order = (over: Record<string, unknown> = {}) => ({
  id: 'order-1234abcd',
  status: 'OUT_FOR_DELIVERY',
  consumerId: 'cust',
  riderId: 'rp1',
  rider: { userId: 'rider-user' },
  ...over
});

beforeEach(() => {
  vi.clearAllMocks();
  db.orderMessage.findMany.mockResolvedValue([]);
  db.orderMessage.updateMany.mockResolvedValue({ count: 0 });
  db.orderMessage.create.mockImplementation(({ data }) => Promise.resolve({ id: 'm1', ...data }));
});

describe('order chat', () => {
  it('only the order customer and its rider can read it', async () => {
    db.order.findUnique.mockResolvedValue(order());
    await expect(listMessages('o', 'someone-else', 'CUSTOMER')).rejects.toThrow('not found');
    await expect(listMessages('o', 'cust', 'RIDER')).rejects.toThrow('not found');
    await expect(listMessages('o', 'rider-user', 'RIDER')).resolves.toMatchObject({ open: true });
  });

  it('is closed before a rider takes the job and after delivery', async () => {
    db.order.findUnique.mockResolvedValue(order({ status: 'DELIVERED' }));
    await expect(sendMessage('o', 'cust', 'CUSTOMER', 'hi')).rejects.toThrow('Chat is open');
    db.order.findUnique.mockResolvedValue(order({ status: 'CONFIRMED', riderId: null, rider: null }));
    await expect(sendMessage('o', 'cust', 'CUSTOMER', 'hi')).rejects.toThrow('Chat is open');
  });

  it('a message is pushed to the other side', async () => {
    db.order.findUnique.mockResolvedValue(order());
    await sendMessage('order-1234abcd', 'cust', 'CUSTOMER', 'Gate is blue');
    expect(notify).toHaveBeenCalledWith(['rider-user'], expect.stringContaining('customer'), 'Gate is blue', 'order-1234abcd');
  });
});

describe('live tracking', () => {
  it('shows the rider only while out for delivery, and only to the customer', async () => {
    db.order.findFirst.mockResolvedValueOnce(null);
    await expect(trackingFor('o', 'stranger', NOW)).rejects.toThrow('not found');

    db.order.findFirst.mockResolvedValueOnce({ status: 'ACCEPTED', rider: { lat: 6.5, lng: 3.3 }, branch: null });
    expect(await trackingFor('o', 'cust', NOW)).toEqual({ live: false, status: 'ACCEPTED' });

    db.order.findFirst.mockResolvedValueOnce({
      status: 'OUT_FOR_DELIVERY',
      pickedUpAt: NOW,
      rider: { lat: 6.5, lng: 3.35, lastSeenAt: new Date(NOW.getTime() - 60_000), vehicleType: 'Motorcycle', user: { name: 'Musa Bello' } },
      branch: { lat: 6.5, lng: 3.3, name: 'Main' }
    });
    const t = await trackingFor('o', 'cust', NOW);
    expect(t).toMatchObject({ live: true, rider: { name: 'Musa' }, position: { lat: 6.5, lng: 3.35 } });
    expect((t as { kmFromPickup: number }).kmFromPickup).toBeGreaterThan(5);
  });

  it('a stale position is not shown', async () => {
    db.order.findFirst.mockResolvedValueOnce({
      status: 'OUT_FOR_DELIVERY',
      pickedUpAt: NOW,
      rider: { lat: 6.5, lng: 3.35, lastSeenAt: new Date(NOW.getTime() - 60 * 60_000), vehicleType: null, user: { name: 'Musa' } },
      branch: null
    });
    expect(await trackingFor('o', 'cust', NOW)).toMatchObject({ live: true, position: null });
  });
});

describe('phone verification', () => {
  it('refuses non-Nigerian-mobile numbers and resends inside a minute', async () => {
    await expect(sendPhoneCode('u', '01 234 5678', NOW)).rejects.toThrow('Nigerian mobile');
    db.user.findUnique.mockResolvedValueOnce({ phoneOtpSentAt: new Date(NOW.getTime() - 10_000), phoneOtpHourStart: null, phoneOtpHourCount: 0 });
    await expect(sendPhoneCode('u', '0803 123 4567', NOW)).rejects.toThrow('Wait a minute');
  });

  it('caps codes per hour', async () => {
    db.user.findUnique.mockResolvedValueOnce({ phoneOtpSentAt: new Date(NOW.getTime() - 120_000), phoneOtpHourStart: new Date(NOW.getTime() - 600_000), phoneOtpHourCount: 5 });
    await expect(sendPhoneCode('u', '08031234567', NOW)).rejects.toThrow('Too many codes');
  });

  it('sends a hashed code and verifies it once', async () => {
    db.user.findUnique.mockResolvedValueOnce({ phoneOtpSentAt: null, phoneOtpHourStart: null, phoneOtpHourCount: 0 });
    sms.mockResolvedValueOnce(true);
    await expect(sendPhoneCode('u', '0803 123 4567', NOW)).resolves.toMatchObject({ phone: '+234 803 123 4567' });
    const stored = db.user.update.mock.calls[0][0].data;
    const code = (sms.mock.calls[0][1] as string).match(/\d{6}/)![0];
    expect(stored.phoneOtpHash).toBe(sha256(code));
    expect(stored.pendingPhone).toBe('2348031234567');

    db.user.findUnique.mockResolvedValueOnce({ pendingPhone: '2348031234567', phoneOtpHash: sha256(code), phoneOtpExpiresAt: new Date(NOW.getTime() + 60_000), phoneOtpAttempts: 0 });
    await expect(verifyPhoneCode('u', '000000' === code ? '111111' : '000000', NOW)).rejects.toThrow('not right');

    db.user.findUnique.mockResolvedValueOnce({ pendingPhone: '2348031234567', phoneOtpHash: sha256(code), phoneOtpExpiresAt: new Date(NOW.getTime() + 60_000), phoneOtpAttempts: 1 });
    await expect(verifyPhoneCode('u', code, NOW)).resolves.toMatchObject({ phone: '+234 803 123 4567' });
    expect(db.user.update.mock.calls.at(-1)![0].data).toMatchObject({ phoneVerifiedAt: NOW, phoneOtpHash: null });
  });

  it('expired codes and too many tries are refused', async () => {
    db.user.findUnique.mockResolvedValueOnce({ pendingPhone: 'x', phoneOtpHash: 'h', phoneOtpExpiresAt: new Date(NOW.getTime() - 1), phoneOtpAttempts: 0 });
    await expect(verifyPhoneCode('u', '123456', NOW)).rejects.toThrow('expired');
    db.user.findUnique.mockResolvedValueOnce({ pendingPhone: 'x', phoneOtpHash: 'h', phoneOtpExpiresAt: new Date(NOW.getTime() + 1000), phoneOtpAttempts: 5 });
    await expect(verifyPhoneCode('u', '123456', NOW)).rejects.toThrow('Too many');
  });
});
