'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { RotateCcw, Star } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { Modal } from '@/components/motion/modal';
import { ordersApi, type Order } from '@/lib/api';
import { addToCart, clearCart, useCart } from '@/lib/cart';
import { findListing, priceFor } from '@/lib/marketplace';

/** The lines of an order: its cart lines, or the single listing of an order from before carts. */
function linesOf(order: Order): { listingId: string; size: string; quantity: number }[] {
  if (order.items?.length) {
    return order.items
      .filter((i) => i.listingId && !/\(loose\)$/.test(i.label))
      .map((i) => ({ listingId: i.listingId!, size: i.kind === 'ACCESSORY' ? 'Each' : i.label, quantity: i.quantity }));
  }
  return order.listingId && !/\(loose\)$/.test(order.cylinderSize) ? [{ listingId: order.listingId, size: order.cylinderSize, quantity: order.quantity }] : [];
}

/**
 * "Buy again": puts what this order had back in the cart at today's prices (items no longer
 * sold are skipped and said so), then opens the cart. Loose gas is skipped: it is ordered by
 * weight or amount, not from the cart.
 */
export function BuyAgainButton({ order }: { order: Order }) {
  const router = useRouter();
  const cart = useCart();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const lines = linesOf(order);
  if (order.status !== 'DELIVERED' || lines.length === 0) return null;

  async function buyAgain() {
    setBusy(true);
    setNote(null);
    try {
      const found = await Promise.all(lines.map((l) => findListing(l.listingId)));
      const available = lines.map((l, i) => ({ line: l, listing: found[i] })).filter((x) => x.listing && x.listing.kind && x.listing.isOpen);
      if (available.length === 0) {
        setNote('None of these items are on sale right now.');
        return;
      }
      const first = available[0].listing!;
      const otherSupplier = cart && cart.supplierKey !== (first.branchId ?? first.vendorId ?? first.vendor);
      if (otherSupplier && !window.confirm(`Your cart has items from ${cart!.supplierName}. Replace them with this order?`)) return;
      if (otherSupplier) clearCart();
      for (const { line, listing } of available) {
        const size = listing!.sizes.includes(line.size) ? line.size : listing!.sizes[0];
        addToCart(listing!, size, line.quantity, priceFor(listing!, size) ?? listing!.price ?? 0, { replace: true });
      }
      router.push('/cart');
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" onClick={buyAgain} disabled={busy} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline disabled:opacity-50">
        <RotateCcw className="h-3.5 w-3.5" /> {busy ? 'Adding…' : 'Buy again'}
      </button>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </span>
  );
}

/** Rate each accessory in a delivered order (once each, within 30 days). */
export function RateProductsButton({ order, onRated }: { order: Order; onRated: (listingIds: string[]) => void }) {
  const rated = new Set((order.productReviews ?? []).map((r) => r.listingId));
  const products = (order.items ?? []).filter((i) => i.kind === 'ACCESSORY' && i.listingId && !rated.has(i.listingId));
  const [open, setOpen] = useState(false);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (order.status !== 'DELIVERED' || products.length === 0) return null;

  async function submit() {
    const chosen = products.filter((p) => ratings[p.listingId!]);
    if (chosen.length === 0) return setError('Give at least one product a rating.');
    setBusy(true);
    setError(null);
    try {
      await ordersApi.rateProducts(
        order.id,
        chosen.map((p) => ({ listingId: p.listingId!, rating: ratings[p.listingId!], ...(comments[p.listingId!]?.trim() ? { comment: comments[p.listingId!].trim() } : {}) }))
      );
      onRated(chosen.map((p) => p.listingId!));
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your ratings.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
        <Star className="h-3.5 w-3.5" /> Rate products
      </button>
      <Modal open={open} onClose={() => setOpen(false)} labelledBy={`rate-products-${order.id}`}>
        <h2 id={`rate-products-${order.id}`} className="text-lg font-semibold text-foreground">
          Rate what you bought
        </h2>
        <ul className="mt-4 space-y-4">
          {products.map((p) => (
            <li key={p.id}>
              <p className="text-sm font-medium">{p.label}</p>
              <div className="mt-1 flex gap-1" role="radiogroup" aria-label={`Rating for ${p.label}`}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={ratings[p.listingId!] === n}
                    aria-label={`${n} star${n === 1 ? '' : 's'}`}
                    onClick={() => setRatings((r) => ({ ...r, [p.listingId!]: n }))}
                    className={`text-2xl leading-none ${n <= (ratings[p.listingId!] ?? 0) ? 'text-amber-500' : 'text-muted-foreground/30'}`}
                  >
                    ★
                  </button>
                ))}
              </div>
              <input
                className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                placeholder="What did you think? (optional)"
                maxLength={500}
                value={comments[p.listingId!] ?? ''}
                onChange={(e) => setComments((c) => ({ ...c, [p.listingId!]: e.target.value }))}
              />
            </li>
          ))}
        </ul>
        {error && (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="button" variant="primary" size="sm" disabled={busy} onClick={submit}>
            {busy ? 'Saving…' : 'Save ratings'}
          </Button>
        </div>
      </Modal>
    </>
  );
}
