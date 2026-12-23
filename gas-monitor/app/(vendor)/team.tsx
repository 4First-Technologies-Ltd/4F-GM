import React, { useCallback, useMemo, useState } from 'react';
import { TourTarget, useAutoTour } from '@/components/tour/TourTarget';
import { ScreenHelpButton } from '@/components/tour/ScreenHelpButton';
import {
  ActivityIndicator, Alert, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect } from 'expo-router';
import { IconSymbol } from '@/components/ui/icon-symbol';
import {
  teamApi, vendorApi,
  type Branch, type PermissionInfo, type StaffRole, type TeamActivityEntry, type TeamMember, type VendorPermission,
} from '@/lib/api';
import { PERMISSION_LABEL } from '@/lib/vendorAccess';
import { useDrawer } from './_layout';

/**
 * The owner's team (vendor staff roles; website twin: gas-monitor-web-v2
 * components/vendor/TeamManager.tsx). Staff: invite with a role and branches, change,
 * resend, remove. Roles: edit, copy, create, remove. Activity: who did what. Owner only on
 * the server too; staff never see customers' names or emails.
 */

const C = {
  bg: '#EDF7ED', card: '#FFFFFF', surface: '#F5FBF5', border: '#E0EEE0', text: '#1A2E1A',
  muted: '#7A9A7A', accent: '#2D7450', accentLight: '#E8F5E8', red: '#D32F2F', amber: '#B45309', amberLight: '#FEF3E2',
};

const STATUS: Record<TeamMember['status'], { text: string; color: string; bg: string }> = {
  ACTIVE: { text: 'Active', color: C.accent, bg: C.accentLight },
  INVITED: { text: 'Invited', color: '#1D4ED8', bg: '#E0ECFF' },
  EXPIRED: { text: 'Invite expired', color: C.amber, bg: C.amberLight },
  REVOKED: { text: 'Removed', color: C.muted, bg: C.surface },
};

type Scope = { allBranches: boolean; branchIds: string[] };

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function Chip({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <TouchableOpacity onPress={onPress} style={[s.chip, on && s.chipOn]} activeOpacity={0.8}>
      <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
    </TouchableOpacity>
  );
}

function RolePicker({ roles, value, onChange }: { roles: StaffRole[]; value: string; onChange: (id: string) => void }) {
  const chosen = roles.find((r) => r.id === value);
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>Role</Text>
      <View style={s.chips}>
        {roles.map((r) => (
          <Chip key={r.id} on={r.id === value} label={r.name} onPress={() => onChange(r.id)} />
        ))}
      </View>
      {chosen && <Text style={s.small}>Can: {chosen.permissions.map((p) => PERMISSION_LABEL[p]).join(', ')}</Text>}
    </View>
  );
}

function ScopePicker({ branches, value, onChange }: { branches: Branch[]; value: Scope; onChange: (s: Scope) => void }) {
  if (branches.length <= 1) return null;
  return (
    <View style={{ gap: 6 }}>
      <View style={s.rowBetween}>
        <Text style={s.label}>All branches (including new ones)</Text>
        <Switch value={value.allBranches} onValueChange={(v) => onChange({ allBranches: v, branchIds: v ? [] : value.branchIds })} trackColor={{ true: C.accent }} />
      </View>
      {!value.allBranches && (
        <View style={s.chips}>
          {branches.map((b) => (
            <Chip
              key={b.id}
              on={value.branchIds.includes(b.id)}
              label={b.isActive ? b.name : `${b.name} (closed)`}
              onPress={() =>
                onChange({
                  allBranches: false,
                  branchIds: value.branchIds.includes(b.id) ? value.branchIds.filter((x) => x !== b.id) : [...value.branchIds, b.id],
                })
              }
            />
          ))}
        </View>
      )}
    </View>
  );
}

// ── Staff ─────────────────────────────────────────────────────────────────────

function StaffSection({ roles, branches, staff, reload }: { roles: StaffRole[]; branches: Branch[]; staff: TeamMember[]; reload: () => Promise<void> }) {
  const single: Scope = { allBranches: false, branchIds: branches.length === 1 ? [branches[0].id] : [] };
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [scope, setScope] = useState<Scope>(single);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; roleId: string; scope: Scope } | null>(null);

  const sentNote = (who: string, emailSent: boolean) =>
    emailSent ? `Invite sent to ${who}. The link works for 14 days.` : `Invite saved for ${who}, but the email could not be sent. Try "Resend" later.`;
  const scopeOk = (sc: Scope) => sc.allBranches || sc.branchIds.length > 0;

  async function act(key: string, fn: () => Promise<string | void>) {
    setBusy(key);
    try {
      const note = await fn();
      await reload();
      if (note) Alert.alert('Done', note);
      return true;
    } catch (e) {
      Alert.alert('That did not work', errText(e, 'Please try again.'));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function invite() {
    if (!/\S+@\S+\.\S+/.test(email.trim()) || !roleId) return Alert.alert('Almost there', 'Enter their email and choose a role.');
    if (!scopeOk(scope)) return Alert.alert('Branches', 'Choose at least one branch, or all branches.');
    const ok = await act('invite', async () => {
      const out = await teamApi.invite({ email: email.trim(), roleId, ...scope });
      return sentNote(out.staff.email, out.emailSent);
    });
    if (ok) setEmail('');
  }

  return (
    <View style={{ gap: 12 }}>
      <View style={s.card}>
        <Text style={s.cardTitle}>Invite someone</Text>
        <Text style={s.small}>They get an email with a link to join. If they already have a 4FG account, the business is added to it.</Text>
        <TextInput
          style={s.input}
          value={email}
          onChangeText={setEmail}
          placeholder="Their email"
          placeholderTextColor={C.muted}
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <RolePicker roles={roles} value={roleId} onChange={setRoleId} />
        <ScopePicker branches={branches} value={scope} onChange={setScope} />
        <TouchableOpacity style={[s.btn, busy === 'invite' && { opacity: 0.7 }]} onPress={invite} disabled={busy === 'invite'}>
          {busy === 'invite' ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnText}>Send invite</Text>}
        </TouchableOpacity>
      </View>

      {staff.length === 0 && <Text style={s.muted}>Nobody yet. Invite your first team member above.</Text>}
      {staff.map((m) => (
        <View key={m.id} style={s.card}>
          <View style={s.rowBetween}>
            <Text style={[s.cardTitle, { flex: 1 }]}>{m.name ?? m.email}</Text>
            <View style={[s.pill, { backgroundColor: STATUS[m.status].bg }]}>
              <Text style={[s.pillText, { color: STATUS[m.status].color }]}>{STATUS[m.status].text}</Text>
            </View>
          </View>
          {!!m.name && <Text style={s.muted}>{m.email}</Text>}
          <Text style={s.muted}>{m.role.name} · {m.scope}</Text>

          {editing?.id === m.id ? (
            <View style={{ gap: 10, marginTop: 6 }}>
              <RolePicker roles={roles} value={editing.roleId} onChange={(roleId) => setEditing({ ...editing, roleId })} />
              <ScopePicker branches={branches} value={editing.scope} onChange={(sc) => setEditing({ ...editing, scope: sc })} />
              <View style={s.row}>
                <TouchableOpacity
                  style={s.btnSmall}
                  disabled={busy === m.id}
                  onPress={async () => {
                    if (!scopeOk(editing.scope)) return Alert.alert('Branches', 'Choose at least one branch, or all branches.');
                    const ok = await act(m.id, async () => {
                      await teamApi.update(m.id, { roleId: editing.roleId, ...editing.scope });
                      return `${m.name ?? m.email} updated. It applies on their next action.`;
                    });
                    if (ok) setEditing(null);
                  }}
                >
                  <Text style={s.btnText}>Save</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.btnSmall, s.btnGhost]} onPress={() => setEditing(null)}>
                  <Text style={s.btnGhostText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View style={[s.row, { marginTop: 6 }]}>
              <TouchableOpacity
                style={[s.btnSmall, s.btnGhost]}
                onPress={() => setEditing({ id: m.id, roleId: m.role.id, scope: { allBranches: m.allBranches, branchIds: m.branches.map((b) => b.id) } })}
              >
                <Text style={s.btnGhostText}>Change</Text>
              </TouchableOpacity>
              {(m.status === 'INVITED' || m.status === 'EXPIRED') && (
                <TouchableOpacity
                  style={[s.btnSmall, s.btnGhost]}
                  disabled={busy === m.id}
                  onPress={() => act(m.id, async () => {
                    const out = await teamApi.resend(m.id);
                    return sentNote(out.staff.email, out.emailSent);
                  })}
                >
                  <Text style={s.btnGhostText}>Resend</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[s.btnSmall, s.btnGhost]}
                onPress={() =>
                  Alert.alert('Remove access?', `${m.name ?? m.email} will no longer be able to work for your business.`, [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Remove', style: 'destructive', onPress: () => void act(m.id, async () => { await teamApi.remove(m.id); }) },
                  ])
                }
              >
                <Text style={[s.btnGhostText, { color: C.red }]}>Remove</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      ))}
    </View>
  );
}

// ── Roles ─────────────────────────────────────────────────────────────────────

type Draft = { id: string | null; name: string; description: string; permissions: VendorPermission[] };

function RolesSection({ roles, catalogue, reload }: { roles: StaffRole[]; catalogue: PermissionInfo[]; reload: () => Promise<void> }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const groups = useMemo(() => {
    const out = new Map<string, PermissionInfo[]>();
    for (const p of catalogue) out.set(p.group, [...(out.get(p.group) ?? []), p]);
    return [...out.entries()];
  }, [catalogue]);

  function toggle(p: PermissionInfo, on: boolean) {
    if (!draft) return;
    let next = on ? [...draft.permissions, p.key, ...p.implies] : draft.permissions.filter((k) => k !== p.key);
    // Turning off something another ticked permission needs turns that one off too.
    if (!on) next = next.filter((k) => !catalogue.find((c) => c.key === k)?.implies.includes(p.key));
    setDraft({ ...draft, permissions: [...new Set(next)] });
  }

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try {
      await fn();
      await reload();
      return true;
    } catch (e) {
      Alert.alert('That did not work', errText(e, 'Please try again.'));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!draft) return;
    if (draft.name.trim().length < 2) return Alert.alert('Name needed', 'Give the role a name.');
    if (draft.permissions.length === 0) return Alert.alert('Permissions', 'Choose at least one thing this role can do.');
    const ok = await act('save', () =>
      teamApi.saveRole(draft.id, { name: draft.name.trim(), description: draft.description.trim() || null, permissions: draft.permissions }),
    );
    if (ok) setDraft(null);
  }

  if (draft) {
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>{draft.id ? `Edit ${draft.name}` : 'New role'}</Text>
        <TextInput style={s.input} value={draft.name} onChangeText={(v) => setDraft({ ...draft, name: v })} placeholder="Role name, e.g. Cashier" placeholderTextColor={C.muted} />
        <TextInput style={s.input} value={draft.description} onChangeText={(v) => setDraft({ ...draft, description: v })} placeholder="What this person does (optional)" placeholderTextColor={C.muted} />
        {groups.map(([group, perms]) => (
          <View key={group} style={{ gap: 6, marginTop: 6 }}>
            <Text style={s.label}>{group}</Text>
            {perms.map((p) => (
              <View key={p.key} style={s.permRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.permLabel}>{p.label}</Text>
                  <Text style={s.small}>{p.description}</Text>
                </View>
                <Switch value={draft.permissions.includes(p.key)} onValueChange={(v) => toggle(p, v)} trackColor={{ true: C.accent }} />
              </View>
            ))}
          </View>
        ))}
        <Text style={s.small}>
          Only you can manage the team, the bank account, billing, the business profile, and adding or closing branches.
        </Text>
        <View style={s.row}>
          <TouchableOpacity style={s.btnSmall} onPress={save} disabled={busy === 'save'}>
            {busy === 'save' ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnText}>Save role</Text>}
          </TouchableOpacity>
          <TouchableOpacity style={[s.btnSmall, s.btnGhost]} onPress={() => setDraft(null)}>
            <Text style={s.btnGhostText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      <TouchableOpacity style={s.btn} onPress={() => setDraft({ id: null, name: '', description: '', permissions: [] })}>
        <Text style={s.btnText}>New role</Text>
      </TouchableOpacity>
      {roles.map((r) => (
        <View key={r.id} style={s.card}>
          <View style={s.rowBetween}>
            <Text style={[s.cardTitle, { flex: 1 }]}>{r.name}</Text>
            <Text style={s.small}>{r.staffCount} {r.staffCount === 1 ? 'person' : 'people'}</Text>
          </View>
          {!!r.description && <Text style={s.muted}>{r.description}</Text>}
          <View style={s.chips}>
            {r.permissions.map((p) => (
              <View key={p} style={s.tag}><Text style={s.tagText}>{PERMISSION_LABEL[p]}</Text></View>
            ))}
          </View>
          <View style={[s.row, { marginTop: 6 }]}>
            <TouchableOpacity style={[s.btnSmall, s.btnGhost]} onPress={() => setDraft({ id: r.id, name: r.name, description: r.description ?? '', permissions: r.permissions })}>
              <Text style={s.btnGhostText}>Edit</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.btnSmall, s.btnGhost]} disabled={busy === r.id} onPress={() => act(r.id, () => teamApi.copyRole(r.id))}>
              <Text style={s.btnGhostText}>Copy</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.btnSmall, s.btnGhost, r.staffCount > 0 && { opacity: 0.4 }]}
              disabled={busy === r.id || r.staffCount > 0}
              onPress={() => act(r.id, () => teamApi.removeRole(r.id))}
            >
              <Text style={[s.btnGhostText, { color: C.red }]}>Remove</Text>
            </TouchableOpacity>
          </View>
          {r.staffCount > 0 && <Text style={s.small}>Give the people in this role another role before removing it.</Text>}
        </View>
      ))}
    </View>
  );
}

// ── Activity ──────────────────────────────────────────────────────────────────

function ActivitySection({ entries, next, onMore, loadingMore }: { entries: TeamActivityEntry[]; next: string | null; onMore: () => void; loadingMore: boolean }) {
  return (
    <View style={s.card}>
      <Text style={s.small}>What your team did for the business: orders accepted, stock and prices changed, tickets opened.</Text>
      {entries.length === 0 && <Text style={s.muted}>Nothing yet.</Text>}
      {entries.map((e) => (
        <View key={e.id} style={s.activityRow}>
          <Text style={s.line}>
            <Text style={{ fontWeight: '700' }}>{e.actorName}</Text>
            {e.asOwner ? ' (you)' : ''} {e.summary}
          </Text>
          <Text style={s.small}>
            {new Date(e.createdAt).toLocaleString()}
            {e.client ? ` · ${e.client === 'app' ? 'app' : 'website'}` : ''}
          </Text>
        </View>
      ))}
      {next && (
        <TouchableOpacity style={[s.btnSmall, s.btnGhost, { alignSelf: 'flex-start' }]} onPress={onMore} disabled={loadingMore}>
          <Text style={s.btnGhostText}>{loadingMore ? 'Loading…' : 'Show older'}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ── Screen ────────────────────────────────────────────────────────────────────

export default function TeamScreen() {
  const { openDrawer } = useDrawer();
  const [tab, setTab] = useState<'staff' | 'roles' | 'activity'>('staff');
  useAutoTour('vendor.team');
  const [roles, setRoles] = useState<StaffRole[] | null>(null);
  const [catalogue, setCatalogue] = useState<PermissionInfo[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [staff, setStaff] = useState<TeamMember[]>([]);
  const [activity, setActivity] = useState<{ entries: TeamActivityEntry[]; next: string | null }>({ entries: [], next: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const reloadRoles = useCallback(async () => setRoles(await teamApi.roles()), []);
  const reloadStaff = useCallback(async () => {
    setStaff(await teamApi.staff());
    setRoles(await teamApi.roles()); // staff counts change with it
  }, []);
  const reloadActivity = useCallback(async () => {
    const r = await teamApi.activity();
    setActivity({ entries: r.entries, next: r.nextBefore });
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [r, p, b, st, a] = await Promise.all([
        teamApi.roles(),
        teamApi.permissions(),
        vendorApi.getBranches(),
        teamApi.staff(),
        teamApi.activity(),
      ]);
      setRoles(r);
      setCatalogue(p.permissions);
      setBranches(b.branches);
      setStaff(st);
      setActivity({ entries: a.entries, next: a.nextBefore });
      setError('');
    } catch (e) {
      setError(errText(e, 'Could not load your team.'));
      setRoles((x) => x ?? []);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void loadAll(); }, [loadAll]));

  async function more() {
    if (!activity.next) return;
    setLoadingMore(true);
    try {
      const r = await teamApi.activity(activity.next);
      setActivity((a) => ({ entries: [...a.entries, ...r.entries], next: r.nextBefore }));
    } catch (e) {
      Alert.alert('Could not load more', errText(e, 'Please try again.'));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={s.header}>
        <TouchableOpacity style={s.menuBtn} onPress={openDrawer} activeOpacity={0.7}>
          <IconSymbol name="line.3.horizontal" size={22} color={C.accent} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.headerTitle}>Team</Text>
          <Text style={s.headerSub}>Who helps run your business, and what they can do</Text>
        </View>
        <ScreenHelpButton tourId="vendor.team" />
      </View>
      <TourTarget id="team.tabs" style={s.segments}>
        {(['staff', 'roles', 'activity'] as const).map((t) => (
          <TouchableOpacity key={t} style={[s.segment, tab === t && s.segmentOn]} onPress={() => setTab(t)}>
            <Text style={[s.segmentText, tab === t && { color: '#fff' }]}>{t === 'staff' ? 'Staff' : t === 'roles' ? 'Roles' : 'Activity'}</Text>
          </TouchableOpacity>
        ))}
      </TourTarget>
      <ScrollView
        contentContainerStyle={s.body}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void loadAll(); }} />}
      >
        {!!error && <Text style={[s.muted, { color: C.red }]}>{error}</Text>}
        {roles === null ? (
          <ActivityIndicator color={C.accent} />
        ) : tab === 'staff' ? (
          <StaffSection roles={roles} branches={branches} staff={staff} reload={reloadStaff} />
        ) : tab === 'roles' ? (
          <RolesSection roles={roles} catalogue={catalogue} reload={reloadRoles} />
        ) : (
          <ActivitySection entries={activity.entries} next={activity.next} onMore={more} loadingMore={loadingMore} />
        )}
        {tab === 'activity' && (
          <TouchableOpacity onPress={() => void reloadActivity()}>
            <Text style={[s.small, { color: C.accent, fontWeight: '700' }]}>Refresh</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8 },
  menuBtn: { width: 44, height: 44, borderRadius: 13, backgroundColor: C.accentLight, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: C.text, fontSize: 20, fontWeight: '800', letterSpacing: -0.4 },
  headerSub: { color: C.muted, fontSize: 12, marginTop: 1 },
  segments: { flexDirection: 'row', gap: 8, paddingHorizontal: 20, paddingBottom: 4 },
  segment: { flex: 1, paddingVertical: 9, borderRadius: 10, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, alignItems: 'center' },
  segmentOn: { backgroundColor: C.accent, borderColor: C.accent },
  segmentText: { fontSize: 13, fontWeight: '700', color: C.text },
  body: { padding: 16, gap: 12, paddingBottom: 48 },
  card: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: C.text },
  label: { fontSize: 13, fontWeight: '700', color: C.text },
  muted: { fontSize: 13, color: C.muted },
  small: { fontSize: 12, color: C.muted, lineHeight: 17 },
  line: { fontSize: 14, color: C.text },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { fontSize: 12, color: C.text },
  chipTextOn: { color: '#fff', fontWeight: '700' },
  tag: { backgroundColor: C.accentLight, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  tagText: { fontSize: 11, color: C.accent, fontWeight: '600' },
  input: { borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 12, fontSize: 14, color: C.text, backgroundColor: C.surface },
  btn: { backgroundColor: C.accent, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  btnSmall: { backgroundColor: C.accent, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
  btnGhost: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  btnGhostText: { color: C.text, fontWeight: '600', fontSize: 13 },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
  permRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  permLabel: { fontSize: 14, fontWeight: '600', color: C.text },
  activityRow: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 8, gap: 2 },
});
