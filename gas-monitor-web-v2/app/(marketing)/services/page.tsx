'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, MapPin, Search, Star, Wrench } from 'lucide-react';
import { useVisitorLocation } from '@/lib/use-location';
import { NearYouBar } from '@/components/marketplace/NearYouBar';
import { Banners } from '@/components/marketplace/Banners';
import { fetchServices, SERVICE_CATEGORY_LABEL, type PublicService, type ServiceCategory } from '@/lib/services';
import { formatNaira } from '@/lib/format';

/**
 * Service providers (installation, leak checks, repairs), apart from the product marketplace.
 * You pay a call-out fee to book a visit; the work itself is agreed and paid on site.
 */
export default function ServicesPage() {
  const loc = useVisitorLocation();
  const nearKey = JSON.stringify(loc.near);
  const [category, setCategory] = useState<ServiceCategory | ''>('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [services, setServices] = useState<PublicService[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!loc.loaded || loc.status === 'locating') return;
    let cancelled = false;
    setServices(null);
    fetchServices({ category: category || undefined, q: query, near: loc.near })
      .then((r) => !cancelled && setServices(r.services))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, query, nearKey, loc.loaded, loc.status]);

  return (
    <main className="mx-auto max-w-7xl px-6 pb-24 pt-32">
      <p className="font-mono text-xs uppercase tracking-[0.28em] text-primary">Services</p>
      <h1 className="mt-3 text-4xl font-semibold sm:text-5xl">Gas installation, leak checks and repairs</h1>
      <p className="mt-4 max-w-2xl text-muted-foreground">
        Book a visit from a provider near you. You pay a call-out fee in the app; the price of the work is agreed with the provider
        on site, once they have seen what needs doing.
      </p>

      <form
        role="search"
        className="relative mt-8 max-w-xl"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q);
        }}
      >
        <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          aria-label="Search services"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onBlur={() => setQuery(q)}
          placeholder="Search a service, provider or area"
          className="w-full rounded-lg border border-border/70 bg-card/50 py-3 pl-12 pr-4 text-sm focus:border-primary focus:outline-none"
        />
      </form>

      <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Kind of service">
        {(['', ...Object.keys(SERVICE_CATEGORY_LABEL)] as (ServiceCategory | '')[]).map((c) => (
          <button
            key={c || 'all'}
            type="button"
            role="tab"
            aria-selected={category === c}
            onClick={() => setCategory(c)}
            className={`rounded-full border px-4 py-2 text-sm font-medium ${category === c ? 'border-primary bg-primary text-primary-foreground' : 'border-border/70 bg-card/50 hover:border-primary/50'}`}
          >
            {c ? SERVICE_CATEGORY_LABEL[c] : 'All services'}
          </button>
        ))}
      </div>

      <div className="mt-6">
        <Banners placement="SERVICES" />
        <NearYouBar loc={loc} />
      </div>

      {error ? (
        <p className="mt-8 text-sm text-destructive">Services could not be loaded. Please try again.</p>
      ) : !services ? (
        <p className="mt-8 text-sm text-muted-foreground">Loading services…</p>
      ) : services.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-border/70 bg-card/50 p-10 text-center">
          <Wrench className="mx-auto h-8 w-8 text-muted-foreground" />
          <h2 className="mt-3 font-semibold">No services match</h2>
          <p className="mt-1 text-sm text-muted-foreground">Try another kind of service or a wider search.</p>
        </div>
      ) : (
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((s) => (
            <Link key={s.id} href={`/services/${s.id}`} className="block rounded-2xl border border-border/70 bg-card/50 p-5 transition-colors hover:border-primary/50">
              <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{s.categoryLabel}</span>
              {s.featured && <span className="ml-2 rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">Featured</span>}
              <h2 className="mt-3 font-semibold">{s.title}</h2>
              <p className="mt-1 flex items-center gap-1 text-sm">
                {s.vendor.businessName}
                {s.vendor.verified && <Check className="h-3.5 w-3.5 text-green-600" aria-label="Verified business" />}
              </p>
              <p className="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  {s.rating.count > 0 ? (
                    <>
                      <Star className="h-3 w-3 fill-current text-amber-500" /> {s.rating.average.toFixed(1)} ({s.rating.count})
                    </>
                  ) : (
                    'New'
                  )}
                </span>
                <span className="flex items-center gap-1">
                  <MapPin className="h-3 w-3" />
                  {s.areas.length ? s.areas.slice(0, 2).join(', ') : [s.branch?.city ?? s.vendor.city, s.branch?.state ?? s.vendor.state].filter(Boolean).join(', ')}
                  {s.distanceKm != null && <strong className="text-foreground"> · {s.distanceKm < 1 ? `${Math.round(s.distanceKm * 1000)} m` : `${s.distanceKm.toFixed(1)} km`}</strong>}
                </span>
              </p>
              <div className="mt-4 flex items-end justify-between border-t border-border/70 pt-3">
                <div>
                  <p className="text-xs text-muted-foreground">Call-out fee</p>
                  <p className="font-semibold">{formatNaira(s.calloutFee)}</p>
                  {s.pricingNote && <p className="text-xs text-muted-foreground">Work: {s.pricingNote}</p>}
                </div>
                <span className="text-sm font-medium text-primary">Book a visit →</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
