/**
 * The age declaration (required, NDPA s.31) and the unticked marketing box shown
 * under the Terms rows at sign-up. Mirrors the app's `lib/legal-consent.ts`.
 * In memory only: asked again on each sign-up attempt.
 *
 * No React import here: `lib/api.ts` reads `consentChoices()` and server pages import
 * `lib/api.ts`. The hook lives in `lib/use-consent-choices.ts`.
 */
let state = { adult: false, marketing: false, referral: '' };
const listeners = new Set<() => void>();

function set(next: Partial<typeof state>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export const setAdultConfirmed = (v: boolean) => set({ adult: v });
export const setMarketingOptIn = (v: boolean) => set({ marketing: v });
/** A friend's referral code at sign-up (optional; prefilled from ?ref=). */
export const setReferralCode = (v: string) => set({ referral: v });

/** Sent with registration and with Google/Apple sign-up. */
export function consentChoices(): { confirmedAdult: boolean; marketingOptIn: boolean; referralCode?: string } {
  const code = state.referral.trim();
  return { confirmedAdult: state.adult, marketingOptIn: state.marketing, ...(code ? { referralCode: code } : {}) };
}

export function subscribeConsentChoices(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export const getConsentState = () => state;
