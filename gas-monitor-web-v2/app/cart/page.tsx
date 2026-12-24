'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, Loader2, ShoppingCart, Trash2 } from 'lucide-react';
import { SiteHeader } from '@/components/site/SiteHeader';
import { Button, ButtonLink } from '@/components/motion/button/base';
import { useAuth } from '@/lib/auth-context';
import { ordersApi, type InitializeOrderResult, type OrderQuote, type PaymentProviderOption } from '@/lib/api';
import { cartHasSwap, cartItems, cartSubtotal, clearCart, removeLine, setLineQuantity, useCart } from '@/lib/cart';
import { SwapTerms } from '@/components/checkout/SwapTerms';
import { DELIVERY_FEE } from '@/lib/catalog';
import { formatNaira } from '@/lib/format';
import { UseMyLocation, fareNote, type Point } from '@/components/checkout/DeliveryLocation';
import { DEFAULT_FARE_CHOICE, FareChoice, fareFields, type FareChoiceValue } from '@/components/checkout/FareChoice';

const AREAS = ['Lagos', 'Abuja', 'Port Harcourt', 'Kano', 'Ibadan', 'Other'];
const field = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50';

/**
 * The cart: one supplier's items, one delivery, one payment (backend lib/pricing.ts priceCart).
 * Checkout from here needs an account (order tracking, delivery PIN and promo codes live there);
 * single items can still be bought as a guest from the product page.
 */
export default function CartPage() {
  const { user, loading } = useAuth();
  const cart = useCart();
  const [address, setAddress] = useState('');
  const [area, setArea] = useState(AREAS[0]);
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [providers, setProviders] = useState<PaymentProviderOption[]>([]);
  const [provider, setProvider] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [useFree, setUseFree] = useState(false);
  const [swapOk, setSwapOk] = useState(false);
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  // Open bidding (only while switched on): the fare offered to riders, or "riders name their price".
  const [fareChoice, setFareChoice] = useState<FareChoiceValue>(DEFAULT_FARE_CHOICE);
  const fareRange = quote?.delivery?.bidding ? quote.delivery : null;
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<InitializeOrderResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);
  const [done, setDone] = useState<{ pin: string | null } | null>(null);
  // Delivery is priced by distance (backend lib/deliveryPricing.ts): the browser's location, else the address looked up.
  const [point, setPoint] = useState<Point | null>(null);
  const [placeText, setPlaceText] = useState('');
  useEffect(() => {
    const t = window.setTimeout(() => setPlaceText(address.trim().length >= 5 ? `${address.trim()}, ${area}` : ''), 600);
    return () => window.clearTimeout(t);
  }, [address, area]);
  const where = { ...(point ? { deliveryLat: point.lat, deliveryLng: point.lng } : {}) };

  useEffect(() => {
    ordersApi
      .paymentProviders()
      .then((r) => {
        setProviders(r.providers);
        setProvider(r.default);
      })
      .catch(() => {});
  }, []);

  const itemsKey = cart ? JSON.stringify(cartItems(cart)) : '';
  // The server prices the cart (and any promo code or free delivery) exactly as checkout will.
  useEffect(() => {
    if (!user || !cart) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      ordersApi
        .quote({ items: cartItems(cart), ...where, ...fareFields(fareRange, fareChoice, false), ...(placeText ? { deliveryAddress: placeText } : {}), ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}), ...(useFree ? { useFreeDelivery: true } : {}) })
        .then((q) => {
          if (cancelled) return;
          setQuote(q);
          setQuoteError(null);
        })
        .catch((e) => {
          if (cancelled) return;
          setQuote(null);
          setQuoteError(e instanceof Error ? e.message : 'Could not price your cart.');
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, itemsKey, promoCode, useFree, placeText, point, fareChoice, fareRange?.bidding]);

  const estimate = useMemo(() => cartSubtotal(cart), [cart]);
  const total = quote ? quote.totalAmount : estimate + DELIVERY_FEE;

  async function placeOrder(e: FormEvent) {
    e.preventDefault();
    if (!cart) return;
    setError(null);
    if (address.trim().length < 5) return setError('Enter the delivery address.');
    if (cartHasSwap(cart) && !swapOk) return setError('Confirm that you will hand back an empty cylinder for the swap.');
    setPlacing(true);
    try {
      const deliveryAddress = `${address.trim()}, ${area}${phone.trim() ? ` · Tel: ${phone.trim()}` : ''}${notes.trim() ? ` · Note: ${notes.trim()}` : ''}`;
      const result = await ordersApi.initialize({
        items: cartItems(cart),
        deliveryAddress,
        ...where,
        ...fareFields(fareRange, fareChoice, false),
        ...(provider ? { paymentProvider: provider } : {}),
        ...(promoCode.trim() && !quote?.promoError ? { promoCode: promoCode.trim() } : {}),
        ...(useFree && quote?.freeDelivery ? { useFreeDelivery: true } : {})
      });
      setPending(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start checkout.');
    } finally {
      setPlacing(false);
    }
  }

  async function confirmPayment() {
    if (!pending) return;
    setVerifying(true);
    setVerifyMessage(null);
    try {
      const r = await ordersApi.verify(pending.reference);
      clearCart();
      setDone({ pin: r.deliveryPin ?? null });
      setPending(null);
    } catch (err) {
      setVerifyMessage(err instanceof Error ? err.message : 'Payment not confirmed yet. Finish paying, then try again.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-28 sm:px-6">
        <h1 className="text-3xl font-semibold">Your cart</h1>

        {done ? (
          <section className="mt-8 rounded-2xl border border-border bg-card p-8 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-primary" />
            <h2 className="mt-4 text-xl font-semibold">Order placed</h2>
            <p className="mt-2 text-sm text-muted-foreground">The supplier has been told. You can follow it under Orders.</p>
            {done.pin && (
              <p className="mt-4 text-sm">
                Delivery PIN: <strong className="font-mono text-lg tracking-widest">{done.pin}</strong>
                <span className="block text-xs text-muted-foreground">Give it to the rider when your items arrive.</span>
              </p>
            )}
            <div className="mt-6 flex justify-center gap-2">
              <ButtonLink href="/dashboard/orders" size="md">
                View my orders
              </ButtonLink>
              <ButtonLink href="/marketplace" size="md" variant="secondary">
                Keep shopping
              </ButtonLink>
            </div>
          </section>
        ) : !cart ? (
          <section className="mt-8 rounded-2xl border border-border bg-card p-10 text-center">
            <ShoppingCart className="mx-auto h-10 w-10 text-muted-foreground" />
            <h2 className="mt-4 text-lg font-semibold">Your cart is empty</h2>
            <p className="mt-2 text-sm text-muted-foreground">Add gas or accessories from one supplier, then check out in one go.</p>
            <ButtonLink href="/marketplace" size="md" className="mt-6">
              Browse the marketplace
            </ButtonLink>
          </section>
        ) : (
          <div className="mt-8 grid gap-8 lg:grid-cols-[1.4fr_1fr]">
            <section aria-label="Items">
              <p className="mb-3 text-sm text-muted-foreground">
                From <strong className="text-foreground">{cart.supplierName}</strong> · one delivery
              </p>
              <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
                {cart.lines.map((l) => (
                  <li key={`${l.listingId}:${l.size}`} className="flex gap-4 p-4">
                    {l.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={l.image} alt="" className="h-16 w-20 flex-shrink-0 rounded-lg object-cover" />
                    ) : (
                      <span className="flex h-16 w-20 flex-shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                        <ShoppingCart className="h-5 w-5" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <Link href={`/marketplace/${l.listingId}`} className="font-medium hover:underline">
                        {l.title}
                      </Link>
                      <p className="text-sm text-muted-foreground">
                        {l.kind === 'GAS' ? `${l.size} · ` : ''}
                        {formatNaira(l.unitPrice)} each
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLineQuantity(l.listingId, l.size, l.quantity - 1)}
                          className="h-8 w-8 rounded-lg border border-border"
                          aria-label={`One fewer ${l.title}`}
                        >
                          −
                        </button>
                        <span className="w-8 text-center font-mono text-sm">{l.quantity}</span>
                        <button
                          type="button"
                          onClick={() => setLineQuantity(l.listingId, l.size, l.quantity + 1)}
                          disabled={l.quantity >= (l.maxQty ?? 20)}
                          className="h-8 w-8 rounded-lg border border-border disabled:opacity-40"
                          aria-label={`One more ${l.title}`}
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => removeLine(l.listingId, l.size)}
                          className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Remove
                        </button>
                      </div>
                    </div>
                    <p className="font-semibold">{formatNaira(l.unitPrice * l.quantity)}</p>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex justify-between text-sm">
                <Link href="/marketplace" className="text-primary hover:underline">
                  ← Keep shopping
                </Link>
                <button type="button" onClick={clearCart} className="text-muted-foreground hover:text-destructive">
                  Empty cart
                </button>
              </div>
            </section>

            <aside className="h-fit rounded-2xl border border-border bg-card p-6">
              <h2 className="text-lg font-semibold">Order summary</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Items</dt>
                  <dd>{formatNaira(quote?.subtotal ?? estimate)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">
                    Delivery
                    {fareNote(quote?.delivery) && <span className="ml-1 text-xs">· {fareNote(quote?.delivery)}</span>}
                  </dt>
                  <dd>{quote?.freeDelivery ? 'Free' : formatNaira(quote?.deliveryFee ?? DELIVERY_FEE)}</dd>
                </div>
                {!!quote?.promoDiscount && (
                  <div className="flex justify-between text-primary">
                    <dt>Promo</dt>
                    <dd>−{formatNaira(quote.promoDiscount)}</dd>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                  <dt>Total</dt>
                  <dd>{formatNaira(total)}</dd>
                </div>
              </dl>
              {fareRange && (
                <FareChoice
                  key={`${fareRange.minFare}-${fareRange.maxFare}`}
                  quote={fareRange}
                  value={fareChoice}
                  onChange={setFareChoice}
                  guest={false}
                />
              )}
              {quoteError && (
                <p className="mt-3 text-xs text-destructive" role="alert">
                  {quoteError}
                </p>
              )}

              {loading ? null : !user ? (
                <div className="mt-6 space-y-3 text-sm">
                  <p className="text-muted-foreground">Sign in to check out your cart. Your items stay here.</p>
                  <ButtonLink href="/sign-in?next=/cart" size="md" className="w-full">
                    Sign in to check out
                  </ButtonLink>
                  <p className="text-center text-xs text-muted-foreground">
                    New here?{' '}
                    <Link href="/sign-up" className="text-primary hover:underline">
                      Create an account
                    </Link>
                  </p>
                </div>
              ) : pending ? (
                <div className="mt-6 space-y-3">
                  <a
                    href={pending.authorizationUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex w-full items-center justify-center rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    Pay {formatNaira(pending.amount)}
                  </a>
                  <Button type="button" variant="secondary" size="md" className="w-full" disabled={verifying} onClick={confirmPayment}>
                    {verifying ? (
                      <span className="flex items-center justify-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" /> Checking…
                      </span>
                    ) : (
                      "I've paid: confirm my order"
                    )}
                  </Button>
                  {verifyMessage && <p className="text-xs text-muted-foreground">{verifyMessage}</p>}
                </div>
              ) : (
                <form onSubmit={placeOrder} noValidate className="mt-6 space-y-3">
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Delivery address</span>
                    <input className={field} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="House number, street, landmark" />
                    <UseMyLocation point={point} onChange={setPoint} />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block text-sm">
                      <span className="mb-1 block font-medium">Area</span>
                      <select className={field} value={area} onChange={(e) => setArea(e.target.value)}>
                        {AREAS.map((a) => (
                          <option key={a}>{a}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm">
                      <span className="mb-1 block font-medium">Phone</span>
                      <input className={field} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0801 234 5678" />
                    </label>
                  </div>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Note for the rider (optional)</span>
                    <input className={field} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
                  </label>
                  <label className="block text-sm">
                    <span className="mb-1 block font-medium">Promo code (optional)</span>
                    <input className={field} value={promoCode} onChange={(e) => setPromoCode(e.target.value.toUpperCase())} maxLength={30} />
                    {quote?.promoError && promoCode.trim() && <span className="mt-1 block text-xs text-destructive">{quote.promoError}</span>}
                  </label>
                  {(quote?.freeDeliveryCredits ?? 0) > 0 && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={useFree} onChange={(e) => setUseFree(e.target.checked)} /> Use a free delivery ({quote!.freeDeliveryCredits} left)
                    </label>
                  )}
                  {cartHasSwap(cart) && <SwapTerms checked={swapOk} onChange={setSwapOk} />}
                  {providers.length > 1 && (
                    <fieldset className="text-sm">
                      <legend className="mb-1 font-medium">Pay with</legend>
                      <div className="flex flex-wrap gap-2">
                        {providers.map((p) => (
                          <label key={p.id} className={`cursor-pointer rounded-lg border px-3 py-1.5 ${provider === p.id ? 'border-primary bg-primary/10' : 'border-border'}`}>
                            <input type="radio" name="provider" className="sr-only" checked={provider === p.id} onChange={() => setProvider(p.id)} />
                            {p.label}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {error && (
                    <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
                      <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                      <div>{error}</div>
                    </div>
                  )}
                  <Button type="submit" variant="primary" size="lg" className="w-full" disabled={placing || !!quoteError || (cartHasSwap(cart) && !swapOk)}>
                    {placing ? 'Starting payment…' : `Place order · ${formatNaira(total)}`}
                  </Button>
                  <p className="text-xs text-muted-foreground">Payment is held until the delivery is confirmed with your PIN.</p>
                </form>
              )}
            </aside>
          </div>
        )}
      </main>
    </>
  );
}
