'use client';

import { Lock } from 'lucide-react';

/** Shown to staff who open a page their role does not include (vendor staff roles). */
export function NoAccess({ what }: { what: string }) {
  return (
    <div className="max-w-xl rounded-2xl border border-border bg-card p-6">
      <p className="flex items-center gap-2 font-semibold text-foreground">
        <Lock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        Your role does not include {what}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">Ask the business owner if you need it.</p>
    </div>
  );
}
