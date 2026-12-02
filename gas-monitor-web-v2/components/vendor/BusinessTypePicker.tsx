'use client';

import Link from 'next/link';
import { Check, Flame, Wrench, Package } from 'lucide-react';
import type { ComponentType } from 'react';
import type { BusinessType } from '@/lib/api';

export const BUSINESS_TYPE_OPTIONS: {
  id: BusinessType;
  label: string;
  hint: string;
  icon: ComponentType<{ className?: string }>;
}[] = [
  { id: 'GAS', label: 'Gas', hint: 'Refills, loose gas, bulk LPG', icon: Flame },
  { id: 'ACCESSORIES', label: 'Accessories', hint: 'Cylinders, regulators, hoses, burners, cookers', icon: Package },
  { id: 'SERVICES', label: 'Services', hint: 'Installation, leak checks, repairs', icon: Wrench }
];

/**
 * "What do you sell?" on vendor sign-up and the profile page. Anyone selling gas pays commission
 * on orders; a business that sells only accessories and/or services pays a subscription instead.
 */
export function BusinessTypePicker({
  value,
  onChange,
  disabled
}: {
  value: BusinessType[];
  onChange: (next: BusinessType[]) => void;
  disabled?: boolean;
}) {
  function toggle(id: BusinessType) {
    onChange(value.includes(id) ? value.filter((t) => t !== id) : [...value, id]);
  }
  return (
    <fieldset>
      <legend className="mb-2 block text-sm font-medium text-foreground">What does your business sell?</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {BUSINESS_TYPE_OPTIONS.map((o) => {
          const on = value.includes(o.id);
          const Icon = o.icon;
          return (
            <button
              key={o.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={disabled}
              onClick={() => toggle(o.id)}
              className={`relative flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60 ${
                on ? 'border-primary bg-primary/[0.06]' : 'border-border bg-card hover:bg-muted/50'
              }`}
            >
              <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${on ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                <Icon className="h-4 w-4" />
              </span>
              <span className="text-sm font-semibold text-foreground">{o.label}</span>
              <span className="text-xs leading-snug text-muted-foreground">{o.hint}</span>
              {on && <Check className="absolute right-3 top-3 h-4 w-4 text-primary" aria-hidden />}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Choose all that apply. You can change this later from your profile.</p>
    </fieldset>
  );
}

/** Shown instead of the commission box when the business does not sell gas. */
export function SubscriptionPricingNote() {
  return (
    <div className="rounded-xl border border-primary/40 bg-primary/[0.06] p-4">
      <span className="block text-sm font-medium text-foreground">Monthly subscription, no commission</span>
      <p className="mt-1 text-xs text-muted-foreground">
        Accessory and service businesses pay a flat subscription and keep the full price of everything they sell. Start
        with a free trial once your account is approved, then choose a plan from Billing. Services also carry a small fee
        on the call-out charge customers pay in the app.{' '}
        <Link href="/pricing" target="_blank" className="text-primary hover:text-primary/80">
          See plans
        </Link>
      </p>
    </div>
  );
}
