'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { supportApi, type SupportThread } from '@/lib/api';
import { Button } from '@/components/motion/button/base';
import { SUPPORT_CATEGORY_LABEL, SUPPORT_STATUS } from './BusinessSupport';

/** One conversation with 4FG support: the messages, oldest first, and a reply box. */
export function SupportThreadView({ id }: { id: string }) {
  const [ticket, setTicket] = useState<SupportThread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      setTicket(await supportApi.get(id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load this ticket.');
    }
  }, [id]);

  useEffect(() => {
    void load();
    // Replies from 4FG show up without a reload while the page is open.
    const t = window.setInterval(() => document.visibilityState === 'visible' && load(), 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!reply.trim()) return;
    setSending(true);
    setError(null);
    try {
      setTicket(await supportApi.reply(id, reply.trim()));
      setReply('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your reply.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <Link href="/dashboard/support" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
        <ArrowLeft className="h-4 w-4" /> All tickets
      </Link>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>{error}</div>
        </div>
      )}
      {!ticket && !error && <p className="text-sm text-muted-foreground">Loading…</p>}

      {ticket && (
        <>
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="text-2xl font-bold text-foreground">
                <span className="text-muted-foreground">#{ticket.number}</span> {ticket.subject}
              </h2>
              <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${SUPPORT_STATUS[ticket.status].className}`}>
                {SUPPORT_STATUS[ticket.status].text}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {SUPPORT_CATEGORY_LABEL[ticket.category]} · opened by {ticket.requesterName}
              {ticket.openedByRole ? ` (${ticket.openedByRole})` : ''} on {new Date(ticket.createdAt).toLocaleDateString()}
            </p>
          </div>

          <ol className="space-y-3">
            {ticket.messages.map((m) => (
              <li
                key={m.id}
                className={`rounded-2xl border p-4 ${m.fromBusiness ? 'ml-8 border-primary/20 bg-primary/5' : 'mr-8 border-border bg-card'}`}
              >
                <p className="text-xs font-medium text-muted-foreground">
                  {m.fromBusiness || m.authorName === '4FG support' ? m.authorName : `${m.authorName} · 4FG support`} ·{' '}
                  {new Date(m.createdAt).toLocaleString()}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">{m.body}</p>
              </li>
            ))}
          </ol>

          {ticket.status === 'CLOSED' ? (
            <p className="text-sm text-muted-foreground">
              This ticket is closed. <Link href="/dashboard/support" className="font-medium text-primary hover:underline">Open a new one</Link> if
              you still need help.
            </p>
          ) : (
            <form onSubmit={send} className="space-y-2">
              <label htmlFor="sup-reply" className="block text-sm font-medium text-foreground">
                {ticket.status === 'RESOLVED' ? 'Not sorted? Reply to reopen it' : 'Reply'}
              </label>
              <textarea
                id="sup-reply"
                rows={4}
                maxLength={4000}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
              />
              <Button type="submit" disabled={sending || !reply.trim()}>
                {sending ? 'Sending…' : 'Send reply'}
              </Button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
