'use client';

import { useEffect, useState } from 'react';
import { API_BASE_URL, type SubscriptionPlan } from '@/lib/api';
import { formatNaira } from '@/lib/format';

interface PlansResponse {
  plans: SubscriptionPlan[];
  trialDays: number;
  calloutCommissionPercent: number;
}

/**
 * The subscription plans for accessory and service businesses, read live from the API
 * (admins set the prices), for the public pricing page.
 */
export function SubscriptionPlans() {
  const [data, setData] = useState<PlansResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch(`${API_BASE_URL}/api/marketplace/subscription-plans`)
      .then((r) => (r.ok ? (r.json() as Promise<PlansResponse>) : Promise.reject(new Error(String(r.status)))))
      .then(setData)
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <p className="text-sm text-muted-foreground">Plans could not be loaded right now. Please try again later.</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Loading plans…</p>;

  return (
    <div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.plans.map((p) => (
          <div key={p.id} className="flex flex-col rounded-2xl border border-border bg-card p-6">
            <p className="text-lg font-semibold text-foreground">{p.name}</p>
            <p className="mt-2 font-mono text-3xl font-semibold text-primary">
              {formatNaira(p.price)}
              <span className="font-sans text-sm font-normal text-muted-foreground"> / {p.interval === 'YEARLY' ? 'year' : 'month'}</span>
            </p>
            {p.description && <p className="mt-2 text-sm text-muted-foreground">{p.description}</p>}
            <ul className="mt-4 space-y-1 text-sm text-muted-foreground">
              <li>{p.maxListings == null ? 'Unlimited listings' : `Up to ${p.maxListings} listings`}</li>
              <li>
                Up to {p.maxBranches} branch{p.maxBranches === 1 ? '' : 'es'}
              </li>
              {p.featured && <li>Featured placement in the marketplace</li>}
              <li>No commission on accessory sales</li>
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        {data.trialDays > 0 ? `Every new business gets a ${data.trialDays}-day free trial. ` : ''}
        Service providers also pay {data.calloutCommissionPercent}% of the call-out fee customers pay in the app; the price of the
        work itself is agreed with the customer on site.
      </p>
    </div>
  );
}
