'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { formatDateTime } from '@/admin/primitives/format';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * App tours (backend routes/admin/tours.ts): the guided tours the mobile app runs for each kind
 * of account. See how many people finish them and where they leave, switch a tour off, reword its
 * steps, show it again to everyone, or reset it for one person. Which screen element a step points
 * at is part of the app and cannot be changed here.
 */

interface TourStepRow {
  index: number;
  target: string | null;
  defaultTitle: string;
  defaultBody: string;
  title: string;
  body: string;
  customised: boolean;
  leftHere: number;
  stillHere: number;
}
interface TourRow {
  id: string;
  label: string;
  audience: string;
  enabled: boolean;
  restartAt: string | null;
  stats: { started: number; completed: number; skipped: number; inProgress: number; completionRate: number | null };
  steps: TourStepRow[];
}
interface TourData {
  tours: TourRow[];
  limits: { title: number; body: number };
}

export default function ToursPage() {
  const canRead = usePermission('tours.read');
  const [data, setData] = useState<TourData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    getJson<TourData>('/tours')
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    if (canRead) load();
  }, [canRead, load]);

  if (!canRead) return <ForbiddenState permission="tours.read" />;
  if (error && !data) return <ErrorState error={new Error(error)} onRetry={load} />;
  if (!data) return <LoadingBlock />;

  return (
    <div className="adm-page">
      <h1 className="adm-page-title">App tours</h1>
      <p className="adm-muted" style={{ marginTop: 'var(--space-2)' }}>
        The guided tour each kind of account sees the first time it opens the mobile app. Changes reach the app the next time it asks, with
        no new build. Customers can watch their tour again from their account screen.
      </p>
      <div style={{ display: 'grid', gap: 'var(--space-5)', marginTop: 'var(--space-4)' }}>
        {data.tours.map((t) => (
          <TourCard key={t.id} tour={t} limits={data.limits} onChanged={load} />
        ))}
      </div>
    </div>
  );
}

function TourCard({ tour, limits, onChanged }: { tour: TourRow; limits: TourData['limits']; onChanged: () => void }) {
  const canManage = usePermission('tours.manage');
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState(() => tour.steps.map((s) => ({ title: s.title, body: s.body })));
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { stats } = tour;

  useEffect(() => setDrafts(tour.steps.map((s) => ({ title: s.title, body: s.body }))), [tour.steps]);

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await fn();
      setNote(done);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  const patch = (body: object) => sendJson('PATCH', `/tours/${tour.id}`, body);

  function saveWording() {
    // A step left as the default wording is sent as null, so it follows any later change to the default.
    const steps = drafts.map((d, i) => (d.title.trim() === tour.steps[i].defaultTitle && d.body.trim() === tour.steps[i].defaultBody ? null : { title: d.title.trim(), body: d.body.trim() }));
    return run(() => patch({ steps }), 'Wording saved.');
  }

  return (
    <section className="adm-card adm-card-pad">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0 }}>
            {tour.label}{' '}
            <span className={`adm-badge ${tour.enabled ? '' : 'adm-badge--muted'}`}>{tour.enabled ? 'On' : 'Off'}</span>
          </h2>
          <p className="adm-muted" style={{ margin: '4px 0 0' }}>
            {tour.audience}
            {tour.restartAt ? ` · shown again to everyone on ${formatDateTime(tour.restartAt)}` : ''}
          </p>
        </div>
        {canManage && (
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', alignItems: 'start' }}>
            <button type="button" className="adm-btn adm-btn--sm" disabled={busy} onClick={() => run(() => patch({ enabled: !tour.enabled }), tour.enabled ? 'Tour switched off.' : 'Tour switched on.')}>
              {tour.enabled ? 'Switch off' : 'Switch on'}
            </button>
            <button
              type="button"
              className="adm-btn adm-btn--sm"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Show this tour again to everyone, including people who already finished it? Their old progress stops counting here.')) {
                  void run(() => patch({ restartForEveryone: true }), 'It will be shown again to everyone.');
                }
              }}
            >
              Show again to everyone
            </button>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-5)', flexWrap: 'wrap', margin: 'var(--space-4) 0' }}>
        <Stat label="Started" value={stats.started} />
        <Stat label="Finished" value={stats.completed} />
        <Stat label="Skipped" value={stats.skipped} />
        <Stat label="Part-way" value={stats.inProgress} />
        <Stat label="Finish rate" value={stats.completionRate === null ? '—' : `${stats.completionRate}%`} />
      </div>

      <table className="adm-table">
        <thead>
          <tr>
            <th>Step</th>
            <th>Points at</th>
            <th>Left here</th>
            <th>Still here</th>
          </tr>
        </thead>
        <tbody>
          {tour.steps.map((s) => (
            <tr key={s.index}>
              <td>
                <strong>
                  {s.index + 1}. {s.title}
                </strong>
                {s.customised && <span className="adm-td-sub">Reworded</span>}
              </td>
              <td>{s.target ?? <span className="adm-muted">Centred card</span>}</td>
              <td>{s.leftHere}</td>
              <td>{s.stillHere}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {canManage && (
        <>
          <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'end', marginTop: 'var(--space-4)' }}>
            <button type="button" className="adm-btn adm-btn--sm" onClick={() => setOpen((o) => !o)}>
              {open ? 'Hide wording' : 'Edit wording'}
            </button>
            <label className="adm-field" style={{ minWidth: 240 }}>
              <span className="adm-field-label">Reset for one person</span>
              <input className="adm-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Their account email" />
            </label>
            <button
              type="button"
              className="adm-btn adm-btn--sm"
              disabled={busy || !email.includes('@')}
              onClick={() => run(() => sendJson<{ reset: boolean }>('POST', `/tours/${tour.id}/reset`, { email }).then((r) => setNote(r.reset ? 'Reset. They will see it next time.' : 'They had no progress to reset.')), '')}
            >
              Reset
            </button>
          </div>

          {open && (
            <div style={{ display: 'grid', gap: 'var(--space-4)', marginTop: 'var(--space-4)' }}>
              {tour.steps.map((s, i) => (
                <div key={s.index} className="adm-field-group" style={{ display: 'grid', gap: 'var(--space-2)' }}>
                  <strong>
                    Step {i + 1} <span className="adm-muted">({s.target ?? 'centred card'})</span>
                  </strong>
                  <input
                    className="adm-input"
                    maxLength={limits.title}
                    value={drafts[i]?.title ?? ''}
                    onChange={(e) => setDrafts((d) => d.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                  />
                  <textarea
                    className="adm-input"
                    rows={3}
                    maxLength={limits.body}
                    value={drafts[i]?.body ?? ''}
                    onChange={(e) => setDrafts((d) => d.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))}
                  />
                  {s.customised && (
                    <button
                      type="button"
                      className="adm-btn adm-btn--sm"
                      style={{ justifySelf: 'start' }}
                      onClick={() => setDrafts((d) => d.map((x, j) => (j === i ? { title: s.defaultTitle, body: s.defaultBody } : x)))}
                    >
                      Use the original wording
                    </button>
                  )}
                </div>
              ))}
              <div>
                <button type="button" className="adm-btn adm-btn--primary" disabled={busy || drafts.some((d) => !d.title.trim() || !d.body.trim())} onClick={saveWording}>
                  Save wording
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {note && <p style={{ color: 'var(--color-success, #2D7450)' }}>{note}</p>}
      {error && <p role="alert" style={{ color: 'var(--color-danger, #D32F2F)' }}>{error}</p>}
    </section>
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
