'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '@/admin/data/source';
import { sendJson } from '@/lib/post';
import { Modal } from '@/admin/primitives/dialog';
import { EmptyState, ErrorState, LoadingBlock } from '@/admin/primitives/states';
import { formatDateTime, formatNumber } from '@/admin/primitives/format';
import { usePermission } from '@/admin/permissions/use-permission';

/**
 * Lifecycle automations (backend lib/automations.ts, ported from GoBuyMe). Every day at 10:00
 * Lagos each one that is switched on emails the people who newly match its rule, for example
 * customers who have not opened the app in 30 days. Each run is a campaign under Campaigns.
 * Changing, switching on and running them is super admin only (`marketing.automate`).
 */

type Trigger = 'WIN_BACK' | 'FIRST_ORDER_NUDGE' | 'INACTIVE_USER' | 'VENDOR_INACTIVE';

interface Automation {
  id: string;
  name: string;
  trigger: Trigger;
  days: number;
  cooldownDays: number;
  subject: string;
  body: string;
  enabled: boolean;
  lastRunAt: string | null;
  createdByName: string;
  describe: string;
  totals: { runs: number; sent: number };
  campaigns: { id: string; name: string; status: string; audienceSize: number; sentCount: number; failedCount: number; createdAt: string }[];
}

interface ListResponse {
  triggers: { id: Trigger; label: string; example: string }[];
  runHour: number;
  emailConfigured: boolean;
  automations: Automation[];
}

const TEMPLATES: Record<Trigger, { name: string; days: number; subject: string; body: string }> = {
  INACTIVE_USER: {
    name: 'Come back to 4FG',
    days: 30,
    subject: 'Your gas, still on our radar',
    body: 'Hello {{name}},\n\nWe have not seen you on 4FG in a while. Check your gas level, compare prices from suppliers near you and get your next refill delivered.\n\nThe 4FG team'
  },
  WIN_BACK: {
    name: 'Win back lapsed customers',
    days: 45,
    subject: 'Time for a refill?',
    body: 'Hello {{name}},\n\nIt has been a while since your last gas order. Suppliers near you are on 4FG with today’s prices, delivered to your door.\n\nThe 4FG team'
  },
  FIRST_ORDER_NUDGE: {
    name: 'First order nudge',
    days: 7,
    subject: 'Order your first refill on 4FG',
    body: 'Hello {{name}},\n\nThanks for joining 4FG. When your cylinder runs low, compare suppliers near you and order a refill in a few taps.\n\nThe 4FG team'
  },
  VENDOR_INACTIVE: {
    name: 'Quiet vendors',
    days: 30,
    subject: 'Get more orders on 4FG',
    body: 'Hello {{name}},\n\nYour business has had no orders on 4FG lately. Check your prices and stock are up to date, and set your opening hours so customers can find you.\n\nThe 4FG team'
  }
};

export function AutomationsPanel() {
  const canManage = usePermission('marketing.automate');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [editing, setEditing] = useState<Automation | 'new' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    getJson<ListResponse>('/marketing/automations')
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, []);
  useEffect(load, [load]);

  async function toggle(a: Automation) {
    setBusy(a.id);
    try {
      await sendJson('PATCH', `/marketing/automations/${a.id}`, { enabled: !a.enabled });
      load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  async function runNow(a: Automation) {
    if (!window.confirm(`Email everyone who matches "${a.name}" now? People emailed by it in the last ${a.cooldownDays} days are skipped.`)) return;
    setBusy(a.id);
    try {
      const r = await sendJson<{ queued: number }>('POST', `/marketing/automations/${a.id}/run`);
      setNotice(r.queued ? `Sending to ${formatNumber(r.queued)} ${r.queued === 1 ? 'person' : 'people'}. It appears under Campaigns.` : 'Nobody matches right now, so nothing was sent.');
      load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not run it.');
    } finally {
      setBusy(null);
    }
  }

  async function remove(a: Automation) {
    if (!window.confirm(`Delete "${a.name}"? Campaigns it already sent stay under Campaigns.`)) return;
    await sendJson('DELETE', `/marketing/automations/${a.id}`).catch(() => {});
    load();
  }

  if (error) return <ErrorState error={error} onRetry={load} />;
  if (!data) return <LoadingBlock />;

  return (
    <section style={{ marginTop: 'var(--space-4)' }}>
      <div className="adm-card adm-card-pad">
        <p className="adm-muted" style={{ margin: 0 }}>
          Every day at {data.runHour}:00 (Lagos), each automation that is on emails the people who newly match its rule. Only people who
          agreed to marketing emails are included, unsubscribed addresses are skipped, and nobody gets the same automation again within its
          cooldown. Each day&apos;s run appears under Campaigns. Inactivity is measured from 2 December 2026, when tracking began: accounts
          not seen since then are not counted as inactive.
        </p>
        {!data.emailConfigured && (
          <p role="alert" style={{ color: 'var(--color-error, #d32f2f)', marginTop: 8, marginBottom: 0 }}>
            Email is not configured on the server (RESEND_API_KEY), so automations cannot send.
          </p>
        )}
        {notice && (
          <p role="status" style={{ marginTop: 8, marginBottom: 0 }}>
            {notice}
          </p>
        )}
        {canManage && (
          <button type="button" className="adm-btn adm-btn--primary" style={{ marginTop: 'var(--space-3)' }} onClick={() => setEditing('new')}>
            New automation
          </button>
        )}
      </div>

      {data.automations.length === 0 ? (
        <div className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-4)' }}>
          <EmptyState title="No automations yet" />
        </div>
      ) : (
        <div className="adm-card" style={{ marginTop: 'var(--space-4)' }}>
          <div className="adm-table-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Automation</th>
                  <th>Status</th>
                  <th>Last run</th>
                  <th>Sent so far</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.automations.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.name}</strong>
                      <span className="adm-td-sub">
                        {a.describe} · again after {a.cooldownDays} days
                      </span>
                    </td>
                    <td>
                      <span className={`adm-badge adm-badge--${a.enabled ? 'success' : 'neutral'}`}>{a.enabled ? 'On' : 'Off'}</span>
                    </td>
                    <td className="adm-td-sub">{a.lastRunAt ? formatDateTime(a.lastRunAt) : 'Never'}</td>
                    <td>
                      {formatNumber(a.totals.sent)}
                      <span className="adm-td-sub">
                        {a.totals.runs} run{a.totals.runs === 1 ? '' : 's'}
                      </span>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {canManage && (
                        <>
                          <button type="button" className="adm-btn adm-btn--sm" disabled={busy === a.id} onClick={() => toggle(a)}>
                            {a.enabled ? 'Switch off' : 'Switch on'}
                          </button>{' '}
                          <button type="button" className="adm-btn adm-btn--sm" disabled={busy === a.id || !data.emailConfigured} onClick={() => runNow(a)}>
                            Run now
                          </button>{' '}
                          <button type="button" className="adm-btn adm-btn--sm" onClick={() => setEditing(a)}>
                            Edit
                          </button>{' '}
                          <button type="button" className="adm-btn adm-btn--sm adm-btn--danger" onClick={() => remove(a)}>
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
        </div>
      )}

      {editing && (
        <AutomationModal
          automation={editing === 'new' ? null : editing}
          triggers={data.triggers}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </section>
  );
}

function AutomationModal({
  automation,
  triggers,
  onClose,
  onSaved
}: {
  automation: Automation | null;
  triggers: ListResponse['triggers'];
  onClose: () => void;
  onSaved: () => void;
}) {
  const start = automation ?? { ...TEMPLATES.INACTIVE_USER, trigger: 'INACTIVE_USER' as Trigger, cooldownDays: 30, enabled: false };
  const [form, setForm] = useState({
    name: start.name,
    trigger: start.trigger,
    days: String(start.days),
    cooldownDays: String(start.cooldownDays),
    subject: start.subject,
    body: start.body,
    enabled: start.enabled
  });
  const [preview, setPreview] = useState<{ count: number; describe: string; sample: { name: string; email: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const days = Number(form.days) || 0;
  const cooldown = Number(form.cooldownDays) || 0;

  useEffect(() => {
    if (days < 1 || cooldown < 1) return;
    const t = setTimeout(() => {
      sendJson<typeof preview>('POST', '/marketing/automations/preview', { id: automation?.id, trigger: form.trigger, days, cooldownDays: cooldown })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 300);
    return () => clearTimeout(t);
  }, [form.trigger, days, cooldown, automation?.id]);

  function pickTrigger(t: Trigger) {
    // A new automation takes the trigger's suggested wording; an existing one keeps its own.
    setForm((f) => (automation ? { ...f, trigger: t } : { ...f, trigger: t, ...TEMPLATES[t], days: String(TEMPLATES[t].days) }));
  }

  async function save() {
    setSaving(true);
    setError(null);
    const body = { name: form.name, trigger: form.trigger, days, cooldownDays: cooldown, subject: form.subject, body: form.body, enabled: form.enabled };
    try {
      if (automation) await sendJson('PATCH', `/marketing/automations/${automation.id}`, body);
      else await sendJson('POST', '/marketing/automations', body);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  const set = (k: 'name' | 'days' | 'cooldownDays' | 'subject' | 'body') => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Modal wide title={automation ? 'Edit automation' : 'New automation'} onClose={onClose}>
      <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
        <label className="adm-field">
          <span className="adm-field-label">Who it emails</span>
          <select className="adm-input" value={form.trigger} onChange={(e) => pickTrigger(e.target.value as Trigger)}>
            {triggers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: '1fr 1fr' }}>
          <label className="adm-field">
            <span className="adm-field-label">After (days)</span>
            <input className="adm-input" type="number" min={1} max={365} value={form.days} onChange={set('days')} />
          </label>
          <label className="adm-field">
            <span className="adm-field-label">Not again for (days)</span>
            <input className="adm-input" type="number" min={1} max={365} value={form.cooldownDays} onChange={set('cooldownDays')} />
          </label>
        </div>
        {preview && (
          <p className="adm-muted" style={{ margin: 0 }}>
            {preview.describe}: <strong>{formatNumber(preview.count)}</strong> {preview.count === 1 ? 'person' : 'people'} would be emailed today
            {preview.sample.length > 0 && ` (e.g. ${preview.sample.map((s) => s.name).join(', ')})`}.
          </p>
        )}
        <label className="adm-field">
          <span className="adm-field-label">Name (admins only)</span>
          <input className="adm-input" value={form.name} onChange={set('name')} maxLength={80} />
        </label>
        <label className="adm-field">
          <span className="adm-field-label">Email subject</span>
          <input className="adm-input" value={form.subject} onChange={set('subject')} maxLength={150} />
        </label>
        <label className="adm-field">
          <span className="adm-field-label">Email text ({'{{name}}'} becomes the first name; blank lines start a new paragraph)</span>
          <textarea className="adm-input" rows={8} value={form.body} onChange={set('body')} maxLength={5000} />
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} /> Switched on (runs daily)
        </label>
        {error && (
          <p role="alert" style={{ color: 'var(--color-error, #d32f2f)', margin: 0 }}>
            {error}
          </p>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="adm-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="adm-btn adm-btn--primary"
            disabled={saving || form.name.trim().length < 2 || form.subject.trim().length < 2 || form.body.trim().length < 10 || days < 1 || cooldown < 1}
            onClick={save}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
