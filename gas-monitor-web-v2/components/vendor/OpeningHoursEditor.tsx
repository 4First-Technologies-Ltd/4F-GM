'use client';

import type { DayKey, OpeningHours } from '@/lib/api';

/** Mon first, as people read a week. Keys match the backend (lib/openingHours.ts). */
export const WEEK: { key: DayKey; label: string }[] = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' }
];

/** A sensible starting week: 8am–6pm Monday to Saturday, closed Sunday. */
export function defaultHours(): OpeningHours {
  const h: OpeningHours = {};
  for (const { key } of WEEK) h[key] = key === 'sun' ? null : { open: '08:00', close: '18:00' };
  return h;
}

/**
 * Opening hours for a branch. `null` means "no hours set": the branch takes
 * orders at any time. Customers cannot order outside these hours (checked on the
 * server, in Lagos time); times past midnight are allowed (e.g. 6pm–2am).
 */
export function OpeningHoursEditor({
  value,
  onChange,
  disabled
}: {
  value: OpeningHours | null;
  onChange: (v: OpeningHours | null) => void;
  disabled?: boolean;
}) {
  const on = value !== null;
  const set = (key: DayKey, day: OpeningHours[DayKey]) => onChange({ ...(value ?? {}), [key]: day });

  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <legend className="text-sm font-medium text-foreground">Opening hours</legend>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked ? defaultHours() : null)} />
        Only take orders during set hours
      </label>
      {!on && <p className="text-xs text-muted-foreground">Customers can order from this branch at any time.</p>}
      {on && (
        <div className="space-y-2">
          {WEEK.map(({ key, label }) => {
            const day = value?.[key];
            const open = day !== null;
            const hours = day ?? { open: '08:00', close: '18:00' };
            return (
              <div key={key} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-24 font-medium text-foreground">{label}</span>
                <select
                  aria-label={`${label} open or closed`}
                  value={open ? 'open' : 'closed'}
                  onChange={(e) => set(key, e.target.value === 'open' ? { open: '08:00', close: '18:00' } : null)}
                  className="rounded-lg border border-border bg-background px-2 py-1.5"
                >
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                </select>
                {open && (
                  <>
                    <input
                      type="time"
                      aria-label={`${label} opens`}
                      value={hours.open}
                      onChange={(e) => set(key, { ...hours, open: e.target.value })}
                      className="rounded-lg border border-border bg-background px-2 py-1.5"
                    />
                    <span className="text-muted-foreground">to</span>
                    <input
                      type="time"
                      aria-label={`${label} closes`}
                      value={hours.close}
                      onChange={(e) => set(key, { ...hours, close: e.target.value })}
                      className="rounded-lg border border-border bg-background px-2 py-1.5"
                    />
                  </>
                )}
              </div>
            );
          })}
          <p className="text-xs text-muted-foreground">Times are Lagos time. A closing time earlier than the opening time runs past midnight.</p>
        </div>
      )}
    </fieldset>
  );
}
