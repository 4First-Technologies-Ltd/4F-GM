'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Stock used to be the branch manager's page. With vendor staff roles, stock lives on
 * Products (/dashboard/listings), which shows each person what their role allows. Old
 * bookmarks land there.
 */
export default function StockPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/dashboard/listings');
  }, [router]);
  return null;
}
