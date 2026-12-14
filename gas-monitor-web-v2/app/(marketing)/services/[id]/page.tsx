'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { track } from '@/lib/analytics';
import { useParams } from 'next/navigation';
import { AlertCircle, Check, MapPin, Star } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { ordersApi, type PaymentProviderOption } from '@/lib/api';
import { fetchService, servicesApi, type PublicService } from '@/lib/services';
import { Button, ButtonLink } from '@/components/motion/button/base';
import { formatNaira } from '@/lib/format';

const field = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50';

/** A service and its booking form. Paying the call-out fee sends you to the gateway and back to the booking. */
export default function ServicePage() {
  const { id } = useParams<{ id: string }>();
  const { user, loading } = useAuth();
  const [service, setService] = useState<PublicService | null | undefined>(undefined);
  const [address, setAddress] = useState('');
  const [when, setWhen] = useState('');
  const [notes, setNotes] = useState('');
  const [providers, setProviders] = useState<PaymentProviderOption[]>([]);
  const [provider, setProvider] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchService(id).then(setService);
    track('service_provider_viewed', { serviceId: id });
    ordersApi
      .paymentProviders()
      .then((r) => {
        setProviders(r.providers);
        setProvider(r.default);
      })
      .catch(() => {});
  }, [id]);

  async function book(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (address.trim().length < 5) return setError('Enter the address for the visit.');
    if (when.trim().length < 2) return setError('Say when suits you.');
    setBusy(true);
    try {
      const r = await servicesApi.book(id, { address: address.trim(), preferredTime: when.trim(), notes: notes.trim() || undefined, ...(provider ? { paymentProvider: provider } : {}) });
      window.location.assign(r.authorizationUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the booking.');
      setBusy(false);
    }
  }

  if (service === undefined) return <main className="mx-auto max-w-5xl px-6 pb-24 pt-32 text-sm text-muted-foreground">Loading…</main>;
  if (service === null) {
    return (
      <main className="mx-auto max-w-5xl px-6 pb-24 pt-32">
        <h1 className="text-2xl font-semibold">This service is not available</h1>
        <Link href="/services" className="mt-4 inline-block text-primary hover:underline">
          ← All services
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-6 pb-24 pt-32">
      <Link href="/services" className="text-sm text-muted-foreground hover:text-foreground">
        ← All services
      </Link>
      <div className="mt-8 grid gap-10 md:grid-cols-[1.4fr_1fr]">
        <div>
          <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{service.categoryLabel}</span>
          <h1 className="mt-4 text-4xl font-semibold">{service.title}</h1>
          {service.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={service.imageUrl} alt="" className="mt-4 aspect-[4/3] w-full max-w-xl rounded-2xl object-cover" />
          )}
          <p className="mt-4 flex items-center gap-2 font-medium">
            {service.vendor.businessName}
            {service.vendor.verified && (
              <span className="inline-flex items-center gap-1 text-xs text-green-600">
                <Check className="h-3 w-3" /> Verified
              </span>
            )}
          </p>
          <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
            {service.rating.count > 0 ? (
              <>
                <Star className="h-3.5 w-3.5 fill-current text-amber-500" /> {service.rating.average.toFixed(1)} · {service.rating.count} reviews
              </>
            ) : (
              'New on 4FG'
            )}
          </p>
          {service.description && <p className="mt-6 max-w-prose whitespace-pre-line text-muted-foreground">{service.description}</p>}
          <dl className="mt-8 grid grid-cols-2 gap-4 text-sm">
            <div className="rounded-xl border border-border/70 bg-card/60 p-4">
              <dt className="text-muted-foreground">Price of the work</dt>
              <dd className="mt-1 font-medium">{service.pricingNote ?? 'Agreed on site'}</dd>
            </div>
            <div className="rounded-xl border border-border/70 bg-card/60 p-4">
              <dt className="text-muted-foreground">Areas covered</dt>
              <dd className="mt-1 flex items-start gap-1 font-medium">
                <MapPin className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                {service.areas.length ? service.areas.join(', ') : [service.branch?.city ?? service.vendor.city, service.branch?.state ?? service.vendor.state].filter(Boolean).join(', ')}
                {service.radiusKm ? ` (up to ${service.radiusKm} km)` : ''}
              </dd>
            </div>
            {(service.branches?.length ?? 0) > 1 && (
              <div className="rounded-xl border border-border/70 bg-card/60 p-4">
                <dt className="text-muted-foreground">Offered from</dt>
                <dd className="mt-1 font-medium">
                  {service.branches!.map((b) => [b.name, b.city].filter(Boolean).join(', ')).join(' · ')}
                </dd>
                <dd className="mt-1 text-xs text-muted-foreground">The branch nearest your address handles the visit.</dd>
              </div>
            )}
          </dl>
        </div>

        <aside className="h-fit rounded-2xl border border-border/70 bg-card/80 p-6">
          <p className="text-sm text-muted-foreground">Call-out fee</p>
          <p className="mt-1 font-mono text-3xl font-semibold">{formatNaira(service.calloutFee)}</p>
          <p className="mt-2 text-xs text-muted-foreground">
            Paid now to book the visit. The work itself is priced and paid to the provider on site. If they decline or cancel,
            the call-out fee is refunded.
          </p>
          {loading ? null : !user ? (
            <ButtonLink href={`/sign-in?next=/services/${service.id}`} size="lg" className="mt-6 w-full">
              Sign in to book
            </ButtonLink>
          ) : (
            <form onSubmit={book} noValidate className="mt-6 space-y-3">
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Address for the visit</span>
                <input className={field} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="House number, street, area" />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">When suits you</span>
                <input className={field} value={when} onChange={(e) => setWhen(e.target.value)} placeholder="e.g. Saturday morning" maxLength={120} />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">What needs doing (optional)</span>
                <textarea className={`${field} min-h-[80px]`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
              </label>
              {providers.length > 1 && (
                <fieldset className="text-sm">
                  <legend className="mb-1 font-medium">Pay with</legend>
                  <div className="flex flex-wrap gap-2">
                    {providers.map((p) => (
                      <label key={p.id} className={`cursor-pointer rounded-lg border px-3 py-1.5 ${provider === p.id ? 'border-primary bg-primary/10' : 'border-border'}`}>
                        <input type="radio" className="sr-only" checked={provider === p.id} onChange={() => setProvider(p.id)} />
                        {p.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {error && (
                <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
                  <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  {error}
                </div>
              )}
              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
                {busy ? 'Opening payment…' : `Book and pay ${formatNaira(service.calloutFee)}`}
              </Button>
            </form>
          )}
        </aside>
      </div>
    </main>
  );
}
