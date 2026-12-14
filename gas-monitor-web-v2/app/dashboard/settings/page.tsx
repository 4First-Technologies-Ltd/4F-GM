'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { authApi, type DeletionCheck, type ReauthProof, type UpdateProfilePayload } from '@/lib/api';
import { DangerConfirm } from '@/components/common/DangerConfirm';
import { needsProviderConfirm, ProviderConfirm } from '@/components/auth/ProviderConfirm';
import { Button } from '@/components/motion/button/base';
import { Input } from '@/components/motion/input';
import { AlertCircle, Check } from 'lucide-react';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Plain-language list of what deleting this account removes, from GET /api/auth/me/deletion-check. */
function deletionEffects(c: DeletionCheck): string[] {
  const out = [
    'You are signed out everywhere and can never sign in to this account again.',
    'Your name, email, phone, profile picture, saved addresses, saved items and alerts are removed.',
    'Any free deliveries and your invite code are lost.'
  ];
  if (c.business) {
    const b = c.business;
    out.push(
      `${b.name} leaves 4FG: ${plural(b.listings, 'product')}${b.services ? ` and ${plural(b.services, 'service')}` : ''} stop showing and ${plural(b.branches, 'open branch')} ${b.branches === 1 ? 'is' : 'are'} closed.`,
      'Business documents, bank details, logo and product photos are deleted, and any subscription ends.'
    );
    if (b.staff > 0) out.push(`${plural(b.staff, 'staff member')} ${b.staff === 1 ? 'loses' : 'lose'} access to the business straight away.`);
  }
  if (c.rider) out.push('Your rider profile closes: you stop receiving delivery jobs and your bank details are deleted.');
  if (c.company) {
    out.push(
      `${c.company.name} closes${c.company.riders ? `: its ${plural(c.company.riders, 'rider')} ${c.company.riders === 1 ? 'leaves' : 'leave'} the fleet, and any approved through the company go back to waiting for approval` : ''}.`
    );
  }
  if (c.staffPlaces > 0) out.push(`You leave the ${c.staffPlaces === 1 ? 'business team' : `${c.staffPlaces} business teams`} you work for.`);
  return out;
}

type PrefKey = 'pushEnabled' | 'emailNotifEnabled' | 'smsAlertsEnabled';

const TOGGLES: { key: PrefKey; title: string; description: string }[] = [
  { key: 'pushEnabled', title: 'Push notifications', description: 'Order updates and refill reminders on your device.' },
  { key: 'emailNotifEnabled', title: 'Email notifications', description: 'Refill reminders and order updates by email.' },
  { key: 'smsAlertsEnabled', title: 'SMS alerts', description: 'Text message alerts for critical gas level changes.' }
];

function Switch({
  checked,
  disabled,
  label,
  onChange
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-60 ${
        checked ? 'bg-primary' : 'bg-muted-foreground/30'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

/** NDPA: marketing consent, usage analytics, and a copy of the account's data. */
function PrivacySection({
  user,
  saving,
  save
}: {
  user: { marketingOptIn?: boolean; analyticsOptIn?: boolean };
  saving: boolean;
  save: (patch: UpdateProfilePayload) => void;
}) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  async function download() {
    setExporting(true);
    setExportError(null);
    try {
      const blob = await authApi.exportMyData();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `4fg-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Could not download your data.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="rounded-2xl bg-card border border-border p-6 md:p-8">
      <h2 className="text-xl font-semibold text-foreground mb-2">Privacy and your data</h2>
      <p className="text-sm text-muted-foreground mb-6">
        How we use your data is set out in the <Link href="/privacy" className="text-primary underline underline-offset-2">Privacy Policy</Link>.
      </p>
      <div className="divide-y divide-border -my-4">
        <div className="py-4 flex items-center justify-between gap-4">
          <div>
            <p className="font-medium text-foreground">Offers and gas-saving tips</p>
            <p className="text-sm text-muted-foreground">Occasional emails from 4FG. Order, account and safety messages come either way.</p>
          </div>
          <Switch label="Offers and gas-saving tips" checked={!!user.marketingOptIn} disabled={saving} onChange={(next) => save({ marketingOptIn: next })} />
        </div>
        <div className="py-4 flex items-center justify-between gap-4">
          <div>
            <p className="font-medium text-foreground">Help improve the app</p>
            <p className="text-sm text-muted-foreground">Records which app screens are opened, never what you type.</p>
          </div>
          <Switch label="Help improve the app" checked={user.analyticsOptIn !== false} disabled={saving} onChange={(next) => save({ analyticsOptIn: next })} />
        </div>
        <div className="py-4">
          <p className="font-medium text-foreground">Download my data</p>
          <p className="text-sm text-muted-foreground mb-3">
            A copy of everything 4FG holds about you, as a file. Passwords and codes are never included, and bank account numbers are shortened.
          </p>
          <Button type="button" variant="outline" size="sm" disabled={exporting} onClick={download}>
            {exporting ? 'Preparing…' : 'Download my data'}
          </Button>
          {exportError && <p className="mt-2 text-sm text-destructive" role="alert">{exportError}</p>}
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const [deleting, setDeleting] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteCheck, setDeleteCheck] = useState<DeletionCheck | null>(null);
  const { user, logout, updateProfile } = useAuth();
  const router = useRouter();

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  // `user` is the source of truth: the controls read straight from it, so a failed
  // save leaves them showing the last value the server accepted.
  async function save(patch: UpdateProfilePayload) {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      await updateProfile(patch);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your preferences.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut() {
    await logout();
    router.push('/');
  }

  // Deleting starts by reading what it would remove (and anything stopping it) from the server.
  function openDelete() {
    setDeleting(true);
    setDeleteCheck(null);
    setDeletePassword('');
    setDeleteError(null);
    authApi
      .deletionCheck()
      .then(setDeleteCheck)
      .catch((err) => setDeleteError(err instanceof Error ? err.message : 'Could not check your account. Try again.'));
  }

  function closeDelete() {
    setDeleting(false);
    setDeletePassword('');
    setDeleteError(null);
  }

  /** A password, or for Google/Apple-only accounts a fresh sign-in with that provider. */
  async function deleteWith(proof: ReauthProof) {
    setDeleteError(null);
    setDeleteBusy(true);
    try {
      await authApi.deleteAccount(proof);
      // The server already ended every session; this clears the in-memory user.
      await logout();
      router.push('/');
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete your account.');
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <div className="rounded-2xl bg-card border border-border p-6 md:p-8">
        <h2 className="text-xl font-semibold text-foreground mb-2">Notifications</h2>
        <p className="text-sm text-muted-foreground mb-6">Synced to your account across web and mobile.</p>

        <div className="divide-y divide-border -my-4">
          {TOGGLES.map((t) => (
            <div key={t.key} className="py-4 flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-foreground">{t.title}</p>
                <p className="text-sm text-muted-foreground">{t.description}</p>
              </div>
              <Switch
                label={t.title}
                checked={user[t.key]}
                disabled={saving}
                onChange={(next) => save({ [t.key]: next })}
              />
            </div>
          ))}
        </div>

        <div className="mt-6 pt-6 border-t border-border">
          <label htmlFor="unit" className="block text-sm font-medium text-foreground mb-2">
            Measurement units
          </label>
          <select
            id="unit"
            value={user.unitPreference}
            disabled={saving}
            onChange={(e) => save({ unitPreference: e.target.value as 'KG' | 'LBS' })}
            className="w-full sm:w-64 px-3 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-60"
          >
            <option value="KG">Kilograms (kg)</option>
            <option value="LBS">Pounds (lbs)</option>
          </select>
        </div>

        <div className="mt-4 min-h-5" aria-live="polite">
          {saved && (
            <span className="flex items-center gap-2 text-xs text-green-700 font-medium">
              <Check className="h-4 w-4" />
              Saved
            </span>
          )}
          {error && (
            <div className="text-sm text-destructive flex items-start gap-2" role="alert">
              <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <div>{error}</div>
            </div>
          )}
        </div>
      </div>

      <PrivacySection user={user} saving={saving} save={save} />

      <div className="rounded-2xl bg-card border border-border p-6 md:p-8">
        <h2 className="text-xl font-semibold text-foreground mb-2">Session</h2>
        <p className="text-sm text-muted-foreground mb-4">Sign out of 4FG Smart Gas Monitor on this device.</p>
        <Button type="button" variant="outline" size="sm" onClick={handleSignOut}>
          Sign out
        </Button>
      </div>

      <div className="rounded-2xl bg-card border border-destructive/30 p-6 md:p-8">
        <h2 className="text-xl font-semibold text-foreground mb-2">Delete account</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Permanently closes this account{user.role === 'CONSUMER' ? '' : ' and everything it runs on 4FG'}. You&rsquo;ll see exactly
          what goes before anything happens. This cannot be undone.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={openDelete}>
          Delete my account…
        </Button>
      </div>

      <DangerConfirm
        open={deleting}
        onClose={closeDelete}
        title="Delete your account?"
        intro="This is permanent. 4FG support cannot bring the account back afterwards."
        loading={!deleteCheck && !deleteError}
        blocker={deleteCheck?.blocker?.message ?? null}
        happens={deleteCheck ? deletionEffects(deleteCheck) : []}
        stays={[
          'Past orders, payments and payouts, kept without your name as financial records we must hold by law.',
          'Want a copy of your data? Use "Download my data" on this page first.'
        ]}
        confirmWord="DELETE"
        acknowledge="I understand this account and everything listed above will be gone for good."
        confirmLabel="Delete my account"
        busy={deleteBusy}
        error={deleteCheck ? deleteError : null}
        onConfirm={needsProviderConfirm(user) ? undefined : () => void deleteWith({ password: deletePassword })}
        extraReady={!!deletePassword}
        extra={(ready) =>
          needsProviderConfirm(user) ? (
            <div className="space-y-1">
              <p className="text-sm text-foreground">Last step: sign in again to prove it&rsquo;s you. The account is deleted straight after.</p>
              <ProviderConfirm user={user} onProof={deleteWith} onError={setDeleteError} disabled={!ready || deleteBusy} />
            </div>
          ) : (
            <Input
              label="Your password"
              id="delete-password"
              type="password"
              value={deletePassword}
              onChange={setDeletePassword}
              error={false}
              required
              classNames={{ root: 'w-full' }}
            />
          )
        }
      />
      {deleting && !deleteCheck && deleteError && (
        <p className="text-sm text-destructive" role="alert">
          {deleteError}
        </p>
      )}

      <p className="text-xs text-muted-foreground">
        Your name, phone number and business details live under{' '}
        <Link href="/dashboard/profile" className="underline underline-offset-2 hover:text-foreground">
          Profile
        </Link>
        .
      </p>
    </div>
  );
}
