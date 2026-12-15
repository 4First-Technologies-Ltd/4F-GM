'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, Gift } from 'lucide-react';
import { authApi, type ReferralInfo } from '@/lib/api';
import { Button } from '@/components/motion/button/base';

/**
 * Invite friends (referrals): share your code or link. When a friend who signed up
 * with it pays for their first order, they get a free delivery; you earn one for every 10 friends who order.
 */
export default function InvitePage() {
  const [info, setInfo] = useState<ReferralInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  useEffect(() => {
    authApi
      .referral()
      .then(setInfo)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load your invite code.'));
  }, []);

  async function copy(what: 'code' | 'link') {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(what === 'code' ? info.code : info.shareUrl);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setError('Could not copy. Select the text and copy it instead.');
    }
  }

  async function share() {
    if (!info) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: '4FG Monitor', text: info.shareText, url: info.shareUrl });
        return;
      } catch {
        // Cancelled or not allowed: fall back to copying.
      }
    }
    await copy('link');
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div className="rounded-2xl border border-border bg-card p-6 md:p-8">
        <div className="mb-2 flex items-center gap-2 text-primary">
          <Gift className="h-5 w-5" aria-hidden />
          <h2 className="text-xl font-semibold text-foreground">Invite friends, earn free deliveries</h2>
        </div>
        <p className="mb-6 text-sm text-muted-foreground">
          Your friend gets a free delivery on their first order. For every 10 friends who sign up with your code and pay for their first order, you get a free delivery too.
        </p>
        {error && (
          <p className="mb-4 flex items-start gap-2 text-sm text-destructive" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" /> {error}
          </p>
        )}
        {!info && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
        {info && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-xl border-2 border-dashed border-primary bg-primary/5 px-5 py-3 font-mono text-2xl font-bold tracking-widest text-primary">
                {info.code}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => copy('code')}>
                {copied === 'code' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Copy code
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-3 py-2 text-xs">{info.shareUrl}</code>
              <Button type="button" size="sm" onClick={share}>
                {copied === 'link' ? 'Link copied' : 'Share link'}
              </Button>
            </div>
          </div>
        )}
      </div>

      {info && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Free deliveries waiting', value: info.freeDeliveryCredits },
            { label: 'Friends who joined', value: info.invited },
            { label: 'Friends who ordered', value: info.rewarded },
            ...(info.untilNextCredit ? [{ label: 'Friends to your next free delivery', value: info.untilNextCredit }] : [])
          ].map((s) => (
            <div key={s.label} className="rounded-2xl border border-border bg-card p-5">
              <p className="text-2xl font-bold text-foreground">{s.value}</p>
              <p className="text-sm text-muted-foreground">{s.label}</p>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Use a free delivery by ticking it at checkout.</p>
    </div>
  );
}
