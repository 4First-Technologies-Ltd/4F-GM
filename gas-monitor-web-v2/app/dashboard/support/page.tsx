'use client';

import { BusinessSupport } from '@/components/support/BusinessSupport';
import { SupportGate } from '@/components/support/SupportGate';

/** The business's tickets with the 4FG team (business support inbox). */
export default function SupportPage() {
  return (
    <SupportGate>
      <BusinessSupport />
    </SupportGate>
  );
}
