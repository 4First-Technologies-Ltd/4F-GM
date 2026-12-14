'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Mail, Shield, Users } from 'lucide-react';
import {
  teamApi,
  vendorApi,
  type Branch,
  type PermissionInfo,
  type StaffRole,
  type TeamActivityEntry,
  type TeamMember,
  type VendorPermission
} from '@/lib/api';
import { Button } from '@/components/motion/button/base';
import { Input } from '@/components/motion/input';
import { PERMISSION_LABEL } from '@/lib/vendor-access';

/**
 * The owner's team (vendor staff roles): invite people, give each a role and branches,
 * and keep the business's roles. Everything here is owner only on the server too.
 * Staff never see customers' names or emails, whatever their role.
 */

const STATUS: Record<TeamMember['status'], { text: string; className: string }> = {
  ACTIVE: { text: 'Active', className: 'bg-green-100/50 text-green-700' },
  INVITED: { text: 'Invited', className: 'bg-blue-100/50 text-blue-700' },
  EXPIRED: { text: 'Invite expired', className: 'bg-amber-100/50 text-amber-700' },
  REVOKED: { text: 'Removed', className: 'bg-muted text-muted-foreground' }
};

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function Alert({ text, tone = 'error' }: { text: string; tone?: 'error' | 'ok' }) {
  const Icon = tone === 'ok' ? CheckCircle2 : AlertCircle;
  return (
    <div
      className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
        tone === 'ok' ? 'border-green-300/50 bg-green-100/50 text-green-800' : 'border-destructive/30 bg-destructive/10 text-destructive'
      }`}
      role={tone === 'ok' ? 'status' : 'alert'}
    >
      <Icon className="mt-0.5 h-4 w-4 flex-shrink-0" />
      <div>{text}</div>
    </div>
  );
}

type Scope = { allBranches: boolean; branchIds: string[] };

/** Every branch, or a chosen few. */
function ScopePicker({ branches, value, onChange, disabled }: { branches: Branch[]; value: Scope; onChange: (s: Scope) => void; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="text-sm font-medium text-foreground">Branches</legend>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="radio" checked={value.allBranches} onChange={() => onChange({ allBranches: true, branchIds: [] })} />
        All branches, including ones you open later
      </label>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="radio" checked={!value.allBranches} onChange={() => onChange({ allBranches: false, branchIds: value.branchIds })} />
        Only these branches
      </label>
      {!value.allBranches && (
        <div className="ml-6 flex flex-wrap gap-x-4 gap-y-2">
          {branches.map((b) => (
            <label key={b.id} className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={value.branchIds.includes(b.id)}
                onChange={(e) =>
                  onChange({
                    allBranches: false,
                    branchIds: e.target.checked ? [...value.branchIds, b.id] : value.branchIds.filter((id) => id !== b.id)
                  })
                }
              />
              {b.name}
              {!b.isActive && <span className="text-xs text-muted-foreground">(closed)</span>}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

function RoleSelect({ roles, value, onChange, id }: { roles: StaffRole[]; value: string; onChange: (id: string) => void; id: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-foreground">
        Role
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
      >
        <option value="">Choose a role…</option>
        {roles.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      {value && (
        <p className="text-xs text-muted-foreground">
          Can: {roles.find((r) => r.id === value)?.permissions.map((p) => PERMISSION_LABEL[p]).join(', ')}
        </p>
      )}
    </div>
  );
}

// ── Staff ─────────────────────────────────────────────────────────────────────

function StaffTab({ roles, branches }: { roles: StaffRole[]; branches: Branch[] }) {
  const [staff, setStaff] = useState<TeamMember[] | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [scope, setScope] = useState<Scope>({ allBranches: false, branchIds: [] });
  const [inviting, setInviting] = useState(false);

  const [editing, setEditing] = useState<{ id: string; roleId: string; scope: Scope } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStaff(await teamApi.staff(showRemoved));
      setError(null);
    } catch (e) {
      setError(errText(e, 'Could not load your team.'));
      setStaff((s) => s ?? []);
    }
  }, [showRemoved]);

  useEffect(() => {
    void load();
  }, [load]);

  // One branch only: nothing to choose.
  useEffect(() => {
    if (branches.length === 1) setScope({ allBranches: false, branchIds: [branches[0].id] });
  }, [branches]);

  const sentNote = (who: string, emailSent: boolean) =>
    emailSent ? `Invite sent to ${who}. The link works for 14 days.` : `Invite saved for ${who}, but the email could not be sent. Try "Resend" later.`;

  async function invite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!email.trim() || !roleId) {
      setError('Enter their email and choose a role.');
      return;
    }
    if (!scope.allBranches && scope.branchIds.length === 0) {
      setError('Choose at least one branch, or all branches.');
      return;
    }
    setInviting(true);
    try {
      const out = await teamApi.invite({ email: email.trim(), roleId, ...scope });
      setNotice(sentNote(out.staff.email, out.emailSent));
      setEmail('');
      await load();
    } catch (err) {
      setError(errText(err, 'Could not send the invite.'));
    } finally {
      setInviting(false);
    }
  }

  async function act(id: string, fn: () => Promise<unknown>, ok?: string) {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (ok) setNotice(ok);
      await load();
      return true;
    } catch (err) {
      setError(errText(err, 'Something went wrong. Please try again.'));
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={invite} noValidate className="space-y-4 rounded-2xl border border-border bg-card p-6">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
          <Mail className="h-5 w-5 text-primary" aria-hidden="true" />
          Invite someone
        </h3>
        <p className="text-sm text-muted-foreground">
          They get an email with a link to join. If they already have a 4FG account, the business is added to it.
        </p>
        <Input
          label="Their email"
          id="team-email"
          type="email"
          value={email}
          onChange={setEmail}
          error={false}
          placeholder="name@example.com"
          classNames={{ root: 'w-full' }}
        />
        <RoleSelect roles={roles} value={roleId} onChange={setRoleId} id="team-role" />
        {branches.length > 1 && <ScopePicker branches={branches} value={scope} onChange={setScope} disabled={inviting} />}
        <Button type="submit" disabled={inviting}>
          {inviting ? 'Sending…' : 'Send invite'}
        </Button>
      </form>

      {error && <Alert text={error} />}
      {notice && <Alert text={notice} tone="ok" />}

      <div className="rounded-2xl border border-border bg-card p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold text-foreground">Your team</h3>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} />
            Show removed people
          </label>
        </div>

        {staff === null && <p className="text-sm text-muted-foreground">Loading…</p>}
        {staff?.length === 0 && <p className="text-sm text-muted-foreground">Nobody yet. Invite your first team member above.</p>}

        <ul className="divide-y divide-border">
          {staff?.map((m) => (
            <li key={m.id} className="space-y-3 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{m.name ?? m.email}</p>
                  {m.name && <p className="text-sm text-muted-foreground">{m.email}</p>}
                  <p className="text-sm text-muted-foreground">
                    {m.role.name} · {m.scope}
                  </p>
                  {m.lastActiveAt && m.status === 'ACTIVE' && (
                    <p className="text-xs text-muted-foreground">Last seen {new Date(m.lastActiveAt).toLocaleDateString()}</p>
                  )}
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS[m.status].className}`}>{STATUS[m.status].text}</span>
              </div>

              {editing?.id === m.id ? (
                <div className="space-y-3 rounded-xl border border-border p-4">
                  <RoleSelect roles={roles} value={editing.roleId} onChange={(roleId) => setEditing({ ...editing, roleId })} id={`role-${m.id}`} />
                  {branches.length > 1 && (
                    <ScopePicker branches={branches} value={editing.scope} onChange={(s) => setEditing({ ...editing, scope: s })} />
                  )}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyId === m.id}
                      onClick={async () => {
                        if (!editing.scope.allBranches && editing.scope.branchIds.length === 0) {
                          setError('Choose at least one branch, or all branches.');
                          return;
                        }
                        const ok = await act(
                          m.id,
                          () => teamApi.update(m.id, { roleId: editing.roleId, ...editing.scope }),
                          `${m.name ?? m.email} updated. It applies on their next action.`
                        );
                        if (ok) setEditing(null);
                      }}
                    >
                      Save
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : m.status === 'REVOKED' ? null : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setEditing({ id: m.id, roleId: m.role.id, scope: { allBranches: m.allBranches, branchIds: m.branches.map((b) => b.id) } })
                    }
                  >
                    Change role or branches
                  </Button>
                  {(m.status === 'INVITED' || m.status === 'EXPIRED') && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busyId === m.id}
                      onClick={() =>
                        act(m.id, async () => {
                          const out = await teamApi.resend(m.id);
                          setNotice(sentNote(out.staff.email, out.emailSent));
                        })
                      }
                    >
                      Resend invite
                    </Button>
                  )}
                  {confirmRemove === m.id ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === m.id}
                        onClick={() => act(m.id, () => teamApi.remove(m.id), `${m.name ?? m.email} no longer has access.`).then(() => setConfirmRemove(null))}
                      >
                        Confirm remove
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmRemove(null)}>
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button type="button" size="sm" variant="outline" onClick={() => setConfirmRemove(m.id)}>
                      Remove
                    </Button>
                  )}
                </div>
              )}
              {m.status === 'REVOKED' && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busyId === m.id}
                  onClick={() =>
                    act(m.id, async () => {
                      const out = await teamApi.invite({
                        email: m.email,
                        roleId: m.role.id,
                        allBranches: m.allBranches,
                        branchIds: m.branches.map((b) => b.id)
                      });
                      setNotice(sentNote(out.staff.email, out.emailSent));
                    })
                  }
                >
                  Invite again
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ── Roles ─────────────────────────────────────────────────────────────────────

type RoleDraft = { id: string | null; name: string; description: string; permissions: VendorPermission[] };

function RoleEditor({
  draft,
  catalogue,
  onChange,
  onSave,
  onCancel,
  saving
}: {
  draft: RoleDraft;
  catalogue: PermissionInfo[];
  onChange: (d: RoleDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const groups = useMemo(() => {
    const out = new Map<string, PermissionInfo[]>();
    for (const p of catalogue) out.set(p.group, [...(out.get(p.group) ?? []), p]);
    return [...out.entries()];
  }, [catalogue]);

  function toggle(p: PermissionInfo, on: boolean) {
    let next = on ? [...draft.permissions, p.key, ...p.implies] : draft.permissions.filter((k) => k !== p.key);
    // Turning off something another ticked permission needs turns that one off too.
    if (!on) next = next.filter((k) => !catalogue.find((c) => c.key === k)?.implies.includes(p.key));
    onChange({ ...draft, permissions: [...new Set(next)] });
  }

  return (
    <div className="space-y-4 rounded-2xl border border-primary/30 bg-card p-6">
      <h3 className="text-lg font-semibold text-foreground">{draft.id ? `Edit ${draft.name || 'role'}` : 'New role'}</h3>
      <Input
        label="Role name"
        id="role-name"
        type="text"
        value={draft.name}
        onChange={(v) => onChange({ ...draft, name: v })}
        error={false}
        placeholder="e.g. Cashier"
        classNames={{ root: 'w-full' }}
      />
      <Input
        label="What this person does (optional)"
        id="role-description"
        type="text"
        value={draft.description}
        onChange={(v) => onChange({ ...draft, description: v })}
        error={false}
        classNames={{ root: 'w-full' }}
      />
      <div className="space-y-4">
        {groups.map(([group, perms]) => (
          <fieldset key={group}>
            <legend className="mb-2 text-sm font-semibold text-foreground">{group}</legend>
            <div className="space-y-2">
              {perms.map((p) => (
                <label key={p.key} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={draft.permissions.includes(p.key)}
                    onChange={(e) => toggle(p, e.target.checked)}
                  />
                  <span>
                    <span className="font-medium text-foreground">{p.label}</span>
                    <span className="block text-xs text-muted-foreground">{p.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Only you can manage the team, the bank account, billing, the business profile, and adding or closing branches. No role can be
        given those.
      </p>
      {draft.id && <p className="text-xs text-muted-foreground">Changes apply to everyone with this role on their next action.</p>}
      <div className="flex gap-2">
        <Button type="button" disabled={saving} onClick={onSave}>
          {saving ? 'Saving…' : 'Save role'}
        </Button>
        <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function RolesTab({ roles, catalogue, reload }: { roles: StaffRole[]; catalogue: PermissionInfo[]; reload: () => Promise<void> }) {
  const [draft, setDraft] = useState<RoleDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!draft) return;
    setError(null);
    if (draft.name.trim().length < 2) return setError('Give the role a name.');
    if (draft.permissions.length === 0) return setError('Choose at least one thing this role can do.');
    setSaving(true);
    try {
      const input = { name: draft.name.trim(), description: draft.description.trim() || null, permissions: draft.permissions };
      if (draft.id) await teamApi.updateRole(draft.id, input);
      else await teamApi.createRole(input);
      setDraft(null);
      await reload();
    } catch (e) {
      setError(errText(e, 'Could not save the role.'));
    } finally {
      setSaving(false);
    }
  }

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusyId(id);
    setError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(errText(e, 'Something went wrong. Please try again.'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {draft ? (
        <RoleEditor draft={draft} catalogue={catalogue} onChange={setDraft} onSave={save} onCancel={() => setDraft(null)} saving={saving} />
      ) : (
        <Button type="button" onClick={() => setDraft({ id: null, name: '', description: '', permissions: [] })}>
          New role
        </Button>
      )}
      {error && <Alert text={error} />}

      <div className="grid gap-4 md:grid-cols-2">
        {roles.map((r) => (
          <div key={r.id} className="flex flex-col rounded-2xl border border-border bg-card p-5">
            <div className="flex items-start justify-between gap-2">
              <p className="flex items-center gap-2 font-semibold text-foreground">
                <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
                {r.name}
              </p>
              <span className="text-xs text-muted-foreground">
                {r.staffCount} {r.staffCount === 1 ? 'person' : 'people'}
              </span>
            </div>
            {r.description && <p className="mt-1 text-sm text-muted-foreground">{r.description}</p>}
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {r.permissions.map((p) => (
                <li key={p} className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs text-primary">
                  {PERMISSION_LABEL[p]}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setDraft({ id: r.id, name: r.name, description: r.description ?? '', permissions: r.permissions })}
              >
                Edit
              </Button>
              <Button type="button" size="sm" variant="secondary" disabled={busyId === r.id} onClick={() => act(r.id, () => teamApi.copyRole(r.id))}>
                Copy
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busyId === r.id || r.staffCount > 0}
                title={r.staffCount > 0 ? 'Give the people in this role another role first' : undefined}
                onClick={() => act(r.id, () => teamApi.removeRole(r.id))}
              >
                Remove
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Activity ──────────────────────────────────────────────────────────────────

/** Who on the team did what for the business, newest first (owner only). */
function ActivityTab() {
  const [entries, setEntries] = useState<TeamActivityEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [people, setPeople] = useState<TeamMember[]>([]);
  const [userId, setUserId] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    teamApi.staff(true).then(setPeople).catch(() => setPeople([]));
  }, []);

  useEffect(() => {
    setEntries(null);
    teamApi
      .activity({ userId: userId || undefined })
      .then((r) => {
        setEntries(r.entries);
        setNext(r.nextBefore);
        setError(null);
      })
      .catch((e) => {
        setError(errText(e, 'Could not load the activity.'));
        setEntries([]);
      });
  }, [userId]);

  async function more() {
    if (!next) return;
    setLoadingMore(true);
    try {
      const r = await teamApi.activity({ before: next, userId: userId || undefined });
      setEntries((e) => [...(e ?? []), ...r.entries]);
      setNext(r.nextBefore);
    } catch (e) {
      setError(errText(e, 'Could not load more.'));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-foreground">Activity</h3>
          <p className="text-sm text-muted-foreground">What your team did for the business: orders accepted, stock and prices changed, tickets opened.</p>
        </div>
        <div className="space-y-1">
          <label htmlFor="activity-person" className="block text-xs font-medium text-muted-foreground">
            Person
          </label>
          <select
            id="activity-person"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="">Everyone</option>
            {people
              .filter((p) => p.userId && p.name)
              .map((p) => (
                <option key={p.id} value={p.userId!}>
                  {p.name}
                </option>
              ))}
          </select>
        </div>
      </div>
      {error && <Alert text={error} />}
      {entries === null && <p className="text-sm text-muted-foreground">Loading…</p>}
      {entries?.length === 0 && !error && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
      <ul className="divide-y divide-border">
        {entries?.map((e) => (
          <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-sm">
            <span className="min-w-0">
              <span className="font-medium text-foreground">{e.actorName}</span>
              {e.asOwner && <span className="text-muted-foreground"> (you)</span>} <span className="text-foreground">{e.summary}</span>
            </span>
            <span className="text-xs text-muted-foreground">
              {new Date(e.createdAt).toLocaleString()}
              {e.client ? ` · ${e.client === 'app' ? 'app' : 'website'}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {next && (
        <Button type="button" size="sm" variant="secondary" disabled={loadingMore} onClick={more}>
          {loadingMore ? 'Loading…' : 'Show older'}
        </Button>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export function TeamManager() {
  const [tab, setTab] = useState<'staff' | 'roles' | 'activity'>('staff');
  const [roles, setRoles] = useState<StaffRole[] | null>(null);
  const [catalogue, setCatalogue] = useState<PermissionInfo[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadRoles = useCallback(async () => {
    setRoles(await teamApi.roles());
  }, []);

  useEffect(() => {
    Promise.all([loadRoles(), teamApi.permissions().then((p) => setCatalogue(p.permissions)), vendorApi.getBranches().then((b) => setBranches(b.branches))]).catch(
      (e) => setError(errText(e, 'Could not load your team.'))
    );
  }, [loadRoles]);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h2 className="mb-1 flex items-center gap-2 text-2xl font-bold text-foreground">
          <Users className="h-6 w-6 text-primary" aria-hidden="true" />
          Team
        </h2>
        <p className="text-sm text-muted-foreground">
          Add the people who help run your business. Each person gets a role (what they can do) and branches (where).
        </p>
      </div>

      <div className="flex gap-2" role="tablist" aria-label="Team">
        {(['staff', 'roles', 'activity'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              tab === t ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-muted text-muted-foreground hover:bg-muted/80'
            }`}
          >
            {t === 'staff' ? 'Staff' : t === 'roles' ? 'Roles' : 'Activity'}
          </button>
        ))}
      </div>

      {error && <Alert text={error} />}
      {roles === null && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {roles && tab === 'staff' && <StaffTab roles={roles} branches={branches} />}
      {roles && tab === 'roles' && <RolesTab roles={roles} catalogue={catalogue} reload={loadRoles} />}
      {tab === 'activity' && <ActivityTab />}
    </div>
  );
}
