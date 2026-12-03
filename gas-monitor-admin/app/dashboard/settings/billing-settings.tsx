'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getJson, patchJson } from '@/admin/data/source';
import type { PlatformSettings } from '@/admin/modules/types';

type Values = Pick<PlatformSettings, 'subscriptionTrialDays' | 'subscriptionGraceDays' | 'serviceCalloutCommissionPercent'>;
type Key = keyof Values;

const FIELDS: { key: Key; label: string; help: string; max: number; step: number }[] = [
  { key: 'subscriptionTrialDays', label: 'Free trial (days)', help: "On a business's first plan, no card needed. 0 = no trial.", max: 180, step: 1 },
  { key: 'subscriptionGraceDays', label: 'Grace after a failed renewal (days)', help: 'Listings stay visible this long while the business pays.', max: 60, step: 1 },
  {
    key: 'serviceCalloutCommissionPercent',
    label: 'Commission on call-out fees (%)',
    help: "4FG's share of the call-out fee customers pay in the app for a service visit.",
    max: 100,
    step: 0.5
  }
];

const pick = (s: PlatformSettings): Values => ({
  subscriptionTrialDays: s.subscriptionTrialDays ?? 14,
  subscriptionGraceDays: s.subscriptionGraceDays ?? 7,
  serviceCalloutCommissionPercent: s.serviceCalloutCommissionPercent ?? 7
});

/**
 * Subscription billing and service fees (backend lib/subscriptions.ts). Its own small form so the
 * page-wide draft does not have to carry it. Plans and prices are on the Subscriptions page.
 */
export function BillingSettings({ canEdit }: { canEdit: boolean }) {
  const [values, setValues] = useState<Values | null>(null);
  const [draft, setDraft] = useState<Values | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    getJson<{ settings: PlatformSettings }>('/settings')
      .then((r) => {
        setValues(pick(r.settings));
        setDraft(pick(r.settings));
      })
      .catch(() => setErr('Could not load billing settings.'));
  }, []);

  const dirty = !!values && !!draft && FIELDS.some((f) => values[f.key] !== draft[f.key]);

  async function save() {
    if (!draft) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await patchJson<{ settings: PlatformSettings }>('/settings', draft);
      setValues(pick(r.settings));
      setDraft(pick(r.settings));
      setMsg('Saved.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="adm-card adm-card-pad">
      <h2 className="adm-section-title">Subscriptions and service fees</h2>
      <p className="adm-muted" style={{ marginTop: 4 }}>
        For businesses that sell only accessories or services. Plans and prices are on the{' '}
        <Link href="/dashboard/subscriptions">Subscriptions</Link> page.
      </p>
      <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginTop: 'var(--space-3)' }}>
        {FIELDS.map((f) => (
          <label className="adm-field" key={f.key}>
            <span className="adm-field-label">{f.label}</span>
            <input
              className="adm-input"
              type="number"
              min={0}
              max={f.max}
              step={f.step}
              disabled={!canEdit || !draft}
              value={draft?.[f.key] ?? ''}
              onChange={(e) => draft && setDraft({ ...draft, [f.key]: Number(e.target.value) })}
            />
            <span className="adm-muted" style={{ fontSize: 12 }}>
              {f.help}
            </span>
          </label>
        ))}
      </div>
      {err && (
        <p role="alert" style={{ marginTop: 'var(--space-2)', color: 'var(--color-error, #d32f2f)' }}>
          {err}
        </p>
      )}
      {msg && <p style={{ marginTop: 'var(--space-2)' }}>{msg}</p>}
      {canEdit && (
        <button type="button" className="adm-btn adm-btn--primary" style={{ marginTop: 'var(--space-3)' }} disabled={!dirty || busy} onClick={save}>
          {busy ? 'Saving…' : 'Save billing settings'}
        </button>
      )}
    </section>
  );
}
