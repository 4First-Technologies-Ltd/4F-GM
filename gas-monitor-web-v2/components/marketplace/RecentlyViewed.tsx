'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { clearRecentlyViewed, loadRecentlyViewed, type ViewedItem } from '@/lib/recently-viewed';

/** "Recently viewed" strip, from this browser only (lib/recently-viewed.ts). Hidden when empty. */
export function RecentlyViewed() {
  const [items, setItems] = useState<ViewedItem[]>([]);
  useEffect(() => setItems(loadRecentlyViewed()), []);
  if (items.length === 0) return null;
  return (
    <section className="border-b border-border/70 px-6 py-10" aria-label="Recently viewed">
      <div className="mx-auto w-full max-w-7xl">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Recently viewed</h2>
          <button
            type="button"
            onClick={() => {
              clearRecentlyViewed();
              setItems([]);
            }}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Clear
          </button>
        </div>
        <div className="mt-4 flex gap-3 overflow-x-auto pb-2">
          {items.map((i) => (
            <Link key={i.id} href={`/marketplace/${i.id}`} className="block w-40 flex-shrink-0 overflow-hidden rounded-xl border border-border/70 bg-card/60 hover:border-primary/50">
              {i.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={i.image} alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" />
              ) : (
                <div className="aspect-[4/3] w-full bg-muted" />
              )}
              <div className="p-2.5">
                <p className="line-clamp-2 text-sm font-medium">{i.title}</p>
                <p className="mt-0.5 break-words text-xs text-muted-foreground">{i.vendor}</p>
                {i.priceLabel && <p className="mt-0.5 text-sm font-semibold">{i.priceLabel}</p>}
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
