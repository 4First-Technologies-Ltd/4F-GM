'use client';

import { SWAP_TERMS } from '@/lib/swap';

/**
 * The confirmation a customer gives before paying for a cylinder swap. With no deposit, the empty
 * cylinder handed to the rider is the supplier's only protection (backend lib/swap.ts), so the
 * terms are shown plainly and the order cannot be placed until they are accepted.
 */
export function SwapTerms({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 p-3 text-sm">
      <input type="checkbox" className="mt-1 h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block font-medium">Cylinder swap</span>
        <span className="text-xs text-muted-foreground">{SWAP_TERMS}</span>
      </span>
    </label>
  );
}
