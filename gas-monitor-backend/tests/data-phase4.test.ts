import { describe, expect, it, vi } from 'vitest';

// Data framework phase 4 (forecasts): the rules and the accuracy measures. Prisma is mocked;
// making and checking forecasts was run against a real Postgres 16.
vi.mock('../src/lib/prisma', () => ({ prisma: {} }));

describe('forecast rules', () => {
  it('gas running out: net kg over median daily use, with a range from quieter and busier days', async () => {
    const { depletionRule } = await import('../src/lib/forecasts');
    const f = depletionRule(6, [0.3, 0.4, 0.5, 0.5, 0.6, 0.7, 0.5, 0.4, 0.6, 0.5]);
    expect(f).toMatchObject({ days: 12, confidence: 'HIGH' });
    expect(f!.low!).toBeLessThan(12);
    expect(f!.high!).toBeGreaterThan(12);
    expect(depletionRule(6, [0.5, 0.5])).toBeNull(); // too little history
    expect(depletionRule(6, [0, 0, 0, 0])).toBeNull(); // not being used: no date
    expect(depletionRule(0, [0.5, 0.5, 0.5])).toBeNull();
  });

  it('next refill: own gaps first, else everyone\'s, else nothing', async () => {
    const { refillRule } = await import('../src/lib/forecasts');
    expect(refillRule([30, 28, 32], 40)).toMatchObject({ days: 30, basis: 'own', confidence: 'MEDIUM' });
    expect(refillRule([25], 40)).toMatchObject({ days: 25, low: null, confidence: 'LOW' });
    expect(refillRule([], 40)).toMatchObject({ days: 40, basis: 'everyone', confidence: 'LOW' });
    expect(refillRule([], null)).toBeNull();
  });

  it('churn: the more overdue against their usual gap, the higher the chance', async () => {
    const { churnRule } = await import('../src/lib/forecasts');
    expect(churnRule(20, 30).probability).toBe(0.1);
    expect(churnRule(40, 30).probability).toBe(0.3);
    expect(churnRule(50, 30).probability).toBe(0.5);
    expect(churnRule(70, 30).probability).toBe(0.7);
    expect(churnRule(120, 30).probability).toBe(0.9);
  });

  it('stock: units left over the recent daily rate; nothing sold, no date', async () => {
    const { stockoutRule } = await import('../src/lib/forecasts');
    expect(stockoutRule(10, 28)).toMatchObject({ days: 10, perDay: 1 });
    expect(stockoutRule(10, 0)).toBeNull();
  });

  it('demand: mean of the last four weeks, needs all four', async () => {
    const { demandRule } = await import('../src/lib/forecasts');
    expect(demandRule([10, 12, 14, 16])).toMatchObject({ value: 13, low: 10, high: 16 });
    expect(demandRule([10, 12, 14])).toBeNull();
  });
});

describe('accuracy', () => {
  const row = (predicted: number, actual: number | null, low: number | null = null, high: number | null = null, status = 'RESOLVED') => ({
    status, predictedValue: predicted, actualValue: actual, error: actual == null ? null : actual - predicted, lowValue: low, highValue: high
  });

  it('day forecasts: mean absolute error, bias and how often the outcome fell in the range', async () => {
    const { performanceOf } = await import('../src/lib/forecasts');
    const p = performanceOf('DEPLETION', [row(10, 12, 8, 14), row(10, 7, 8, 14), row(5, null, null, null, 'OPEN'), row(5, null, null, null, 'EXPIRED')]);
    expect(p).toMatchObject({ resolved: 2, open: 1, expired: 1, maeDays: 2.5, biasDays: -0.5, inRange: 50 });
  });

  it('churn: Brier score and hit rate', async () => {
    const { performanceOf } = await import('../src/lib/forecasts');
    const p = performanceOf('CHURN', [row(0.9, 1), row(0.1, 0), row(0.7, 0)]);
    expect(p.brier).toBeCloseTo((0.01 + 0.01 + 0.49) / 3, 3);
    expect(p.hitRate).toBeCloseTo(66.7, 1);
  });

  it('demand: mean absolute percentage error over weeks with any actual', async () => {
    const { performanceOf } = await import('../src/lib/forecasts');
    expect(performanceOf('DEMAND_ORDERS', [row(10, 8), row(10, 12), row(5, 0)]).mape).toBe(20.8);
  });
});
