'use client';

import type { Branch } from '@/lib/api';

/**
 * Tick the branches something is offered at. For a product, each ticked branch gets its own
 * copy with its own stock and price; for a service, the visit is served by the ticked branch
 * nearest the customer. `allLabel` adds an "every branch" choice (services: the whole business).
 */
export function BranchMultiPicker({
  branches,
  value,
  onChange,
  label = 'Branches',
  hint,
  allLabel,
  disabled
}: {
  branches: Branch[];
  /** Ticked branch ids; [] with `allLabel` = every branch. */
  value: string[];
  onChange: (ids: string[]) => void;
  label?: string;
  hint?: string;
  allLabel?: string;
  disabled?: boolean;
}) {
  const everyBranch = !!allLabel && value.length === 0;
  const toggle = (id: string, on: boolean) => onChange(on ? [...value, id] : value.filter((x) => x !== id));
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-1 block text-sm font-medium text-foreground">{label}</legend>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {allLabel && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={everyBranch} onChange={(e) => onChange(e.target.checked ? [] : branches.slice(0, 1).map((b) => b.id))} />
          {allLabel}
        </label>
      )}
      {!everyBranch && (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {branches.map((b) => (
            <label key={b.id} className="flex items-center gap-2 text-sm text-foreground">
              <input type="checkbox" checked={value.includes(b.id)} onChange={(e) => toggle(b.id, e.target.checked)} />
              {b.name}
              {b.isMain ? <span className="text-xs text-muted-foreground">(main)</span> : null}
            </label>
          ))}
          {!allLabel && branches.length > 2 && (
            <button
              type="button"
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => onChange(value.length === branches.length ? [] : branches.map((b) => b.id))}
            >
              {value.length === branches.length ? 'Clear' : 'Select all'}
            </button>
          )}
        </div>
      )}
    </fieldset>
  );
}
