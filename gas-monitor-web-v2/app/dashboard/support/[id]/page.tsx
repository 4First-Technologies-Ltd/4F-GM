'use client';

import { useParams } from 'next/navigation';
import { SupportThreadView } from '@/components/support/SupportThreadView';
import { SupportGate } from '@/components/support/SupportGate';

/** One conversation with 4FG support. */
export default function SupportTicketPage() {
  const { id } = useParams<{ id: string }>();
  return <SupportGate>{id ? <SupportThreadView id={id} /> : null}</SupportGate>;
}
