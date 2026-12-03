'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Bell, TrendingDown, X } from 'lucide-react';
import { alertsApi, type ListingAlertKind } from '@/lib/api';
import { toCatalogListing, type PublicListing } from '@/lib/marketplace';
import { formatNaira } from '@/lib/format';

interface AlertRow {
  id: string;
  kind: ListingAlertKind;
  priceAtSubscribe: number;
  notifiedAt: string | null;
  listingId: string;
  listing: unknown;
}

/** The customer's back-in-stock and price-drop alerts (backend lib/listingAlerts.ts). */
export function MyAlerts() {
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);
  useEffect(() => {
    alertsApi.list().then(setAlerts).catch(() => setAlerts([]));
  }, []);
  if (!alerts || alerts.length === 0) return null;

  async function remove(a: AlertRow) {
    await alertsApi.remove(a.listingId, a.kind).catch(() => {});
    setAlerts((all) => (all ?? []).filter((x) => x.id !== a.id));
  }

  return (
    <section className="mt-10" aria-label="Your alerts">
      <h3 className="text-lg font-semibold text-foreground">Your alerts</h3>
      <p className="mb-3 text-sm text-muted-foreground">We tell you once, in the app and by push, when the condition is met.</p>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
        {alerts.map((a) => {
          const l = toCatalogListing(a.listing as PublicListing);
          return (
            <li key={a.id} className="flex items-center gap-3 p-4 text-sm">
              {a.kind === 'BACK_IN_STOCK' ? <Bell className="h-4 w-4 text-primary" /> : <TrendingDown className="h-4 w-4 text-primary" />}
              <div className="min-w-0 flex-1">
                <Link href={`/marketplace/${a.listingId}`} className="font-medium hover:underline">
                  {l.title}
                </Link>
                <p className="text-xs text-muted-foreground">
                  {l.vendor} ·{' '}
                  {a.kind === 'BACK_IN_STOCK' ? 'when back in stock' : `if it drops below ${formatNaira(a.priceAtSubscribe)}${l.pricePerKg != null ? ' / kg' : ''}`}
                  {a.notifiedAt ? ` · sent ${new Date(a.notifiedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}
                </p>
              </div>
              <button type="button" onClick={() => remove(a)} aria-label="Remove alert" className="rounded-full p-1.5 text-muted-foreground hover:text-destructive">
                <X className="h-4 w-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
