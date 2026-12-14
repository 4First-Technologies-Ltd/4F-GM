import { describe, expect, it, vi } from 'vitest';

// Data framework phase 3 (market intelligence) rules. Prisma is mocked; the routes and
// calculations were run against a real Postgres 16.
vi.mock('../src/lib/prisma', () => ({ prisma: {} }));

const ok = {
  units: 1000, unitsPointId: 'p1', valuePerUnit: 10, valueAssumption: null,
  valuePointId: 'p2', serviceableShare: 0.5, serviceableReason: 'Lagos and Abuja only', obtainableShare: 0.1, obtainableReason: 'Two sales staff'
};

describe('market models', () => {
  it('no source and no assumption, no figure', async () => {
    const { modelProblem } = await import('../src/lib/marketIntel');
    expect(modelProblem(ok)).toBeNull();
    expect(modelProblem({ ...ok, unitsPointId: null })).toMatch(/number of units/);
    expect(modelProblem({ ...ok, unitsPointId: null, unitsAssumption: 'Half of 2023 census households in Lagos' })).toBeNull();
    expect(modelProblem({ ...ok, valuePointId: null, valueAssumption: '  ' })).toMatch(/value per unit/);
    expect(modelProblem({ ...ok, serviceableReason: '' })).toMatch(/serviceable share/);
    expect(modelProblem({ ...ok, obtainableReason: '' })).toMatch(/obtainable share/);
    expect(modelProblem({ ...ok, serviceableShare: 1.5 })).toMatch(/between 0 and 1/);
  });

  it('TAM = units × value; SAM and SOM are shares; the basis says how much is assumed', async () => {
    const { modelFigures } = await import('../src/lib/marketIntel');
    expect(modelFigures(ok)).toEqual({ tam: 10000, sam: 5000, som: 500, basis: 'EXTERNAL' });
    expect(modelFigures({ ...ok, valuePointId: null }).basis).toBe('PARTLY_ASSUMED');
    expect(modelFigures({ ...ok, unitsPointId: null, valuePointId: null }).basis).toBe('ASSUMED');
  });
});

describe('supplier concentration', () => {
  it('HHI: one supplier = 10,000; four equal = 2,500; nothing = null', async () => {
    const { hhi } = await import('../src/lib/marketIntel');
    expect(hhi([50])).toBe(10000);
    expect(hhi([10, 10, 10, 10])).toBe(2500);
    expect(hhi([])).toBeNull();
  });
});

describe('phase 3 KPIs', () => {
  it('market figures come from models and say so', async () => {
    const { KPI_DEFS } = await import('../src/lib/dataKpis');
    for (const id of ['market_tam', 'market_sam', 'market_som']) {
      const k = KPI_DEFS.find((x) => x.id === id)!;
      expect(k.source).toMatch(/market_models/);
      expect(k.classification).toBe('EXTERNAL');
    }
    expect(KPI_DEFS.find((k) => k.id === 'cac')!.source).toMatch(/marketing_spend/);
  });
});
