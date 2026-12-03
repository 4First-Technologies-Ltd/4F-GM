'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { authApi, type ReauthProof, type UpdateProfilePayload } from '@/lib/api';
import { needsProviderConfirm, ProviderConfirm } from '@/components/auth/ProviderConfirm';
import { Button } from '@/components/motion/button/base';
import { Input } from '@/components/motion/input';
import { AlertCircle, Check } from 'lucide-react';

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

  async function handleDelete(e: React.FormEvent) {
    e.preventDefault();
    await deleteWith({ password: deletePassword });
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
          {user.role === 'CONSUMER'
            ? 'Removes your personal details, saved addresses and sessions. Past orders are kept as anonymous financial records.'
            : 'Removes your personal details, documents, bank details, photos and sessions, and takes your listings off the marketplace. Past orders and payout records are kept as anonymous financial records.'}{' '}
          This cannot be undone.
        </p>
        {!deleting ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setDeleting(true)}>
            Delete my account
          </Button>
        ) : (
          <form onSubmit={handleDelete} noValidate className="space-y-4 max-w-sm">
            {needsProviderConfirm(user) ? (
              <ProviderConfirm user={user} onProof={deleteWith} onError={setDeleteError} disabled={deleteBusy} />
            ) : (
              <Input
                label="Enter your password to confirm"
                id="delete-password"
                type="password"
                value={deletePassword}
                onChange={setDeletePassword}
                error={false}
                required
                classNames={{ root: 'w-full' }}
              />
            )}
            {deleteError && (
              <div className="text-sm text-destructive flex items-start gap-2" role="alert">
                <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <div>{deleteError}</div>
              </div>
            )}
            <div className="flex gap-2">
              {!needsProviderConfirm(user) && (
                <Button type="submit" variant="primary" size="sm" disabled={!deletePassword || deleteBusy}>
                  {deleteBusy ? 'Deleting…' : 'Permanently delete'}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={deleteBusy}
                onClick={() => {
                  setDeleting(false);
                  setDeletePassword('');
                  setDeleteError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>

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
