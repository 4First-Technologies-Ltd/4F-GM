'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { formatDateTime, formatNumber } from '@/admin/primitives/format';
import { EmptyState, ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { ConfirmDialog } from '@/admin/primitives/dialog';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Lead broadcasts (backend lib/leadBroadcast.ts): one SMS or email to pipeline leads.
 * Preview first (OPERATIONS); sending is super admin only. Every message carries an opt-out
 * link; opted-out numbers and emails are never messaged again.
 */

interface Broadcast {
  id: string;
  channel: 'SMS' | 'EMAIL';
  subject: string | null;
  body: string;
  status: 'SENDING' | 'SENT' | 'FAILED';
  total: number;
  sent: number;
  skipped: number;
  failed: number;
  createdByName: string;
  createdAt: string;
}

interface Preview {
  problem: string | null;
  matched: number;
  eligible: number;
  skipReasons: Record<string, number>;
  dailyRoom: number;
  sample: { id: string; name: string; phone: string | null; email: string | null }[];
}

const STAGES = ['NEW', 'CONTACTED', 'ONBOARDING'] as const;

export default function LeadBroadcastsPage() {
  const canRead = usePermission('crm.read');
  const canPreview = usePermission('crm.manage');
  const canSend = usePermission('leadBroadcasts.send');
  const [list, setList] = useState<{ broadcasts: Broadcast[]; channels: { SMS: boolean; EMAIL: boolean } } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [channel, setChannel] = useState<'SMS' | 'EMAIL'>('EMAIL');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [stages, setStages] = useState<string[]>(['NEW']);
  const [type, setType] = useState<'' | 'VENDOR' | 'RIDER'>('VENDOR');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const payload = () => ({
    channel,
    subject: channel === 'EMAIL' ? subject : null,
    body,
    audience: { stages, ...(type ? { types: [type] } : {}) }
  });

  const load = useCallback(() => {
    if (!canRead) return;
    getJson<{ broadcasts: Broadcast[]; channels: { SMS: boolean; EMAIL: boolean } }>('/leads/broadcasts')
      .then((r) => {
        setList(r);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [canRead]);

  useEffect(load, [load]);

  async function runPreview() {
    setMsg(null);
    try {
      setPreview(await sendJson<Preview>('POST', '/leads/broadcasts/preview', payload()));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Preview failed.');
    }
  }

  if (!canRead) return <ForbiddenState permission="crm.read" />;

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">Lead broadcasts</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        One message to leads in the pipeline. Use {'{name}'} for the business and {'{contact}'} for the contact person. An
        opt-out link is added to every message; leads messaged in the last week, opted out, won or lost are skipped.
      </p>

      {canPreview && (
        <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)', display: 'grid', gap: 'var(--space-3)' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(['EMAIL', 'SMS'] as const).map((c) => (
              <button key={c} type="button" className={`adm-btn ${channel === c ? 'adm-btn--primary' : ''}`} onClick={() => { setChannel(c); setPreview(null); }}>
                {c === 'EMAIL' ? 'Email' : 'SMS'}
                {list && !list.channels[c] ? ' (not set up)' : ''}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <fieldset className="adm-field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="adm-field-label">Stages</legend>
              {STAGES.map((s) => (
                <label key={s} style={{ marginRight: 12 }}>
                  <input
                    type="checkbox"
                    checked={stages.includes(s)}
                    onChange={(e) => { setStages((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s))); setPreview(null); }}
                  />{' '}
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </label>
              ))}
            </fieldset>
            <label className="adm-field">
              <span className="adm-field-label">Lead type</span>
              <select className="adm-input" value={type} onChange={(e) => { setType(e.target.value as '' | 'VENDOR' | 'RIDER'); setPreview(null); }}>
                <option value="VENDOR">Vendors</option>
                <option value="RIDER">Riders</option>
                <option value="">Both</option>
              </select>
            </label>
          </div>
          {channel === 'EMAIL' && (
            <label className="adm-field">
              <span className="adm-field-label">Subject</span>
              <input className="adm-input" value={subject} maxLength={120} onChange={(e) => { setSubject(e.target.value); setPreview(null); }} />
            </label>
          )}
          <label className="adm-field">
            <span className="adm-field-label">
              Message {channel === 'SMS' ? `(${body.length}/240, the stop link is added)` : ''}
            </span>
            <textarea className="adm-input" rows={channel === 'SMS' ? 3 : 8} value={body} maxLength={channel === 'SMS' ? 240 : 2000} onChange={(e) => { setBody(e.target.value); setPreview(null); }} />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="adm-btn" disabled={!body.trim() || stages.length === 0} onClick={runPreview}>
              Preview
            </button>
            {canSend && (
              <button
                type="button"
                className="adm-btn adm-btn--primary"
                disabled={!preview || !!preview.problem || preview.eligible === 0}
                onClick={() => setConfirming(true)}
              >
                Send to {preview ? formatNumber(preview.eligible) : '…'}
              </button>
            )}
          </div>
          {msg && <p role="alert">{msg}</p>}
          {preview && (
            <div className="adm-muted">
              {preview.problem && <p style={{ color: 'var(--color-error, #d32f2f)' }}>{preview.problem}</p>}
              <p>
                {formatNumber(preview.matched)} lead(s) match; {formatNumber(preview.eligible)} would get it (room today: {formatNumber(preview.dailyRoom)}).
              </p>
              {Object.keys(preview.skipReasons).length > 0 && (
                <p>Skipped: {Object.entries(preview.skipReasons).map(([r, n]) => `${r} ${n}`).join(' · ')}</p>
              )}
              {preview.sample.length > 0 && <p>For example: {preview.sample.map((s) => s.name).join(', ')}</p>}
            </div>
          )}
        </section>
      )}

      <section className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-5)' }}>
        <h2 className="adm-section-title">Sent</h2>
        {error && <ErrorState error={error} onRetry={load} />}
        {!list && !error && <LoadingBlock />}
        {list && list.broadcasts.length === 0 && <EmptyState title="No lead broadcasts yet" />}
        {list && list.broadcasts.length > 0 && (
          <div className="adm-table-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Channel</th>
                  <th>Message</th>
                  <th>Sent</th>
                  <th>Skipped</th>
                  <th>Failed</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.broadcasts.map((b) => (
                  <tr key={b.id}>
                    <td>
                      {formatDateTime(b.createdAt)}
                      <span className="adm-td-sub">{b.createdByName}</span>
                    </td>
                    <td>{b.channel}</td>
                    <td>
                      {b.subject && <strong>{b.subject}</strong>}
                      <span className="adm-td-sub">{b.body.slice(0, 120)}</span>
                    </td>
                    <td>
                      {formatNumber(b.sent)} / {formatNumber(b.total)}
                    </td>
                    <td>{formatNumber(b.skipped)}</td>
                    <td>{formatNumber(b.failed)}</td>
                    <td>{b.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {confirming && preview && (
        <ConfirmDialog
          title={`Send to ${preview.eligible} lead(s)?`}
          body="Messages go out now and cannot be recalled."
          confirmLabel="Send"
          onCancel={() => setConfirming(false)}
          onConfirm={async () => {
            try {
              await sendJson('POST', '/leads/broadcasts', payload());
              setMsg('Sending. Progress shows below.');
              setPreview(null);
              setBody('');
              setSubject('');
              load();
            } catch (e) {
              setMsg(e instanceof Error ? e.message : 'Send failed.');
            } finally {
              setConfirming(false);
            }
          }}
        />
      )}
    </div>
  );
}
