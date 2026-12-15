import type { MetadataRoute } from 'next';
import { PUBLIC_ROUTES, SITE_URL } from '@/lib/site';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:9000';

// Listings and services change daily; rebuild the list at most once an hour.
export const revalidate = 3600;

async function ids(path: string, key: 'listings' | 'services'): Promise<{ id: string; updatedAt?: string }[]> {
  try {
    const res = await fetch(`${API}${path}`, { next: { revalidate: 3600 } });
    if (!res.ok) return [];
    const data = (await res.json()) as Record<string, { id: string; updatedAt?: string }[]>;
    return data[key] ?? [];
  } catch {
    return []; // the backend being down must never take the sitemap down
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [listings, services] = await Promise.all([
    ids('/api/marketplace/listings?kinds=GAS,ACCESSORY', 'listings'),
    ids('/api/services', 'services'),
  ]);
  const now = new Date();
  const pages = PUBLIC_ROUTES.map((r) => ({
    url: `${SITE_URL}${r.path === '/' ? '' : r.path}`,
    lastModified: now,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));
  const dynamic = (base: string, rows: { id: string; updatedAt?: string }[]) =>
    rows.map((r) => ({
      url: `${SITE_URL}${base}/${encodeURIComponent(r.id)}`,
      lastModified: r.updatedAt ? new Date(r.updatedAt) : now,
      changeFrequency: 'daily' as const,
      priority: 0.6,
    }));
  return [...pages, ...dynamic('/marketplace', listings), ...dynamic('/services', services)];
}
