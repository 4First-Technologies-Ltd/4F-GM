import { describe, expect, it, vi } from 'vitest';

// Data framework phase 2 rules. Prisma is mocked; the triggers and the collector were
// checked against a real Postgres 16.
vi.mock('../src/lib/prisma', () => ({ prisma: {} }));

describe('refill verification', () => {
  it('a size order should leave about that much gas in the cylinder', async () => {
    const { judgeRefill } = await import('../src/lib/refillVerification');
    expect(judgeRefill({ declaredKg: 12.5, loose: false, beforeKg: 1.2, afterKg: 12.4, comparable: true })).toMatchObject({ outcome: 'MATCHED', measuredKg: 12.4, differenceKg: -0.1 });
    expect(judgeRefill({ declaredKg: 12.5, loose: false, beforeKg: 1.2, afterKg: 11.2, comparable: true })).toMatchObject({ outcome: 'SHORT', differenceKg: -1.3 });
    expect(judgeRefill({ declaredKg: 6, loose: false, beforeKg: 0.5, afterKg: 6.9, comparable: true }).outcome).toBe('OVER');
  });

  it('a loose order compares the gas added', async () => {
    const { judgeRefill } = await import('../src/lib/refillVerification');
    expect(judgeRefill({ declaredKg: 4, loose: true, beforeKg: 2, afterKg: 6.05, comparable: true })).toMatchObject({ outcome: 'MATCHED', measuredKg: 4.05 });
    expect(judgeRefill({ declaredKg: 4, loose: true, beforeKg: null, afterKg: 6, comparable: true }).outcome).toBe('NO_READINGS');
  });

  it('never invents a number: no readings or not comparable say so', async () => {
    const { judgeRefill } = await import('../src/lib/refillVerification');
    expect(judgeRefill({ declaredKg: 12.5, loose: false, beforeKg: null, afterKg: null, comparable: true })).toMatchObject({ outcome: 'NO_READINGS', measuredKg: null, differenceKg: null });
    expect(judgeRefill({ declaredKg: 12.5, loose: false, beforeKg: 1, afterKg: 12.5, comparable: false })).toMatchObject({ outcome: 'NOT_COMPARABLE', differenceKg: null });
    expect(judgeRefill({ declaredKg: null, loose: false, beforeKg: 1, afterKg: 12.5, comparable: true }).outcome).toBe('NOT_COMPARABLE');
  });

  it('tolerance is the larger of 0.3 kg and 3 %', async () => {
    const { judgeRefill } = await import('../src/lib/refillVerification');
    expect(judgeRefill({ declaredKg: 50, loose: false, beforeKg: 0, afterKg: 48.6, comparable: true }).outcome).toBe('MATCHED'); // 1.4 ≤ 1.5
    expect(judgeRefill({ declaredKg: 50, loose: false, beforeKg: 0, afterKg: 48.4, comparable: true }).outcome).toBe('SHORT');
    expect(judgeRefill({ declaredKg: 3, loose: false, beforeKg: 0, afterKg: 2.75, comparable: true }).outcome).toBe('MATCHED'); // 0.25 ≤ 0.3
  });
});

describe('safety incidents', () => {
  it('a report is never confirmed without who inspected and what they found', async () => {
    const { statusProblem } = await import('../src/lib/safety');
    const none = { inspectedBy: null, findings: null, correctiveAction: null };
    for (const to of ['INSPECTED', 'CONFIRMED', 'UNCONFIRMED'] as const) expect(statusProblem(to, none)).toMatch(/who inspected/);
    expect(statusProblem('CONFIRMED', { ...none, inspectedBy: 'Engr. Bello', findings: 'Hose cracked at the clamp' })).toBeNull();
    expect(statusProblem('RESOLVED', none)).toMatch(/corrective action/);
    expect(statusProblem('UNDER_INVESTIGATION', none)).toBeNull();
  });

  it('reports need a real description and a known category', async () => {
    const { reportSchema } = await import('../src/lib/safety');
    expect(reportSchema.safeParse({ category: 'LEAK_SUSPECTED', severity: 'HIGH', description: 'smell' }).success).toBe(false);
    expect(reportSchema.safeParse({ category: 'NOT_A_THING', severity: 'HIGH', description: 'Strong smell of gas in the kitchen' }).success).toBe(false);
    expect(reportSchema.safeParse({ category: 'LEAK_SUSPECTED', severity: 'HIGH', description: 'Strong smell of gas in the kitchen', state: '' }).data?.state).toBeNull();
  });
});

describe('monitor calibration', () => {
  it('PASS or FAIL comes from the numbers, never typed', async () => {
    vi.doMock('../src/middleware/requireAdmin', () => ({ requireAdmin: vi.fn(), requireOperations: vi.fn() }));
    const { calibrationOutcome } = await import('../src/routes/admin/deviceRecords');
    expect(calibrationOutcome(10, 10.04, 0.05)).toEqual({ differenceKg: 0.04, result: 'PASS' });
    expect(calibrationOutcome(10, 9.9, 0.05)).toEqual({ differenceKg: -0.1, result: 'FAIL' });
  });
});

describe('customer profile', () => {
  it('household answers are bounded and optional', async () => {
    const { householdSchema } = await import('../src/lib/customerProfile');
    expect(householdSchema.safeParse({}).success).toBe(true);
    expect(householdSchema.safeParse({ householdSize: 5, cylinderSizesKg: [12.5, 6], primaryFuel: 'LPG', monthlySpendNaira: 30000 }).success).toBe(true);
    expect(householdSchema.safeParse({ householdSize: -1 }).success).toBe(false);
    expect(householdSchema.safeParse({ cylinderSizesKg: [0.1] }).success).toBe(false);
    expect(householdSchema.safeParse({ primaryFuel: 'NUCLEAR' }).success).toBe(false);
  });

  it('category and place: empty text clears, unknown category refused', async () => {
    const { customerFieldsSchema } = await import('../src/lib/customerProfile');
    expect(customerFieldsSchema.parse({ customerCategory: 'RESTAURANT', state: 'Lagos', lga: '' })).toEqual({ customerCategory: 'RESTAURANT', state: 'Lagos', lga: null });
    expect(customerFieldsSchema.safeParse({ customerCategory: 'SPACESHIP' }).success).toBe(false);
  });

  it('the sign-up channel comes from the request, source and campaign from the link', async () => {
    const { signupAttribution } = await import('../src/lib/customerProfile');
    const req = (ua: string) => ({ get: (h: string) => (h === 'user-agent' ? ua : undefined) }) as never;
    expect(signupAttribution(req('Mozilla/5.0'), { signupSource: 'instagram', signupCampaign: 'dec-promo' })).toEqual({ signupChannel: 'web', signupSource: 'instagram', signupCampaign: 'dec-promo' });
    expect(signupAttribution(req('okhttp/4'), {})).toEqual({ signupChannel: 'app', signupSource: null, signupCampaign: null });
    expect(signupAttribution(req(''), {}, 'guest_checkout').signupChannel).toBe('guest_checkout');
  });
});

describe('phase 2 catalogue', () => {
  it('every newly collected mandatory event is now collected', async () => {
    const { EVENT_BY_NAME } = await import('../src/lib/dataEvents');
    for (const n of ['device_installed', 'device_disconnected', 'device_reconnected', 'device_calibrated', 'gas_searched', 'supplier_viewed', 'accessory_viewed', 'accessory_added_to_cart', 'service_provider_viewed']) {
      expect(EVENT_BY_NAME.get(n)?.source, n).toBe('collector');
    }
    for (const n of ['cylinder_inspected', 'cylinder_refilled', 'listing_price_changed', 'refill_verified', 'safety_incident_confirmed']) expect(EVENT_BY_NAME.has(n), n).toBe(true);
    // Still honest about what is not built.
    expect(EVENT_BY_NAME.get('accessory_returned')?.source).toBe('not_collected');
    expect(EVENT_BY_NAME.get('service_quote_submitted')?.source).toBe('not_collected');
  });
});
