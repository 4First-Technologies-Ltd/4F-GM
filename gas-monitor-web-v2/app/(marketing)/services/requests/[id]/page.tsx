'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, Loader2, Phone } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { REQUEST_STATUS_LABEL, servicesApi, type CustomerServiceRequest } from '@/lib/services';
import { Button, ButtonLink } from '@/components/motion/button/base';
import { formatNaira } from '@/lib/format';

export default function ServiceRequestPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}

/**
 * One service booking. The gateway returns here after paying (`?reference=`), which is confirmed
 * first. The customer's PIN is shown once the provider is on the way; they give it when the
 * visit is done.
 */
function Content() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const { user, loading } = useAuth();
  const [r, setR] = useState<CustomerServiceRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const verified = useRef(false);

  const load = useCallback(() => {
    servicesApi
      .request(id)
      .then(setR)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the booking.'));
  }, [id]);

  useEffect(() => {
    if (loading || !user) return;
    const reference = params.get('reference') ?? params.get('trxref');
    if (reference && !verified.current) {
      verified.current = true;
      servicesApi
        .verify(reference)
        .then((v) => setNotice(v.state === 'paid' ? 'Payment received. The provider has been told.' : v.state === 'pending' ? 'Your payment is still being confirmed.' : 'That payment did not go through.'))
        .catch(() => {})
        .finally(() => {
          router.replace(`/services/requests/${id}`);
          load();
        });
      return;
    }
    load();
  }, [loading, user, params, id, load, router]);

  async function cancel() {
    if (!window.confirm('Cancel this booking? If you have paid, the call-out fee is refunded.')) return;
    setBusy(true);
    try {
      await servicesApi.cancel(id);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not cancel.');
    } finally {
      setBusy(false);
    }
  }

  if (!loading && !user) {
    return (
      <main className="mx-auto max-w-2xl px-6 pb-24 pt-32">
        <ButtonLink href={`/sign-in?next=/services/requests/${id}`} size="md">
          Sign in to see your booking
        </ButtonLink>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-2xl px-6 pb-24 pt-32">
      <Link href="/dashboard/services" className="text-sm text-muted-foreground hover:text-foreground">
        ← My service bookings
      </Link>
      {notice && (
        <p className="mt-6 flex items-center gap-2 rounded-lg border border-green-300/60 bg-green-100/50 p-3 text-sm text-green-800" role="status">
          <CheckCircle2 className="h-4 w-4" /> {notice}
        </p>
      )}
      {error && (
        <p className="mt-6 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {!r ? (
        !error && <Loader2 className="mt-8 h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : (
        <section className="mt-6 rounded-2xl border border-border bg-card p-6">
          <p className="text-sm text-muted-foreground">{r.vendor.businessName}</p>
          <h1 className="text-2xl font-semibold">{r.service.title}</h1>
          <p className="mt-2 inline-block rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{REQUEST_STATUS_LABEL[r.status]}</p>
          {['ACCEPTED', 'IN_PROGRESS'].includes(r.status) && (
            <div className="mt-5 rounded-xl border border-primary/40 bg-primary/[0.06] p-4">
              <p className="text-sm font-medium">Your completion PIN</p>
              <p className="mt-1 font-mono text-3xl font-semibold tracking-[0.3em]">{r.completionPin}</p>
              <p className="mt-1 text-xs text-muted-foreground">Give it to the provider only when the visit is done.</p>
            </div>
          )}
          <dl className="mt-5 space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">When</dt>
              <dd className="text-right">{r.preferredTime}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Where</dt>
              <dd className="text-right">{r.address}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Call-out fee</dt>
              <dd>{formatNaira(r.calloutFee)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Price of the work</dt>
              <dd className="text-right">{r.service.pricingNote ?? 'Agreed on site'}</dd>
            </div>
            {r.closeReason && (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Note</dt>
                <dd className="text-right">{r.closeReason}</dd>
              </div>
            )}
          </dl>
          {r.vendor.phone && (
            <a href={`tel:${r.vendor.phone.replace(/\s/g, '')}`} className="mt-5 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
              <Phone className="h-4 w-4" /> Call {r.vendor.businessName}
            </a>
          )}
          {['PENDING_PAYMENT', 'REQUESTED'].includes(r.status) && (
            <div className="mt-6">
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={cancel}>
                Cancel booking
              </Button>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
