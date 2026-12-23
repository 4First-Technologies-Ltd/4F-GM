'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, ShoppingCart } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { Modal } from '@/components/motion/modal';
import { addToCart, MAX_LINE_QTY, useCart } from '@/lib/cart';
import { kgOf, priceFor } from '@/lib/marketplace';
import { formatNaira } from '@/lib/format';
import type { Listing } from '@/lib/catalog';
import { isSwapSize, sizeChoices } from '@/lib/swap';

/**
 * "Add to cart" on a vendor listing page: choose the size (gas) and how many, then keep
 * shopping or go to the cart. A cart holds one supplier's items; adding from another asks
 * before replacing it. Loose gas is bought from "Order now", not the cart.
 */
export function AddToCart({ listing }: { listing: Listing }) {
  const cart = useCart();
  const accessory = listing.kind === 'ACCESSORY';
  const sizes = accessory ? listing.sizes : sizeChoices({ ...listing, sizes: listing.sizes.filter((s) => kgOf(s) != null || s === 'Per kg') });
  const [size, setSize] = useState(sizes[0] ?? '');
  const maxQty = accessory && listing.stockQty != null ? Math.max(1, Math.min(MAX_LINE_QTY, listing.stockQty)) : MAX_LINE_QTY;
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!listing.kind || sizes.length === 0) return null;
  const unit = priceFor(listing, size) ?? listing.price ?? 0;
  const soldOut = !listing.isOpen;

  function add(replace = false) {
    setError(null);
    const r = addToCart(listing, size, qty, unit, { replace });
    if (r.ok) {
      setAdded(true);
      setConflict(null);
      window.setTimeout(() => setAdded(false), 2500);
    } else if (r.reason === 'OTHER_SUPPLIER') setConflict(r.supplierName);
    else setError('Your cart is full. Check out first, then add more.');
  }

  return (
    <div className="space-y-3 rounded-xl border border-border/70 p-4">
      {!accessory && sizes.length > 1 && (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Size</span>
          <select value={size} onChange={(e) => setSize(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm">
            {sizes.map((s) => (
              <option key={s} value={s}>
                {s} · {formatNaira(priceFor(listing, s) ?? 0)}
              </option>
            ))}
          </select>
        </label>
      )}
      {isSwapSize(size) && (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          Cylinder swap: you hand an empty cylinder of the same size to the rider and get a full one. You confirm this at checkout.
        </p>
      )}
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">Quantity</span>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} className="h-8 w-8 rounded-lg border border-border disabled:opacity-40" aria-label="Fewer">
            −
          </button>
          <span className="w-8 text-center font-mono text-sm" aria-live="polite">
            {qty}
          </span>
          <button type="button" onClick={() => setQty((q) => Math.min(maxQty, q + 1))} disabled={qty >= maxQty} className="h-8 w-8 rounded-lg border border-border disabled:opacity-40" aria-label="More">
            +
          </button>
        </div>
      </div>
      <Button type="button" variant="secondary" size="lg" className="w-full" disabled={soldOut} onClick={() => add()}>
        <span className="flex items-center justify-center gap-2">
          {added ? <Check className="h-4 w-4" /> : <ShoppingCart className="h-4 w-4" />}
          {soldOut ? listing.hours : added ? 'Added to cart' : `Add to cart · ${formatNaira(unit * qty)}`}
        </span>
      </Button>
      {added && cart && (
        <Link href="/cart" className="block text-center text-sm font-medium text-primary hover:underline">
          View cart ({cart.lines.length} item{cart.lines.length === 1 ? '' : 's'}) →
        </Link>
      )}
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}

      <Modal open={!!conflict} onClose={() => setConflict(null)} labelledBy="cart-conflict-title">
        <h2 id="cart-conflict-title" className="text-lg font-semibold text-foreground">
          Start a new cart?
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Your cart has items from {conflict}. A cart holds one supplier&apos;s items so they arrive together in one delivery.
          Starting a new cart removes them.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setConflict(null)}>
            Keep my cart
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={() => add(true)}>
            Start a new cart
          </Button>
        </div>
      </Modal>
    </div>
  );
}
