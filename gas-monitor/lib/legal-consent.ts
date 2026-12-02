import { useSyncExternalStore } from 'react';
import type { LegalDoc } from './legal';

type Slug = LegalDoc['slug'];

/**
 * What the person agreed to on this sign-up attempt. In memory only: never persisted.
 *  - terms / privacy: read to the end and accepted (required).
 *  - adult: "I am 18 or older" (required, NDPA s.31).
 *  - marketing: the unticked "send me offers and news" box (optional).
 */
type Consent = Record<Slug, boolean> & { adult: boolean; marketing: boolean; referral: string };

let accepted: Consent = { terms: false, privacy: false, adult: false, marketing: false, referral: '' };
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function update(next: Partial<Consent>) {
  accepted = { ...accepted, ...next };
  listeners.forEach((l) => l());
}

export function setLegalAccepted(slug: Slug, value: boolean) {
  update({ [slug]: value } as Partial<Consent>);
}

export const setAdultConfirmed = (value: boolean) => update({ adult: value });
export const setMarketingOptIn = (value: boolean) => update({ marketing: value });
/** A friend's referral code typed at sign-up (optional). */
export const setReferralCode = (value: string) => update({ referral: value });

/** The age and marketing answers (and a referral code), sent with registration and social sign-up. */
export function consentChoices(): { confirmedAdult: boolean; marketingOptIn: boolean; referralCode?: string } {
  const code = accepted.referral.trim();
  return { confirmedAdult: accepted.adult, marketingOptIn: accepted.marketing, ...(code ? { referralCode: code } : {}) };
}

export function useLegalConsent() {
  const state = useSyncExternalStore(subscribe, () => accepted, () => accepted);
  return { ...state, all: state.terms && state.privacy && state.adult };
}
