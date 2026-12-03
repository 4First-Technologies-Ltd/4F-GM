'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { formatDateTime, formatNaira, formatNumber } from '@/admin/primitives/format';
import { EmptyState, ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Subscription billing for accessory and service businesses (backend routes/admin/subscriptions.ts,
 * lib/subscriptions.ts). Gas vendors pay commission and never appear here unless moved across.
 * A business is visible to customers only while approved AND its subscription is in force
 * (trial, paid period, or a failed renewal still inside the grace period).
 */

type Status = 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
type BusinessType = 'GAS' | 'ACCESSORIES' | 'SERVICES';

interface Plan {
  id: string;
  name: string;
  description: string;
  price: number;
  interval: 'MONTHLY' | 'YEARLY';
  maxListings: number | null;
  maxBranches: number;
  featured: boolean;
  isActive: boolean;
  sortOrder: number;
  _count?: { subscriptions: number };
}

interface Row {
  id: string;
  businessName: string;
  businessTypes: BusinessType[];
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  live: boolean;
  user: { email: string; isSuspended: boolean };
  subscription: {
    status: Status;
    currentPeriodEnd: string;
    accessUntil: string;
    cancelAtPeriodEnd: boolean;
    pastDueSince: string | null;
    cardLast4: string | null;
    trialUsed: boolean;
    plan: { id: string; name: string; price: number; interval: 'MONTHLY' | 'YEARLY' };
    pendingPlan: { id: string; name: string } | null;
  } | null;
}

interface ListResponse {
  summary: { mrr: number; collectedThisMonth: number; byStatus: Partial<Record<Status, number>>; noSubscription: number };
  subscriptions: Row[];
}

const STATUS_BADGE: Record<Status, { text: string; tone: string }> = {
  TRIALING: { text: 'Trial', tone: 'info' },
  ACTIVE: { text: 'Active', tone: 'success' },
  PAST_DUE: { text: 'Payment due', tone: 'warning' },
  CANCELLED: { text: 'Ended by admin', tone: 'neutral' },
  EXPIRED: { text: 'Ended', tone: 'neutral' }
};

const TYPE_LABEL: Record<BusinessType, string> = { GAS: 'Gas', ACCESSORIES: 'Accessories', SERVICES: 'Services' };

const EMPTY_PLAN = {
  name: '',
  description: '',
  price: '',
  interval: 'MONTHLY' as 'MONTHLY' | 'YEARLY',
  maxListings: '',
  maxBranches: '1',
  featured: false,
  isActive: true,
  sortOrder: '0'
};

export default function SubscriptionsPage() {
  const canRead = usePermission('subscriptions.read');
  const [tab, setTab] = useState<'subscriptions' | 'plans' | 'billing'>('subscriptions');
  if (!canRead) return <ForbiddenState permission="subscriptions.read" />;
  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Subscriptions</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Businesses that sell only accessories or services pay a subscription instead of commission and keep the full price of
        what they sell. Their listings are visible only while they are approved and their trial or paid period is running
        (plus the grace period after a failed renewal). Trial and grace lengths are in Settings.
      </p>
      <div className="adm-tabs" role="tablist" style={{ display: 'flex', gap: 8, marginTop: 'var(--space-4)' }}>
        {(
          [
            ['subscriptions', 'Businesses'],
            ['plans', 'Plans'],
            ['billing', 'Move a business']
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`adm-btn adm-btn--sm ${tab === id ? 'adm-btn--primary' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'subscriptions' && <SubscriptionsTab />}
      {tab === 'plans' && <PlansTab />}
      {tab === 'billing' && <MoveBusinessTab />}
    </div>
  );
}

// ── Businesses ─────────────────────────────────────────────────────────────────

function SubscriptionsTab() {
  const canManage = usePermission('subscriptions.manage');
  const [data, setData] = useState<ListResponse | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [extendFor, setExtendFor] = useState<Row | null>(null);
  const [extend, setExtend] = useState({ days: '30', planId: '', reason: '' });

  const load = useCallback(() => {
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    if (q.trim()) qs.set('q', q.trim());
    getJson<ListResponse>(`/subscriptions?${qs.toString()}`)
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [status, q]);

  useEffect(load, [load]);
  useEffect(() => {
    getJson<{ plans: Plan[] }>('/subscriptions/plans')
      .then((r) => setPlans(r.plans))
      .catch(() => {});
  }, []);

  async function run(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    setActionError(null);
    try {
      await fn();
      load();
      return true;
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'That did not work.');
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function endNow(r: Row) {
    const reason = window.prompt(`End ${r.businessName}'s subscription now? Their listings leave the marketplace at once.\n\nReason:`);
    if (!reason || reason.trim().length < 3) return;
    await run(r.id, () => sendJson('POST', `/subscriptions/vendors/${r.id}/cancel`, { reason }));
  }

  async function submitExtend() {
    if (!extendFor) return;
    const ok = await run(extendFor.id, () =>
      sendJson('POST', `/subscriptions/vendors/${extendFor.id}/extend`, {
        days: Number(extend.days),
        reason: extend.reason,
        ...(extend.planId ? { planId: extend.planId } : {})
      })
    );
    if (ok) setExtendFor(null);
  }

  const s = data?.summary;
  return (
    <>
      {s && (
        <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', marginTop: 'var(--space-4)' }}>
          <Stat label="Monthly recurring (paid)" value={formatNaira(s.mrr)} />
          <Stat label="Collected this month" value={formatNaira(s.collectedThisMonth)} />
          <Stat label="Active" value={formatNumber(s.byStatus.ACTIVE ?? 0)} />
          <Stat label="On trial" value={formatNumber(s.byStatus.TRIALING ?? 0)} />
          <Stat label="Payment due" value={formatNumber(s.byStatus.PAST_DUE ?? 0)} tone={s.byStatus.PAST_DUE ? 'warning' : undefined} />
          <Stat label="No plan yet" value={formatNumber(s.noSubscription)} />
        </div>
      )}

      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', alignItems: 'end' }}>
          <label className="adm-field">
            <span className="adm-field-label">Status</span>
            <select className="adm-input" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              <option value="TRIALING">Trial</option>
              <option value="ACTIVE">Active</option>
              <option value="PAST_DUE">Payment due</option>
              <option value="EXPIRED">Ended</option>
              <option value="CANCELLED">Ended by admin</option>
              <option value="NONE">No plan yet</option>
            </select>
          </label>
          <label className="adm-field" style={{ minWidth: 220 }}>
            <span className="adm-field-label">Search</span>
            <input className="adm-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Business or email" />
          </label>
        </div>
        {actionError && (
          <p role="alert" style={{ marginTop: 'var(--space-2)', color: 'var(--color-error, #d32f2f)' }}>
            {actionError}
          </p>
        )}

        {error && <ErrorState error={error} onRetry={load} />}
        {!data && !error && <LoadingBlock />}
        {data && data.subscriptions.length === 0 && <EmptyState title="No subscription businesses match" />}
        {data && data.subscriptions.length > 0 && (
          <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Period ends</th>
                  <th>Visible</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.subscriptions.map((r) => {
                  const sub = r.subscription;
                  const badge = sub ? STATUS_BADGE[sub.status] : null;
                  return (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.businessName}</strong>
                        <span className="adm-td-sub">
                          {r.user.email} · {r.businessTypes.map((t) => TYPE_LABEL[t]).join(', ')}
                          {r.status !== 'APPROVED' ? ` · ${r.status.toLowerCase()}` : ''}
                          {r.user.isSuspended ? ' · suspended' : ''}
                        </span>
                      </td>
                      <td>
                        {sub ? (
                          <>
                            {sub.plan.name}
                            <span className="adm-td-sub">
                              {formatNaira(sub.plan.price)} / {sub.plan.interval === 'YEARLY' ? 'year' : 'month'}
                              {sub.pendingPlan ? ` · → ${sub.pendingPlan.name}` : ''}
                              {sub.cardLast4 ? ` · card ••${sub.cardLast4}` : ' · no card'}
                            </span>
                          </>
                        ) : (
                          <span className="adm-muted">None</span>
                        )}
                      </td>
                      <td>
                        {badge ? <span className={`adm-badge adm-badge--${badge.tone}`}>{badge.text}</span> : <span className="adm-badge adm-badge--neutral">No plan</span>}
                        {sub?.cancelAtPeriodEnd && sub.status !== 'EXPIRED' && sub.status !== 'CANCELLED' && <span className="adm-td-sub">won&apos;t renew</span>}
                      </td>
                      <td>
                        {sub ? formatDateTime(sub.currentPeriodEnd) : '—'}
                        {sub?.status === 'PAST_DUE' && <span className="adm-td-sub">hidden after {formatDateTime(sub.accessUntil)}</span>}
                      </td>
                      <td>
                        <span className={`adm-badge adm-badge--${r.live && r.status === 'APPROVED' && !r.user.isSuspended ? 'success' : 'neutral'}`}>
                          {r.live && r.status === 'APPROVED' && !r.user.isSuspended ? 'Yes' : 'No'}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              className="adm-btn adm-btn--sm"
                              disabled={busy === r.id}
                              onClick={() => {
                                setExtendFor(r);
                                setExtend({ days: '30', planId: sub?.plan.id ?? plans.find((p) => p.isActive)?.id ?? '', reason: '' });
                              }}
                            >
                              Add free time
                            </button>{' '}
                            {sub && r.live && (
                              <button type="button" className="adm-btn adm-btn--sm adm-btn--danger" disabled={busy === r.id} onClick={() => endNow(r)}>
                                End now
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {extendFor && (
        <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }} aria-label="Add free time">
          <h2 className="adm-section-title">Add free time · {extendFor.businessName}</h2>
          <p className="adm-muted" style={{ marginTop: 4 }}>
            Extends the current period (or starts one now if it has ended). No payment is taken. The business is told.
          </p>
          <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', marginTop: 'var(--space-3)' }}>
            <label className="adm-field">
              <span className="adm-field-label">Days</span>
              <input className="adm-input" type="number" min={1} max={366} value={extend.days} onChange={(e) => setExtend({ ...extend, days: e.target.value })} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Plan</span>
              <select className="adm-input" value={extend.planId} onChange={(e) => setExtend({ ...extend, planId: e.target.value })}>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.isActive ? '' : ' (archived)'}
                  </option>
                ))}
              </select>
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Reason (audited)</span>
              <input className="adm-input" value={extend.reason} onChange={(e) => setExtend({ ...extend, reason: e.target.value })} maxLength={300} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-3)' }}>
            <button
              type="button"
              className="adm-btn adm-btn--primary"
              disabled={busy === extendFor.id || extend.reason.trim().length < 3 || !extend.planId || !(Number(extend.days) >= 1)}
              onClick={submitExtend}
            >
              Add {extend.days || 0} days
            </button>
            <button type="button" className="adm-btn" onClick={() => setExtendFor(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'warning' }) {
  return (
    <div className="adm-card adm-card-pad">
      <p className="adm-muted" style={{ fontSize: 12 }}>
        {label}
      </p>
      <p style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: tone === 'warning' ? 'var(--color-warning, #b26a00)' : undefined }}>{value}</p>
    </div>
  );
}

// ── Plans ──────────────────────────────────────────────────────────────────────

function PlansTab() {
  const canManage = usePermission('subscriptions.manage');
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [form, setForm] = useState(EMPTY_PLAN);
  const [editing, setEditing] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    getJson<{ plans: Plan[] }>('/subscriptions/plans')
      .then((r) => {
        setPlans(r.plans);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, []);
  useEffect(load, [load]);

  function edit(p: Plan) {
    setEditing(p.id);
    setForm({
      name: p.name,
      description: p.description,
      price: String(p.price),
      interval: p.interval,
      maxListings: p.maxListings == null ? '' : String(p.maxListings),
      maxBranches: String(p.maxBranches),
      featured: p.featured,
      isActive: p.isActive,
      sortOrder: String(p.sortOrder)
    });
  }

  async function save() {
    setFormError(null);
    setSaving(true);
    const body = {
      name: form.name,
      description: form.description,
      price: Number(form.price),
      interval: form.interval,
      maxListings: form.maxListings.trim() === '' ? null : Number(form.maxListings),
      maxBranches: Number(form.maxBranches) || 1,
      featured: form.featured,
      isActive: form.isActive,
      sortOrder: Number(form.sortOrder) || 0
    };
    try {
      if (editing) await sendJson('PATCH', `/subscriptions/plans/${editing}`, body);
      else await sendJson('POST', '/subscriptions/plans', body);
      setForm(EMPTY_PLAN);
      setEditing(null);
      load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save the plan.');
    } finally {
      setSaving(false);
    }
  }

  const set = (k: keyof typeof EMPTY_PLAN) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));

  return (
    <>
      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
        {error && <ErrorState error={error} onRetry={load} />}
        {!plans && !error && <LoadingBlock />}
        {plans && plans.length === 0 && <EmptyState title="No plans yet" />}
        {plans && plans.length > 0 && (
          <div className="adm-table-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Plan</th>
                  <th>Price</th>
                  <th>Limits</th>
                  <th>Businesses</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>
                      {p.description && <span className="adm-td-sub">{p.description}</span>}
                    </td>
                    <td>
                      {formatNaira(p.price)} / {p.interval === 'YEARLY' ? 'year' : 'month'}
                    </td>
                    <td>
                      <span className="adm-td-sub">
                        {p.maxListings == null ? 'unlimited listings' : `${p.maxListings} listings`} · {p.maxBranches} branch
                        {p.maxBranches === 1 ? '' : 'es'}
                        {p.featured ? ' · featured' : ''}
                      </span>
                    </td>
                    <td>{formatNumber(p._count?.subscriptions ?? 0)}</td>
                    <td>
                      <span className={`adm-badge adm-badge--${p.isActive ? 'success' : 'neutral'}`}>{p.isActive ? 'On sale' : 'Archived'}</span>
                    </td>
                    <td>
                      {canManage && (
                        <button type="button" className="adm-btn adm-btn--sm" onClick={() => edit(p)}>
                          Edit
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

      {canManage && (
        <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
          <h2 className="adm-section-title">{editing ? 'Edit plan' : 'New plan'}</h2>
          <p className="adm-muted" style={{ marginTop: 4 }}>
            A price change applies from each business&apos;s next payment. Archive a plan to stop new sign-ups; businesses already on it
            keep renewing.
          </p>
          <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', marginTop: 'var(--space-3)' }}>
            <label className="adm-field">
              <span className="adm-field-label">Name</span>
              <input className="adm-input" value={form.name} onChange={set('name')} maxLength={60} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Price (₦)</span>
              <input className="adm-input" type="number" min={100} value={form.price} onChange={set('price')} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Billed</span>
              <select className="adm-input" value={form.interval} onChange={set('interval')}>
                <option value="MONTHLY">Monthly</option>
                <option value="YEARLY">Yearly</option>
              </select>
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Max listings (blank = no limit)</span>
              <input className="adm-input" type="number" min={1} value={form.maxListings} onChange={set('maxListings')} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Max branches</span>
              <input className="adm-input" type="number" min={1} value={form.maxBranches} onChange={set('maxBranches')} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Order on the page</span>
              <input className="adm-input" type="number" min={0} value={form.sortOrder} onChange={set('sortOrder')} />
            </label>
          </div>
          <label className="adm-field" style={{ marginTop: 'var(--space-3)' }}>
            <span className="adm-field-label">Description (shown to businesses)</span>
            <input className="adm-input" value={form.description} onChange={set('description')} maxLength={300} />
          </label>
          <div style={{ display: 'flex', gap: 16, marginTop: 'var(--space-3)' }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={form.featured} onChange={set('featured')} /> Featured placement
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={form.isActive} onChange={set('isActive')} /> On sale
            </label>
          </div>
          {formError && (
            <p role="alert" style={{ marginTop: 'var(--space-2)', color: 'var(--color-error, #d32f2f)' }}>
              {formError}
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-3)' }}>
            <button type="button" className="adm-btn adm-btn--primary" disabled={saving || !form.name.trim() || !form.price} onClick={save}>
              {saving ? 'Saving…' : editing ? 'Save plan' : 'Create plan'}
            </button>
            {editing && (
              <button
                type="button"
                className="adm-btn"
                onClick={() => {
                  setEditing(null);
                  setForm(EMPTY_PLAN);
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </section>
      )}
    </>
  );
}

// ── Move a business between billing models ─────────────────────────────────────

interface VendorHit {
  id: string;
  businessName: string;
  businessTypes?: BusinessType[];
  billingModel?: 'COMMISSION' | 'SUBSCRIPTION';
  user?: { email: string };
}

function MoveBusinessTab() {
  const canManage = usePermission('subscriptions.manage');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<VendorHit[]>([]);
  const [picked, setPicked] = useState<VendorHit | null>(null);
  const [types, setTypes] = useState<BusinessType[]>([]);
  const [model, setModel] = useState<'COMMISSION' | 'SUBSCRIPTION'>('COMMISSION');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      getJson<{ data?: VendorHit[]; items?: VendorHit[]; vendors?: VendorHit[] }>(`/vendors?q=${encodeURIComponent(q.trim())}&limit=10`)
        .then((r) => setHits(r.data ?? r.items ?? r.vendors ?? []))
        .catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  function pick(v: VendorHit) {
    setPicked(v);
    setTypes(v.businessTypes ?? ['GAS']);
    setModel(v.billingModel ?? 'COMMISSION');
    setMsg(null);
    setErr(null);
  }

  async function save() {
    if (!picked) return;
    setSaving(true);
    setErr(null);
    try {
      await sendJson('PATCH', `/subscriptions/vendors/${picked.id}/billing`, { businessTypes: types, billingModel: model, reason });
      setMsg(`${picked.businessName} saved.`);
      setPicked({ ...picked, businessTypes: types, billingModel: model });
      setReason('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  if (!canManage) return <p className="adm-muted" style={{ marginTop: 'var(--space-4)' }}>Only Operations admins can change how a business is billed.</p>;

  return (
    <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
      <p className="adm-muted">
        Sign-up decides billing from what a business sells: anyone selling gas pays commission, everyone else a subscription.
        Use this to correct a business. Moving a business to subscription hides its listings until it starts a trial or pays.
      </p>
      <label className="adm-field" style={{ marginTop: 'var(--space-3)', maxWidth: 360 }}>
        <span className="adm-field-label">Find a business</span>
        <input className="adm-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Business name, email or RC number" />
      </label>
      {hits.length > 0 && !picked && (
        <ul style={{ marginTop: 8, listStyle: 'none', padding: 0 }}>
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" className="adm-btn adm-btn--sm" style={{ marginTop: 4 }} onClick={() => pick(h)}>
                {h.businessName} {h.user?.email ? `· ${h.user.email}` : ''}
              </button>
            </li>
          ))}
        </ul>
      )}
      {picked && (
        <div style={{ marginTop: 'var(--space-3)' }}>
          <p>
            <strong>{picked.businessName}</strong>{' '}
            <button type="button" className="adm-btn adm-btn--sm" onClick={() => setPicked(null)}>
              Change
            </button>
          </p>
          <fieldset style={{ marginTop: 'var(--space-3)', border: 0, padding: 0 }}>
            <legend className="adm-field-label">Sells</legend>
            <div style={{ display: 'flex', gap: 16 }}>
              {(['GAS', 'ACCESSORIES', 'SERVICES'] as BusinessType[]).map((t) => (
                <label key={t} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={types.includes(t)}
                    onChange={(e) => setTypes((cur) => (e.target.checked ? [...cur, t] : cur.filter((x) => x !== t)))}
                  />
                  {TYPE_LABEL[t]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="adm-field" style={{ marginTop: 'var(--space-3)', maxWidth: 260 }}>
            <span className="adm-field-label">Billed by</span>
            <select className="adm-input" value={model} onChange={(e) => setModel(e.target.value as 'COMMISSION' | 'SUBSCRIPTION')}>
              <option value="COMMISSION">Commission on orders</option>
              <option value="SUBSCRIPTION">Subscription</option>
            </select>
          </label>
          <label className="adm-field" style={{ marginTop: 'var(--space-3)' }}>
            <span className="adm-field-label">Reason (audited)</span>
            <input className="adm-input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </label>
          {err && (
            <p role="alert" style={{ marginTop: 'var(--space-2)', color: 'var(--color-error, #d32f2f)' }}>
              {err}
            </p>
          )}
          {msg && <p style={{ marginTop: 'var(--space-2)' }}>{msg}</p>}
          <button
            type="button"
            className="adm-btn adm-btn--primary"
            style={{ marginTop: 'var(--space-3)' }}
            disabled={saving || types.length === 0 || reason.trim().length < 3}
            onClick={save}
          >
            {saving ? 'Saving…' : 'Save billing'}
          </button>
        </div>
      )}
    </section>
  );
}
