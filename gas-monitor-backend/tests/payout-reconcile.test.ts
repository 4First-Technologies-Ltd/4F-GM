import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ payouts: vi.fn(), riders: vi.fn() }));
const paystack = vi.hoisted(() => ({ verifyTransfer: vi.fn() }));
const apply = vi.hoisted(() => ({ vendor: vi.fn(), rider: vi.fn() }));

vi.mock('../src/lib/prisma', () => ({ prisma: { payout: { findMany: db.payouts }, riderEarning: { findMany: db.riders } } }));
vi.mock('../src/lib/paystack', () => paystack);
vi.mock('../src/lib/payouts', () => ({ applyTransferStatus: apply.vendor }));
vi.mock('../src/lib/riderPayouts', () => ({ applyRiderTransferStatus: apply.rider }));

import { reconcileProcessingTransfers } from '../src/lib/payoutReconcile';

beforeEach(() => {
  vi.resetAllMocks();
  db.payouts.mockResolvedValue([]);
  db.riders.mockResolvedValue([]);
});

describe('reconcileProcessingTransfers', () => {
  it('settles vendor payouts and rider pay that Paystack has completed', async () => {
    db.payouts.mockResolvedValue([{ id: 'p1', reference: 'payout_1' }]);
    db.riders.mockResolvedValue([{ id: 'r1', reference: 'rider_1' }]);
    paystack.verifyTransfer.mockResolvedValue({ status: 'success', transfer_code: 'TRF_1' });
    apply.vendor.mockResolvedValue({ status: 'PAID' });
    apply.rider.mockResolvedValue({ status: 'PAID' });

    expect(await reconcileProcessingTransfers()).toBe(2);
    expect(apply.vendor).toHaveBeenCalledWith('p1', 'success', 'TRF_1');
    expect(apply.rider).toHaveBeenCalledWith('r1', 'success', 'TRF_1');
  });

  it('leaves a transfer alone when Paystack has no record of it, and carries on past errors', async () => {
    db.payouts.mockResolvedValue([
      { id: 'p1', reference: 'unknown' },
      { id: 'p2', reference: 'unreachable' },
      { id: 'p3', reference: 'done' }
    ]);
    paystack.verifyTransfer.mockImplementation(async (ref: string) => {
      if (ref === 'unreachable') throw new Error('timeout');
      return ref === 'done' ? { status: 'success', transfer_code: 'TRF_3' } : null;
    });
    apply.vendor.mockResolvedValue({ status: 'PAID' });

    expect(await reconcileProcessingTransfers()).toBe(1);
    expect(apply.vendor).toHaveBeenCalledTimes(1);
    expect(apply.vendor).toHaveBeenCalledWith('p3', 'success', 'TRF_3');
  });
});
