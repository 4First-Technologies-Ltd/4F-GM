import { describe, expect, it, vi } from 'vitest';

// Data Collation Framework phase 1: event mapping, catalogue, KPI definitions, dictionary.
// Prisma is mocked (none of these touch the database); the collector itself was checked
// against a real Postgres.
vi.mock('../src/lib/prisma', () => ({ prisma: {} }));

const base = {
  id: 'o1', consumerId: 'c1', vendorId: 'v1', branchId: 'b1', riderId: 'r1', status: 'DELIVERED',
  createdAt: new Date('2026-12-01T09:00:00Z'), updatedAt: new Date('2026-12-01T11:00:00Z'),
  confirmedAt: new Date('2026-12-01T09:05:00Z'), acceptedAt: new Date('2026-12-01T09:10:00Z'),
  assignedAt: new Date('2026-12-01T09:20:00Z'), pickedUpAt: new Date('2026-12-01T09:40:00Z'), deliveredAt: new Date('2026-12-01T10:15:00Z'),
  totalAmount: 27000, deliveryFee: 2000, discountAmount: 0, paymentProvider: 'PAYSTACK', paystackRef: '4FG-o1', paystackStatus: 'success',
  cylinderSize: '12.5 kg × 2', quantity: 1, branch: { state: 'Lagos', city: 'Ikeja' }, listing: { kind: 'GAS' },
  items: [{ kind: 'GAS', label: '12.5kg', quantity: 2, lineTotal: 25000 }]
};
const named = (evs: { name: string; at: Date | null | undefined }[]) => evs.filter((e) => e.at).map((e) => e.name).sort();

describe('orderEvents', () => {
  it('a delivered gas order tells its whole story, with the place and the kg', async () => {
    const { orderEvents } = await import('../src/lib/dataCollector');
    const evs = orderEvents(base);
    expect(named(evs)).toEqual([
      'delivery_accepted', 'delivery_assigned', 'delivery_completed', 'delivery_in_transit', 'delivery_picked_up',
      'gas_order_accepted', 'gas_order_completed', 'gas_order_created', 'gas_order_delivered', 'gas_order_dispatched',
      'gas_payment_confirmed', 'gas_refill_confirmed', 'payment_confirmed', 'payment_initiated'
    ]);
    const created = evs.find((e) => e.name === 'gas_order_created')!;
    expect(created).toMatchObject({ customerId: 'c1', actorType: 'CUSTOMER', state: 'Lagos', city: 'Ikeja', entityType: 'order', entityId: 'o1', key: 'o1' });
    expect((created.properties as any).gasKg).toBe(25);
    expect(evs.find((e) => e.name === 'gas_refill_confirmed')!.at).toEqual(base.deliveredAt);
  });

  it('an order never paid: created, payment failed, cancelled; nothing that did not happen', async () => {
    const { orderEvents } = await import('../src/lib/dataCollector');
    const evs = orderEvents({ ...base, status: 'CANCELLED', confirmedAt: null, acceptedAt: null, assignedAt: null, pickedUpAt: null, deliveredAt: null, paystackStatus: 'expired_unpaid' });
    expect(named(evs)).toEqual(['gas_order_cancelled', 'gas_order_created', 'payment_failed', 'payment_initiated']);
  });

  it('a rider-held order cancelled before delivery is a failed delivery', async () => {
    const { orderEvents } = await import('../src/lib/dataCollector');
    const evs = orderEvents({ ...base, status: 'CANCELLED', pickedUpAt: null, deliveredAt: null });
    expect(named(evs)).toContain('delivery_failed');
    expect(named(evs)).not.toContain('gas_refill_confirmed');
  });

  it('4FG Monitor sales and accessory lines get their own events', async () => {
    const { orderEvents } = await import('../src/lib/dataCollector');
    const monitor = named(orderEvents({ ...base, vendorId: null, items: [], listing: null }));
    expect(monitor.filter((n) => n.startsWith('monitor_'))).toEqual(['monitor_order_created', 'monitor_order_delivered', 'monitor_order_paid']);
    expect(monitor.some((n) => n.startsWith('gas_'))).toBe(false);
    const mixed = named(orderEvents({ ...base, items: [...base.items, { kind: 'ACCESSORY', label: 'Regulator', quantity: 1, lineTotal: 5000 }] }));
    expect(mixed).toContain('accessory_purchased');
    expect(mixed).toContain('gas_order_created');
    const accessoryOnly = named(orderEvents({ ...base, items: [{ kind: 'ACCESSORY', label: 'Hose', quantity: 1, lineTotal: 3000 }] }));
    expect(accessoryOnly.some((n) => n.startsWith('gas_'))).toBe(false);
  });

  it('every event the collector writes is in the catalogue', async () => {
    const { orderEvents } = await import('../src/lib/dataCollector');
    const { EVENT_BY_NAME } = await import('../src/lib/dataEvents');
    const all = [
      ...orderEvents(base),
      ...orderEvents({ ...base, status: 'CANCELLED', confirmedAt: null, deliveredAt: null }),
      ...orderEvents({ ...base, vendorId: null, items: [], listing: null }),
      ...orderEvents({ ...base, items: [{ kind: 'ACCESSORY', label: 'Hose', quantity: 1, lineTotal: 3000 }] })
    ];
    for (const e of all) expect(EVENT_BY_NAME.has(e.name), e.name).toBe(true);
  });
});

describe('catalogue', () => {
  it('names are unique, snake_case, and uncollected ones say why', async () => {
    const { EVENT_CATALOG } = await import('../src/lib/dataEvents');
    const names = EVENT_CATALOG.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const e of EVENT_CATALOG) {
      expect(e.name).toMatch(/^[a-z][a-z0-9_]+$/);
      expect(e.note.length).toBeGreaterThan(5);
    }
    // The framework's mandatory list (§25.1) is all there.
    for (const n of ['customer_registered', 'device_reading_received', 'gas_refill_confirmed', 'accessory_returned', 'service_quote_submitted', 'delivery_failed', 'settlement_completed']) {
      expect(names).toContain(n);
    }
  });
});

describe('KPI definitions', () => {
  it('each has a formula and a source, and any without a value says why', async () => {
    const { KPI_DEFS } = await import('../src/lib/dataKpis');
    expect(new Set(KPI_DEFS.map((k) => k.id)).size).toBe(KPI_DEFS.length);
    for (const k of KPI_DEFS) {
      expect(k.formula, k.id).toBeTruthy();
      expect(k.source, k.id).toBeTruthy();
    }
    // Market sizing never shows a number until it rests on a recorded source.
    for (const id of ['market_tam', 'market_sam', 'market_som']) expect(KPI_DEFS.find((k) => k.id === id)?.note).toMatch(/source/);
  });
});

describe('data dictionary', () => {
  it('is generated from the schema and marks secrets and personal details', async () => {
    const { dictionary } = await import('../src/lib/dataRegister');
    const models = dictionary();
    const events = models.find((m) => m.table === 'data_events')!;
    expect(events.fields.map((f) => f.name)).toContain('classification');
    const user = models.find((m) => m.model === 'User')!;
    expect(user.fields.find((f) => f.name === 'password')!.sensitivity).toBe('restricted');
    expect(user.fields.find((f) => f.name === 'email')!.sensitivity).toBe('personal');
    // Relations are left out: columns only.
    expect(user.fields.some((f) => f.name === 'orders')).toBe(false);
  });
});
