'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Bell, BellOff, Check, Share2, Star, TrendingDown } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { alertsApi, type ListingAlertKind } from '@/lib/api';
import { fetchProductReviews, fetchVendorListings } from '@/lib/marketplace';
import { recordView } from '@/lib/recently-viewed';
import { track } from '@/lib/analytics';
import { formatNaira } from '@/lib/format';
import type { Listing } from '@/lib/catalog';

const priceLabel = (l: Listing) =>
  l.pricePerKg != null ? `${formatNaira(l.pricePerKg)} / kg` : l.price != null ? formatNaira(l.price) : undefined;

/** Records the visit for "Recently viewed". Renders nothing. */
export function RecordView({ listing }: { listing: Listing }) {
  useEffect(() => {
    recordView({ id: listing.id, title: listing.title, vendor: listing.vendor, image: listing.image, priceLabel: priceLabel(listing) });
    track(listing.kind === 'ACCESSORY' ? 'accessory_viewed' : 'supplier_viewed', { listingId: listing.id, vendorId: listing.vendorId ?? null });
  }, [listing]);
  return null;
}

/** Share the page: the phone's share sheet where there is one, else copy the link. */
export function ShareListing({ listing }: { listing: Listing }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = window.location.href;
    const text = `${listing.title} from ${listing.vendor} on 4FG`;
    try {
      if (navigator.share) {
        await navigator.share({ title: listing.title, text, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // The person closed the share sheet.
    }
  }
  return (
    <button type="button" onClick={share} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
      {copied ? <Check className="h-4 w-4 text-primary" /> : <Share2 className="h-4 w-4" />}
      {copied ? 'Link copied' : 'Share'}
    </button>
  );
}

/**
 * "Tell me when it is back" / "tell me when it is cheaper" (signed-in customers). Back in stock
 * is offered only while the item is out of stock.
 */
export function ListingAlerts({ listing }: { listing: Listing }) {
  const { user } = useAuth();
  const [kinds, setKinds] = useState<ListingAlertKind[]>([]);
  const [busy, setBusy] = useState<ListingAlertKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const soldOut = listing.inStock === false || listing.hours === 'Out of stock';

  useEffect(() => {
    if (!user || user.role !== 'CONSUMER') return;
    alertsApi.forListing(listing.id).then(setKinds).catch(() => {});
  }, [user, listing.id]);

  if (!listing.kind) return null;
  if (!user) {
    return (
      <p className="text-xs text-muted-foreground">
        <Link href={`/sign-in?next=/marketplace/${listing.id}`} className="font-medium text-primary hover:underline">
          Sign in
        </Link>{' '}
        to get an alert when the price drops{soldOut ? ' or it is back in stock' : ''}.
      </p>
    );
  }
  if (user.role !== 'CONSUMER') return null;

  async function toggle(kind: ListingAlertKind) {
    setBusy(kind);
    setError(null);
    try {
      if (kinds.includes(kind)) {
        await alertsApi.remove(listing.id, kind);
        setKinds((k) => k.filter((x) => x !== kind));
      } else {
        await alertsApi.add(listing.id, kind);
        setKinds((k) => [...k, kind]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the alert.');
    } finally {
      setBusy(null);
    }
  }

  const btn = 'inline-flex w-full items-center justify-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50';
  return (
    <div className="space-y-2">
      {soldOut && (
        <button type="button" disabled={!!busy} onClick={() => toggle('BACK_IN_STOCK')} className={`${btn} ${kinds.includes('BACK_IN_STOCK') ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}>
          {kinds.includes('BACK_IN_STOCK') ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          {kinds.includes('BACK_IN_STOCK') ? "We'll tell you when it's back" : 'Tell me when it is back'}
        </button>
      )}
      <button type="button" disabled={!!busy} onClick={() => toggle('PRICE_DROP')} className={`${btn} ${kinds.includes('PRICE_DROP') ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}>
        <TrendingDown className="h-4 w-4" />
        {kinds.includes('PRICE_DROP') ? "We'll tell you if the price drops" : 'Alert me if the price drops'}
      </button>
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** An accessory's product rating and its newest reviews. */
export function ProductReviews({ listing }: { listing: Listing }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchProductReviews>>>(null);
  useEffect(() => {
    if (listing.kind === 'ACCESSORY') fetchProductReviews(listing.id).then(setData);
  }, [listing.id, listing.kind]);
  if (listing.kind !== 'ACCESSORY') return null;
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold">Product reviews</h2>
      {!data || data.rating.count === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No reviews of this product yet. Customers can rate it after delivery.</p>
      ) : (
        <>
          <p className="mt-2 flex items-center gap-1.5 text-sm">
            <Star className="h-4 w-4 fill-current text-amber-500" />
            <strong>{data.rating.average.toFixed(1)}</strong>
            <span className="text-muted-foreground">from {data.rating.count} review{data.rating.count === 1 ? '' : 's'}</span>
          </p>
          <ul className="mt-4 space-y-3">
            {data.reviews.map((r) => (
              <li key={r.id} className="rounded-xl border border-border/70 bg-card/60 p-4 text-sm">
                <p className="text-amber-500" aria-label={`${r.rating} out of 5`}>
                  {'★'.repeat(r.rating)}
                  <span className="text-muted-foreground/40">{'★'.repeat(5 - r.rating)}</span>
                </p>
                {r.comment && <p className="mt-1">{r.comment}</p>}
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.reviewer} · {new Date(r.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function MiniCard({ l }: { l: Listing }) {
  return (
    <Link href={`/marketplace/${l.id}`} className="block w-44 flex-shrink-0 overflow-hidden rounded-xl border border-border/70 bg-card/60 hover:border-primary/50">
      {l.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={l.image} alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" />
      ) : (
        <div className="aspect-[4/3] w-full bg-muted" />
      )}
      <div className="p-3">
        <p className="line-clamp-2 text-sm font-medium">{l.title}</p>
        <p className="mt-1 break-words text-xs text-muted-foreground">{l.vendor}</p>
        <p className="mt-1 text-sm font-semibold">{priceLabel(l)}</p>
        {l.distanceKm != null && <p className="text-xs text-muted-foreground">{l.distanceKm < 1 ? `${Math.round(l.distanceKm * 1000)} m` : `${l.distanceKm.toFixed(1)} km`} away</p>}
      </div>
    </Link>
  );
}

/** "More from this supplier" and "Similar items" (same accessory type or gas type), in-stock only. */
export function RelatedListings({ listing }: { listing: Listing }) {
  const [all, setAll] = useState<Listing[] | null>(null);
  useEffect(() => {
    if (!listing.kind) return;
    fetchVendorListings().then(setAll);
  }, [listing.kind]);
  const { more, similar } = useMemo(() => {
    if (!all) return { more: [], similar: [] };
    const others = all.filter((l) => l.id !== listing.id && l.inStock !== false);
    const more = others.filter((l) => l.vendorId === listing.vendorId).slice(0, 8);
    const sameKind = (l: Listing) =>
      listing.kind === 'ACCESSORY'
        ? l.kind === 'ACCESSORY' && l.accessoryCategory === listing.accessoryCategory
        : l.kind === 'GAS' && l.gasTypes.some((g) => listing.gasTypes.includes(g));
    const similar = others.filter((l) => l.vendorId !== listing.vendorId && sameKind(l)).slice(0, 8);
    return { more, similar };
  }, [all, listing]);
  if (!listing.kind) return null;
  return (
    <>
      {more.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold">More from {listing.vendor}</h2>
          <div className="mt-3 flex gap-3 overflow-x-auto pb-2">{more.map((l) => <MiniCard key={l.id} l={l} />)}</div>
        </section>
      )}
      {similar.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold">Similar items from other suppliers</h2>
          <div className="mt-3 flex gap-3 overflow-x-auto pb-2">{similar.map((l) => <MiniCard key={l.id} l={l} />)}</div>
        </section>
      )}
    </>
  );
}
