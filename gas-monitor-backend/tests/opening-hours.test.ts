import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  order: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  gasListing: { findFirst: vi.fn() }
}));
const verify = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/dispatch', () => ({ afterOrderPaid: vi.fn() }));
vi.mock('../src/lib/gateways', () => ({
  GatewayError: class GatewayError extends Error {},
  getGateway: () => ({ id: 'PAYSTACK', verify })
}));
vi.mock('../src/lib/settings', () => ({ getOrCreateSettings: vi.fn() }));

const { branchAvailability, weekSummary, openingHoursSchema, formatTime } = await import('../src/lib/openingHours');
const { expireUnpaidOrders, EXPIRED_STATUS } = await import('../src/lib/orderPayment');
const { priceListingOrder, PricingError } = await import('../src/lib/pricing');

// 2026-12-02 is a Wednesday. Lagos is UTC+1.
const lagos = (hhmm: string, date = '2026-12-02') => new Date(`${date}T${hhmm}:00+01:00`);
const weekdays = { mon: { open: '08:00', close: '18:00' }, tue: { open: '08:00', close: '18:00' }, wed: { open: '08:00', close: '18:00' }, sun: null };

describe('opening hours', () => {
  it('no hours means open all day (branches from before hours existed)', () => {
    expect(branchAvailability({ openingHours: null }, lagos('03:00')).openNow).toBe(true);
    // Junk in the column is treated the same, never as closed.
    expect(branchAvailability({ openingHours: { foo: 'bar' } }, lagos('03:00')).openNow).toBe(true);
  });

  it('open inside the hours, closed outside, in Lagos time', () => {
    expect(branchAvailability({ openingHours: weekdays }, lagos('09:00'))).toMatchObject({ openNow: true, label: 'Open until 6pm' });
    const evening = branchAvailability({ openingHours: weekdays }, lagos('18:00'));
    expect(evening).toMatchObject({ openNow: false, status: 'CLOSED' });
    // Thursday is not listed, so it is open all day.
    expect(evening.opensAt).toBe('tomorrow');
    const early = branchAvailability({ openingHours: weekdays }, lagos('07:30'));
    expect(early).toMatchObject({ openNow: false, opensAt: '8am' });
  });

  it('a day set to null is closed all day and the next opening is named', () => {
    const sunday = branchAvailability({ openingHours: weekdays }, lagos('12:00', '2026-12-06'));
    expect(sunday).toMatchObject({ openNow: false, opensAt: '8am tomorrow' });
  });

  it('hours that run past midnight stay open into the next day', () => {
    const late = { fri: { open: '18:00', close: '02:00' }, sat: null };
    expect(branchAvailability({ openingHours: late }, lagos('23:00', '2026-12-04')).openNow).toBe(true);
    expect(branchAvailability({ openingHours: late }, lagos('01:30', '2026-12-05')).openNow).toBe(true);
    expect(branchAvailability({ openingHours: late }, lagos('02:30', '2026-12-05')).openNow).toBe(false);
  });

  it('the pause switch wins over the hours', () => {
    expect(branchAvailability({ openingHours: null, acceptingOrders: false }, lagos('12:00'))).toMatchObject({
      status: 'PAUSED',
      openNow: false
    });
  });

  it('validates input and formats times', () => {
    expect(openingHoursSchema.safeParse({ mon: { open: '8am', close: '18:00' } }).success).toBe(false);
    expect(openingHoursSchema.safeParse({ funday: null }).success).toBe(false);
    expect(openingHoursSchema.safeParse({ mon: { open: '08:00', close: '08:00' } }).success).toBe(false);
    expect(formatTime('18:30')).toBe('6:30pm');
    expect(formatTime('00:00')).toBe('12 midnight');
    expect(weekSummary(weekdays)?.find((d) => d.day === 'Sun')?.hours).toBe('Closed');
    expect(weekSummary(weekdays)?.find((d) => d.day === 'Thu')?.hours).toBe('Open all day');
  });

  it('refuses an order from a closed branch on the server', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(lagos('20:00'));
    db.gasListing.findFirst.mockResolvedValue({
      id: 'l1',
      vendorId: 'v1',
      branchId: 'b1',
      pricePerKg: 1000,
      cylinderSizes: ['12.5kg'],
      otherSizes: null,
      sellsLoose: false,
      vendor: { businessName: 'Gasco' },
      branch: { openingHours: weekdays, acceptingOrders: true }
    });
    const err = await priceListingOrder('l1', '12.5kg', 1).catch((e) => e);
    expect(err).toBeInstanceOf(PricingError);
    expect(err.status).toBe(409);
    expect(err.message).toBe('Gasco is closed right now. It opens tomorrow.');
    vi.setSystemTime(lagos('10:00'));
    await expect(priceListingOrder('l1', '12.5kg', 1)).resolves.toMatchObject({ unitPrice: 12500 });
    vi.useRealTimers();
  });
});

describe('unpaid order expiry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.order.updateMany.mockResolvedValue({ count: 1 });
  });

  const order = (over: Record<string, unknown> = {}) => ({
    id: 'o1',
    paymentProvider: 'PAYSTACK',
    paystackRef: '4FG-o1',
    totalAmount: 15000,
    createdAt: new Date(Date.now() - 2 * 60 * 60_000),
    ...over
  });

  it('cancels an order the gateway says was never paid', async () => {
    db.order.findMany.mockResolvedValue([order()]);
    verify.mockResolvedValue({ state: 'pending' });
    expect(await expireUnpaidOrders()).toBe(1);
    expect(db.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', status: 'PENDING' },
      data: { status: 'CANCELLED', paystackStatus: EXPIRED_STATUS }
    });
  });

  it('confirms instead when the payment went through', async () => {
    db.order.findMany.mockResolvedValue([order()]);
    verify.mockResolvedValue({ state: 'paid' });
    db.order.findUnique.mockResolvedValue({ id: 'o1' });
    expect(await expireUnpaidOrders()).toBe(0);
    expect(db.order.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'CONFIRMED' });
  });

  it('leaves the order alone when the gateway cannot answer', async () => {
    const { GatewayError } = await import('../src/lib/gateways');
    db.order.findMany.mockResolvedValue([order()]);
    verify.mockRejectedValue(new GatewayError('down'));
    expect(await expireUnpaidOrders()).toBe(0);
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it('cancels an order that never got a payment reference', async () => {
    db.order.findMany.mockResolvedValue([order({ paystackRef: null })]);
    expect(await expireUnpaidOrders()).toBe(1);
    expect(verify).not.toHaveBeenCalled();
  });

  it('only looks at orders older than the TTL (60 min default, 30 min floor)', async () => {
    process.env.ORDER_PENDING_TTL_MIN = '5';
    db.order.findMany.mockResolvedValue([]);
    const now = new Date('2026-12-02T12:00:00Z');
    await expireUnpaidOrders(now);
    expect(db.order.findMany.mock.calls[0][0].where.createdAt.lt).toEqual(new Date(now.getTime() - 60 * 60_000));
    delete process.env.ORDER_PENDING_TTL_MIN;
  });
});
