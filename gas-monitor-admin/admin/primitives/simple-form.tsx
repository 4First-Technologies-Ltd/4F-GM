'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { getJson } from '@/admin/data/source';

/**
 * Small building blocks for the data-framework register pages (safety, cylinders, monitor
 * records): a loader hook, labelled fields and a tone badge. Plain admin styles.
 */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = useCallback(() => {
    if (!path) return;
    setError(null);
    getJson<T>(path)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, [path]);
  useEffect(() => load(), [load]);
  return { data, error, load, setData };
}

export function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`adm-badge adm-badge--${tone}`}>{children}</span>;
}

export function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <label className="adm-field" style={{ display: 'block', marginBottom: 'var(--space-3)' }}>
      <span className="adm-field-label">{label}</span>
      {children}
      {help && <span className="adm-field-help">{help}</span>}
    </label>
  );
}

export function TextField({ label, value, onChange, help, type = 'text', placeholder }: { label: string; value: string; onChange: (v: string) => void; help?: string; type?: string; placeholder?: string }) {
  return (
    <Field label={label} help={help}>
      <input className="adm-input" type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function TextArea({ label, value, onChange, help, rows = 3 }: { label: string; value: string; onChange: (v: string) => void; help?: string; rows?: number }) {
  return (
    <Field label={label} help={help}>
      <textarea className="adm-input" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function SelectField<T extends string>({ label, value, onChange, options, help, empty }: { label: string; value: T | ''; onChange: (v: T | '') => void; options: readonly T[] | T[]; help?: string; empty?: string }) {
  return (
    <Field label={label} help={help}>
      <select className="adm-input" value={value} onChange={(e) => onChange(e.target.value as T | '')}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** "" → null, else trimmed text. */
export const orNull = (v: string) => (v.trim() ? v.trim() : null);
/** "" → null, else a number (NaN stays NaN for the server to refuse). */
export const numOrNull = (v: string) => (v.trim() ? Number(v) : null);

/** Downloads a CSV from an admin endpoint with the session (adminFetch), named as the server says. */
export async function downloadCsv(path: string, fallbackName: string) {
  const { adminFetch } = await import('@/lib/api');
  const res = await adminFetch(path);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Export failed');
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
