'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BankOption } from '@/lib/api';

/**
 * A bank picker you can type into: the list narrows as you type (any part of the
 * name, any case), so nobody scrolls through every bank in Nigeria.
 */
export function BankSelect({
  banks,
  value,
  onChange,
  disabled
}: {
  banks: BankOption[];
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const selected = banks.find((b) => b.code === value);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? banks.filter((b) => b.name.toLowerCase().includes(q)) : banks;
  }, [banks, query]);

  useEffect(() => setActive(0), [query, open]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  function pick(b: BankOption) {
    onChange(b.code);
    setQuery('');
    setOpen(false);
  }

  return (
    <div ref={root} className="relative">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        autoComplete="off"
        disabled={disabled}
        value={open ? query : (selected?.name ?? '')}
        placeholder={banks.length ? 'Search for your bank' : 'Loading banks…'}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, matches.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter' && open && matches[active]) {
            e.preventDefault();
            pick(matches[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      />
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-border bg-card shadow-lg"
        >
          {matches.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No bank matches “{query}”.</li>}
          {matches.map((b, i) => (
            <li
              key={b.code}
              role="option"
              aria-selected={b.code === value}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(b);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${i === active ? 'bg-muted' : ''} ${b.code === value ? 'font-medium' : ''}`}
            >
              {b.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
