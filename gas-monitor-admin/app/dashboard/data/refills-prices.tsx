'use client';

import { useCallback, useEffect, useState } from 'react';
import { getJson, patchJson } from '@/admin/data/source';
import { formatDateTime, formatNaira, humaniseEnum } from '@/admin/primitives/format';
import { ErrorState, LoadingBlock } from '@/admin/primitives/states';
import { usePermission } from '@/admin/permissions/use-permission';
import { Badge, useLoad } from '@/admin/primitives/simple-form';

/** Data intelligence tabs added in phase 2: refill checks and price/stock history. */

const OUTCOME_TONE: Record<string, string> = { MATCHED: 'success', SHORT: 'error', OVER: 'warning', NO_READINGS: 'neutral', NOT_COMPARABLE: 'neutral' };
const OUTCOME_LABEL: Record<string, string> = {
  MATCHED: 'Matched', SHORT: 'Short', OVER: 'Over', NO_READINGS: 'No readings yet', NOT_COMPARABLE: 'Cannot compare'
};

interface Check {
  orderId: string; deviceId: string; customerId: string; vendorId: string | null; business: string | null;
  declaredKg: number | null; beforeKg: number | null; afterKg: number | null; measuredKg: number | null; differenceKg: number | null;
  outcome: string; disputeStatus: 'NONE' | 'OPEN' | 'RESOLVED'; disputeNote: string | null; resolution: string | null; resolvedByName: string | null; computedAt: string;
}

export function RefillChecksTab() {
  const canManage = usePermission('data.manage');
  const [outcome, setOutcome] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, load } = useLoad<{ data: Check[]; total: number; pageSize: number; summary: Record<string, number> }>(`/data/refill-checks?page=${page}${outcome ? `&outcome=${outcome}` : ''}`);
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <>
      <p className="adm-muted">
        Delivered gas orders compared with the customer&rsquo;s own monitor. A size order should leave about that much gas in the cylinder; a loose
        order should add about what was bought (tolerance: the larger of 0.3 kg and 3 %). Only customers with a monitor are checked, and a refill
        the monitor could not see says so instead of a number.
      </p>
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', marginTop: 'var(--space-3)' }}>
        {['', 'MATCHED', 'SHORT', 'OVER', 'NO_READINGS', 'NOT_COMPARABLE'].map((o) => (
          <button key={o} type="button" className={`adm-btn adm-btn--sm${outcome === o ? ' adm-btn--primary' : ''}`} onClick={() => { setOutcome(o); setPage(1); }}>
            {o ? `${OUTCOME_LABEL[o]} (${data?.summary[o] ?? 0})` : 'All'}
          </button>
        ))}
      </div>
      {error && <ErrorState title="Could not load refill checks" error={error} onRetry={load} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
          <table className="adm-table">
            <thead><tr><th>Order</th><th>Supplier</th><th>Ordered</th><th>Before → after</th><th>Difference</th><th>Outcome</th><th>Dispute</th></tr></thead>
            <tbody>
              {data.data.length === 0 && <tr><td colSpan={7} className="adm-muted">No refill checks yet. They appear after a delivered gas order to a customer with a monitor.</td></tr>}
              {data.data.map((c) => (
                <tr key={c.orderId}>
                  <td><code>{c.orderId.slice(0, 8)}</code><span className="adm-td-sub">{formatDateTime(c.computedAt)} · monitor {c.deviceId}</span></td>
                  <td>{c.business ?? '—'}</td>
                  <td>{c.declaredKg != null ? `${c.declaredKg} kg` : '—'}</td>
                  <td>{c.beforeKg != null || c.afterKg != null ? `${c.beforeKg ?? '?'} → ${c.afterKg ?? '?'} kg` : '—'}</td>
                  <td>{c.differenceKg != null ? `${c.differenceKg > 0 ? '+' : ''}${c.differenceKg} kg` : '—'}</td>
                  <td><Badge tone={OUTCOME_TONE[c.outcome]}>{OUTCOME_LABEL[c.outcome]}</Badge></td>
                  <td>
                    {c.disputeStatus === 'NONE' ? '—' : <Badge tone={c.disputeStatus === 'OPEN' ? 'warning' : 'success'}>{humaniseEnum(c.disputeStatus)}</Badge>}
                    {c.resolution && <span className="adm-td-sub">{c.resolution}</span>}
                    {canManage && <div><button type="button" className="adm-link" onClick={() => setEditing(editing === c.orderId ? null : c.orderId)}>{editing === c.orderId ? 'Close' : 'Dispute…'}</button></div>}
                    {editing === c.orderId && <DisputeForm check={c} onSaved={() => { setEditing(null); load(); }} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > data.pageSize && (
        <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
          <button type="button" className="adm-btn adm-btn--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <button type="button" className="adm-btn adm-btn--sm" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </>
  );
}

function DisputeForm({ check, onSaved }: { check: Check; onSaved: () => void }) {
  const [status, setStatus] = useState<Check['disputeStatus']>(check.disputeStatus === 'NONE' ? 'OPEN' : check.disputeStatus);
  const [note, setNote] = useState(check.disputeNote ?? '');
  const [resolution, setResolution] = useState(check.resolution ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await patchJson(`/data/refill-checks/${check.orderId}`, { disputeStatus: status, disputeNote: note.trim() || null, resolution: resolution.trim() || null });
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div style={{ marginTop: 'var(--space-2)', minWidth: 240 }}>
      <select className="adm-input" value={status} onChange={(e) => setStatus(e.target.value as Check['disputeStatus'])} aria-label="Dispute status">
        <option value="NONE">No dispute</option>
        <option value="OPEN">Open</option>
        <option value="RESOLVED">Resolved</option>
      </select>
      <textarea className="adm-input" rows={2} placeholder="Note (who raised it, what they say)" value={note} onChange={(e) => setNote(e.target.value)} style={{ marginTop: 6 }} />
      {status === 'RESOLVED' && <textarea className="adm-input" rows={2} placeholder="How it was resolved" value={resolution} onChange={(e) => setResolution(e.target.value)} style={{ marginTop: 6 }} />}
      <button type="button" className="adm-btn adm-btn--primary adm-btn--sm" disabled={busy} onClick={save} style={{ marginTop: 6 }}>{busy ? 'Saving…' : 'Save'}</button>
      {err && <p className="adm-inline-error">{err}</p>}
    </div>
  );
}

interface Change {
  id: string; listingId: string; vendorId: string; branchId: string | null; kind: string; oldValue: number | null; newValue: number | null; changedAt: string;
  listing: string; listingKind: string | null; business: string | null; branch: string | null;
}
const KIND_LABEL: Record<string, string> = { created: 'Listed', price: 'Price', stock: 'Stock', stock_qty: 'Units', deleted: 'Removed' };

export function PriceHistoryTab() {
  const [kind, setKind] = useState('');
  const [rows, setRows] = useState<Change[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchPage = useCallback((before?: string) => {
    setLoading(true);
    getJson<{ changes: Change[]; next: string | null }>(`/data/listing-changes?${kind ? `kind=${kind}&` : ''}${before ? `before=${encodeURIComponent(before)}` : ''}`)
      .then((r) => {
        setRows((p) => (before ? [...p, ...r.changes] : r.changes));
        setNext(r.next);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))))
      .finally(() => setLoading(false));
  }, [kind]);
  useEffect(() => fetchPage(), [fetchPage]);

  const fmt = (c: Change, v: number | null) => {
    if (v == null) return '—';
    if (c.kind === 'stock') return v ? 'In stock' : 'Out of stock';
    if (c.kind === 'stock_qty') return `${v} units`;
    return c.listingKind === 'ACCESSORY' ? formatNaira(v) : `${formatNaira(v)}/kg`;
  };

  return (
    <>
      <p className="adm-muted">Every price and stock change of every listing, recorded by the database itself, so no screen or app can skip it. Newest first.</p>
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', marginTop: 'var(--space-3)' }}>
        {['', 'price', 'stock', 'stock_qty', 'created', 'deleted'].map((k) => (
          <button key={k} type="button" className={`adm-btn adm-btn--sm${kind === k ? ' adm-btn--primary' : ''}`} onClick={() => setKind(k)}>
            {k ? KIND_LABEL[k] : 'All'}
          </button>
        ))}
      </div>
      {error && <ErrorState title="Could not load the history" error={error} onRetry={() => fetchPage()} />}
      <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
        <table className="adm-table">
          <thead><tr><th>When</th><th>Listing</th><th>Business / branch</th><th>Change</th><th>From</th><th>To</th></tr></thead>
          <tbody>
            {!loading && rows.length === 0 && <tr><td colSpan={6} className="adm-muted">No changes recorded.</td></tr>}
            {rows.map((c) => (
              <tr key={c.id}>
                <td>{formatDateTime(c.changedAt)}</td>
                <td>{c.listing}</td>
                <td>{c.business ?? '—'}<span className="adm-td-sub">{c.branch ?? ''}</span></td>
                <td>{KIND_LABEL[c.kind] ?? c.kind}</td>
                <td>{fmt(c, c.oldValue)}</td>
                <td>{fmt(c, c.newValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {loading && <LoadingBlock height={60} />}
      {next && !loading && <button type="button" className="adm-btn adm-btn--sm" style={{ marginTop: 'var(--space-3)' }} onClick={() => fetchPage(next)}>Show older</button>}
    </>
  );
}
