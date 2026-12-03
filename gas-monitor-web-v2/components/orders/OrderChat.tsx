'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { ordersApi, riderApi, type ChatMessage, type ChatThread, type OrderTracking } from '@/lib/api';
import { Button } from '@/components/motion/button/base';

/**
 * Chat between the customer and the rider of an order (backend lib/orderChat.ts), polled
 * every 8 seconds. The rider side uses /api/rider/orders/:id/messages.
 */
export function OrderChat({ orderId, side }: { orderId: string; side: 'CUSTOMER' | 'RIDER' }) {
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(
    async (method: 'GET' | 'POST', body?: string) => {
      const api = side === 'CUSTOMER' ? ordersApi : riderApi;
      return method === 'GET' ? api.messages(orderId) : api.sendMessage(orderId, body!);
    },
    [orderId, side]
  );

  const load = useCallback(async () => {
    try {
      setThread((await call('GET')) as ChatThread);
    } catch {
      // Keep what is shown; the next poll retries.
    }
  }, [call]);

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const m = (await call('POST', text.trim())) as ChatMessage;
      setThread((t) => (t ? { ...t, messages: [...t.messages, m] } : t));
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send.');
    } finally {
      setBusy(false);
    }
  }

  if (!thread || (!thread.open && thread.messages.length === 0)) return null;
  const other = side === 'CUSTOMER' ? 'rider' : 'customer';
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h3 className="text-sm font-semibold text-foreground">Chat with the {other}</h3>
      <div className="mt-3 max-h-72 space-y-2 overflow-y-auto">
        {thread.messages.length === 0 && <p className="text-sm text-muted-foreground">No messages yet.</p>}
        {thread.messages.map((m) => {
          const mine = m.senderRole === side;
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'}`}>
                {m.body}
                <span className={`mt-0.5 block text-[10px] ${mine ? 'text-primary-foreground/70' : 'text-muted-foreground'}`}>
                  {new Date(m.createdAt).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })}
                  {mine && m.readAt ? ' · seen' : ''}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      {thread.open ? (
        <form onSubmit={send} className="mt-3 flex gap-2">
          <label htmlFor={`chat-${orderId}`} className="sr-only">
            Message
          </label>
          <input
            id={`chat-${orderId}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            placeholder="Type a message"
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"
          />
          <Button type="submit" size="sm" disabled={busy || !text.trim()}>
            Send
          </Button>
        </form>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">The chat closed when the delivery finished.</p>
      )}
      {error && (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Where the rider is during the customer's delivery, refreshed every 20 seconds. */
export function RiderTracking({ orderId }: { orderId: string }) {
  const [t, setT] = useState<OrderTracking | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      ordersApi
        .tracking(orderId)
        .then((x) => alive && setT(x))
        .catch(() => {});
    load();
    const id = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [orderId]);
  if (!t?.live) return null;
  const pos = t.position;
  const ago = pos ? Math.max(0, Math.round((Date.now() - Date.parse(pos.at)) / 60_000)) : null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <MapPin className="h-4 w-4 text-primary" aria-hidden /> Your rider is on the way
      </h3>
      <p className="mt-1 text-sm text-foreground">
        {t.rider?.name}
        {t.rider?.vehicleType ? ` · ${t.rider.vehicleType}` : ''}
      </p>
      {pos ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Last seen {ago === 0 ? 'just now' : `${ago} min ago`}
          {t.kmFromPickup != null ? ` · ${t.kmFromPickup} km from the pickup` : ''} ·{' '}
          <a className="text-primary underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${pos.lat},${pos.lng}`}>
            See on the map
          </a>
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">Waiting for the rider&apos;s location…</p>
      )}
    </section>
  );
}
