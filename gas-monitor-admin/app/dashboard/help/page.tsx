'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { formatDateTime } from '@/admin/primitives/format';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Help centre (backend routes/admin/help.ts): the articles customers, vendors, staff, riders and
 * logistics companies read on the website and in the app, and the assistant's source material. The
 * first set is built in; after that the wording here is the wording everyone sees, with no app
 * build needed. "What to write next" lists what people searched for or asked and did not find.
 */

const AUDIENCES = ['ALL', 'CONSUMER', 'VENDOR', 'STAFF', 'RIDER', 'COMPANY'] as const;
const AUDIENCE_LABEL: Record<string, string> = {
  ALL: 'Everyone',
  CONSUMER: 'Customers',
  VENDOR: 'Vendors',
  STAFF: 'Business staff',
  RIDER: 'Riders',
  COMPANY: 'Logistics companies'
};

interface Article {
  id: string;
  slug: string;
  audience: string;
  category: string;
  title: string;
  summary: string;
  body: string;
  screen: string | null;
  keywords: string[];
  sortOrder: number;
  published: boolean;
  origin: string;
  helpfulYes: number;
  helpfulNo: number;
  updatedAt: string;
  updatedBy: string | null;
}
interface ListData {
  articles: Article[];
  assistant: { enabled: boolean };
  limits: { title: number; summary: number; body: number; category: number };
}
interface Gaps {
  days: number;
  searches: { total: number; noResults: number };
  questions: { answered: number; notCovered: number };
  missedSearches: { text: string; count: number }[];
  unansweredQuestions: { text: string; count: number }[];
  unhelpful: { id: string; slug: string; title: string; helpfulYes: number; helpfulNo: number }[];
}

type Draft = Omit<Article, 'id' | 'origin' | 'helpfulYes' | 'helpfulNo' | 'updatedAt' | 'updatedBy' | 'keywords'> & { id?: string; keywords: string };

const blank = (): Draft => ({ slug: '', audience: 'CONSUMER', category: '', title: '', summary: '', body: '', screen: null, keywords: '', sortOrder: 100, published: true });

export default function HelpPage() {
  const canRead = usePermission('help.read');
  const [tab, setTab] = useState<'articles' | 'gaps'>('articles');
  const [data, setData] = useState<ListData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    getJson<ListData>('/help')
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    if (canRead) load();
  }, [canRead, load]);

  if (!canRead) return <ForbiddenState permission="help.read" />;
  if (error && !data) return <ErrorState error={new Error(error)} onRetry={load} />;
  if (!data) return <LoadingBlock />;

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Help centre</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        The articles people read on the website and in the app. Changes show up as soon as you save, with no new app build. The
        <strong> Ask</strong> assistant answers only from the published articles below, so a missing or wrong article means a missing or wrong answer.{' '}
        {data.assistant.enabled ? (
          <span className="adm-badge">Assistant on</span>
        ) : (
          <span className="adm-badge adm-badge--muted">Assistant off (no AI key): Ask shows matching articles instead</span>
        )}
      </p>
      <div style={{ display: 'flex', gap: 'var(--space-2)', margin: 'var(--space-4) 0' }}>
        <button type="button" className={`adm-btn adm-btn--sm ${tab === 'articles' ? 'adm-btn--primary' : ''}`} onClick={() => setTab('articles')}>
          Articles
        </button>
        <button type="button" className={`adm-btn adm-btn--sm ${tab === 'gaps' ? 'adm-btn--primary' : ''}`} onClick={() => setTab('gaps')}>
          What to write next
        </button>
      </div>
      {tab === 'articles' ? <Articles data={data} onChanged={load} /> : <GapsView />}
    </div>
  );
}

function Articles({ data, onChanged }: { data: ListData; onChanged: () => void }) {
  const canManage = usePermission('help.manage');
  const [audience, setAudience] = useState<string>('ALL_FILTER');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Draft | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.articles.filter((a) => (audience === 'ALL_FILTER' || a.audience === audience) && (!q || `${a.title} ${a.category} ${a.slug}`.toLowerCase().includes(q)));
  }, [data.articles, audience, search]);

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await fn();
      setNote(done);
      onChanged();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const toBody = (d: Draft) => ({
    audience: d.audience,
    category: d.category.trim(),
    title: d.title.trim(),
    summary: d.summary.trim(),
    body: d.body.trim(),
    screen: d.screen?.trim() ? d.screen.trim() : null,
    keywords: d.keywords.split(',').map((k) => k.trim()).filter(Boolean),
    sortOrder: Number(d.sortOrder) || 0,
    published: d.published
  });

  async function save() {
    if (!editing) return;
    const ok = await run(
      () => (editing.id ? sendJson('PATCH', `/help/${editing.id}`, toBody(editing)) : sendJson('POST', '/help', { ...toBody(editing), slug: editing.slug.trim().toLowerCase() })),
      editing.id ? 'Article saved.' : 'Article added.'
    );
    if (ok) setEditing(null);
  }

  return (
    <>
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'end', marginBottom: 'var(--space-4)' }}>
        <label className="adm-field">
          <span className="adm-field-label">Who it is for</span>
          <select className="adm-input" value={audience} onChange={(e) => setAudience(e.target.value)}>
            <option value="ALL_FILTER">All articles</option>
            {AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {AUDIENCE_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field" style={{ minWidth: 220 }}>
          <span className="adm-field-label">Search</span>
          <input className="adm-input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title or category" />
        </label>
        {canManage && (
          <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" onClick={() => setEditing(blank())}>
            Write an article
          </button>
        )}
      </div>

      {note && <p style={{ color: 'var(--color-success, #2D7450)' }}>{note}</p>}
      {error && !editing && <p role="alert" style={{ color: 'var(--color-danger, #D32F2F)' }}>{error}</p>}

      {editing && (
        <section className="adm-card adm-card-pad" style={{ marginBottom: 'var(--space-5)' }}>
          <h2 style={{ marginTop: 0 }}>{editing.id ? 'Edit article' : 'New article'}</h2>
          <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
            {!editing.id && (
              <label className="adm-field">
                <span className="adm-field-label">Address (lower-case words joined by hyphens, cannot be changed later)</span>
                <input className="adm-input" value={editing.slug} onChange={(e) => setEditing({ ...editing, slug: e.target.value })} placeholder="how-to-change-your-address" />
              </label>
            )}
            <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
              <label className="adm-field">
                <span className="adm-field-label">Who it is for</span>
                <select className="adm-input" value={editing.audience} onChange={(e) => setEditing({ ...editing, audience: e.target.value })}>
                  {AUDIENCES.map((a) => (
                    <option key={a} value={a}>
                      {AUDIENCE_LABEL[a]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="adm-field">
                <span className="adm-field-label">Category</span>
                <input className="adm-input" maxLength={data.limits.category} value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })} />
              </label>
              <label className="adm-field">
                <span className="adm-field-label">Order in category</span>
                <input className="adm-input" type="number" value={editing.sortOrder} onChange={(e) => setEditing({ ...editing, sortOrder: Number(e.target.value) })} style={{ width: 110 }} />
              </label>
            </div>
            <label className="adm-field">
              <span className="adm-field-label">Title</span>
              <input className="adm-input" maxLength={data.limits.title} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">One-line summary (shown in lists and search)</span>
              <input className="adm-input" maxLength={data.limits.summary} value={editing.summary} onChange={(e) => setEditing({ ...editing, summary: e.target.value })} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">
                Article. Blank line = new paragraph. <code>## Heading</code>, <code>- bullet</code>, <code>1. step</code>, <code>**bold**</code>. Nothing else is shown.
              </span>
              <textarea className="adm-input" rows={14} maxLength={data.limits.body} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
              <span className="adm-muted">
                {editing.body.length} / {data.limits.body}
              </span>
            </label>
            <label className="adm-field">
              <span className="adm-field-label">Words people might type that are not in the title (comma separated)</span>
              <input className="adm-input" value={editing.keywords} onChange={(e) => setEditing({ ...editing, keywords: e.target.value })} placeholder="otp, code, wrong pin" />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">App screen it explains (optional, opens from that screen's ? button, e.g. vendor.listings)</span>
              <input className="adm-input" value={editing.screen ?? ''} onChange={(e) => setEditing({ ...editing, screen: e.target.value || null })} />
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={editing.published} onChange={(e) => setEditing({ ...editing, published: e.target.checked })} /> Published (visible to the public and used by Ask)
            </label>
          </div>
          {error && <p role="alert" style={{ color: 'var(--color-danger, #D32F2F)' }}>{error}</p>}
          <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
            <button type="button" className="adm-btn adm-btn--primary" disabled={busy || !editing.title.trim() || !editing.body.trim() || !editing.category.trim() || !editing.summary.trim() || (!editing.id && !editing.slug.trim())} onClick={save}>
              Save
            </button>
            <button type="button" className="adm-btn" onClick={() => { setEditing(null); setError(null); }}>
              Cancel
            </button>
          </div>
        </section>
      )}

      <section className="adm-card">
        <table className="adm-table">
          <thead>
            <tr>
              <th>Article</th>
              <th>For</th>
              <th>Helpful</th>
              <th>Updated</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr key={a.id}>
                <td>
                  <strong>{a.title}</strong>
                  {!a.published && <span className="adm-badge adm-badge--muted" style={{ marginLeft: 6 }}>Unpublished</span>}
                  <span className="adm-td-sub">
                    {a.category} · /help/{a.slug}
                    {a.screen ? ` · screen ${a.screen}` : ''}
                    {a.origin === 'CUSTOM' ? ' · written here' : ''}
                  </span>
                </td>
                <td>{AUDIENCE_LABEL[a.audience]}</td>
                <td>
                  {a.helpfulYes + a.helpfulNo === 0 ? <span className="adm-muted">—</span> : `${a.helpfulYes} yes · ${a.helpfulNo} no`}
                </td>
                <td>
                  {formatDateTime(a.updatedAt)}
                  {a.updatedBy && <span className="adm-td-sub">{a.updatedBy}</span>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {canManage && (
                    <>
                      <button
                        type="button"
                        className="adm-btn adm-btn--sm"
                        onClick={() => {
                          setError(null);
                          setEditing({ ...a, keywords: a.keywords.join(', ') });
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      >
                        Edit
                      </button>{' '}
                      <button type="button" className="adm-btn adm-btn--sm" disabled={busy} onClick={() => run(() => sendJson('PATCH', `/help/${a.id}`, { published: !a.published }), a.published ? 'Unpublished.' : 'Published.')}>
                        {a.published ? 'Unpublish' : 'Publish'}
                      </button>
                      {a.origin === 'CUSTOM' && (
                        <>
                          {' '}
                          <button
                            type="button"
                            className="adm-btn adm-btn--sm"
                            disabled={busy}
                            onClick={() => {
                              if (window.confirm(`Delete "${a.title}"? This cannot be undone.`)) void run(() => sendJson('DELETE', `/help/${a.id}`), 'Deleted.');
                            }}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={5} className="adm-muted">
                  No articles match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </>
  );
}

function GapsView() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Gaps | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    getJson<Gaps>(`/help/gaps?days=${days}`)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [days]);

  if (error) return <ErrorState error={new Error(error)} onRetry={() => setError(null)} />;
  if (!data) return <LoadingBlock />;

  const list = (rows: { text: string; count: number }[], empty: string) =>
    rows.length === 0 ? (
      <p className="adm-muted">{empty}</p>
    ) : (
      <table className="adm-table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.text}>
              <td>{r.text}</td>
              <td style={{ width: 80 }}>{r.count}×</td>
            </tr>
          ))}
        </tbody>
      </table>
    );

  return (
    <div style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <label className="adm-field" style={{ maxWidth: 200 }}>
        <span className="adm-field-label">Period</span>
        <select className="adm-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </label>
      <div style={{ display: 'flex', gap: 'var(--space-5)', flexWrap: 'wrap' }}>
        <Stat label="Searches" value={data.searches.total} />
        <Stat label="Searches with no result" value={data.searches.noResults} />
        <Stat label="Questions answered" value={data.questions.answered} />
        <Stat label="Questions not covered" value={data.questions.notCovered} />
      </div>
      <section className="adm-card adm-card-pad">
        <h2 style={{ marginTop: 0 }}>Questions the articles could not answer</h2>
        <p className="adm-muted">Each of these is an article waiting to be written. The words are as typed, with no account attached.</p>
        {list(data.unansweredQuestions, 'None in this period.')}
      </section>
      <section className="adm-card adm-card-pad">
        <h2 style={{ marginTop: 0 }}>Searches that found nothing</h2>
        {list(data.missedSearches, 'None in this period.')}
      </section>
      <section className="adm-card adm-card-pad">
        <h2 style={{ marginTop: 0 }}>Articles people said did not help</h2>
        {data.unhelpful.length === 0 ? (
          <p className="adm-muted">No "not helpful" votes yet.</p>
        ) : (
          <table className="adm-table">
            <tbody>
              {data.unhelpful.map((a) => (
                <tr key={a.id}>
                  <td>{a.title}</td>
                  <td style={{ width: 160 }}>
                    {a.helpfulNo} no · {a.helpfulYes} yes
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div>
      <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{value}</div>
      <div className="adm-muted">{label}</div>
    </div>
  );
}
