'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { API_BASE_URL } from '@/lib/api';

interface Banner {
  id: string;
  title: string;
  body: string | null;
  imageUrl: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
}

/** Banners set by 4FG admins for a page (backend GET /api/marketplace/banners). Hidden when there are none. */
export function Banners({ placement }: { placement: 'MARKETPLACE' | 'SERVICES' }) {
  const [banners, setBanners] = useState<Banner[]>([]);
  useEffect(() => {
    fetch(`${API_BASE_URL}/api/marketplace/banners?placement=${placement}`)
      .then((r) => (r.ok ? r.json() : { banners: [] }))
      .then((d: { banners: Banner[] }) => setBanners(d.banners ?? []))
      .catch(() => {});
  }, [placement]);
  if (banners.length === 0) return null;
  return (
    <div className="mb-8 flex snap-x gap-4 overflow-x-auto pb-2" aria-label="Offers">
      {banners.map((b) => {
        const inner = (
          <div className="relative flex min-h-[140px] w-[min(85vw,560px)] flex-shrink-0 snap-start overflow-hidden rounded-2xl border border-border/70 bg-primary/[0.08]">
            {b.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={b.imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
            )}
            <div className={`relative flex flex-col justify-end p-5 ${b.imageUrl ? 'w-full bg-gradient-to-t from-black/70 to-transparent text-white' : ''}`}>
              <p className="text-lg font-semibold">{b.title}</p>
              {b.body && <p className={`mt-1 text-sm ${b.imageUrl ? 'text-white/85' : 'text-muted-foreground'}`}>{b.body}</p>}
              {b.linkUrl && <span className="mt-2 text-sm font-semibold underline">{b.linkLabel || 'See more'} →</span>}
            </div>
          </div>
        );
        if (!b.linkUrl) return <div key={b.id}>{inner}</div>;
        return b.linkUrl.startsWith('/') ? (
          <Link key={b.id} href={b.linkUrl}>
            {inner}
          </Link>
        ) : (
          <a key={b.id} href={b.linkUrl} target="_blank" rel="noreferrer">
            {inner}
          </a>
        );
      })}
    </div>
  );
}
