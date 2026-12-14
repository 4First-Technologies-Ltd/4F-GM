'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AlertCircle, LifeBuoy, MessageSquare } from 'lucide-react';
import { supportApi, vendorApi, type SupportCategory, type SupportStatus, type SupportTicket, type VendorOrder } from '@/lib/api';
import { Button } from '@/components/motion/button/base';
import { Input } from '@/components/motion/input';
import { useVendorAccess } from '@/lib/vendor-access';
import { orderRef } from '@/lib/rider';
import { orderLabel } from '@/lib/order-label';

/**
 * The business's conversations with the 4FG team (business support inbox). The owner and
 * staff with "Contact 4FG support" open tickets here and follow the replies; 4FG answers
 * from the admin Support inbox and the reply arrives here, in the bell and by email.
 */

export const SUPPORT_CATEGORY_LABEL: Record<SupportCategory, string> = {
  ORDER: 'An order',
  PAYMENT: 'Payments and payouts',
  DELIVERY: 'Delivery and riders',
  ACCOUNT: 'My account or team',
  VENDOR: 'Listings and my business',
  ACCESSORY: 'Accessories and equipment',
  SERVICE: 'Service visits',
  SAFETY: 'A safety concern',
  DEVICE: 'A 4FG Monitor',
  MEASUREMENT: 'Gas quantity or readings',
  OTHER: 'Something else'
};

/** Statuses as the business sees them: who is waiting on whom. */
export const SUPPORT_STATUS: Record<SupportStatus, { text: string; className: string }> = {
  OPEN: { text: 'Waiting for 4FG', className: 'bg-amber-100/50 text-amber-700' },
  PENDING: { text: '4FG replied', className: 'bg-blue-100/50 text-blue-700' },
  RESOLVED: { text: 'Resolved', className: 'bg-green-100/50 text-green-700' },
  CLOSED: { text: 'Closed', className: 'bg-muted text-muted-foreground' }
};

export function BusinessSupport() {
  const router = useRouter();
  const { can } = useVendorAccess();
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [filter, setFilter] = useState<'open' | 'closed' | undefined>('open');
  const [error, setError] = useState<string | null>(null);

  const [composing, setComposing] = useState(false);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<SupportCategory>('OTHER');
  const [message, setMessage] = useState('');
  const [orderId, setOrderId] = useState('');
  const [orders, setOrders] = useState<VendorOrder[]>([]);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTickets(await supportApi.list(filter));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your tickets.');
      setTickets((t) => t ?? []);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  // Naming an order is optional, and only offered to people who can see orders.
  const canSeeOrders = can('orders.view');
  useEffect(() => {
    if (composing && canSeeOrders && orders.length === 0) {
      vendorApi
        .getOrders()
        .then((o) => setOrders(o.slice(0, 30)))
        .catch(() => setOrders([]));
    }
  }, [composing, canSeeOrders, orders.length]);

  async function send(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (subject.trim().length < 4) return setFormError('Give it a short subject.');
    if (message.trim().length < 10) return setFormError('Tell us a little more (at least 10 characters).');
    setSending(true);
    try {
      const t = await supportApi.open({ subject: subject.trim(), category, message: message.trim(), ...(orderId ? { orderId } : {}) });
      router.push(`/dashboard/support/${t.id}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not send it. Please try again.');
      setSending(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="mb-1 flex items-center gap-2 text-2xl font-bold text-foreground">
            <LifeBuoy className="h-6 w-6 text-primary" aria-hidden="true" />
            4FG support
          </h2>
          <p className="text-sm text-muted-foreground">
            Ask the 4FG Monitor team about orders, payouts, deliveries or your account. Everyone on your team who handles support
            sees these conversations.
          </p>
        </div>
        {!composing && <Button onClick={() => setComposing(true)}>New ticket</Button>}
      </div>

      {composing && (
        <form onSubmit={send} noValidate className="space-y-4 rounded-2xl border border-border bg-card p-6">
          <h3 className="text-lg font-semibold text-foreground">What do you need help with?</h3>
          <div className="space-y-1">
            <label htmlFor="sup-category" className="block text-sm font-medium text-foreground">
              Topic
            </label>
            <select
              id="sup-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as SupportCategory)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
            >
              {(Object.keys(SUPPORT_CATEGORY_LABEL) as SupportCategory[]).map((c) => (
                <option key={c} value={c}>
                  {SUPPORT_CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Subject"
            id="sup-subject"
            type="text"
            value={subject}
            onChange={setSubject}
            error={false}
            placeholder="e.g. Last week's payout has not arrived"
            classNames={{ root: 'w-full' }}
          />
          {canSeeOrders && orders.length > 0 && (
            <div className="space-y-1">
              <label htmlFor="sup-order" className="block text-sm font-medium text-foreground">
                Is it about an order? <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <select
                id="sup-order"
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
              >
                <option value="">No particular order</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {orderRef(o)} · {orderLabel(o)} · {new Date(o.createdAt).toLocaleDateString()}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="sup-message" className="block text-sm font-medium text-foreground">
              Message
            </label>
            <textarea
              id="sup-message"
              rows={6}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={4000}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
              placeholder="What happened, and what would you like us to do?"
            />
          </div>
          {formError && (
            <p className="flex items-center gap-1.5 text-sm text-destructive" role="alert">
              <AlertCircle className="h-4 w-4" /> {formError}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={sending}>
              {sending ? 'Sending…' : 'Send to 4FG'}
            </Button>
            <Button type="button" variant="ghost" disabled={sending} onClick={() => setComposing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      <div className="flex gap-2" role="tablist" aria-label="Filter tickets">
        {(
          [
            ['open', 'Open'],
            ['closed', 'Resolved'],
            [undefined, 'All']
          ] as const
        ).map(([value, label]) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={filter === value}
            onClick={() => setFilter(value)}
            className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              filter === value ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-muted text-muted-foreground hover:bg-muted/80'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>{error}</div>
        </div>
      )}
      {tickets === null && <p className="text-sm text-muted-foreground">Loading…</p>}
      {tickets?.length === 0 && !error && (
        <p className="text-sm text-muted-foreground">{filter === 'open' ? 'No open tickets.' : 'No tickets here yet.'}</p>
      )}

      <ul className="space-y-3">
        {tickets?.map((t) => (
          <li key={t.id}>
            <Link href={`/dashboard/support/${t.id}`} className="block rounded-2xl border border-border bg-card p-4 transition-colors hover:bg-muted/40">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-medium text-foreground">
                  <span className="text-muted-foreground">#{t.number}</span> {t.subject}
                </p>
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${SUPPORT_STATUS[t.status].className}`}>{SUPPORT_STATUS[t.status].text}</span>
              </div>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                {SUPPORT_CATEGORY_LABEL[t.category]} · opened by {t.requesterName}
                {t.openedByRole ? ` (${t.openedByRole})` : ''} · last update {new Date(t.lastMessageAt).toLocaleString()}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
