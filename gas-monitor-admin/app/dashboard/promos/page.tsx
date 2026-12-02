'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { formatDateTime, formatNaira, formatNumber } from '@/admin/primitives/format';
import { EmptyState, ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Promo codes (backend routes/admin/growth.ts, lib/promos.ts). The discount comes off
 * the gas price and is paid by 4FG: vendors still earn on the full price. Codes are
 * never deleted (orders point at their uses); switch one off instead.
 */

interface Promo {
  id: string;
  code: string;
  description: string;
  kind: 'PERCENT' | 'FIXED';
  value: number;
  maxDiscount: number | null;
  minOrderAmount: number;
  startsAt: string | null;
  endsAt: string | null;
  maxRedemptions: number | null;
  perUserLimit: number;
  firstOrderOnly: boolean;
  isActive: boolean;
  createdByName: string;
  createdAt: string;
  uses: number;
  discountGiven: number;
}

const EMPTY = {
  code: '',
  description: '',
  kind: 'PERCENT' as 'PERCENT' | 'FIXED',
  value: '',
  maxDiscount: '',
  minOrderAmount: '',
  endsAt: '',
  maxRedemptions: '',
  perUserLimit: '1',
  firstOrderOnly: false
};

const num = (s: string) => (s.trim() === '' ? null : Number(s));

export default function PromosPage() {
  const canRead = usePermission('growth.read');
  const canManage = usePermission('growth.manage');
  const [promos, setPromos] = useState<Promo[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!canRead) return;
    getJson<{ promos: Promo[] }>('/growth/promos')
      .then((r) => {
        setPromos(r.promos);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [canRead]);

  useEffect(load, [load]);

  async function create() {
    setFormError(null);
    setSaving(true);
    try {
      await sendJson('POST', '/growth/promos', {
        code: form.code,
        description: form.description,
        kind: form.kind,
        value: Number(form.value),
        maxDiscount: num(form.maxDiscount),
        minOrderAmount: num(form.minOrderAmount) ?? 0,
        endsAt: form.endsAt ? new Date(`${form.endsAt}T23:59:59+01:00`).toISOString() : null,
        maxRedemptions: num(form.maxRedemptions),
        perUserLimit: Number(form.perUserLimit) || 1,
        firstOrderOnly: form.firstOrderOnly
      });
      setForm(EMPTY);
      load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not create the code.');
    } finally {
      setSaving(false);
    }
  }

  async function toggle(p: Promo) {
    setBusy(p.id);
    try {
      await sendJson('PATCH', `/growth/promos/${p.id}`, { isActive: !p.isActive });
      load();
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setBusy(null);
    }
  }

  if (!canRead) return <ForbiddenState permission="growth.read" />;

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Promo codes</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Customers type a code at checkout. The discount comes off the gas price and 4FG pays for it; vendors still earn on the
        full price. Uses on cancelled or unpaid orders do not count.
      </p>

      {canManage && (
        <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
          <h2 className="adm-section-title">New code</h2>
          <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', marginTop: 'var(--space-3)' }}>
            <label className="adm-field">
              <span className="adm-field-label">Code</span>
              <input className="adm-input" value={form.code} onChange={set('code')} placeholder="GAS10" maxLength={20} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Type</span>
              <select className="adm-input" value={form.kind} onChange={set('kind')}>
                <option value="PERCENT">Percent off gas</option>
                <option value="FIXED">Naira off gas</option>
              </select>
            </label>
            <label className="adm-field">
              <span className="adm-field-label">{form.kind === 'PERCENT' ? 'Percent' : 'Naira'}</span>
              <input className="adm-input" type="number" min={1} value={form.value} onChange={set('value')} />
            </label>
            {form.kind === 'PERCENT' && (
              <label className="adm-field">
                <span className="adm-field-label">Most off (₦, optional)</span>
                <input className="adm-input" type="number" min={1} value={form.maxDiscount} onChange={set('maxDiscount')} />
              </label>
            )}
            <label className="adm-field">
              <span className="adm-field-label">Minimum gas order (₦)</span>
              <input className="adm-input" type="number" min={0} value={form.minOrderAmount} onChange={set('minOrderAmount')} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Ends (optional)</span>
              <input className="adm-input" type="date" value={form.endsAt} onChange={set('endsAt')} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Total uses (optional)</span>
              <input className="adm-input" type="number" min={1} value={form.maxRedemptions} onChange={set('maxRedemptions')} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Uses per customer</span>
              <input className="adm-input" type="number" min={1} max={100} value={form.perUserLimit} onChange={set('perUserLimit')} />
            </label>
          </div>
          <label className="adm-field" style={{ marginTop: 'var(--space-3)' }}>
            <span className="adm-field-label">Description (for the team)</span>
            <input className="adm-input" value={form.description} onChange={set('description')} maxLength={200} />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 'var(--space-3)' }}>
            <input type="checkbox" checked={form.firstOrderOnly} onChange={set('firstOrderOnly')} /> First order only
          </label>
          {formError && (
            <p className="adm-error-text" role="alert" style={{ marginTop: 'var(--space-2)', color: 'var(--color-error, #d32f2f)' }}>
              {formError}
            </p>
          )}
          <button
            type="button"
            className="adm-btn adm-btn--primary"
            style={{ marginTop: 'var(--space-3)' }}
            disabled={saving || !form.code.trim() || !form.value}
            onClick={create}
          >
            {saving ? 'Creating…' : 'Create code'}
          </button>
        </section>
      )}

      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
        {error && <ErrorState error={error} onRetry={load} />}
        {!promos && !error && <LoadingBlock />}
        {promos && promos.length === 0 && <EmptyState title="No promo codes yet" />}
        {promos && promos.length > 0 && (
          <div className="adm-table-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Discount</th>
                  <th>Rules</th>
                  <th>Uses</th>
                  <th>Given</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {promos.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.code}</strong>
                      {p.description && <span className="adm-td-sub">{p.description}</span>}
                    </td>
                    <td>
                      {p.kind === 'PERCENT' ? `${p.value}%` : formatNaira(p.value)}
                      {p.maxDiscount != null && <span className="adm-td-sub">up to {formatNaira(p.maxDiscount)}</span>}
                    </td>
                    <td>
                      <span className="adm-td-sub">
                        {[
                          p.minOrderAmount > 0 && `min ${formatNaira(p.minOrderAmount)}`,
                          `${p.perUserLimit} per customer`,
                          p.maxRedemptions != null && `${formatNumber(p.maxRedemptions)} total`,
                          p.firstOrderOnly && 'first order only',
                          p.endsAt && `ends ${formatDateTime(p.endsAt)}`
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </td>
                    <td>{formatNumber(p.uses)}</td>
                    <td>{formatNaira(p.discountGiven)}</td>
                    <td>
                      <span className={`adm-badge adm-badge--${p.isActive ? 'success' : 'neutral'}`}>{p.isActive ? 'Active' : 'Off'}</span>
                    </td>
                    <td>
                      {canManage && (
                        <button type="button" className="adm-btn adm-btn--sm" disabled={busy === p.id} onClick={() => toggle(p)}>
                          {p.isActive ? 'Switch off' : 'Switch on'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
