'use client';

import { useState } from 'react';
import Link from 'next/link';
import { helpApi } from '@/lib/api';

export function ArticleFeedback({ slug }: { slug: string }) {
  const [state, setState] = useState<'ask' | 'yes' | 'no'>('ask');
  async function vote(helpful: boolean) {
    setState(helpful ? 'yes' : 'no');
    try {
      await helpApi.feedback(slug, helpful);
    } catch {
      /* A lost vote is not worth an error message. */
    }
  }
  return (
    <div className="mt-10 rounded-2xl border border-border/70 bg-card/50 p-5">
      {state === 'ask' && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium">Did this answer your question?</span>
          <button type="button" onClick={() => vote(true)} className="rounded-full border border-border/70 px-4 py-1.5 text-sm hover:border-primary/60">Yes</button>
          <button type="button" onClick={() => vote(false)} className="rounded-full border border-border/70 px-4 py-1.5 text-sm hover:border-primary/60">No</button>
        </div>
      )}
      {state === 'yes' && <p className="text-sm">Thanks, glad it helped.</p>}
      {state === 'no' && (
        <p className="text-sm">
          Sorry about that. Try <Link href="/help" className="font-medium text-primary underline">asking the help assistant</Link> or{' '}
          <Link href="/contact" className="font-medium text-primary underline">contact support</Link> and a person will help.
        </p>
      )}
    </div>
  );
}
