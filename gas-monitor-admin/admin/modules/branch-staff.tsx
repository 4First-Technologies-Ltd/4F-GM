import type { ResourceConfig } from '@/admin/resource/types';
import { createDataSource } from '@/admin/data/source';
import { formatDate, formatDateTime, formatRelative } from '@/admin/primitives/format';
import type { BranchStaffRow } from './types';

/**
 * Business staff: who works for which business, in which role, on which branches
 * (vendor staff roles). Read-only: the business owner invites, changes and removes
 * staff; an admin who needs to cut access suspends the branch (Vendors → detail) or
 * the account (All users).
 */

const data = createDataSource<BranchStaffRow>({ path: '/branch-staff' });

/** Plain words for the permission keys the backend sends (lib/vendorAccess.ts). */
const PERMISSION_LABELS: Record<string, string> = {
  'orders.view': 'See orders',
  'orders.respond': 'Accept or reject orders',
  'stock.update': 'Update stock',
  'products.edit': 'Add and edit products',
  'prices.edit': 'Change prices',
  'branches.pause': 'Pause orders',
  'branches.hours': 'Edit opening hours',
  'services.view': 'See service bookings',
  'services.handle': 'Handle service bookings',
  'services.edit': 'Add and edit services',
  'earnings.view': 'See earnings',
  'reviews.view': 'See reviews',
  'support.tickets': 'Contact 4FG support'
};

const branchState = (b: BranchStaffRow['branches'][number]) =>
  b.suspendedAt ? 'suspended by 4FG' : b.isActive ? null : 'closed';

export const branchStaffModule: ResourceConfig<BranchStaffRow> = {
  resource: 'branchStaff',
  label: 'Business staff',
  labelSingular: 'Staff member',
  readOnly: true,

  primaryKey: 'id',
  displayField: 'email',

  columns: [
    {
      key: 'email',
      header: 'Person',
      accessor: (r) => r.user?.name ?? r.email,
      sortable: true,
      priority: 1,
      render: (r) => (
        <>
          {r.user?.name ?? <span className="adm-muted">Not signed up yet</span>}
          <span className="adm-td-sub">{r.email}</span>
        </>
      )
    },
    {
      key: 'business',
      header: 'Business',
      accessor: (r) => r.vendor.businessName,
      priority: 1,
      render: (r) => (
        <>
          {r.vendor.businessName}
          <span className="adm-td-sub">{r.role.name}</span>
        </>
      )
    },
    { key: 'scope', header: 'Branches', accessor: (r) => r.scope, priority: 2 },
    { key: 'status', header: 'Access', accessor: (r) => r.displayStatus, type: 'status', sortable: true, priority: 1 },
    {
      key: 'createdAt',
      header: 'Invited',
      accessor: (r) => r.createdAt,
      type: 'relative-date',
      sortable: true,
      priority: 2,
      render: (r) => <span title={formatDateTime(r.createdAt)}>{formatRelative(r.createdAt)}</span>
    }
  ],

  filters: [
    {
      key: 'status',
      label: 'Access',
      type: 'segmented',
      options: [
        { value: 'ACTIVE', label: 'Active' },
        { value: 'INVITED', label: 'Invited' },
        { value: 'EXPIRED', label: 'Expired' },
        { value: 'REVOKED', label: 'Removed' }
      ]
    }
  ],

  search: { placeholder: 'Search person, role, branch or business…' },
  defaultSort: { field: 'createdAt', direction: 'desc' },

  detail: {
    title: (r) => r.user?.name ?? r.email,
    subtitle: (r) => `${r.role.name} · ${r.vendor.businessName}`,
    statusField: 'displayStatus',
    sections: [
      {
        title: 'Access',
        fields: [
          { key: 'email', label: 'Invited email', accessor: (r) => r.email },
          { key: 'displayStatus', label: 'Status', accessor: (r) => r.displayStatus, type: 'status' },
          { key: 'role', label: 'Role', accessor: (r) => r.role.name },
          {
            key: 'permissions',
            label: 'Can',
            accessor: (r) => r.role.permissions.map((p) => PERMISSION_LABELS[p] ?? p).join(', ') || null
          },
          {
            key: 'branches',
            label: 'Branches',
            accessor: (r) =>
              r.allBranches
                ? 'All branches'
                : r.branches
                    .map((b) => {
                      const note = branchState(b);
                      return note ? `${b.name} (${note})` : b.name;
                    })
                    .join(', ') || null
          },
          { key: 'createdAt', label: 'Invited', accessor: (r) => r.createdAt, type: 'date' },
          {
            key: 'expiresAt',
            label: 'Invite expires',
            accessor: (r) => (r.status === 'INVITED' ? formatDate(r.expiresAt) : null)
          },
          { key: 'revokedAt', label: 'Removed', accessor: (r) => (r.revokedAt ? formatDate(r.revokedAt) : null) },
          { key: 'updatedAt', label: 'Last changed', accessor: (r) => r.updatedAt, type: 'date' }
        ]
      },
      {
        title: 'Account',
        fields: [
          { key: 'name', label: 'Name', accessor: (r) => r.user?.name },
          { key: 'verified', label: 'Email verified', accessor: (r) => (r.user ? (r.user.emailVerified ? 'Yes' : 'No') : null) },
          { key: 'suspended', label: 'Account suspended', accessor: (r) => (r.user ? (r.user.isSuspended ? 'Yes' : 'No') : null) }
        ]
      },
      {
        title: 'Business',
        fields: [{ key: 'vendor', label: 'Business', accessor: (r) => r.vendor.businessName }]
      }
    ]
  },

  permissions: { read: 'branchStaff.read' },

  data,

  emptyState: {
    title: 'No business staff yet',
    description: 'Staff appear here once a business owner invites them from Team.'
  }
};
