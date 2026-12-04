import type { ResourceConfig } from '@/admin/resource/types';
import { createDataSource } from '@/admin/data/source';
import { formatDateTime, formatRelative } from '@/admin/primitives/format';
import type { SignInErrorRow } from './types';

/**
 * Sign-in errors — failed Google / Apple sign-ins with the real reason, which the
 * person never sees (they get "Google sign-in failed"). Read-only, kept 90 days.
 * Written by the backend's lib/signInErrors.ts.
 */

const data = createDataSource<SignInErrorRow>({ path: '/sign-in-errors' });

const PROVIDER = { google: 'Google', apple: 'Apple' } as const;
const PLATFORM: Record<string, string> = { android: 'Android', ios: 'iPhone', web: 'Website', unknown: 'Unknown' };

/** What to do about the codes that keep coming up. */
export function hintFor(e: Pick<SignInErrorRow, 'provider' | 'platform' | 'stage' | 'code' | 'detail'>): string | null {
  const code = (e.code ?? '').toUpperCase();
  if (e.provider === 'google' && e.platform === 'android' && (code.includes('DEVELOPER_ERROR') || code === '10')) {
    return "Google does not recognise this app's signing certificate. In Google Cloud (the project of the web client id), add an Android OAuth client with package com.fourfirsttechnologies.gasmonitor and the SHA-1 of the key that signed this install: Play Console → App integrity → App signing for Play installs, or the EAS keystore for direct installs.";
  }
  if (code === 'INVALID_TOKEN' && /audience/i.test(e.detail ?? '')) {
    return "The token was issued to a client id the server does not accept. Add the token's aud (shown in the detail) to GOOGLE_CLIENT_IDS / APPLE_CLIENT_IDS on the backend, or build the app with the right client id.";
  }
  if (code === 'INVALID_TOKEN' && /expired/i.test(e.detail ?? '')) return "The token had expired before it reached us. Check the phone's clock and retry.";
  if (code === 'PROVIDER_DISABLED') return 'The backend has no client ids for this provider. Set them in the server environment.';
  if (code.includes('PLAY_SERVICES')) return 'Google Play services is missing or out of date on this phone.';
  if (code === 'EMAIL_NOT_VERIFIED') return 'The provider says this email address is not verified, so it cannot be linked.';
  if (code === 'ACCOUNT_SUSPENDED') return 'The account is suspended. This is working as intended.';
  if (code.includes('POPUP') || code.includes('ORIGIN') || code === 'IDPIFRAME_INITIALIZATION_FAILED') {
    return 'The website origin is not allowed for this client id. Add it to Authorized JavaScript origins in Google Cloud.';
  }
  if (e.provider === 'apple' && /invalid_client|invalid_request/i.test(`${code} ${e.detail ?? ''}`)) {
    return 'Apple rejected the Services ID or return URL. Check the Services ID configuration in Apple Developer.';
  }
  return null;
}

export const signInErrorsModule: ResourceConfig<SignInErrorRow> = {
  resource: 'sign-in-errors',
  label: 'Sign-in errors',
  labelSingular: 'error',
  readOnly: true,

  primaryKey: 'id',
  displayField: 'message',

  columns: [
    {
      key: 'createdAt',
      header: 'When',
      accessor: (e) => e.createdAt,
      type: 'relative-date',
      priority: 1,
      render: (e) => <span title={formatDateTime(e.createdAt)}>{formatRelative(e.createdAt)}</span>
    },
    {
      key: 'where',
      header: 'Provider',
      accessor: (e) => `${e.provider} ${e.platform}`,
      priority: 1,
      render: (e) => (
        <>
          <strong>{PROVIDER[e.provider] ?? e.provider}</strong> on {PLATFORM[e.platform] ?? e.platform}
          <span className="adm-td-sub">{e.stage === 'device' ? 'Failed on the device' : 'Refused by our server'}</span>
        </>
      )
    },
    {
      key: 'code',
      header: 'Error',
      accessor: (e) => e.code ?? e.message,
      priority: 1,
      render: (e) => (
        <>
          <span style={{ fontFamily: 'var(--font-mono)' }}>{e.code ?? '—'}</span>
          <span className="adm-td-sub" style={{ overflowWrap: 'anywhere' }}>
            {e.message.length > 140 ? `${e.message.slice(0, 140)}…` : e.message}
          </span>
        </>
      )
    },
    {
      key: 'app',
      header: 'App / device',
      accessor: (e) => e.appVersion ?? '',
      priority: 2,
      render: (e) => (
        <>
          {e.appVersion ? `v${e.appVersion}${e.buildNumber ? ` (${e.buildNumber})` : ''}` : '—'}
          <span className="adm-td-sub">{[e.deviceModel, e.osVersion].filter(Boolean).join(' · ') || ''}</span>
        </>
      )
    },
    { key: 'email', header: 'Account', accessor: (e) => e.email ?? '—', priority: 3 }
  ],

  filters: [
    {
      key: 'provider',
      label: 'Provider',
      type: 'segmented',
      options: [
        { value: 'google', label: 'Google' },
        { value: 'apple', label: 'Apple' }
      ]
    },
    {
      key: 'platform',
      label: 'Platform',
      type: 'select',
      options: [
        { value: 'android', label: 'Android' },
        { value: 'ios', label: 'iPhone' },
        { value: 'web', label: 'Website' }
      ]
    },
    {
      key: 'stage',
      label: 'Where it failed',
      type: 'select',
      secondary: true,
      options: [
        { value: 'device', label: 'On the device' },
        { value: 'server', label: 'Refused by our server' }
      ]
    }
  ],

  search: { placeholder: 'Search code, message, email or app version…' },
  defaultPageSize: 50,

  detail: {
    title: (e) => `${PROVIDER[e.provider] ?? e.provider} sign-in failed`,
    subtitle: (e) => `${PLATFORM[e.platform] ?? e.platform} · ${formatDateTime(e.createdAt)}`,
    sections: [
      {
        title: 'Error',
        fields: [
          { key: 'stage', label: 'Where', accessor: (e) => (e.stage === 'device' ? 'On the device, before a token reached us' : 'Our server refused the token') },
          { key: 'code', label: 'Code', accessor: (e) => e.code ?? '—' },
          { key: 'message', label: 'Message', accessor: (e) => e.message, full: true },
          { key: 'detail', label: 'Detail', accessor: (e) => e.detail ?? '—', full: true }
        ]
      },
      {
        title: 'App and device',
        fields: [
          { key: 'appVersion', label: 'App version', accessor: (e) => (e.appVersion ? `${e.appVersion}${e.buildNumber ? ` (build ${e.buildNumber})` : ''}` : '—') },
          { key: 'device', label: 'Device', accessor: (e) => e.deviceModel ?? '—' },
          { key: 'os', label: 'OS', accessor: (e) => e.osVersion ?? '—' },
          { key: 'email', label: 'Account email', accessor: (e) => e.email ?? 'Not known' }
        ]
      }
    ],
    extra: (e) => {
      const hint = hintFor(e);
      return hint ? (
        <section className="adm-detail-section">
          <h3 className="adm-micro-label">What to do</h3>
          <p style={{ margin: 0 }}>{hint}</p>
        </section>
      ) : null;
    }
  },

  permissions: { read: 'signInErrors.read' },

  data,

  emptyState: {
    title: 'No sign-in errors',
    description: 'Failed Google and Apple sign-ins from the app and the website appear here with the real reason.'
  }
};
