'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { getJson, patchJson } from '@/admin/data/source';
import { ErrorState, ForbiddenState, LoadingBlock } from '@/admin/primitives/states';
import { Can, usePermission } from '@/admin/permissions/use-permission';
import { ROLE_GRANTS, ROLE_LABEL, type AdminRole } from '@/admin/permissions/permissions';
import type { PlatformSettings } from '@/admin/modules/types';
import { formatNaira } from '@/admin/primitives/format';
import { BillingSettings } from './billing-settings';
import { DeliveryPricingSettings } from './delivery-pricing-settings';

/**
 * Settings — real, backed by the PlatformSettings singleton.
 *
 * Sections save independently rather than under one page-wide Save, and each
 * shows what it will change. Admin-user management moved out to its own module.
 *
 * The role model is shown READ-ONLY: AdminRole is a hardcoded Prisma enum, not
 * a table, so an editable permission matrix would have nothing to write to.
 * Showing it read-only beats hiding it and leaving operators guessing.
 */

type Draft = Pick<
  PlatformSettings,
  | 'maintenanceMode'
  | 'allowVendorSignups'
  | 'supportEmail'
  | 'platformFeePercent'
  | 'riderSharePercent'
  | 'monitorUnitPrice'
  | 'monitorDeliveryFee'
  | 'monitorMinQuantity'
  | 'minAppVersion'
  | 'latestAppVersion'
  | 'storeUrlAndroid'
  | 'storeUrlIos'
  | 'updateNotes'
  | DispatchKey
>;

/** Dispatch watcher and the platform pickup point (lib/dispatchWatcher.ts on the backend). */
const DISPATCH_FIELDS = [
  { key: 'dispatchNotifyAfterMin', label: 'Alert nearby riders after (min)', help: 'How long a job sits in the pool before online riders near the pickup get a push.', min: 0, step: 1 },
  { key: 'dispatchAssignAfterMin', label: 'Suggest a rider after (min)', help: 'Then the Dispatch page suggests the nearest idle rider for you to assign.', min: 1, step: 1 },
  { key: 'dispatchCancelAfterMin', label: 'Suggest cancelling after (min)', help: 'Then it suggests cancelling the order and refunding the customer.', min: 1, step: 1 },
  { key: 'dispatchRadiusKm', label: 'Alert radius (km)', help: 'Riders further than this from the pickup are not alerted or suggested.', min: 0.5, step: 0.5 },
  { key: 'dispatchVendorStallMin', label: 'Flag vendors who have not accepted after (min)', help: 'A paid order the vendor has not accepted gets a follow-up suggestion.', min: 1, step: 1 },
  { key: 'dispatchDeliveryStallMin', label: 'Flag deliveries still out after (min)', help: 'An order picked up this long ago and not delivered gets a follow-up suggestion.', min: 5, step: 5 },
  { key: 'vendorReminderAfterMin', label: 'Remind the vendor after (min)', help: 'Minutes after payment with no accept: a push and in-app reminder to the owner and branch managers. 0 = off.', min: 0, step: 1 },
  { key: 'vendorUrgentAfterMin', label: 'Urgent alert to the vendor after (min)', help: 'Then an urgent push, an email to the owner, and WhatsApp or SMS when those are set up. 0 = off.', min: 0, step: 1 },
  { key: 'vendorAutoCancelAfterMin', label: 'Cancel unaccepted orders after (min)', help: 'Then the order is cancelled and a refund ticket opened, so the customer is not left waiting. 0 = never.', min: 0, step: 5 }
] as const;
type DispatchKey = (typeof DISPATCH_FIELDS)[number]['key'] | 'platformPickupAddress';

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

/** x.y.z by number, so 1.10.0 is newer than 1.9.0. Mirrors gas-monitor-backend/src/lib/appVersion.ts. */
function compareVersions(a: string, b: string): number {
  const x = a.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const y = b.split('.').map((p) => Number.parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Mirrors MAX_ORDER_QUANTITY in gas-monitor-backend/src/lib/pricing.ts. */
const MAX_ORDER_QUANTITY = 20;

export default function SettingsPage() {
  const canRead = usePermission('settings.read');
  const canEdit = usePermission('settings.update');

  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    getJson<{ settings: PlatformSettings }>('/settings')
      .then((r) => {
        setSettings(r.settings);
        setDraft({
          maintenanceMode: r.settings.maintenanceMode,
          allowVendorSignups: r.settings.allowVendorSignups,
          supportEmail: r.settings.supportEmail,
          platformFeePercent: r.settings.platformFeePercent,
          riderSharePercent: r.settings.riderSharePercent,
          monitorUnitPrice: r.settings.monitorUnitPrice,
          monitorDeliveryFee: r.settings.monitorDeliveryFee,
          monitorMinQuantity: r.settings.monitorMinQuantity,
          minAppVersion: r.settings.minAppVersion,
          latestAppVersion: r.settings.latestAppVersion,
          storeUrlAndroid: r.settings.storeUrlAndroid,
          storeUrlIos: r.settings.storeUrlIos,
          updateNotes: r.settings.updateNotes ?? '',
          platformPickupAddress: r.settings.platformPickupAddress ?? '',
          dispatchNotifyAfterMin: r.settings.dispatchNotifyAfterMin,
          dispatchAssignAfterMin: r.settings.dispatchAssignAfterMin,
          dispatchCancelAfterMin: r.settings.dispatchCancelAfterMin,
          dispatchRadiusKm: r.settings.dispatchRadiusKm,
          dispatchVendorStallMin: r.settings.dispatchVendorStallMin,
          dispatchDeliveryStallMin: r.settings.dispatchDeliveryStallMin,
          vendorReminderAfterMin: r.settings.vendorReminderAfterMin,
          vendorUrgentAfterMin: r.settings.vendorUrgentAfterMin,
          vendorAutoCancelAfterMin: r.settings.vendorAutoCancelAfterMin
        });
      })
      .catch((e) => setError(e instanceof Error ? e : new Error(String(e))));
  }, []);

  useEffect(load, [load]);

  async function save(section: string, patch: Partial<Draft>) {
    setSaving(section);
    setSaveError(null);
    setSaved(null);
    try {
      const res = await patchJson<{ settings: PlatformSettings }>('/settings', patch);
      setSettings(res.settings);
      setSaved(section);
      window.setTimeout(() => setSaved(null), 3000);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  }

  if (!canRead) return <ForbiddenState permission="settings.read" />;

  if (error) {
    return (
      <div className="adm-page">
        <h1 className="adm-page-title">Settings</h1>
        <ErrorState title="Could not load settings" error={error} onRetry={load} />
      </div>
    );
  }

  const dirtyAccess =
    draft && settings
      ? draft.maintenanceMode !== settings.maintenanceMode ||
        draft.allowVendorSignups !== settings.allowVendorSignups
      : false;

  const dirtyCommerce =
    draft && settings
      ? draft.platformFeePercent !== settings.platformFeePercent ||
        draft.riderSharePercent !== settings.riderSharePercent ||
        (draft.supportEmail ?? '') !== (settings.supportEmail ?? '')
      : false;

  const dirtyDispatch =
    draft && settings
      ? DISPATCH_FIELDS.some((d) => draft[d.key] !== settings[d.key]) ||
        draft.platformPickupAddress.trim() !== (settings.platformPickupAddress ?? '')
      : false;
  const dispatchError =
    draft && !(draft.dispatchNotifyAfterMin < draft.dispatchAssignAfterMin && draft.dispatchAssignAfterMin < draft.dispatchCancelAfterMin)
      ? 'The steps must come in order: alert riders, then suggest a rider, then suggest cancelling.'
      : null;

  const dirtyMonitor =
    draft && settings
      ? draft.monitorUnitPrice !== settings.monitorUnitPrice ||
        draft.monitorDeliveryFee !== settings.monitorDeliveryFee ||
        draft.monitorMinQuantity !== settings.monitorMinQuantity
      : false;

  // Checked here so the button explains itself; the backend enforces the same rules.
  const monitorError = !draft
    ? null
    : !Number.isInteger(draft.monitorUnitPrice) || draft.monitorUnitPrice <= 0
      ? 'Unit price must be a whole naira amount above 0.'
      : !Number.isInteger(draft.monitorDeliveryFee) || draft.monitorDeliveryFee < 0
        ? 'Delivery fee must be a whole naira amount, 0 or more.'
        : !Number.isInteger(draft.monitorMinQuantity) ||
            draft.monitorMinQuantity < 1 ||
            draft.monitorMinQuantity > MAX_ORDER_QUANTITY
          ? `Minimum order must be between 1 and ${MAX_ORDER_QUANTITY} units.`
          : null;

  const dirtyVersion =
    draft && settings
      ? draft.minAppVersion !== settings.minAppVersion ||
        draft.latestAppVersion !== settings.latestAppVersion ||
        draft.storeUrlAndroid !== settings.storeUrlAndroid ||
        draft.storeUrlIos !== settings.storeUrlIos ||
        draft.updateNotes.trim() !== (settings.updateNotes ?? '')
      : false;

  const versionError = !draft
    ? null
    : draft.updateNotes.length > 2000
      ? 'Update notes can be at most 2000 characters.'
    : !VERSION_PATTERN.test(draft.minAppVersion) || !VERSION_PATTERN.test(draft.latestAppVersion)
      ? 'Versions must look like 1.2.0.'
      : compareVersions(draft.minAppVersion, draft.latestAppVersion) > 0
        ? 'Minimum version cannot be higher than the latest version.'
        : !/^https:\/\/\S+$/.test(draft.storeUrlAndroid)
          ? 'The Play Store link must be an https link.'
          : draft.storeUrlIos && !/^https:\/\/\S+$/.test(draft.storeUrlIos)
            ? 'The App Store link must be an https link.'
            : null;

  return (
    <div className="adm-page">
      <header className="adm-page-header">
        <div>
          <h1 className="adm-page-title">Settings</h1>
          <p className="adm-page-meta">Platform configuration. Every change is written to the audit log.</p>
        </div>
      </header>

      {!canEdit && (
        <div className="adm-alert" role="note">
          You have read-only access to settings. Editing requires the Operations role.
        </div>
      )}

      {saveError && (
        <div className="adm-inline-error" role="alert">
          <span>{saveError}</span>
        </div>
      )}

      {!draft || !settings ? (
        <LoadingBlock height={220} />
      ) : (
        <>
          <section className="adm-card adm-card-pad">
            <h2 className="adm-section-title">Access</h2>

            <div className="adm-switch-row">
              <span className="adm-switch-copy">
                <strong>Maintenance mode</strong>
                <span className="adm-field-help">
                  Takes the consumer app offline. Customers cannot browse or order while this is on.
                </span>
              </span>
              <input
                type="checkbox"
                className="adm-checkbox"
                checked={draft.maintenanceMode}
                disabled={!canEdit}
                aria-label="Maintenance mode"
                onChange={(e) => setDraft({ ...draft, maintenanceMode: e.target.checked })}
              />
            </div>

            <div className="adm-switch-row">
              <span className="adm-switch-copy">
                <strong>Allow vendor signups</strong>
                <span className="adm-field-help">
                  When off, new vendors cannot register. Existing vendors are unaffected.
                </span>
              </span>
              <input
                type="checkbox"
                className="adm-checkbox"
                checked={draft.allowVendorSignups}
                disabled={!canEdit}
                aria-label="Allow vendor signups"
                onChange={(e) => setDraft({ ...draft, allowVendorSignups: e.target.checked })}
              />
            </div>

            {canEdit && (
              <div className="adm-dialog-actions" style={{ marginTop: 'var(--space-4)' }}>
                {saved === 'access' && <span className="adm-badge adm-badge--success">Saved</span>}
                <button
                  type="button"
                  className="adm-btn adm-btn--primary"
                  disabled={!dirtyAccess || saving === 'access'}
                  onClick={() =>
                    save('access', {
                      maintenanceMode: draft.maintenanceMode,
                      allowVendorSignups: draft.allowVendorSignups
                    })
                  }
                >
                  {saving === 'access' ? 'Saving…' : 'Save access settings'}
                </button>
              </div>
            )}
          </section>

          <section className="adm-card adm-card-pad">
            <h2 className="adm-section-title">Commerce and support</h2>

            <div style={{ display: 'grid', gap: 'var(--space-4)', marginTop: 'var(--space-4)' }}>
              <label className="adm-field">
                <span className="adm-field-label">Platform fee (%)</span>
                <input
                  type="number"
                  className="adm-input"
                  min={0}
                  max={100}
                  step={0.1}
                  value={draft.platformFeePercent}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setDraft({ ...draft, platformFeePercent: Number(e.target.value) })
                  }
                />
                <span className="adm-field-help">
                  Taken from each confirmed order. Between 0 and 100.
                </span>
              </label>

              <label className="adm-field">
                <span className="adm-field-label">Rider share of delivery fee (%)</span>
                <input
                  type="number"
                  className="adm-input"
                  min={0}
                  max={100}
                  step={1}
                  value={draft.riderSharePercent}
                  disabled={!canEdit}
                  onChange={(e) => setDraft({ ...draft, riderSharePercent: Number(e.target.value) })}
                />
                <span className="adm-field-help">
                  Paid to the rider when an order is delivered; the platform keeps the rest of the
                  delivery fee. Applies to orders delivered from now on. Between 0 and 100.
                </span>
              </label>

              <label className="adm-field">
                <span className="adm-field-label">Support email</span>
                <input
                  type="email"
                  className="adm-input"
                  value={draft.supportEmail ?? ''}
                  disabled={!canEdit}
                  placeholder="support@4fgmonitor.com"
                  onChange={(e) => setDraft({ ...draft, supportEmail: e.target.value || null })}
                />
                <span className="adm-field-help">Shown to customers in the consumer app.</span>
              </label>
            </div>

            {canEdit && (
              <div className="adm-dialog-actions" style={{ marginTop: 'var(--space-4)' }}>
                {saved === 'commerce' && <span className="adm-badge adm-badge--success">Saved</span>}
                <button
                  type="button"
                  className="adm-btn adm-btn--primary"
                  disabled={!dirtyCommerce || saving === 'commerce'}
                  onClick={() =>
                    save('commerce', {
                      platformFeePercent: draft.platformFeePercent,
                      riderSharePercent: draft.riderSharePercent,
                      supportEmail: draft.supportEmail
                    })
                  }
                >
                  {saving === 'commerce' ? 'Saving…' : 'Save commerce settings'}
                </button>
              </div>
            )}
          </section>

          <DeliveryPricingSettings canEdit={canEdit} />

          <BillingSettings canEdit={canEdit} />

          <section className="adm-card adm-card-pad">
            <h2 className="adm-section-title">Dispatch</h2>
            <p className="adm-field-help" style={{ marginTop: 'var(--space-2)' }}>
              Vendors accept orders and riders choose jobs from the pool. When nobody takes a job, the
              dispatch watcher steps in at these times (placeholder values). Its suggestions appear on the
              Dispatch page.
            </p>

            <div style={{ display: 'grid', gap: 'var(--space-4)', marginTop: 'var(--space-4)' }}>
              {DISPATCH_FIELDS.map((d) => (
                <label key={d.key} className="adm-field">
                  <span className="adm-field-label">{d.label}</span>
                  <input
                    type="number"
                    className="adm-input"
                    min={d.min}
                    step={d.step}
                    value={draft[d.key]}
                    disabled={!canEdit}
                    onChange={(e) => setDraft({ ...draft, [d.key]: Number(e.target.value) })}
                  />
                  <span className="adm-field-help">{d.help}</span>
                </label>
              ))}

              <label className="adm-field">
                <span className="adm-field-label">4FG Monitor pickup address</span>
                <input
                  type="text"
                  className="adm-input"
                  maxLength={300}
                  value={draft.platformPickupAddress}
                  disabled={!canEdit}
                  placeholder="Where riders collect 4FG Monitor orders"
                  onChange={(e) => setDraft({ ...draft, platformPickupAddress: e.target.value })}
                />
                <span className="adm-field-help">
                  Platform orders have no vendor branch, so riders are shown this address as the pickup.
                </span>
              </label>
            </div>

            {dispatchError && (
              <p role="alert" style={{ color: 'var(--error)', marginTop: 'var(--space-3)' }}>
                {dispatchError}
              </p>
            )}

            {canEdit && (
              <div className="adm-dialog-actions" style={{ marginTop: 'var(--space-4)' }}>
                {saved === 'dispatch' && <span className="adm-badge adm-badge--success">Saved</span>}
                <button
                  type="button"
                  className="adm-btn adm-btn--primary"
                  disabled={!dirtyDispatch || !!dispatchError || saving === 'dispatch'}
                  onClick={() =>
                    save('dispatch', {
                      ...Object.fromEntries(DISPATCH_FIELDS.map((d) => [d.key, draft[d.key]])),
                      platformPickupAddress: draft.platformPickupAddress.trim()
                    })
                  }
                >
                  {saving === 'dispatch' ? 'Saving…' : 'Save dispatch settings'}
                </button>
              </div>
            )}
          </section>

          <section className="adm-card adm-card-pad">
            <h2 className="adm-section-title">4FG Monitor</h2>
            <p className="adm-field-help" style={{ marginTop: 'var(--space-2)' }}>
              Sold direct by 4First Technologies Limited on the marketplace. Checkout charges exactly
              these amounts — a change applies to the next order placed.
            </p>

            <div style={{ display: 'grid', gap: 'var(--space-4)', marginTop: 'var(--space-4)' }}>
              <label className="adm-field">
                <span className="adm-field-label">Unit price (₦)</span>
                <input
                  type="number"
                  className="adm-input"
                  min={1}
                  step={1}
                  value={draft.monitorUnitPrice}
                  disabled={!canEdit}
                  onChange={(e) => setDraft({ ...draft, monitorUnitPrice: Number(e.target.value) })}
                />
                <span className="adm-field-help">
                  Currently {formatNaira(settings.monitorUnitPrice)} per unit.
                </span>
              </label>

              <label className="adm-field">
                <span className="adm-field-label">Delivery fee (₦)</span>
                <input
                  type="number"
                  className="adm-input"
                  min={0}
                  step={1}
                  value={draft.monitorDeliveryFee}
                  disabled={!canEdit}
                  onChange={(e) => setDraft({ ...draft, monitorDeliveryFee: Number(e.target.value) })}
                />
                <span className="adm-field-help">
                  Charged once per monitor order, whatever the quantity. Set 0 for free delivery.
                </span>
              </label>

              <label className="adm-field">
                <span className="adm-field-label">Minimum order (units)</span>
                <input
                  type="number"
                  className="adm-input"
                  min={1}
                  max={MAX_ORDER_QUANTITY}
                  step={1}
                  value={draft.monitorMinQuantity}
                  disabled={!canEdit}
                  onChange={(e) => setDraft({ ...draft, monitorMinQuantity: Number(e.target.value) })}
                />
                <span className="adm-field-help">
                  Between 1 and {MAX_ORDER_QUANTITY}, the most a single order can carry.
                </span>
              </label>

              {draft.monitorUnitPrice > 0 && draft.monitorMinQuantity > 0 && (
                <p className="adm-field-help">
                  Smallest order total:{' '}
                  <strong>
                    {formatNaira(
                      draft.monitorUnitPrice * draft.monitorMinQuantity + draft.monitorDeliveryFee
                    )}
                  </strong>{' '}
                  ({draft.monitorMinQuantity} × {formatNaira(draft.monitorUnitPrice)} +{' '}
                  {formatNaira(draft.monitorDeliveryFee)} delivery).
                </p>
              )}
            </div>

            {canEdit && (
              <div className="adm-dialog-actions" style={{ marginTop: 'var(--space-4)' }}>
                {dirtyMonitor && monitorError && (
                  <span className="adm-field-help" role="alert">
                    {monitorError}
                  </span>
                )}
                {saved === 'monitor' && <span className="adm-badge adm-badge--success">Saved</span>}
                <button
                  type="button"
                  className="adm-btn adm-btn--primary"
                  disabled={!dirtyMonitor || Boolean(monitorError) || saving === 'monitor'}
                  onClick={() =>
                    save('monitor', {
                      monitorUnitPrice: draft.monitorUnitPrice,
                      monitorDeliveryFee: draft.monitorDeliveryFee,
                      monitorMinQuantity: draft.monitorMinQuantity
                    })
                  }
                >
                  {saving === 'monitor' ? 'Saving…' : 'Save monitor pricing'}
                </button>
              </div>
            )}
          </section>

          <section className="adm-card adm-card-pad">
            <h2 className="adm-section-title">Mobile app version</h2>
            <p className="adm-field-help" style={{ marginTop: 'var(--space-2)' }}>
              Phones check this at launch. Below the minimum, the app is blocked until the user
              updates. Below the latest, it asks once and lets them carry on. Raise the minimum only
              after the new build is live in the store.
            </p>

            <div style={{ display: 'grid', gap: 'var(--space-4)', marginTop: 'var(--space-4)' }}>
              <label className="adm-field">
                <span className="adm-field-label">Minimum version (forced update)</span>
                <input
                  className="adm-input"
                  value={draft.minAppVersion}
                  disabled={!canEdit}
                  placeholder="1.0.0"
                  onChange={(e) => setDraft({ ...draft, minAppVersion: e.target.value.trim() })}
                />
              </label>

              <label className="adm-field">
                <span className="adm-field-label">Latest version (optional update)</span>
                <input
                  className="adm-input"
                  value={draft.latestAppVersion}
                  disabled={!canEdit}
                  placeholder="1.0.0"
                  onChange={(e) => setDraft({ ...draft, latestAppVersion: e.target.value.trim() })}
                />
              </label>

              <label className="adm-field">
                <span className="adm-field-label">Play Store link</span>
                <input
                  className="adm-input"
                  value={draft.storeUrlAndroid}
                  disabled={!canEdit}
                  onChange={(e) => setDraft({ ...draft, storeUrlAndroid: e.target.value.trim() })}
                />
              </label>

              <label className="adm-field">
                <span className="adm-field-label">App Store link</span>
                <input
                  className="adm-input"
                  value={draft.storeUrlIos}
                  disabled={!canEdit}
                  placeholder="Leave empty until the iOS app is published"
                  onChange={(e) => setDraft({ ...draft, storeUrlIos: e.target.value.trim() })}
                />
              </label>

              <label className="adm-field">
                <span className="adm-field-label">What&apos;s new in the latest version</span>
                <textarea
                  className="adm-input"
                  rows={7}
                  value={draft.updateNotes}
                  disabled={!canEdit}
                  maxLength={2000}
                  placeholder={
                    'Faster order tracking and quicker app start-up\n- Orders load faster on slow networks\n- Fewer crashes when paying\n- Smoother logo and photo uploads'
                  }
                  onChange={(e) => setDraft({ ...draft, updateNotes: e.target.value })}
                />
                <span className="adm-field-help">
                  Shown in the app&apos;s update prompt, in plain language for customers. The first
                  line is the short summary; start other lines with &quot;- &quot; for bullets. Leave
                  empty to use the app&apos;s standard wording.
                </span>
              </label>
            </div>

            {canEdit && (
              <div className="adm-dialog-actions" style={{ marginTop: 'var(--space-4)' }}>
                {dirtyVersion && versionError && (
                  <span className="adm-field-help" role="alert">
                    {versionError}
                  </span>
                )}
                {saved === 'version' && <span className="adm-badge adm-badge--success">Saved</span>}
                <button
                  type="button"
                  className="adm-btn adm-btn--primary"
                  disabled={!dirtyVersion || Boolean(versionError) || saving === 'version'}
                  onClick={() =>
                    save('version', {
                      minAppVersion: draft.minAppVersion,
                      latestAppVersion: draft.latestAppVersion,
                      storeUrlAndroid: draft.storeUrlAndroid,
                      storeUrlIos: draft.storeUrlIos,
                      updateNotes: draft.updateNotes.trim()
                    })
                  }
                >
                  {saving === 'version' ? 'Saving…' : 'Save app version'}
                </button>
              </div>
            )}
          </section>

          <section className="adm-card adm-card-pad">
            <h2 className="adm-section-title">Roles</h2>
            <p className="adm-field-help" style={{ marginTop: 'var(--space-2)' }}>
              Roles are defined in the database schema, not here, so they cannot be edited from the
              console. Manage who holds each role under{' '}
              <Can
                permission="admins.read"
                fallback={<span style={{ fontWeight: 600 }}>Admin users</span>}
              >
                <Link className="adm-link" href="/dashboard/admin-users" style={{ fontWeight: 600 }}>
                  Admin users
                </Link>
              </Can>
              .
            </p>
            <div className="adm-table-scroll" style={{ marginTop: 'var(--space-4)' }}>
              <table className="adm-table">
                <caption className="adm-sr-only">Role permissions</caption>
                <thead>
                  <tr>
                    <th scope="col" className="adm-th">
                      Role
                    </th>
                    <th scope="col" className="adm-th">
                      Can do
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(Object.keys(ROLE_GRANTS) as AdminRole[]).map((role) => (
                    <tr key={role} className="adm-tr">
                      <th scope="row" className="adm-td adm-td--primary">
                        {ROLE_LABEL[role]}
                      </th>
                      <td className="adm-td" style={{ whiteSpace: 'normal' }}>
                        {ROLE_GRANTS[role].includes('*')
                          ? 'Everything, including managing admin accounts'
                          : ROLE_GRANTS[role].join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <p className="adm-field-help">
            Last updated {new Date(settings.updatedAt).toLocaleString('en-NG')}.
          </p>
        </>
      )}
    </div>
  );
}
