'use client';

import { useState } from 'react';
import { CATEGORIES, CATEGORY_LABEL, setSignupAbout, type CustomerCategory } from '@/lib/customer-profile';
import { STATE_NAMES } from '@/lib/nigeria';

const field = 'w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50';

/**
 * Two optional questions on customer sign-up (data framework §4.1): what kind of customer,
 * and which state. Sent with registration (lib/customer-profile.ts signupExtras); both can be
 * changed later on the profile.
 */
export function AboutYouFields({ disabled }: { disabled?: boolean }) {
  const [category, setCategory] = useState<CustomerCategory | ''>('');
  const [state, setState] = useState('');
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label htmlFor="su-category" className="mb-2 block text-sm font-medium text-foreground">
          You are buying for <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <select
          id="su-category"
          className={field}
          value={category}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value as CustomerCategory | '';
            setCategory(v);
            setSignupAbout({ customerCategory: v });
          }}
        >
          <option value="">Choose…</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="su-state" className="mb-2 block text-sm font-medium text-foreground">
          State <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <select
          id="su-state"
          className={field}
          value={state}
          disabled={disabled}
          onChange={(e) => {
            setState(e.target.value);
            setSignupAbout({ state: e.target.value });
          }}
        >
          <option value="">Choose…</option>
          {STATE_NAMES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
