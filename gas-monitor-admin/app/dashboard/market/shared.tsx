'use client';

import { formatNaira, formatNumber } from '@/admin/primitives/format';

/** Shared bits of the Market intelligence page (data framework phase 3). */
export const SEGMENTS = ['LPG_HOUSEHOLDS', 'COMMERCIAL_LPG', 'RESTAURANTS_HOTELS', 'GAS_RETAILERS', 'GAS_STATIONS', 'DISTRIBUTORS', 'HOSPITALS_INSTITUTIONS', 'INDUSTRIAL', 'ACCESSORIES_CUSTOMERS', 'SERVICE_CUSTOMERS', 'LOGISTICS_CUSTOMERS', 'DEVICE_CUSTOMERS'] as const;
export const STREAMS = ['DEVICE_SALES', 'GAS_MARKETPLACE', 'ACCESSORIES', 'SERVICES', 'LOGISTICS', 'SUBSCRIPTIONS'] as const;
export const GEO_LEVELS = ['COUNTRY', 'STATE', 'LGA', 'CITY'] as const;

export const SEGMENT_LABEL: Record<string, string> = {
  LPG_HOUSEHOLDS: 'LPG households', COMMERCIAL_LPG: 'Commercial LPG users', RESTAURANTS_HOTELS: 'Restaurants and hotels', GAS_RETAILERS: 'Gas retailers',
  GAS_STATIONS: 'Gas stations', DISTRIBUTORS: 'Distributors', HOSPITALS_INSTITUTIONS: 'Hospitals and institutions', INDUSTRIAL: 'Industrial users',
  ACCESSORIES_CUSTOMERS: 'Accessory buyers', SERVICE_CUSTOMERS: 'Service customers', LOGISTICS_CUSTOMERS: 'Delivery customers', DEVICE_CUSTOMERS: 'Monitor buyers'
};
export const STREAM_LABEL: Record<string, string> = {
  DEVICE_SALES: 'Monitor sales', GAS_MARKETPLACE: 'Gas marketplace', ACCESSORIES: 'Accessories', SERVICES: 'Services', LOGISTICS: 'Delivery', SUBSCRIPTIONS: 'Subscriptions'
};
export const BASIS_LABEL: Record<string, { text: string; tone: string }> = {
  EXTERNAL: { text: 'Sourced', tone: 'success' },
  PARTLY_ASSUMED: { text: 'Partly assumed', tone: 'warning' },
  ASSUMED: { text: 'Assumed', tone: 'error' }
};

/** ₦ in full, never shortened to m or bn. */
export function bigNaira(n: number | null | undefined): string {
  return n == null ? '—' : formatNaira(n);
}
export const num = (n: number | null | undefined) => (n == null ? '—' : formatNumber(n));
export const pct = (n: number | null | undefined) => (n == null ? '—' : `${n}%`);
