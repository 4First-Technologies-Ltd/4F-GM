'use client';

import { useState } from 'react';
import { adminFetch } from '@/lib/api';
import type { VendorRow } from './types';

/** Mirrors MAX_CUSTOM_COMMISSION in gas-monitor-backend/src/routes/admin/vendors.ts. */
const MAX_PERCENT = 50;

async function saveCommission(id: string, percent: number | null): Promise<void> {
  const res = await adminFetch(`/vendors/${id}/commission`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ percent })
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
}

/**
 * Custom commission rate for one vendor. A rate set here replaces the rate of their
 * partner plan for orders delivered from now on; clearing it puts them back on the plan.
 */
export function CustomCommission({ vendor, planPercent }: { vendor: VendorRow; planPercent: number }) {
  const [saved, setSaved] = useState<number | null>(vendor.customCommissionPercent ?? null);
  const [text, setText] = useState(saved === null ? '' : String(saved));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const trimmed = text.trim();
  const parsed = trimmed === '' ? null : Number(trimmed);
  const invalid = parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_PERCENT);
  const dirty = parsed !== saved;

  async function run(percent: number | null) {
    setBusy(true);
    setMessage(null);
    try {
      await saveCommission(vendor.id, percent);
      setSaved(percent);
      setText(percent === null ? '' : String(percent));
      setMessage({
        ok: true,
        text: percent === null ? `Back on the plan rate (${planPercent}%).` : `Custom rate of ${percent}% saved.`
      });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Could not save the rate' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="adm-detail-section">
      <h3 className="adm-micro-label">Custom commission</h3>
      <p className="adm-muted">
        {saved === null
          ? `Paying the plan rate (${planPercent}%). Enter a percentage to give this vendor their own rate.`
          : `Paying a custom ${saved}% instead of the plan rate (${planPercent}%).`}{' '}
        Applies to orders delivered from now on; earnings already recorded keep their rate. No cooldown.
      </p>
      <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="adm-field" style={{ margin: 0 }}>
          <span className="adm-field-label">Rate (%)</span>
          <input
            className="adm-input"
            type="number"
            inputMode="decimal"
            min={0}
            max={MAX_PERCENT}
            step="0.1"
            placeholder={`Plan rate: ${planPercent}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            style={{ width: 140 }}
          />
        </label>
        <button
          type="button"
          className="adm-btn adm-btn--primary"
          disabled={!dirty || invalid || busy || parsed === null}
          onClick={() => run(parsed)}
        >
          {busy ? 'Saving…' : 'Save rate'}
        </button>
        {saved !== null && (
          <button type="button" className="adm-btn" disabled={busy} onClick={() => run(null)}>
            Use plan rate
          </button>
        )}
      </div>
      {invalid && <p className="adm-muted">Enter a rate between 0 and {MAX_PERCENT}%.</p>}
      {message && (
        <p className={message.ok ? 'adm-muted' : 'adm-field-error'} role="status">
          {message.text}
        </p>
      )}
    </section>
  );
}
