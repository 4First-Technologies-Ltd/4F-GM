import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({ prisma: {} }));
vi.setConfig({ testTimeout: 30_000 });

import { MAX_BODY, MAX_TITLE, TOURS, effectiveSteps, findTour, progressCounts, readOverrides } from '../src/lib/tours';

describe('tour catalogue', () => {
  it('has unique ids and every step has wording', () => {
    expect(new Set(TOURS.map((t) => t.id)).size).toBe(TOURS.length);
    for (const t of TOURS) {
      expect(t.steps.length).toBeGreaterThan(1);
      for (const s of t.steps) {
        expect(s.title.length).toBeGreaterThan(0);
        expect(s.title.length).toBeLessThanOrEqual(MAX_TITLE);
        expect(s.body.length).toBeLessThanOrEqual(MAX_BODY);
      }
    }
    expect(findTour('nope')).toBeUndefined();
  });
});

describe('admin wording', () => {
  const def = findTour('rider.home')!;

  it('lays admin wording over the defaults, step by step', () => {
    const at = def.steps.findIndex((x) => x.target === 'rider.online');
    const overrides = def.steps.map((_, i) => (i === at ? { title: ' Go live ', body: 'Tap to start.' } : null));
    const steps = effectiveSteps(def, overrides);
    expect(steps[0].title).toBe(def.steps[0].title);
    expect(steps[at]).toMatchObject({ title: 'Go live', body: 'Tap to start.', target: 'rider.online' });
    expect(steps).toHaveLength(def.steps.length);
  });

  it('ignores malformed overrides and keeps the targets', () => {
    expect(readOverrides('junk', 3)).toEqual([null, null, null]);
    expect(readOverrides([{ title: 'x' }, { title: '', body: 'y' }, 5], 3)).toEqual([null, null, null]);
    expect(readOverrides([{ title: 'a'.repeat(500), body: 'b' }], 1)[0]!.title).toHaveLength(MAX_TITLE);
  });
});

describe('restart for everyone', () => {
  const restart = new Date('2026-12-20T00:00:00Z');
  it('counts progress only from after the restart', () => {
    expect(progressCounts(null, null)).toBe(false);
    expect(progressCounts({ startedAt: new Date('2026-12-01T00:00:00Z') }, null)).toBe(true);
    expect(progressCounts({ startedAt: new Date('2026-12-01T00:00:00Z') }, restart)).toBe(false);
    expect(progressCounts({ startedAt: new Date('2026-12-21T00:00:00Z') }, restart)).toBe(true);
  });
});

describe('screen tours', () => {
  it('has a tour for each screen the app can point at, with unique targets per tour', () => {
    for (const id of ['consumer.cart', 'consumer.order', 'vendor.listings', 'vendor.earnings', 'vendor.branches', 'vendor.team', 'rider.earnings', 'rider.delivery', 'manager.stock']) {
      const t = findTour(id);
      expect(t, id).toBeTruthy();
      const targets = t!.steps.map((s) => s.target).filter(Boolean);
      expect(new Set(targets).size).toBe(targets.length);
    }
  });

  it('never makes a step with no target optional', () => {
    for (const t of TOURS) for (const s of t.steps) if (s.optional) expect(s.target).toBeTruthy();
  });
});
