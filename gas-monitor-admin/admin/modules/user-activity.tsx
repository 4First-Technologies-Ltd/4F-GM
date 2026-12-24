import type { ResourceConfig } from '@/admin/resource/types';
import { createDataSource } from '@/admin/data/source';
import { formatDateTime, formatRelative, humaniseEnum, shortId } from '@/admin/primitives/format';
import type { UserActivityRow } from './types';

/**
 * User activity — APPEND-ONLY, like the admin audit log beside it. Who (a
 * customer, vendor, branch manager, rider or logistics company) did what, and to
 * which record. Written by the backend's lib/userActivity.ts after a request
 * succeeds; nothing here can change it.
 */

const data = createDataSource<UserActivityRow>({ path: '/audit/users' });

const ROLE_LABEL: Record<UserActivityRow['actorRole'], string> = {
  CONSUMER: 'Customer',
  VENDOR: 'Vendor',
  BRANCH_MANAGER: 'Branch manager',
  RIDER: 'Rider',
  LOGISTICS_COMPANY: 'Logistics company'
};

const ACTIONS = [
  'SIGNED_UP', 'SIGNED_IN', 'SIGN_IN_FAILED', 'PASSWORD_RESET', 'PROFILE_UPDATED', 'BANK_ACCOUNT_CHANGED', 'ACCOUNT_DELETED',
  'ORDER_PLACED', 'ORDER_ACCEPTED', 'ORDER_REJECTED', 'JOB_TAKEN', 'JOB_RELEASED', 'ORDER_PICKED_UP', 'ORDER_DELIVERED', 'SWAP_FAILED',
  'LISTING_CREATED', 'LISTING_UPDATED', 'LISTING_DELETED', 'STOCK_CHANGED',
  'BRANCH_CREATED', 'BRANCH_CLOSED', 'MANAGER_INVITED', 'SERVICE_BOOKED', 'SERVICE_REQUEST_COMPLETED',
  'WENT_ONLINE', 'WENT_OFFLINE', 'ROLE_SWITCHED', 'DATA_EXPORTED'
].map((value) => ({ value, label: humaniseEnum(value) }));

/** "Ada Obi (Vendor)": who it was, in the capacity they acted in. */
export const whoActed = (a: Pick<UserActivityRow, 'actorName' | 'actorRole'>) => `${a.actorName} (${ROLE_LABEL[a.actorRole] ?? humaniseEnum(a.actorRole)})`;

export const userActivityModule: ResourceConfig<UserActivityRow> = {
  resource: 'user-activity',
  label: 'User activity',
  labelSingular: 'entry',
  readOnly: true,

  primaryKey: 'id',
  displayField: 'summary',

  columns: [
    {
      key: 'who',
      header: 'Who',
      accessor: (a) => a.actorName,
      priority: 1,
      render: (a) => (
        <>
          <strong>{a.actorName}</strong>
          <span className="adm-td-sub">
            {ROLE_LABEL[a.actorRole] ?? a.actorRole} · {a.actorEmail}
          </span>
        </>
      )
    },
    {
      key: 'summary',
      header: 'What they did',
      accessor: (a) => a.summary,
      priority: 1,
      render: (a) => (
        <>
          {a.summary}
          <span className="adm-td-sub">{humaniseEnum(a.action)}</span>
        </>
      )
    },
    { key: 'client', header: 'From', accessor: (a) => (a.client === 'app' ? 'App' : a.client === 'web' ? 'Website' : '—'), priority: 3 },
    {
      key: 'createdAt',
      header: 'When',
      accessor: (a) => a.createdAt,
      type: 'relative-date',
      priority: 1,
      render: (a) => (
        <>
          {formatDateTime(a.createdAt)}
          <span className="adm-td-sub">{formatRelative(a.createdAt)}</span>
        </>
      )
    }
  ],

  filters: [
    {
      key: 'role',
      label: 'Who',
      type: 'segmented',
      options: [
        { value: 'CONSUMER', label: 'Customers' },
        { value: 'VENDOR', label: 'Vendors' },
        { value: 'BRANCH_MANAGER', label: 'Managers' },
        { value: 'RIDER', label: 'Riders' },
        { value: 'LOGISTICS_COMPANY', label: 'Companies' }
      ]
    },
    { key: 'action', label: 'Action', type: 'select', secondary: true, options: ACTIONS }
  ],

  search: { placeholder: 'Search name, email, action or record id…' },
  defaultPageSize: 50,

  detail: {
    title: (a) => humaniseEnum(a.action),
    subtitle: (a) => `${whoActed(a)} · ${formatDateTime(a.createdAt)}`,
    sections: [
      {
        title: 'Who',
        fields: [
          { key: 'actorName', label: 'Name', accessor: (a) => a.actorName },
          { key: 'actorEmail', label: 'Email', accessor: (a) => a.actorEmail },
          { key: 'actorRole', label: 'Acting as', accessor: (a) => ROLE_LABEL[a.actorRole] ?? a.actorRole },
          { key: 'userId', label: 'Account id', accessor: (a) => a.userId },
          { key: 'client', label: 'From', accessor: (a) => (a.client === 'app' ? 'Mobile app' : a.client === 'web' ? 'Website' : 'Unknown') },
          { key: 'ip', label: 'IP address', accessor: (a) => a.ipAddress ?? '—' }
        ]
      },
      {
        title: 'What',
        fields: [
          { key: 'summary', label: 'Summary', accessor: (a) => a.summary, full: true },
          { key: 'action', label: 'Action', accessor: (a) => humaniseEnum(a.action) },
          { key: 'resource', label: 'Record type', accessor: (a) => humaniseEnum(a.resource) },
          {
            key: 'resourceId',
            label: 'Record',
            accessor: (a) => a.resourceId,
            render: (a) =>
              a.resourceId ? (
                <span style={{ fontFamily: 'var(--font-mono)' }} title={a.resourceId}>
                  {shortId(a.resourceId)}
                </span>
              ) : (
                <span className="adm-muted">—</span>
              )
          },
          { key: 'when', label: 'Date and time', accessor: (a) => a.createdAt, render: (a) => <>{formatDateTime(a.createdAt)}</> }
        ]
      }
    ]
  },

  permissions: { read: 'audit.read' },

  data,

  emptyState: {
    title: 'No user activity yet',
    description: 'Sign-ins, orders, acceptances, deliveries, listing changes and account changes by customers, vendors and riders appear here as they happen.'
  }
};
