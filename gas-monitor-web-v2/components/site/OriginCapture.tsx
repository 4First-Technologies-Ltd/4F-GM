'use client';

import { useEffect } from 'react';
import { captureOrigin } from '@/lib/customer-profile';

/** Remembers where this visit came from (utm_source / utm_campaign), sent once with sign-up. */
export function OriginCapture() {
  useEffect(() => captureOrigin(window.location.search), []);
  return null;
}
