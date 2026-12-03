'use client';

import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { cartCount, useCart } from '@/lib/cart';

/** Cart icon with the number of items, for the site header and the dashboard top bar. */
export function CartButton({ className = '' }: { className?: string }) {
  const cart = useCart();
  const count = cartCount(cart);
  return (
    <Link
      href="/cart"
      aria-label={count ? `Cart, ${count} item${count === 1 ? '' : 's'}` : 'Cart'}
      className={`relative inline-flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/[0.06] hover:text-foreground ${className}`}
    >
      <ShoppingCart className="h-5 w-5" aria-hidden />
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}
