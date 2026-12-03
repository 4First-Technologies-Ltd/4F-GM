'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { EmptyState, ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Lead finder (backend routes/admin/leads.ts, lib/prospecting). Search Google Places for gas
 * businesses, read their own websites for contacts, review the fit, and add good ones to the
 * pipeline. Nothing is sent from here: the suggested messages are copied and sent by hand.
 */

interface Prospect {
  id: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  website: string | null;
  mapsUrl: string | null;
  rating: number | null;
  reviewCount: number | null;
  emails: string[];
  whatsapp: string | null;
  instagram: string | null;
  facebook: string | null;
  score: number;
  reasons: { label: string; points: number }[];
  status: 'NEW' | 'ADDED' | 'DISMISSED' | 'ALREADY_VENDOR';
  leadId: string | null;
  searchQuery: string;
  drafts: { whatsapp: string; emailSubject: string; email: string };
}

const TABS = [
  { value: 'NEW', label: 'To review' },
  { value: 'ADDED', label: 'Added' },
  { value: 'ALREADY_VENDOR', label: 'Already on 4FG' },
  { value: 'DISMISSED', label: 'Dismissed' }
];

export default function LeadFinderPage() {
  const canRead = usePermission('crm.read');
  const canManage = usePermission('crm.manage');
  const [status, setStatus] = useState<{ provider: string | null; usedToday: number; dailyCap: number } | null>(null);
  const [tab, setTab] = useState('NEW');
  const [prospects, setProspects] = useState<Prospect[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!canRead) return;
    getJson<{ provider: string | null; usedToday: number; dailyCap: number }>('/leads/finder/status').then(setStatus).catch(() => {});
    getJson<{ prospects: Prospect[] }>(`/leads/finder/prospects?status=${tab}`)
      .then((r) => {
        setProspects(r.prospects);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [canRead, tab]);

  useEffect(load, [load]);

  async function search() {
    setSearching(true);
    setNotice(null);
    try {
      const r = await sendJson<{ found: number; created: number; alreadyKnown: number }>('POST', '/leads/finder/search', { query, maxResults: 20 });
      setNotice(`Found ${r.found}: ${r.created} new, ${r.alreadyKnown} seen before.`);
      setTab('NEW');
      load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  }

  async function act(p: Prospect, action: 'add' | 'dismiss') {
    try {
      await sendJson('POST', `/leads/finder/prospects/${p.id}/${action}`);
      load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Failed.');
    }
  }

  if (!canRead) return <ForbiddenState permission="crm.read" />;

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Lead finder</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        Find gas suppliers to recruit. Results come from Google Maps and each business&apos;s own website; missing details are
        left blank, never guessed. Nothing is sent automatically.
      </p>

      {canManage && (
        <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
          {status && !status.provider && (
            <p className="adm-muted">The lead finder needs GOOGLE_PLACES_API_KEY on the backend.</p>
          )}
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <input
              className="adm-input"
              style={{ flex: 1, minWidth: 220 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. gas plants in Ikeja"
              onKeyDown={(e) => e.key === 'Enter' && query.trim().length >= 3 && !searching && search()}
            />
            <button type="button" className="adm-btn adm-btn--primary" disabled={searching || query.trim().length < 3 || !status?.provider} onClick={search}>
              {searching ? 'Searching…' : 'Search'}
            </button>
          </div>
          {status && (
            <p className="adm-td-sub" style={{ marginTop: 'var(--space-2)' }}>
              {status.usedToday} of {status.dailyCap} Google requests used in the last 24 hours.
            </p>
          )}
          {notice && <p style={{ marginTop: 'var(--space-2)' }}>{notice}</p>}
        </section>
      )}

      <div className="adm-segmented" role="tablist" aria-label="Status" style={{ marginTop: 'var(--space-5)' }}>
        {TABS.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} onClick={() => setTab(t.value)}>
            {t.label}
          </button>
        ))}
      </div>

      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
        {error && <ErrorState error={error} onRetry={load} />}
        {!prospects && !error && <LoadingBlock />}
        {prospects && prospects.length === 0 && <EmptyState title="Nothing here" />}
        {prospects && prospects.length > 0 && (
          <ul style={{ display: 'grid', gap: 'var(--space-3)', listStyle: 'none', padding: 0, margin: 0 }}>
            {prospects.map((p) => (
              <li key={p.id} className="adm-card adm-card-pad">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0 }}>
                    <strong>{p.name}</strong> <span className="adm-badge adm-badge--info">{p.score}/100</span>
                    <span className="adm-td-sub">{[p.address, p.rating != null ? `★ ${p.rating} (${p.reviewCount ?? 0})` : null].filter(Boolean).join(' · ')}</span>
                    <span className="adm-td-sub">
                      {[p.phone, p.whatsapp && `WhatsApp ${p.whatsapp}`, ...p.emails].filter(Boolean).join(' · ') || 'No contact found'}
                    </span>
                    <span className="adm-td-sub">
                      {p.website && <a href={p.website} target="_blank" rel="noreferrer">Website</a>}{' '}
                      {p.instagram && <a href={p.instagram} target="_blank" rel="noreferrer">Instagram</a>}{' '}
                      {p.facebook && <a href={p.facebook} target="_blank" rel="noreferrer">Facebook</a>}{' '}
                      {p.mapsUrl && <a href={p.mapsUrl} target="_blank" rel="noreferrer">Map</a>}
                    </span>
                    <span className="adm-td-sub">{p.reasons.map((r) => r.label).join(' · ')}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <button type="button" className="adm-btn adm-btn--sm" onClick={() => setOpen(open === p.id ? null : p.id)}>
                      {open === p.id ? 'Hide messages' : 'Suggested messages'}
                    </button>
                    {canManage && p.status !== 'ADDED' && (
                      <button type="button" className="adm-btn adm-btn--sm adm-btn--primary" onClick={() => act(p, 'add')}>
                        Add to pipeline
                      </button>
                    )}
                    {canManage && p.status === 'NEW' && (
                      <button type="button" className="adm-btn adm-btn--sm" onClick={() => act(p, 'dismiss')}>
                        Dismiss
                      </button>
                    )}
                    {p.status === 'ADDED' && <Link className="adm-btn adm-btn--sm" href="/dashboard/pipeline">Open pipeline</Link>}
                  </div>
                </div>
                {open === p.id && (
                  <div style={{ marginTop: 'var(--space-3)', display: 'grid', gap: 'var(--space-2)' }}>
                    <label className="adm-field">
                      <span className="adm-field-label">WhatsApp (send it yourself)</span>
                      <textarea className="adm-input" readOnly rows={4} value={p.drafts.whatsapp} />
                    </label>
                    <label className="adm-field">
                      <span className="adm-field-label">Email: {p.drafts.emailSubject}</span>
                      <textarea className="adm-input" readOnly rows={8} value={p.drafts.email} />
                    </label>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
