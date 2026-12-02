'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { formatDateTime } from '@/admin/primitives/format';
import { EmptyState, ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Merchandising (backend routes/admin/merchandising.ts): featuring listings and services for a
 * number of days, and banners on the marketplace and services pages (website and app).
 * Businesses on a subscription plan with "Featured placement" are featured automatically.
 */

interface FeaturedRow {
  id: string;
  kind?: 'GAS' | 'ACCESSORY';
  title: string | null;
  customName?: string | null;
  gasType?: string;
  featuredUntil: string | null;
  vendor: { businessName: string };
}

interface Banner {
  id: string;
  placement: 'MARKETPLACE' | 'SERVICES';
  title: string;
  body: string | null;
  imageUrl: string | null;
  imageKey: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  sortOrder: number;
}

const nameOf = (r: FeaturedRow) => r.title ?? r.customName ?? (r.gasType ? `${r.gasType.toLowerCase()} gas` : 'Listing');

export default function MerchandisingPage() {
  const canRead = usePermission('growth.read');
  const [tab, setTab] = useState<'featured' | 'banners'>('featured');
  if (!canRead) return <ForbiddenState permission="growth.read" />;
  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Merchandising</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Feature products and services so they lead the marketplace, and run banners on the marketplace and services pages. Businesses on
        a subscription plan with featured placement are featured automatically while their plan is in force.
      </p>
      <div className="adm-segmented" role="tablist" style={{ marginTop: 'var(--space-4)' }}>
        {(
          [
            ['featured', 'Featured'],
            ['banners', 'Banners']
          ] as const
        ).map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={tab === v} className={tab === v ? 'is-active' : ''} onClick={() => setTab(v)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'featured' ? <FeaturedTab /> : <BannersTab />}
    </div>
  );
}

function FeaturedTab() {
  const canManage = usePermission('growth.manage');
  const [current, setCurrent] = useState<{ listings: FeaturedRow[]; services: FeaturedRow[] } | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ listings: FeaturedRow[]; services: FeaturedRow[] }>({ listings: [], services: [] });
  const [days, setDays] = useState('7');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    getJson<{ listings: FeaturedRow[]; services: FeaturedRow[] }>('/merchandising/featured')
      .then(setCurrent)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (q.trim().length < 2) {
      setHits({ listings: [], services: [] });
      return;
    }
    const t = setTimeout(() => {
      getJson<typeof hits>(`/merchandising/search?q=${encodeURIComponent(q.trim())}`).then(setHits).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  async function feature(kind: 'listings' | 'services', id: string, d: number) {
    setError(null);
    try {
      await sendJson('POST', `/merchandising/${kind}/${id}/feature`, { days: d });
      load();
      setQ((x) => x + ''); // refresh search state
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  const Row = ({ r, kind }: { r: FeaturedRow; kind: 'listings' | 'services' }) => (
    <tr>
      <td>
        <strong>{nameOf(r)}</strong>
        <span className="adm-td-sub">
          {r.vendor.businessName} · {kind === 'services' ? 'Service' : r.kind === 'ACCESSORY' ? 'Accessory' : 'Gas'}
        </span>
      </td>
      <td>{r.featuredUntil && new Date(r.featuredUntil) > new Date() ? `until ${formatDateTime(r.featuredUntil)}` : <span className="adm-muted">Not featured</span>}</td>
      <td style={{ whiteSpace: 'nowrap' }}>
        {canManage && (
          <>
            <button type="button" className="adm-btn adm-btn--sm adm-btn--primary" onClick={() => feature(kind, r.id, Number(days) || 7)}>
              Feature {days || 7} days
            </button>{' '}
            {r.featuredUntil && new Date(r.featuredUntil) > new Date() && (
              <button type="button" className="adm-btn adm-btn--sm" onClick={() => feature(kind, r.id, 0)}>
                Stop
              </button>
            )}
          </>
        )}
      </td>
    </tr>
  );

  return (
    <>
      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
        <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'end' }}>
          <label className="adm-field" style={{ minWidth: 260 }}>
            <span className="adm-field-label">Find a product or service</span>
            <input className="adm-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or business" />
          </label>
          <label className="adm-field" style={{ width: 120 }}>
            <span className="adm-field-label">Days</span>
            <input className="adm-input" type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
        </div>
        {error && (
          <p role="alert" style={{ color: 'var(--color-error, #d32f2f)', marginTop: 8 }}>
            {error}
          </p>
        )}
        {(hits.listings.length > 0 || hits.services.length > 0) && (
          <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
            <table className="adm-table">
              <tbody>
                {hits.listings.map((r) => (
                  <Row key={r.id} r={r} kind="listings" />
                ))}
                {hits.services.map((r) => (
                  <Row key={r.id} r={r} kind="services" />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
        <h2 className="adm-section-title">Featured now (by admins)</h2>
        {!current && <LoadingBlock />}
        {current && current.listings.length + current.services.length === 0 && <EmptyState title="Nothing featured by hand" />}
        {current && current.listings.length + current.services.length > 0 && (
          <div className="adm-table-scroll" style={{ marginTop: 'var(--space-3)' }}>
            <table className="adm-table">
              <tbody>
                {current.listings.map((r) => (
                  <Row key={r.id} r={r} kind="listings" />
                ))}
                {current.services.map((r) => (
                  <Row key={r.id} r={r} kind="services" />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

const EMPTY = { placement: 'MARKETPLACE' as 'MARKETPLACE' | 'SERVICES', title: '', body: '', linkUrl: '', linkLabel: '', startsAt: '', endsAt: '', sortOrder: '0', isActive: true };

function BannersTab() {
  const canManage = usePermission('growth.manage');
  const [banners, setBanners] = useState<Banner[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(() => {
    getJson<{ banners: Banner[] }>('/merchandising/banners')
      .then((r) => setBanners(r.banners))
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, []);
  useEffect(load, [load]);

  async function upload(file: File) {
    setFormError(null);
    try {
      const { key, uploadUrl } = await sendJson<{ key: string; uploadUrl: string }>('POST', '/merchandising/banners/upload-url', { contentType: file.type, size: file.size });
      const put = await fetch(uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
      if (!put.ok) throw new Error('The upload did not finish.');
      setImageKey(key);
      setPreview(URL.createObjectURL(file));
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Upload failed.');
    }
  }

  function edit(b: Banner) {
    setEditing(b.id);
    setImageKey(b.imageKey);
    setPreview(b.imageUrl);
    setForm({
      placement: b.placement,
      title: b.title,
      body: b.body ?? '',
      linkUrl: b.linkUrl ?? '',
      linkLabel: b.linkLabel ?? '',
      startsAt: b.startsAt ? b.startsAt.slice(0, 10) : '',
      endsAt: b.endsAt ? b.endsAt.slice(0, 10) : '',
      sortOrder: String(b.sortOrder),
      isActive: b.isActive
    });
  }

  async function save() {
    setBusy(true);
    setFormError(null);
    const body = {
      placement: form.placement,
      title: form.title,
      body: form.body.trim() || null,
      linkUrl: form.linkUrl.trim() || null,
      linkLabel: form.linkLabel.trim() || null,
      startsAt: form.startsAt ? new Date(`${form.startsAt}T00:00:00+01:00`).toISOString() : null,
      endsAt: form.endsAt ? new Date(`${form.endsAt}T23:59:59+01:00`).toISOString() : null,
      sortOrder: Number(form.sortOrder) || 0,
      isActive: form.isActive,
      imageKey
    };
    try {
      if (editing) await sendJson('PATCH', `/merchandising/banners/${editing}`, body);
      else await sendJson('POST', '/merchandising/banners', body);
      setForm(EMPTY);
      setEditing(null);
      setImageKey(null);
      setPreview(null);
      load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save the banner.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(b: Banner) {
    if (!window.confirm(`Delete the banner "${b.title}"?`)) return;
    await sendJson('DELETE', `/merchandising/banners/${b.id}`).catch(() => {});
    load();
  }

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));

  return (
    <>
      {canManage && (
        <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
          <h2 className="adm-section-title">{editing ? 'Edit banner' : 'New banner'}</h2>
          <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', marginTop: 'var(--space-3)' }}>
            <label className="adm-field">
              <span className="adm-field-label">Where</span>
              <select className="adm-input" value={form.placement} onChange={set('placement')}>
                <option value="MARKETPLACE">Marketplace</option>
                <option value="SERVICES">Services</option>
              </select>
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Title</span>
              <input className="adm-input" value={form.title} onChange={set('title')} maxLength={80} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Text (optional)</span>
              <input className="adm-input" value={form.body} onChange={set('body')} maxLength={200} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Link (path like /marketplace or https)</span>
              <input className="adm-input" value={form.linkUrl} onChange={set('linkUrl')} maxLength={300} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Button text (optional)</span>
              <input className="adm-input" value={form.linkLabel} onChange={set('linkLabel')} maxLength={30} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Order</span>
              <input className="adm-input" type="number" min={0} value={form.sortOrder} onChange={set('sortOrder')} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Starts (optional)</span>
              <input className="adm-input" type="date" value={form.startsAt} onChange={set('startsAt')} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Ends (optional)</span>
              <input className="adm-input" type="date" value={form.endsAt} onChange={set('endsAt')} />
            </label>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 'var(--space-3)', flexWrap: 'wrap' }}>
            {preview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="" style={{ height: 64, borderRadius: 8 }} />
            )}
            <label className="adm-btn adm-btn--sm" style={{ cursor: 'pointer' }}>
              {preview ? 'Change image' : 'Add image'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
            {preview && (
              <button
                type="button"
                className="adm-btn adm-btn--sm"
                onClick={() => {
                  setImageKey(null);
                  setPreview(null);
                }}
              >
                Remove image
              </button>
            )}
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={form.isActive} onChange={set('isActive')} /> Showing
            </label>
          </div>
          {formError && (
            <p role="alert" style={{ color: 'var(--color-error, #d32f2f)', marginTop: 8 }}>
              {formError}
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 'var(--space-3)' }}>
            <button type="button" className="adm-btn adm-btn--primary" disabled={busy || form.title.trim().length < 2} onClick={save}>
              {busy ? 'Saving…' : editing ? 'Save banner' : 'Create banner'}
            </button>
            {editing && (
              <button
                type="button"
                className="adm-btn"
                onClick={() => {
                  setEditing(null);
                  setForm(EMPTY);
                  setImageKey(null);
                  setPreview(null);
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </section>
      )}
      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
        {error && <ErrorState error={error} onRetry={load} />}
        {!banners && !error && <LoadingBlock />}
        {banners && banners.length === 0 && <EmptyState title="No banners yet" />}
        {banners && banners.length > 0 && (
          <div className="adm-table-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Banner</th>
                  <th>Where</th>
                  <th>Dates</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {banners.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.title}</strong>
                      {b.body && <span className="adm-td-sub">{b.body}</span>}
                    </td>
                    <td>{b.placement === 'SERVICES' ? 'Services' : 'Marketplace'}</td>
                    <td className="adm-td-sub">
                      {b.startsAt ? formatDateTime(b.startsAt) : 'Now'} – {b.endsAt ? formatDateTime(b.endsAt) : 'no end'}
                    </td>
                    <td>
                      <span className={`adm-badge adm-badge--${b.isActive ? 'success' : 'neutral'}`}>{b.isActive ? 'Showing' : 'Off'}</span>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {canManage && (
                        <>
                          <button type="button" className="adm-btn adm-btn--sm" onClick={() => edit(b)}>
                            Edit
                          </button>{' '}
                          <button type="button" className="adm-btn adm-btn--sm adm-btn--danger" onClick={() => remove(b)}>
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
