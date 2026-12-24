import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Star, MapPin, Check, Phone, Mail, Clock } from "lucide-react";
import { ButtonLink } from "@/components/motion/button/base";
import { AnimatedBadge } from "@/components/motion/animated-badge";
import {
  CATEGORY_LABEL,
  getListing,
  isPurchasable,
  sellerRoleOf,
  SELLER_ROLE_LABEL,
  MANUFACTURER,
  MONITOR_LISTING_ID,
  MONITOR_MOQ,
  monitorDealers,
} from "@/lib/catalog";
import { findListing, kgOf, priceFor } from "@/lib/marketplace";
import { ACCESSORY_CATEGORY_LABEL } from "@/lib/catalog";
import { LocationMap } from "@/components/marketplace/LocationMap";
import { SellerMark } from "@/components/marketplace/SellerMark";
import { SaveListing } from "@/components/marketplace/SaveListing";
import { AddToCart } from "@/components/marketplace/AddToCart";
import { ListingAlerts, ProductReviews, RecordView, RelatedListings, ShareListing } from "@/components/marketplace/ProductExtras";
import { VendorReviews } from "@/components/marketplace/VendorReviews";
import { formatNaira } from "@/lib/format";
import { swapPricePerKg } from "@/lib/swap";
import { JsonLd } from "@/components/seo/JsonLd";
import { SITE_URL } from "@/lib/site";

// Vendor listings come and go as vendors add, edit or lose approval, so the
// page renders on request with a short cache rather than being prebuilt.
const FETCH_INIT = { next: { revalidate: 60 } };

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const listing = await findListing(id, FETCH_INIT);
  return {
    title: listing ? `${listing.title} — ${listing.vendor}` : "Listing",
    description: listing?.description,
    alternates: { canonical: `/marketplace/${id}` },
    openGraph: {
      title: listing ? `${listing.title} — ${listing.vendor}` : "Listing",
      description: listing?.description,
      url: `/marketplace/${id}`,
      ...(listing?.image ? { images: [listing.image] } : {}),
    },
  };
}

export default async function ListingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const listing = await findListing(id, FETCH_INIT);
  if (!listing) notFound();
  const perKg = listing.pricePerKg != null;
  const accessory = listing.kind === "ACCESSORY";
  const lowStock = accessory && listing.stockQty != null && listing.stockQty > 0 && listing.stockQty <= 5;

  const productLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: listing.title,
    description: listing.description || undefined,
    image: listing.image || undefined,
    brand: listing.brand ? { "@type": "Brand", name: listing.brand } : undefined,
    url: `${SITE_URL}/marketplace/${id}`,
    ...(listing.reviews > 0 && listing.rating > 0
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: listing.rating, reviewCount: listing.reviews } }
      : {}),
    ...(listing.price != null || listing.pricePerKg != null
      ? {
          offers: {
            "@type": "Offer",
            priceCurrency: "NGN",
            price: listing.pricePerKg ?? listing.price,
            ...(listing.pricePerKg != null
              ? { priceSpecification: { "@type": "UnitPriceSpecification", price: listing.pricePerKg, priceCurrency: "NGN", unitCode: "KGM" } }
              : {}),
            availability: listing.inStock === false ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
            seller: { "@type": "Organization", name: listing.vendor },
          },
        }
      : {}),
  };

  return (
    <main className="mx-auto max-w-5xl px-6 pb-24 pt-32">
      <JsonLd data={productLd} />
      <Link
        href="/marketplace"
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← Back to marketplace
      </Link>

      <div className="mt-8 grid gap-10 md:grid-cols-[1.4fr_1fr]">
        <div>
          <div className="flex items-start gap-3">
            <AnimatedBadge status={listing.isOpen ? "success" : "info"} size="sm">
              {perKg || accessory ? listing.hours : listing.isOpen ? "Open now" : listing.hours}
            </AnimatedBadge>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              {listing.reviews > 0 ? (
                <>
                  <Star size={12} className="fill-current" />
                  {listing.rating.toFixed(1)} · {listing.reviews} reviews
                </>
              ) : (
                "New on 4FG"
              )}
            </span>
          </div>

          <RecordView listing={listing} />
          <div className="mt-4 flex items-start justify-between gap-4">
            <h1 className="text-4xl font-semibold">{listing.title}</h1>
            <div className="pt-2">
              <ShareListing listing={listing} />
            </div>
          </div>
          {listing.kind === "ACCESSORY" && listing.productRating && listing.productRating.count > 0 && (
            <p className="mt-2 flex items-center gap-1 text-sm text-muted-foreground">
              <Star size={14} className="fill-current text-amber-500" />
              <strong className="text-foreground">{listing.productRating.average.toFixed(1)}</strong> · {listing.productRating.count} product review
              {listing.productRating.count === 1 ? "" : "s"}
            </p>
          )}

          {listing.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={listing.image}
              alt={`${listing.title} from ${listing.vendor}`}
              className="mt-4 aspect-[4/3] w-full max-w-xl rounded-2xl object-cover"
            />
          )}
          {accessory && listing.gallery && listing.gallery.length > 1 && (
            <ul className="mt-3 grid max-w-xl grid-cols-4 gap-2 sm:grid-cols-6" aria-label="More photos">
              {listing.gallery.slice(1).map((g) => (
                <li key={g.src}>
                  <a href={g.src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={g.src} alt={g.alt} className="aspect-square w-full object-cover" loading="lazy" />
                  </a>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 flex items-center gap-2">
            <SellerMark listing={listing} size={48} className="h-12 w-12 rounded-lg" />
            <div>
              <p className="font-medium">
                {listing.vendor}
                {listing.verified && (
                  <span className="ml-2 inline-flex items-center gap-1 text-xs text-green-600">
                    <Check size={12} /> Verified
                  </span>
                )}
              </p>
              <p className="text-sm text-muted-foreground flex items-center gap-1">
                <MapPin size={14} /> {listing.location}
              </p>
            </div>
          </div>

          <p className="mt-6 max-w-prose text-muted-foreground">
            {listing.description}
          </p>

          <dl className="mt-8 grid grid-cols-2 gap-4 text-sm">
            <div className="rounded-xl border border-border/70 bg-card/60 p-4">
              <dt className="text-muted-foreground">Category</dt>
              <dd className="mt-1 text-lg font-medium">
                {accessory && listing.accessoryCategory ? ACCESSORY_CATEGORY_LABEL[listing.accessoryCategory] : CATEGORY_LABEL[listing.category]}
              </dd>
            </div>
            {accessory ? (
              <div className="rounded-xl border border-border/70 bg-card/60 p-4">
                <dt className="text-muted-foreground">Brand</dt>
                <dd className="mt-1 text-lg font-medium">{listing.brand ?? "Not stated"}</dd>
              </div>
            ) : (
              <div className="rounded-xl border border-border/70 bg-card/60 p-4">
                <dt className="text-muted-foreground">Available sizes</dt>
                <dd className="mt-1 text-lg font-medium">{listing.sizes.join(", ")}</dd>
              </div>
            )}
          </dl>

          {accessory && listing.specs && listing.specs.length > 0 && (
            <section className="mt-8">
              <h2 className="text-lg font-semibold">Details</h2>
              <dl className="mt-3 divide-y divide-border/70 rounded-xl border border-border/70 bg-card/60 text-sm">
                {listing.specs.map((sp) => (
                  <div key={sp.label} className="grid grid-cols-[minmax(120px,1fr)_2fr] gap-4 px-4 py-2.5">
                    <dt className="text-muted-foreground">{sp.label}</dt>
                    <dd className="font-medium">{sp.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <ProductReviews listing={listing} />

          {/* Where to find a dealer or vendor in person. */}
          {sellerRoleOf(listing) !== "manufacturer" &&
            listing.lat != null &&
            listing.lng != null && (
              <section className="mt-10">
                <h2 className="text-lg font-semibold">{sellerRoleOf(listing) === "dealer" ? "Find this dealer" : "Where to find this vendor"}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {sellerRoleOf(listing) === "dealer"
                    ? "Walk in to see the monitor, buy a unit, or have one fitted."
                    : "Deliveries go out from this address."}
                </p>
                <div className="mt-4">
                  <LocationMap
                    lat={listing.lat}
                    lng={listing.lng}
                    address={[
                      listing.location,
                      listing.location.includes(listing.city) ? null : listing.city,
                      listing.state,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    label={listing.vendor}
                  />
                </div>
              </section>
            )}

          {/* Retail runs through the dealer network; trade packs come direct. */}
          {listing.id === MONITOR_LISTING_ID && monitorDealers().length > 0 && (
            <section className="mt-10">
              <h2 className="text-lg font-semibold">Authorized dealers</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Prefer to buy a single unit in person? These authorized dealers
                retail the 4FG Monitor, fit it and support it. Orders of{" "}
                {listing.minOrderQty ?? MONITOR_MOQ} units or more are supplied direct by {MANUFACTURER}.
              </p>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {monitorDealers().map((d) => (
                  <li
                    key={d.id}
                    className="rounded-xl border border-border/70 bg-card/60 p-4"
                  >
                    <Link
                      href={`/marketplace/${d.id}`}
                      className="font-medium hover:underline"
                    >
                      {d.vendor}
                    </Link>
                    <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                      <MapPin size={12} /> {d.city}, {d.state}
                    </p>
                    {d.contact?.phone && (
                      <a
                        href={`tel:${d.contact.phone.replace(/\s/g, "")}`}
                        className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline"
                      >
                        <Phone size={12} /> {d.contact.phone}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="h-fit rounded-2xl border border-border/70 bg-card/80 p-6 backdrop-blur">
          {isPurchasable(listing) ? (
            <>
              <p className="text-sm text-muted-foreground">Price</p>
              <p className="mt-1 font-mono text-3xl font-semibold">
                {formatNaira(perKg ? listing.pricePerKg! : listing.price!)}
                {perKg ? (
                  <span className="ml-1 font-sans text-sm font-normal text-muted-foreground">
                    / kg
                  </span>
                ) : listing.minOrderQty || accessory ? (
                  <span className="ml-1 font-sans text-sm font-normal text-muted-foreground">
                    {accessory ? "each" : "/ unit"}
                  </span>
                ) : null}
              </p>
              {lowStock && (
                <p className="mt-2 w-fit rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
                  Only {listing.stockQty} left
                </p>
              )}

              {listing.minOrderQty ? (
                <div className="mt-4 rounded-xl border border-accent/40 bg-accent/[0.08] p-4">
                  <p className="text-sm font-medium">
                    Minimum order: {listing.minOrderQty} units
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The 4FG Monitor is sold direct by {MANUFACTURER} in trade
                    packs. Total from{" "}
                    <span className="font-medium text-foreground">
                      {formatNaira(listing.price! * listing.minOrderQty)}
                    </span>
                    .
                  </p>
                </div>
              ) : null}

              {listing.sellsLoose && (
                <p className="mt-4 rounded-xl bg-primary/10 px-3 py-2 text-xs font-medium text-primary">
                  Buy by weight or by amount: tell us how many kg, or how much money you have.
                </p>
              )}

              {listing.swapEnabled && (
                <p className="mt-4 rounded-xl bg-primary/10 px-3 py-2 text-xs font-medium text-primary">
                  Cylinder swap: hand back an empty cylinder of the same size and pay{" "}
                  {formatNaira(swapPricePerKg(listing))}/kg instead of {formatNaira(listing.pricePerKg ?? 0)}/kg. No deposit.
                </p>
              )}

              {perKg && listing.sizes.length > 0 && (
                <ul className="mt-4 space-y-1 text-sm">
                  {listing.sizes
                    .filter((s) => kgOf(s) != null)
                    .map((s) => (
                      <li key={s} className="flex justify-between">
                        <span className="text-muted-foreground">{s}</span>
                        <span className="font-medium">{formatNaira(priceFor(listing, s)!)}</span>
                      </li>
                    ))}
                </ul>
              )}

              {listing.deliveryToday && (
                <p className="mt-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary w-fit">
                  Same-day delivery available
                </p>
              )}

              <div className="mt-6 flex flex-col gap-3">
                {listing.isOpen || (!perKg && !accessory) ? (
                  <ButtonLink
                    href={`/checkout?item=${listing.id}${
                      listing.minOrderQty ? `&qty=${listing.minOrderQty}` : ""
                    }`}
                    size="lg"
                  >
                    Order now
                  </ButtonLink>
                ) : (
                  <p className="rounded-full bg-muted px-4 py-3 text-center text-sm font-medium text-muted-foreground">
                    {listing.hours}
                  </p>
                )}
                {(perKg || accessory) && listing.weekHours && (
                  <details className="rounded-xl border border-border px-4 py-3 text-sm">
                    <summary className="flex cursor-pointer items-center gap-2 font-medium text-foreground">
                      <Clock size={14} className="text-primary" aria-hidden /> Opening hours
                    </summary>
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground">
                      {listing.weekHours.map((d) => (
                        <div key={d.day} className="contents">
                          <dt className="font-medium text-foreground">{d.day}</dt>
                          <dd>{d.hours}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                )}
                <ListingAlerts listing={listing} />
                {/* Vendor listings (gas by size, accessories) can go in the cart with others from the same supplier. */}
                {listing.kind && listing.isOpen && <AddToCart listing={listing} />}
                {/* Only vendor listings live in the database; platform ones (like the 4FG Monitor) cannot be saved. */}
                {!getListing(listing.id) && <SaveListing listingId={listing.id} />}
              </div>
              <p className="mt-4 text-xs text-muted-foreground">
                Payment is held until the delivery is confirmed in the app.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {SELLER_ROLE_LABEL[sellerRoleOf(listing)]}
              </p>
              <p className="mt-1 text-lg font-semibold">{listing.vendor}</p>
              <p className="mt-3 text-sm text-muted-foreground">
                An authorized {MANUFACTURER} dealer. They retail units of the
                4FG Monitor, fit it to your cylinder and handle after-sales
                support. Contact them directly for stock, pricing and pickup.
              </p>

              <dl className="mt-6 space-y-4 border-t border-border/70 pt-6 text-sm">
                <div className="flex items-start gap-3">
                  <Phone size={16} className="mt-0.5 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                      Phone
                    </dt>
                    <dd>
                      <a
                        href={`tel:${listing.contact!.phone.replace(/\s/g, "")}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {listing.contact!.phone}
                      </a>
                    </dd>
                  </div>
                </div>

                {listing.contact?.email && (
                  <div className="flex items-start gap-3">
                    <Mail size={16} className="mt-0.5 shrink-0 text-primary" />
                    <div className="min-w-0">
                      <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                        Email
                      </dt>
                      <dd className="break-words">
                        <a
                          href={`mailto:${listing.contact.email}`}
                          className="font-medium text-primary hover:underline"
                        >
                          {listing.contact.email}
                        </a>
                      </dd>
                    </div>
                  </div>
                )}

                <div className="flex items-start gap-3">
                  <MapPin size={16} className="mt-0.5 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                      Address
                    </dt>
                    <dd>
                      {listing.location}
                      <span className="block text-muted-foreground">
                        {listing.location.includes(listing.city)
                          ? listing.state
                          : `${listing.city}, ${listing.state}`}
                      </span>
                    </dd>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Clock size={16} className="mt-0.5 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                      Opening hours
                    </dt>
                    <dd>{listing.hours}</dd>
                  </div>
                </div>
              </dl>

              <a
                href={`tel:${listing.contact!.phone.replace(/\s/g, "")}`}
                className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-base font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <Phone size={16} /> Call dealer
              </a>

              <p className="mt-4 text-xs text-muted-foreground">
                Buying {MONITOR_MOQ} or more?{" "}
                <Link
                  href={`/marketplace/${MONITOR_LISTING_ID}`}
                  className="font-medium text-primary hover:underline"
                >
                  Order direct from {MANUFACTURER.split(" ")[0]}
                </Link>
              </p>
            </>
          )}
        </aside>
      </div>

      <RelatedListings listing={listing} />
      {listing.vendorId && <VendorReviews vendorId={listing.vendorId} />}
    </main>
  );
}
