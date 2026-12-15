import type { Metadata } from "next";
import { SITE_URL, SITE_NAME } from "@/lib/site";
import { JsonLd } from "@/components/seo/JsonLd";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:9000";

type Svc = {
  id: string;
  title: string;
  description: string | null;
  categoryLabel: string;
  calloutFee: number;
  imageUrl: string | null;
  areas: string[];
  rating: { average: number; count: number };
  vendor: { businessName: string; city: string | null; state: string | null };
};

async function load(id: string): Promise<Svc | null> {
  try {
    const res = await fetch(`${API}/api/services/${encodeURIComponent(id)}`, { next: { revalidate: 300 } });
    if (!res.ok) return null;
    return ((await res.json()) as { service: Svc }).service;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const s = await load(id);
  if (!s) return { title: "Service" };
  const description = s.description?.slice(0, 200) || `${s.categoryLabel} by ${s.vendor.businessName}. Pay a call-out fee of ₦${s.calloutFee.toLocaleString("en-NG")} to book.`;
  return {
    title: `${s.title} — ${s.vendor.businessName}`,
    description,
    alternates: { canonical: `/services/${id}` },
    openGraph: { title: s.title, description, url: `/services/${id}`, ...(s.imageUrl ? { images: [s.imageUrl] } : {}) },
  };
}

export default async function ServiceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const s = await load(id);
  return (
    <>
      {s && (
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "Service",
            name: s.title,
            serviceType: s.categoryLabel,
            description: s.description ?? undefined,
            url: `${SITE_URL}/services/${id}`,
            image: s.imageUrl ?? undefined,
            areaServed: s.areas.length ? s.areas : [s.vendor.city, s.vendor.state].filter(Boolean),
            provider: { "@type": "LocalBusiness", name: s.vendor.businessName },
            offers: { "@type": "Offer", price: s.calloutFee, priceCurrency: "NGN", description: "Call-out fee" },
            ...(s.rating.count > 0
              ? { aggregateRating: { "@type": "AggregateRating", ratingValue: s.rating.average, reviewCount: s.rating.count } }
              : {}),
            brand: SITE_NAME,
          }}
        />
      )}
      {children}
    </>
  );
}
