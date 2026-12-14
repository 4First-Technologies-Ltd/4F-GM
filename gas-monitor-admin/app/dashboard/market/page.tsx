'use client';

import { useState } from 'react';
import { ForbiddenState } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { ModelsTab, SummaryTab } from './models';
import { DatasetsTab } from './datasets';
import { AffordabilityTab, ConsumptionTab, GeographyTab, PricesTab } from './ours';
import { OpportunitiesTab, SpendTab } from './opportunities';

/**
 * Market intelligence (data framework phase 3; backend routes/admin/market.ts).
 * External figures (datasets, models) are kept apart from what our own records show.
 */
const TABS = [
  { id: 'summary', label: 'TAM / SAM / SOM' },
  { id: 'models', label: 'Models' },
  { id: 'datasets', label: 'Datasets' },
  { id: 'geography', label: 'By state' },
  { id: 'prices', label: 'Prices' },
  { id: 'affordability', label: 'Affordability' },
  { id: 'consumption', label: 'Consumption' },
  { id: 'opportunities', label: 'Opportunities' },
  { id: 'spend', label: 'Marketing spend' }
] as const;
type Tab = (typeof TABS)[number]['id'];

export default function MarketPage() {
  const canRead = usePermission('market.read');
  const [tab, setTab] = useState<Tab>('summary');
  if (!canRead) return <ForbiddenState permission="market.read" />;
  return (
    <div className="adm-page adm-data">
      <h1 className="adm-page-title">Market intelligence</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        The size of the market from published sources, and how much of it we reach, from our own records. Outside figures always show their source;
        anything resting on an assumption says so.
      </p>
      <div className="adm-segmented" role="tablist" aria-label="Section" style={{ marginTop: 'var(--space-4)', flexWrap: 'wrap' }}>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" className="adm-segment" aria-pressed={tab === t.id} aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      <div style={{ marginTop: 'var(--space-5)' }}>
        {tab === 'summary' && <SummaryTab />}
        {tab === 'models' && <ModelsTab />}
        {tab === 'datasets' && <DatasetsTab />}
        {tab === 'geography' && <GeographyTab />}
        {tab === 'prices' && <PricesTab />}
        {tab === 'affordability' && <AffordabilityTab />}
        {tab === 'consumption' && <ConsumptionTab />}
        {tab === 'opportunities' && <OpportunitiesTab />}
        {tab === 'spend' && <SpendTab />}
      </div>
    </div>
  );
}
