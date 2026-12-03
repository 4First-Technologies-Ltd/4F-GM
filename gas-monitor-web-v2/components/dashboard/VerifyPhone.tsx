'use client';

import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { authApi, type ApiUser } from '@/lib/api';
import { Button } from '@/components/motion/button/base';

/**
 * "Verified", or verify the phone by an SMS code (backend lib/phoneVerification.ts). Under
 * the phone field on the profile page. Uses the number as typed in the field.
 */
export function VerifyPhone({ user, phone, onVerified }: { user: ApiUser; phone: string; onVerified: () => void }) {
  const [step, setStep] = useState<'idle' | 'code'>('idle');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);

  const unchanged = phone.trim() === (user.phone ?? '').trim();
  if (user.phoneVerifiedAt && unchanged) {
    return (
      <p className="mt-1 flex items-center gap-1 text-xs font-medium text-primary">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Verified
      </p>
    );
  }
  if (!phone.trim()) return null;

  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await authApi.sendPhoneCode(phone.trim());
      setStep('code');
      setMsg({ text: `We sent a code to ${r.phone}.`, error: false });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not send the code.', error: true });
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setMsg(null);
    try {
      await authApi.verifyPhone(code);
      setStep('idle');
      setCode('');
      onVerified();
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not check the code.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 space-y-2">
      {step === 'idle' ? (
        <button type="button" disabled={busy} onClick={send} className="text-sm font-medium text-primary hover:text-primary/80">
          {busy ? 'Sending…' : 'Verify this number by SMS'}
        </button>
      ) : (
        <div className="flex gap-2">
          <label htmlFor="phone-code" className="sr-only">
            Code
          </label>
          <input
            id="phone-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="6-digit code"
            className="w-36 rounded-lg border border-border bg-background px-3 py-2 text-sm tracking-widest"
          />
          <Button type="button" size="sm" disabled={busy || code.length !== 6} onClick={verify}>
            Confirm
          </Button>
          <button type="button" disabled={busy} onClick={send} className="text-xs text-muted-foreground underline">
            New code
          </button>
        </div>
      )}
      {msg && <p className={`text-xs ${msg.error ? 'text-destructive' : 'text-muted-foreground'}`}>{msg.text}</p>}
    </div>
  );
}
