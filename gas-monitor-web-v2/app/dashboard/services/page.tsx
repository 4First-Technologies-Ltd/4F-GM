'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { VendorServices } from '@/components/vendor/VendorServices';
import { useVendorAccess } from '@/lib/vendor-access';
import { NoAccess } from '@/components/staff/NoAccess';
import { REQUEST_STATUS_LABEL, servicesApi, type CustomerServiceRequest } from '@/lib/services';
import { formatNaira } from '@/lib/format';

/** Businesses manage their services and bookings here; customers see the visits they booked. */
export default function DashboardServicesPage() {
  const { user } = useAuth();
  const staff = useVendorAccess();
  if (user?.role === 'VENDOR') return <VendorServices />;
  if (user?.role === 'BRANCH_MANAGER') {
    if (staff.loading) return null;
    return staff.canAny(['services.view', 'services.edit']) ? <VendorServices /> : <NoAccess what="services" />;
  }
  return <CustomerBookings />;
}

function CustomerBookings() {
  const [rows, setRows] = useState<CustomerServiceRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    servicesApi
      .mine()
      .then(setRows)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load your bookings.'));
  }, []);
  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h2 className="mb-1 text-2xl font-bold text-foreground">Service bookings</h2>
        <p className="text-sm text-muted-foreground">
          Visits you booked. Give the provider your PIN when the visit is done.{' '}
          <Link href="/services" className="font-medium text-primary hover:underline">
            Book a service
          </Link>
        </p>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!rows && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">You have not booked a service yet.</p>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/services/requests/${r.id}`} className="flex flex-wrap items-center justify-between gap-2 p-4 hover:bg-muted/30">
                <span>
                  <span className="block font-medium">{r.service.title}</span>
                  <span className="block text-sm text-muted-foreground">
                    {r.vendor.businessName} · {r.preferredTime}
                  </span>
                </span>
                <span className="text-right text-sm">
                  <span className="block font-medium">{REQUEST_STATUS_LABEL[r.status]}</span>
                  <span className="text-muted-foreground">{formatNaira(r.calloutFee)} call-out</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
