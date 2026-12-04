'use client';

import { Suspense, useEffect, useState } from 'react';
import { ResourceList } from '@/admin/resource/resource-list';
import { hintFor, signInErrorsModule } from '@/admin/modules/sign-in-errors';
import { getJson } from '@/admin/data/source';
import { LoadingState } from '@/admin/primitives/states';
import { formatRelative } from '@/admin/primitives/format';
import { usePermission } from '@/admin/permissions/use-permission';
import type { SignInErrorSummary } from '@/admin/modules/types';

const PROVIDER: Record<string, string> = { google: 'Google', apple: 'Apple' };
const PLATFORM: Record<string, string> = { android: 'Android', ios: 'iPhone', web: 'Website', unknown: 'Unknown' };

/**
 * Failed Google / Apple sign-ins with the real reason. The most common error of
 * the last 7 days is shown first with what to do about it, then every attempt.
 */
export default function SignInErrorsPage() {
  const canRead = usePermission('signInErrors.read');
  const [summary, setSummary] = useState<SignInErrorSummary | null>(null);

  useEffect(() => {
    if (!canRead) return;
    getJson<SignInErrorSummary>('/sign-in-errors/summary').then(setSummary).catch(() => setSummary(null));
  }, [canRead]);

  const top = summary?.top ?? [];

  return (
    <div>
      {canRead && top.length > 0 && (
        <section className="adm-card" style={{ marginBottom: 'var(--space-5)', padding: 'var(--space-4)' }}>
          <h2 className="adm-micro-label" style={{ marginTop: 0 }}>Most common in the last 7 days</h2>
          <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'grid', gap: 'var(--space-3)' }}>
            {top.slice(0, 5).map((t) => {
              const hint = hintFor({ provider: t.provider as 'google' | 'apple', platform: t.platform, stage: t.stage as 'device' | 'server', code: t.code, detail: null });
              return (
                <li key={`${t.provider}-${t.platform}-${t.stage}-${t.code}`}>
                  <strong>
                    {PROVIDER[t.provider] ?? t.provider} on {PLATFORM[t.platform] ?? t.platform}
                  </strong>
                  {': '}
                  <span style={{ fontFamily: 'var(--font-mono)' }}>{t.code ?? 'no code'}</span>
                  {` · ${t.count} time${t.count === 1 ? '' : 's'}, last ${formatRelative(t.lastAt)}`}
                  {t.stage === 'device' ? ' · failed on the device' : ' · refused by our server'}
                  {hint && <div className="adm-muted" style={{ marginTop: 4 }}>{hint}</div>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <Suspense fallback={<LoadingState />}>
        <ResourceList config={signInErrorsModule} />
      </Suspense>
    </div>
  );
}
