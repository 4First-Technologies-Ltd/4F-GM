'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { RequirePermission } from '@/admin/permissions/require-permission';
import { ResourceList } from '@/admin/resource/resource-list';
import { auditModule } from '@/admin/modules/audit';
import { userActivityModule } from '@/admin/modules/user-activity';
import { LoadingState } from '@/admin/primitives/states';

/**
 * Who did what. Two trails: admins (audit_logs) and everyone else — customers,
 * vendors, branch managers, riders and logistics companies (user_activity_logs).
 */

type Tab = 'admins' | 'users';
const TABS: { value: Tab; label: string }[] = [
  { value: 'users', label: 'User activity' },
  { value: 'admins', label: 'Admin actions' }
];

export default function AuditPage() {
  // useSearchParams (inside useResource) requires a Suspense boundary in the
  // App Router, or the whole route opts out of static rendering.
  return (
    <RequirePermission permission="audit.read">
      <Suspense fallback={<LoadingState />}>
        <AuditView />
      </Suspense>
    </RequirePermission>
  );
}

function AuditView() {
  const router = useRouter();
  const params = useSearchParams();
  const tab: Tab = params.get('tab') === 'admins' ? 'admins' : 'users';

  return (
    <div>
      <div className="adm-segmented" role="tablist" aria-label="Audit trails" style={{ marginBottom: 'var(--space-4)' }}>
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            className="adm-segment"
            aria-pressed={tab === t.value}
            aria-selected={tab === t.value}
            // Filters belong to one trail, so switching starts clean.
            onClick={() => router.replace(`/dashboard/audit?tab=${t.value}`)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'users' ? <ResourceList key="users" config={userActivityModule} /> : <ResourceList key="admins" config={auditModule} />}
    </div>
  );
}
