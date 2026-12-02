'use client';

import { useSyncExternalStore } from 'react';
import { getConsentState, subscribeConsentChoices } from './consent-choices';

/** The sign-up consent choices, re-rendering when they change. */
export function useConsentChoices() {
  return useSyncExternalStore(subscribeConsentChoices, getConsentState, getConsentState);
}
