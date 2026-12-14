'use client';

import { FormEvent, useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Check, PhoneCall } from 'lucide-react';
import { safetyApi, type SafetyCategory, type SafetyReport, type SafetySeverity, type SafetyStatus } from '@/lib/api';
import { Button } from '@/components/motion/button/base';
import { STATE_NAMES } from '@/lib/nigeria';

/**
 * Report a safety concern (data framework §16): any signed-in account. 4FG checks every
 * report; a report is never treated as a confirmed incident until someone has inspected it.
 */
const CATEGORY: Record<SafetyCategory, string> = {
  LEAK_SUSPECTED: 'I smell gas / suspect a leak',
  FIRE: 'Fire',
  EXPLOSION: 'Explosion',
  CYLINDER_DAMAGE: 'Damaged cylinder',
  REGULATOR_FAULT: 'Regulator problem',
  HOSE_FAULT: 'Hose or pipe problem',
  APPLIANCE_FAULT: 'Cooker or appliance problem',
  INJURY: 'Someone was hurt',
  NEAR_MISS: 'A near miss',
  OTHER: 'Something else'
};
const SEVERITY: Record<SafetySeverity, string> = {
  LOW: 'Low: no danger now',
  MEDIUM: 'Medium: needs looking at soon',
  HIGH: 'High: could be dangerous',
  CRITICAL: 'Critical: danger right now'
};
const STATUS: Record<SafetyStatus, string> = {
  REPORTED: 'Received',
  UNDER_INVESTIGATION: 'Being looked into',
  INSPECTED: 'Inspected',
  CONFIRMED: 'Confirmed',
  UNCONFIRMED: 'Checked: not confirmed',
  RESOLVED: 'Resolved'
};
const field = 'w-full px-3 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50';
const label = 'mb-1.5 block text-sm font-medium text-foreground';

export default function SafetyPage() {
  const [mine, setMine] = useState<SafetyReport[] | null>(null);
  const [category, setCategory] = useState<SafetyCategory>('LEAK_SUSPECTED');
  const [severity, setSeverity] = useState<SafetySeverity>('MEDIUM');
  const [description, setDescription] = useState('');
  const [equipment, setEquipment] = useState('');
  const [location, setLocation] = useState('');
  const [state, setState] = useState('');
  const [city, setCity] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);

  useEffect(() => {
    safetyApi.mine().then(setMine).catch(() => setMine([]));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (description.trim().length < 10) return setError('Tell us what happened in a sentence or two.');
    setBusy(true);
    setError(null);
    try {
      const r = await safetyApi.report({
        category, severity, description: description.trim(),
        ...(equipment.trim() ? { equipment: equipment.trim() } : {}),
        ...(location.trim() ? { location: location.trim() } : {}),
        ...(state ? { state } : {}),
        ...(city.trim() ? { city: city.trim() } : {})
      });
      setSent(r.number);
      setMine((m) => [r, ...(m ?? [])]);
      setDescription('');
      setEquipment('');
      setLocation('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your report.');
    } finally {
      setBusy(false);
    }
  }

  const urgent = category === 'LEAK_SUSPECTED' || category === 'FIRE' || category === 'EXPLOSION' || severity === 'CRITICAL';

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="mb-1 text-2xl font-bold text-foreground">Report a safety concern</h2>
        <p className="text-sm text-muted-foreground">
          Tell us about a gas leak, damaged cylinder, faulty regulator or anything unsafe. 4FG checks every report and follows up with you.
        </p>
      </div>

      {urgent && (
        <div className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive" role="alert">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <div className="space-y-1">
            <p className="font-semibold">If gas is leaking or there is a fire now:</p>
            <p>Turn off the cylinder valve if it is safe to. Do not switch lights or appliances on or off, or light anything. Open doors and windows, get everyone out, and call the fire service.</p>
            <p className="flex items-center gap-1 font-semibold">
              <PhoneCall className="h-4 w-4" /> Emergency: 112
            </p>
          </div>
        </div>
      )}

      <form onSubmit={submit} noValidate className="space-y-4 rounded-2xl border border-border bg-card p-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="sf-cat" className={label}>What happened</label>
            <select id="sf-cat" className={field} value={category} onChange={(e) => setCategory(e.target.value as SafetyCategory)}>
              {(Object.keys(CATEGORY) as SafetyCategory[]).map((c) => (
                <option key={c} value={c}>{CATEGORY[c]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="sf-sev" className={label}>How serious</label>
            <select id="sf-sev" className={field} value={severity} onChange={(e) => setSeverity(e.target.value as SafetySeverity)}>
              {(Object.keys(SEVERITY) as SafetySeverity[]).map((s) => (
                <option key={s} value={s}>{SEVERITY[s]}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="sf-desc" className={label}>Describe it</label>
          <textarea id="sf-desc" rows={4} maxLength={2000} className={field} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What you noticed, when, and what you have done so far" />
        </div>
        <div>
          <label htmlFor="sf-eq" className={label}>Equipment involved <span className="font-normal text-muted-foreground">(optional)</span></label>
          <input id="sf-eq" className={field} maxLength={200} value={equipment} onChange={(e) => setEquipment(e.target.value)} placeholder="e.g. 12.5 kg cylinder, regulator, 2-burner cooker" />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <label htmlFor="sf-loc" className={label}>Where <span className="font-normal text-muted-foreground">(optional)</span></label>
            <input id="sf-loc" className={field} maxLength={300} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Address or landmark" />
          </div>
          <div>
            <label htmlFor="sf-state" className={label}>State</label>
            <select id="sf-state" className={field} value={state} onChange={(e) => setState(e.target.value)}>
              <option value="">Choose…</option>
              {STATE_NAMES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="sf-city" className={label}>City or town</label>
            <input id="sf-city" className={field} maxLength={60} value={city} onChange={(e) => setCity(e.target.value)} />
          </div>
        </div>
        {error && (
          <p className="flex items-start gap-2 text-sm text-destructive" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4" /> {error}
          </p>
        )}
        {sent != null && (
          <p className="flex items-start gap-2 text-sm text-primary" role="status">
            <Check className="mt-0.5 h-4 w-4" /> Report #{sent} sent. 4FG will look into it and contact you.
          </p>
        )}
        <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send report'}</Button>
      </form>

      <section className="space-y-3">
        <h3 className="text-lg font-semibold text-foreground">Your reports</h3>
        {mine === null && <p className="text-sm text-muted-foreground">Loading…</p>}
        {mine?.length === 0 && <p className="text-sm text-muted-foreground">You have not reported anything.</p>}
        {mine?.map((r) => (
          <div key={r.id} className="rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-foreground">#{r.number} · {CATEGORY[r.category]}</p>
              <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">{STATUS[r.status]}</span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{r.description}</p>
            {r.correctiveAction && <p className="mt-2 text-sm text-foreground"><span className="font-medium">What was done:</span> {r.correctiveAction}</p>}
            <p className="mt-1 text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleString()}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
