'use client';

import { useCallback, useEffect, useState } from 'react';
import { deleteJson, getJson, patchJson, postJson } from '@/admin/data/source';
import type { PlatformSettings } from '@/admin/modules/types';
import { formatNaira } from '@/admin/primitives/format';

/**
 * Settings → Delivery pricing (backend lib/deliveryPricing.ts, routes/admin/deliveryPricing.ts).
 * The default fare rule, per-state / per-city zones that override it, and a calculator.
 * Customers offer a fare between the minimum and the maximum; riders accept or counter.
 */

const RULE_FIELDS = [
  { key: 'deliveryBaseFare', label: 'Base fare (₦)', help: 'Added to every trip before distance.', step: 50 },
  { key: 'deliveryPerKmFare', label: 'Per km (₦)', help: 'Per km of estimated road distance.', step: 10 },
  { key: 'deliveryMinFare', label: 'Minimum fare (₦)', help: 'No trip is cheaper than this.', step: 50 },
  { key: 'deliveryFallbackFare', label: 'Fare when the location is unknown (₦)', help: 'Old app builds and addresses that could not be found.', step: 50 },
  { key: 'deliveryRecommendedUpliftPercent', label: 'Recommended fare above minimum (%)', help: 'Shown to customers as the recommended fare.', step: 1 },
  { key: 'deliveryMaxFareMultiplier', label: 'Highest fare (× minimum)', help: 'No offer or counteroffer may go above this. Also caps free deliveries.', step: 0.5 },
  { key: 'deliveryRoadFactor', label: 'Road factor', help: 'Straight-line km × this ≈ road km. 1.3 is typical in cities.', step: 0.05 },
  { key: 'deliveryRoundTo', label: 'Round fares up to (₦)', help: 'Fares are rounded up to a multiple of this.', step: 10 },
  { key: 'deliveryMaxDistanceKm', label: 'Farthest delivery (km)', help: 'Orders farther than this are refused. 0 = no limit.', step: 1 }
] as const;

/** Open bidding (backend lib/deliveryNegotiation.ts): how long offers, negotiation and top-ups last. */
const BIDDING_FIELDS = [
  { key: 'deliveryOfferTtlSec', label: 'An offer stays open (seconds)', help: "A rider's offer or a customer's counteroffer expires after this.", step: 10 },
  { key: 'deliveryNegotiationWindowMin', label: 'Negotiation lasts (minutes)', help: 'After this, any rider can take the job at the fare the customer paid.', step: 1 },
  { key: 'deliveryMaxCounterRounds', label: 'Counteroffers per rider', help: 'How many times a rider (and the customer) may counter on one order.', step: 1 },
  { key: 'deliveryTopUpWindowSec', label: 'Time to pay a top-up (seconds)', help: 'If the customer does not pay the difference in time, the rider is released.', step: 30 }
] as const;

type RuleKey = (typeof RULE_FIELDS)[number]['key'] | (typeof BIDDING_FIELDS)[number]['key'];
type Rule = Pick<PlatformSettings, RuleKey | 'deliveryBiddingEnabled'>;
const NUMBER_FIELDS = [...RULE_FIELDS, ...BIDDING_FIELDS];

type Zone = {
  id: string;
  name: string;
  state: string;
  city: string | null;
  baseFare: number | null;
  perKmFare: number | null;
  minFare: number | null;
  isActive: boolean;
};

type ZoneDraft = { id?: string; name: string; state: string; city: string; baseFare: string; perKmFare: string; minFare: string; isActive: boolean };

const STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti',
  'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun',
  'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'
];

const pickRule = (s: PlatformSettings): Rule =>
  ({
    ...Object.fromEntries(NUMBER_FIELDS.map((f) => [f.key, s[f.key]])),
    deliveryBiddingEnabled: s.deliveryBiddingEnabled
  }) as Rule;

const toNum = (v: string): number | null => (v.trim() === '' ? null : Number(v));
const emptyZone: ZoneDraft = { name: '', state: 'Lagos', city: '', baseFare: '', perKmFare: '', minFare: '', isActive: true };

type Calc = { minFare: number; recommendedFare: number; maxFare: number; distanceKm: number | null; zone: { name: string } | null };

export function DeliveryPricingSettings({ canEdit }: { canEdit: boolean }) {
  const [rule, setRule] = useState<Rule | null>(null);
  const [draft, setDraft] = useState<Rule | null>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const [geocoding, setGeocoding] = useState<boolean | null>(null);
  const [zoneDraft, setZoneDraft] = useState<ZoneDraft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [calcIn, setCalcIn] = useState({ state: 'Lagos', city: '', km: '5' });
  const [calc, setCalc] = useState<Calc | null>(null);
  const [calcErr, setCalcErr] = useState<string | null>(null);

  const loadZones = useCallback(() => {
    getJson<{ zones: Zone[]; geocoding: boolean }>('/delivery-pricing')
      .then((r) => {
        setZones(r.zones);
        setGeocoding(r.geocoding);
      })
      .catch(() => setErr('Could not load delivery zones.'));
  }, []);

  useEffect(() => {
    getJson<{ settings: PlatformSettings }>('/settings')
      .then((r) => {
        setRule(pickRule(r.settings));
        setDraft(pickRule(r.settings));
      })
      .catch(() => setErr('Could not load delivery pricing.'));
    loadZones();
  }, [loadZones]);

  const dirty =
    !!rule &&
    !!draft &&
    (NUMBER_FIELDS.some((f) => rule[f.key] !== draft[f.key]) || rule.deliveryBiddingEnabled !== draft.deliveryBiddingEnabled);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setErr(null);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const saveRule = () =>
    run('rule', async () => {
      if (!draft) return;
      const r = await patchJson<{ settings: PlatformSettings }>('/settings', draft);
      setRule(pickRule(r.settings));
      setDraft(pickRule(r.settings));
      setMsg('Delivery fares saved. They apply to orders placed from now on.');
    });

  const saveZone = () =>
    run('zone', async () => {
      if (!zoneDraft) return;
      const body = {
        name: zoneDraft.name,
        state: zoneDraft.state,
        city: zoneDraft.city.trim() || null,
        baseFare: toNum(zoneDraft.baseFare),
        perKmFare: toNum(zoneDraft.perKmFare),
        minFare: toNum(zoneDraft.minFare),
        isActive: zoneDraft.isActive
      };
      if (zoneDraft.id) await patchJson(`/delivery-pricing/zones/${zoneDraft.id}`, body);
      else await postJson('/delivery-pricing/zones', body);
      setZoneDraft(null);
      setMsg('Zone saved.');
      loadZones();
    });

  const toggleZone = (z: Zone) =>
    run(`toggle-${z.id}`, async () => {
      await patchJson(`/delivery-pricing/zones/${z.id}`, { isActive: !z.isActive });
      loadZones();
    });

  const removeZone = (z: Zone) =>
    run(`remove-${z.id}`, async () => {
      await deleteJson(`/delivery-pricing/zones/${z.id}`);
      setMsg(`Zone ${z.name} removed.`);
      loadZones();
    });

  async function calculate() {
    setCalcErr(null);
    setCalc(null);
    try {
      const km = calcIn.km.trim() === '' ? undefined : Number(calcIn.km);
      setCalc(
        await postJson<Calc>('/delivery-pricing/calculate', {
          state: calcIn.state,
          city: calcIn.city || undefined,
          // The calculator takes road km; the server works from straight-line km.
          straightKm: km == null || !draft ? undefined : km / (draft.deliveryRoadFactor || 1)
        })
      );
    } catch (e) {
      setCalcErr(e instanceof Error ? e.message : String(e));
    }
  }

  const fareCell = (v: number | null) => (v == null ? <span className="adm-muted">default</span> : formatNaira(v));

  return (
    <section className="adm-card adm-card-pad">
      <h2 className="adm-section-title">Delivery pricing</h2>
      <p className="adm-field-help" style={{ marginTop: 'var(--space-2)' }}>
        Delivery fares are worked out from the distance between the supplier&apos;s branch and the customer.
        Customers pay at least the minimum and may offer more, up to the highest fare; riders accept or
        counter. 4FG Monitor orders keep their own delivery fee. Values are placeholders until set.
      </p>
      {geocoding === false && (
        <p className="adm-badge adm-badge--warning" style={{ marginTop: 'var(--space-2)' }}>
          Address lookup is off (no GEOCODING_API_KEY on the backend): typed addresses without a map location pay the fallback fare.
        </p>
      )}

      <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginTop: 'var(--space-3)' }}>
        {RULE_FIELDS.map((f) => (
          <label className="adm-field" key={f.key}>
            <span className="adm-field-label">{f.label}</span>
            <input
              className="adm-input"
              type="number"
              min={0}
              step={f.step}
              disabled={!canEdit || !draft}
              value={draft?.[f.key] ?? ''}
              onChange={(e) => draft && setDraft({ ...draft, [f.key]: Number(e.target.value) })}
            />
            <span className="adm-field-help">{f.help}</span>
          </label>
        ))}
      </div>

      <h3 className="adm-section-title" style={{ marginTop: 'var(--space-5)', fontSize: 16 }}>
        Open bidding
      </h3>
      <p className="adm-field-help">
        When on, riders can accept the customer&apos;s fare or counter it, and customers can choose a rider, counter, or raise
        their fare. The customer pays their fare at checkout; a higher agreed fare is paid as a top-up (a free delivery covers it
        instead). Customers who leave &quot;first rider to accept&quot; on, and every guest order, go to the first rider who accepts
        their fare, as today. When off, every order is first come, first served at the paid fee.
      </p>
      <label className="adm-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
        <input
          type="checkbox"
          disabled={!canEdit || !draft}
          checked={!!draft?.deliveryBiddingEnabled}
          onChange={(e) => draft && setDraft({ ...draft, deliveryBiddingEnabled: e.target.checked })}
        />
        <span className="adm-field-label">Open bidding is on for new orders</span>
      </label>
      <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginTop: 'var(--space-3)' }}>
        {BIDDING_FIELDS.map((f) => (
          <label className="adm-field" key={f.key}>
            <span className="adm-field-label">{f.label}</span>
            <input
              className="adm-input"
              type="number"
              min={0}
              step={f.step}
              disabled={!canEdit || !draft}
              value={draft?.[f.key] ?? ''}
              onChange={(e) => draft && setDraft({ ...draft, [f.key]: Number(e.target.value) })}
            />
            <span className="adm-field-help">{f.help}</span>
          </label>
        ))}
      </div>
      {canEdit && (
        <button type="button" className="adm-btn adm-btn--primary" style={{ marginTop: 'var(--space-3)' }} disabled={!dirty || busy === 'rule'} onClick={saveRule}>
          {busy === 'rule' ? 'Saving…' : 'Save delivery fares and bidding'}
        </button>
      )}

      <h3 className="adm-section-title" style={{ marginTop: 'var(--space-5)', fontSize: 16 }}>
        Zones
      </h3>
      <p className="adm-field-help">
        A zone changes the base, per-km or minimum fare for orders picked up in a state, or one city in it
        (the city wins). Leave a fare blank to use the default above.
      </p>
      <div className="adm-table-scroll" style={{ marginTop: 'var(--space-2)' }}>
        <table className="adm-table">
          <thead>
            <tr>
              <th>Zone</th>
              <th>Place</th>
              <th>Base</th>
              <th>Per km</th>
              <th>Minimum</th>
              <th>Status</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {zones.length === 0 && (
              <tr>
                <td colSpan={canEdit ? 7 : 6} className="adm-muted">
                  No zones: the default fares apply everywhere.
                </td>
              </tr>
            )}
            {zones.map((z) => (
              <tr key={z.id}>
                <td>{z.name}</td>
                <td>{z.city ? `${z.city}, ${z.state}` : `All of ${z.state}`}</td>
                <td>{fareCell(z.baseFare)}</td>
                <td>{fareCell(z.perKmFare)}</td>
                <td>{fareCell(z.minFare)}</td>
                <td>
                  <span className={`adm-badge ${z.isActive ? 'adm-badge--success' : ''}`}>{z.isActive ? 'Active' : 'Off'}</span>
                </td>
                {canEdit && (
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button
                      type="button"
                      className="adm-btn adm-btn--ghost"
                      onClick={() =>
                        setZoneDraft({
                          id: z.id,
                          name: z.name,
                          state: z.state,
                          city: z.city ?? '',
                          baseFare: z.baseFare?.toString() ?? '',
                          perKmFare: z.perKmFare?.toString() ?? '',
                          minFare: z.minFare?.toString() ?? '',
                          isActive: z.isActive
                        })
                      }
                    >
                      Edit
                    </button>
                    <button type="button" className="adm-btn adm-btn--ghost" disabled={!!busy} onClick={() => toggleZone(z)}>
                      {z.isActive ? 'Switch off' : 'Switch on'}
                    </button>
                    <button type="button" className="adm-btn adm-btn--ghost" disabled={!!busy} onClick={() => removeZone(z)}>
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && !zoneDraft && (
        <button type="button" className="adm-btn" style={{ marginTop: 'var(--space-2)' }} onClick={() => setZoneDraft({ ...emptyZone })}>
          Add a zone
        </button>
      )}
      {zoneDraft && (
        <div className="adm-card adm-card-pad" style={{ marginTop: 'var(--space-3)' }}>
          <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <label className="adm-field">
              <span className="adm-field-label">Name</span>
              <input className="adm-input" value={zoneDraft.name} placeholder="Lagos Island" onChange={(e) => setZoneDraft({ ...zoneDraft, name: e.target.value })} />
            </label>
            <label className="adm-field">
              <span className="adm-field-label">State</span>
              <select className="adm-input" value={zoneDraft.state} onChange={(e) => setZoneDraft({ ...zoneDraft, state: e.target.value })}>
                {STATES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="adm-field">
              <span className="adm-field-label">City (optional)</span>
              <input className="adm-input" value={zoneDraft.city} placeholder="Whole state" onChange={(e) => setZoneDraft({ ...zoneDraft, city: e.target.value })} />
            </label>
            {(['baseFare', 'perKmFare', 'minFare'] as const).map((k) => (
              <label className="adm-field" key={k}>
                <span className="adm-field-label">{k === 'baseFare' ? 'Base fare (₦)' : k === 'perKmFare' ? 'Per km (₦)' : 'Minimum fare (₦)'}</span>
                <input className="adm-input" type="number" min={0} placeholder="Default" value={zoneDraft[k]} onChange={(e) => setZoneDraft({ ...zoneDraft, [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <div className="adm-dialog-actions" style={{ marginTop: 'var(--space-3)' }}>
            <button type="button" className="adm-btn" onClick={() => setZoneDraft(null)}>
              Cancel
            </button>
            <button type="button" className="adm-btn adm-btn--primary" disabled={busy === 'zone' || zoneDraft.name.trim().length < 2} onClick={saveZone}>
              {busy === 'zone' ? 'Saving…' : 'Save zone'}
            </button>
          </div>
        </div>
      )}

      <h3 className="adm-section-title" style={{ marginTop: 'var(--space-5)', fontSize: 16 }}>
        Try a trip
      </h3>
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="adm-field">
          <span className="adm-field-label">Pickup state</span>
          <select className="adm-input" value={calcIn.state} onChange={(e) => setCalcIn({ ...calcIn, state: e.target.value })}>
            {STATES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span className="adm-field-label">City</span>
          <input className="adm-input" value={calcIn.city} onChange={(e) => setCalcIn({ ...calcIn, city: e.target.value })} />
        </label>
        <label className="adm-field">
          <span className="adm-field-label">Road km (blank = unknown)</span>
          <input className="adm-input" type="number" min={0} value={calcIn.km} onChange={(e) => setCalcIn({ ...calcIn, km: e.target.value })} />
        </label>
        <button type="button" className="adm-btn" onClick={calculate}>
          Calculate
        </button>
      </div>
      <p className="adm-field-help">Uses the saved values, not unsaved edits above.</p>
      {calc && (
        <p style={{ marginTop: 'var(--space-2)' }}>
          Minimum <strong>{formatNaira(calc.minFare)}</strong> · recommended <strong>{formatNaira(calc.recommendedFare)}</strong> · highest{' '}
          <strong>{formatNaira(calc.maxFare)}</strong>
          {calc.distanceKm != null ? ` · ${calc.distanceKm} km` : ' · location unknown'}
          {calc.zone ? ` · zone ${calc.zone.name}` : ' · default fares'}
        </p>
      )}
      {calcErr && (
        <p role="alert" style={{ color: 'var(--color-error, #d32f2f)' }}>
          {calcErr}
        </p>
      )}

      {err && (
        <p role="alert" style={{ marginTop: 'var(--space-2)', color: 'var(--color-error, #d32f2f)' }}>
          {err}
        </p>
      )}
      {msg && <p style={{ marginTop: 'var(--space-2)' }}>{msg}</p>}
    </section>
  );
}
