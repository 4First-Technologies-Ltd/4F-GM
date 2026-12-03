/**
 * NDPA consents captured at sign-up (ported from GoBuyMe's config/policy.ts).
 *  - `confirmedAdult`: the person declared they are 18 or older. Optional on the API
 *    so older app builds can still sign up; the current apps require the tick.
 *  - `marketingOptIn`: an unticked "send me offers" box. Absent or false = no marketing.
 * Order, account and safety messages never depend on either.
 */
export interface SignupConsentInput {
  confirmedAdult?: boolean;
  marketingOptIn?: boolean;
}

export function signupConsent(input: SignupConsentInput, source: string, now = new Date()) {
  return {
    ...(input.confirmedAdult === true ? { ageConfirmedAt: now } : {}),
    marketingOptIn: input.marketingOptIn === true,
    marketingConsentAt: input.marketingOptIn === true ? now : null,
    marketingConsentSource: input.marketingOptIn === true ? source : null
  };
}

/** A change from settings: a yes records when and where, a no clears it. */
export function marketingChange(optIn: boolean, source: string, now = new Date()) {
  return { marketingOptIn: optIn, marketingConsentAt: optIn ? now : null, marketingConsentSource: optIn ? source : null };
}
