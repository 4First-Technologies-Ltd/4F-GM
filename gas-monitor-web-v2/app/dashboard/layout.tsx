'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { homeRouteFor } from '@/lib/home-route';
import Sidebar from '@/components/dashboard/Sidebar';
import Topbar from '@/components/dashboard/Topbar';
import ApprovalBanner from '@/components/dashboard/ApprovalBanner';
import BillingBanner from '@/components/dashboard/BillingBanner';
import { VendorAccessProvider } from '@/lib/vendor-access';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/sign-in');
      return;
    }
    if (user && homeRouteFor(user) !== '/dashboard') {
      router.replace(homeRouteFor(user));
    }
  }, [loading, user, router]);

  if (loading || !user || homeRouteFor(user) !== '/dashboard') {
    return (
      <main className="flex items-center justify-center min-h-dvh bg-background">
        <div className="text-center">
          <div className="inline-block mb-4">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
          <p className="text-muted-foreground">Loading your dashboard…</p>
        </div>
      </main>
    );
  }

  return (
    <VendorAccessProvider>
    <div className="flex h-dvh bg-background">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex-1 flex flex-col overflow-hidden">
        <Topbar onMenuClick={() => setSidebarOpen(true)} />
        <main className="flex-1 overflow-auto">
          <div className="px-4 py-6 md:px-6 md:py-8">
            <ApprovalBanner />
            <BillingBanner />
            {children}
          </div>
        </main>
      </div>
    </div>
    </VendorAccessProvider>
  );
}
