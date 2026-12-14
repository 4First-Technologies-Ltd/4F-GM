'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { TeamManager } from '@/components/vendor/TeamManager';

/** The owner's team and roles (vendor staff roles). Owners only: staff never manage staff. */
export default function TeamPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const isOwner = user?.role === 'VENDOR';

  useEffect(() => {
    if (!loading && user && !isOwner) router.replace('/dashboard');
  }, [loading, user, isOwner, router]);

  if (!isOwner) return null;
  return <TeamManager />;
}
