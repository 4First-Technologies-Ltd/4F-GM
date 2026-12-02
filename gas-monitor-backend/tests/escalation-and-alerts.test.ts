import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  order: { findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
  orderAlert: { create: vi.fn() },
  ticket: { findMany: vi.fn(), updateMany: vi.fn() }
}));
const telegram = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());
const cancel = vi.hoisted(() => vi.fn());
const email = vi.hoisted(() => vi.fn());
const urgent = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/opsBriefing', () => ({ sendTelegram: telegram }));
vi.mock('../src/lib/settings', () => ({
  getOrCreateSettings: vi.fn().mockResolvedValue({ vendorReminderAfterMin: 5, vendorUrgentAfterMin: 10, vendorAutoCancelAfterMin: 30 })
}));
vi.mock('../src/lib/dispatch', () => ({
  shortId: (id: string) => id.slice(0, 8).toUpperCase(),
  notifyUsers: notify,
  cancelPaidOrder: cancel,
  vendorPeople: vi.fn().mockResolvedValue(['owner', 'manager'])
}));
vi.mock('../src/lib/email', () => ({ sendVendorOrderWaitingEmail: email }));
vi.mock('../src/lib/vendorAlerts', () => ({ alertVendorUrgently: urgent }));
vi.mock('../src/lib/gateways', () => ({ GatewayError: class extends Error {}, getGateway: vi.fn() }));

const { escalationStep, runVendorEscalation } = await import('../src/lib/vendorEscalation');
const { eventsOf, runOrderAlerts } = await import('../src/lib/orderAlerts');
const { runTicketSlaAlerts } = await import('../src/lib/ticketSla');
const { nigerianMobile } = await import('../src/lib/phone');

const NOW = new Date('2026-12-02T12:00:00Z');
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const S = { reminderAfterMin: 5, urgentAfterMin: 10, autoCancelAfterMin: 30 };

beforeEach(() => {
  vi.clearAllMocks();
  telegram.mockResolvedValue(null);
});

describe('vendor escalation', () => {
  const o = (paid: number, over: Record<string, unknown> = {}) => ({ confirmedAt: minsAgo(paid), vendorRemindedAt: null, vendorUrgedAt: null, ...over });

  it('reminds, then urges, then cancels, each once', () => {
    expect(escalationStep(o(3), S, NOW)).toBeNull();
    expect(escalationStep(o(6), S, NOW)).toBe('REMIND');
    expect(escalationStep(o(6, { vendorRemindedAt: minsAgo(1) }), S, NOW)).toBeNull();
    expect(escalationStep(o(12, { vendorRemindedAt: minsAgo(6) }), S, NOW)).toBe('URGE');
    // A reminder that was skipped (job was down) is not sent after the urgent one.
    expect(escalationStep(o(12, { vendorUrgedAt: minsAgo(1) }), S, NOW)).toBeNull();
    expect(escalationStep(o(31, { vendorRemindedAt: minsAgo(25), vendorUrgedAt: minsAgo(20) }), S, NOW)).toBe('CANCEL');
  });

  it('a step set to 0 is off', () => {
    expect(escalationStep(o(60), { reminderAfterMin: 0, urgentAfterMin: 0, autoCancelAfterMin: 0 }, NOW)).toBeNull();
    expect(escalationStep(o(60), { ...S, autoCancelAfterMin: 0 }, NOW)).toBe('URGE');
  });

  it('urging claims the step, alerts the vendor in-app, by email and by phone', async () => {
    db.order.findMany.mockResolvedValue([
      {
        id: 'order-1abc',
        vendorId: 'v1',
        branchId: 'b1',
        confirmedAt: minsAgo(12),
        vendorRemindedAt: minsAgo(7),
        vendorUrgedAt: null,
        supplierName: 'Gasco',
        vendor: { businessName: 'Gasco', phone: '08031234567', user: { email: 'owner@gasco.ng' } },
        branch: { phone: '08039999999' }
      }
    ]);
    db.order.updateMany.mockResolvedValue({ count: 1 });
    const r = await runVendorEscalation(NOW);
    expect(r.urged).toBe(1);
    expect(db.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'order-1abc', status: 'CONFIRMED', vendorUrgedAt: null },
      data: { vendorUrgedAt: NOW }
    });
    expect(notify).toHaveBeenCalledWith(['owner', 'manager'], 'Urgent: order still waiting', expect.stringContaining('cancelled in 18 minutes'), 'order-1abc');
    expect(email).toHaveBeenCalledWith(expect.objectContaining({ to: 'owner@gasco.ng', minutesWaiting: 12 }));
    expect(urgent).toHaveBeenCalledWith(expect.objectContaining({ phones: ['08039999999', '08031234567'] }));
  });

  it('a vendor who accepted at the same moment wins (claim fails, nothing sent)', async () => {
    db.order.findMany.mockResolvedValue([{ id: 'o2', vendorId: 'v1', branchId: null, confirmedAt: minsAgo(6), vendorRemindedAt: null, vendorUrgedAt: null }]);
    db.order.updateMany.mockResolvedValue({ count: 0 });
    await runVendorEscalation(NOW);
    expect(notify).not.toHaveBeenCalled();
  });

  it('cancels through the refund-ticket path', async () => {
    db.order.findMany.mockResolvedValue([{ id: 'o3', vendorId: 'v1', branchId: null, confirmedAt: minsAgo(31), vendorRemindedAt: minsAgo(26), vendorUrgedAt: minsAgo(21) }]);
    cancel.mockResolvedValue({ ok: true });
    expect((await runVendorEscalation(NOW)).cancelled).toBe(1);
    expect(cancel).toHaveBeenCalledWith('o3', {}, expect.objectContaining({ by: 'system', from: ['CONFIRMED'] }));
  });
});

describe('order alerts', () => {
  const base = {
    status: 'CONFIRMED',
    paystackStatus: 'success',
    riderId: null,
    confirmedAt: null,
    acceptedAt: null,
    assignedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    updatedAt: minsAgo(60)
  };
  const since = minsAgo(15);

  it('reads events from the lifecycle timestamps', () => {
    expect(eventsOf({ ...base, confirmedAt: minsAgo(1) }, since)).toEqual(['PAID']);
    expect(eventsOf({ ...base, riderId: 'r1', assignedAt: minsAgo(2), acceptedAt: minsAgo(3) }, since)).toEqual(['ACCEPTED', 'RIDER_ASSIGNED']);
    expect(eventsOf({ ...base, deliveredAt: minsAgo(60) }, since)).toEqual([]);
  });

  it('announces paid cancellations, not expired checkouts', () => {
    const cancelled = { ...base, status: 'CANCELLED', confirmedAt: minsAgo(40), updatedAt: minsAgo(1) };
    expect(eventsOf(cancelled, since)).toEqual(['CANCELLED']);
    expect(eventsOf({ ...cancelled, confirmedAt: null, paystackStatus: 'expired_unpaid' }, since)).toEqual([]);
  });

  it('posts each event once, without customer details', async () => {
    db.order.findMany.mockResolvedValue([{ ...base, id: 'abcdef123456', confirmedAt: minsAgo(1), totalAmount: 15000, supplierName: 'Gas & Co', branch: { name: 'Main branch', isMain: true } }]);
    db.orderAlert.create.mockResolvedValueOnce({});
    expect(await runOrderAlerts(NOW)).toBe(1);
    const text = telegram.mock.calls[0][0] as string;
    expect(text).toContain('#ABCDEF12');
    expect(text).toContain('Gas &amp; Co');
    expect(text).toContain('₦15,000');
    // Second pass: the unique row exists, so nothing is posted.
    db.orderAlert.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    telegram.mockClear();
    expect(await runOrderAlerts(NOW)).toBe(0);
    expect(telegram).not.toHaveBeenCalled();
  });
});

describe('ticket first-response alerts', () => {
  it('claims each overdue ticket once and posts without the subject', async () => {
    db.ticket.findMany.mockResolvedValue([
      { id: 't1', number: 12, priority: 'HIGH', category: 'PAYMENT', slaDueAt: minsAgo(30), assigneeName: null },
      { id: 't2', number: 13, priority: 'LOW', category: 'OTHER', slaDueAt: minsAgo(5), assigneeName: 'Ada' }
    ]);
    db.ticket.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await runTicketSlaAlerts(NOW)).toBe(1);
    const text = telegram.mock.calls[0][0] as string;
    expect(text).toContain('#12');
    expect(text).toContain('30 min past');
    expect(text).not.toContain('#13');
  });
});

describe('phone numbers', () => {
  it('normalises Nigerian mobiles and refuses anything else', () => {
    expect(nigerianMobile('0803 123 4567')).toBe('2348031234567');
    expect(nigerianMobile('+234 803 123 4567')).toBe('2348031234567');
    expect(nigerianMobile('8031234567')).toBe('2348031234567');
    expect(nigerianMobile('01 234 5678')).toBeNull();
    expect(nigerianMobile('')).toBeNull();
  });
});
