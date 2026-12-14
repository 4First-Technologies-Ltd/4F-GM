'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, AlertTriangle } from 'lucide-react';
import { Modal } from '@/components/motion/modal';
import { Button } from '@/components/motion/button/base';

/**
 * A confirmation for something that is hard to undo (closing a branch, deleting an
 * account). It spells out what will happen, shows anything that stops it right now,
 * and only enables the button once the person has typed the confirmation word and
 * ticked that they understand. `extra` (a password field, say) is shown last and
 * told whether the rest is ready.
 */
export function DangerConfirm({
  open,
  onClose,
  title,
  intro,
  loading = false,
  blocker,
  happens,
  stays,
  confirmWord,
  acknowledge,
  confirmLabel,
  busy = false,
  error,
  onConfirm,
  extra,
  extraReady = true
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  intro?: ReactNode;
  /** The impact is still being read from the server. */
  loading?: boolean;
  /** Why it cannot be done right now; the button stays off. */
  blocker?: ReactNode | null;
  /** What will happen, one item per line. */
  happens: ReactNode[];
  /** What is kept, or how to undo it. */
  stays?: ReactNode[];
  /** Typed back to confirm (case ignored). */
  confirmWord: string;
  acknowledge: string;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onConfirm?: () => void;
  extra?: (ready: boolean) => ReactNode;
  extraReady?: boolean;
}) {
  const [typed, setTyped] = useState('');
  const [ack, setAck] = useState(false);
  useEffect(() => {
    if (open) {
      setTyped('');
      setAck(false);
    }
  }, [open]);

  const matches = typed.trim().toLowerCase() === confirmWord.trim().toLowerCase();
  const ready = !loading && !blocker && matches && ack;
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal open={open} onClose={close} labelledBy="danger-confirm-title" className="max-w-lg max-h-[90vh] overflow-y-auto">
      <div className="space-y-4">
        <div className="flex items-start gap-3 pr-6">
          <span className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 id="danger-confirm-title" className="text-lg font-semibold text-foreground">
              {title}
            </h2>
            {intro && <div className="mt-1 text-sm text-muted-foreground">{intro}</div>}
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-muted-foreground">Checking what this affects…</p>
        ) : (
          <>
            {blocker && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-100/50 p-3 text-sm text-amber-800" role="alert">
                <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <div>
                  <p className="font-medium">You can&rsquo;t do this yet</p>
                  <div>{blocker}</div>
                </div>
              </div>
            )}
            <div>
              <p className="mb-1.5 text-sm font-semibold text-foreground">What happens</p>
              <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
                {happens.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
            {!!stays?.length && (
              <div>
                <p className="mb-1.5 text-sm font-semibold text-foreground">What stays</p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {stays.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {!loading && !blocker && (
          <div className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
            <label className="block text-sm text-foreground" htmlFor="danger-confirm-word">
              Type <span className="font-mono font-semibold">{confirmWord}</span> to confirm
            </label>
            <input
              id="danger-confirm-word"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-destructive/40"
            />
            <label className="flex items-start gap-2 text-sm text-foreground">
              <input type="checkbox" className="mt-1" checked={ack} disabled={busy} onChange={(e) => setAck(e.target.checked)} />
              <span>{acknowledge}</span>
            </label>
            {extra?.(ready)}
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 text-sm text-destructive" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <div>{error}</div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={close}>
            {blocker ? 'Close' : 'Keep it'}
          </Button>
          {onConfirm && !blocker && (
            <button
              type="button"
              disabled={!ready || !extraReady || busy}
              onClick={onConfirm}
              className="rounded-full bg-destructive px-4 py-2 text-sm font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? 'Working…' : confirmLabel}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
