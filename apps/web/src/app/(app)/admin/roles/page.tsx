'use client';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Plus, ShieldCheck } from 'lucide-react';
import { api, isAppPath } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Alert, EmptyState, LoadError, Modal, PageHead, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';

interface Role { id: string; name: string; description: string | null; landingPath: string; permissions: string[] }
interface Perm { code: string; group: string; description: string }

const GROUP_TITLES: Record<string, string> = {
  tickets: 'Tickets', ticketconfig: 'Ticket configuration', users: 'Users', roles: 'Roles', departments: 'Departments', hierarchy: 'Hierarchy',
  settings: 'Settings', sla: 'SLA', routing: 'Routing', ai: 'AI', apikeys: 'API keys', webhooks: 'Webhooks', kb: 'Knowledge base',
  notifications: 'Notifications', reports: 'Reports', audit: 'Audit',
};
const groupKey = (code: string) => code.split('.')[0] ?? code;
const groupTitle = (key: string) => GROUP_TITLES[key] ?? key.charAt(0).toUpperCase() + key.slice(1);

/** Permissions that open the admin area (the same ones the app's own access rules look at). */
const ADMIN_PERMS = ['users.view', 'settings.view', 'reports.view', 'roles.view'];
const LANDING_SUGGESTIONS = ['/customer', '/agent', '/manager', '/admin'];

/** A sensible landing page for a role, from what it is allowed to do. */
function suggestLanding(selected: ReadonlySet<string>): string {
  if (selected.has('tickets.view_all')) return '/agent';
  if (ADMIN_PERMS.some((p) => selected.has(p))) return '/admin';
  return '/customer';
}

/** Mirrors the server: a path inside this app. '//host' would leave the site and '/' alone is not a page, so users would be stranded. */
function landingProblem(p: string): string | null {
  if (!p.startsWith('/')) return 'Start with a single “/”, for example /agent.';
  if (p.startsWith('//')) return 'Do not start with “//”: that would point to another site.';
  if (p === '/') return '“/” on its own is not a page. Use something like /customer, /agent or /admin.';
  if (!isAppPath(p)) return 'Use only letters, digits and these characters: / _ - [ ]';
  return null;
}

export default function RolesPage() {
  const { can, session } = useAuth();
  const ui = useUi();
  const roles = useLoad(() => api<Role[]>('/admin/roles'));
  const perms = useLoad(() => api<Perm[]>('/permissions'));
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const held = useMemo(() => new Set(session?.permissions), [session?.permissions]);

  const manage = can('roles.manage');
  const permsReady = !!perms.data;
  const rows = roles.data?.data ?? [];

  async function remove(r: Role) {
    if (busyId) return;
    const yes = await ui.confirm({
      title: `Delete role “${r.name}”?`,
      body: 'This cannot be undone. Deleting fails if people still hold the role, so reassign them to another role first.',
      confirmLabel: 'Delete role', danger: true,
    });
    if (!yes) return;
    setBusyId(r.id);
    try { await api(`/admin/roles/${r.id}`, { method: 'DELETE' }); ui.ok(`Role “${r.name}” was deleted.`); roles.reload(); } catch (e) { ui.err(errorText(e)); } finally { setBusyId(null); }
  }

  const addButton = (
    <button className="primary" disabled={!permsReady} onClick={() => setEditing('new')} title={permsReady ? undefined : 'The permission list is not available yet'}>
      <Plus size={16} aria-hidden />Add role
    </button>
  );

  return (
    <>
      <PageHead title="Roles" sub="A role bundles permissions. Give people the roles they need, nothing more." action={manage ? addButton : undefined} />
      {perms.error && !perms.data && (
        <div style={{ marginBottom: 12 }}>
          <Alert>
            The permission list could not be loaded, so roles cannot be added or edited right now. {perms.error}{' '}
            <button className="sm" style={{ marginLeft: 8 }} disabled={perms.refreshing} onClick={() => perms.reload()}>{perms.refreshing && <Spinner size={14} />}Retry</button>
          </Alert>
        </div>
      )}
      {roles.error && roles.data && (
        <div style={{ marginBottom: 12 }}><Alert>{roles.error} <button className="sm" style={{ marginLeft: 8 }} disabled={roles.refreshing} onClick={() => roles.reload()}>Retry</button></Alert></div>
      )}
      {roles.error && !roles.data ? <LoadError message={roles.error} onRetry={() => roles.reload()} /> : (
        <div className="card tablewrap" aria-busy={roles.loading}>
          <table className="rtable">
            <caption className="sr-only">Roles</caption>
            <thead><tr><th scope="col">Role</th><th scope="col">Landing page</th><th scope="col">Permissions</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {roles.loading && <TableSkeleton cols={4} />}
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="cell-title"><strong>{r.name}</strong>{r.description && <div className="muted" style={{ fontWeight: 400, fontSize: 13.5 }}>{r.description}</div>}</td>
                  <td data-label="Landing page"><code>{r.landingPath}</code></td>
                  <td data-label="Permissions" className="num">{r.permissions.length}</td>
                  {manage ? (
                    <td data-label="Actions">
                      <div className="tbl-actions">
                        <button className="sm" aria-label={`Edit ${r.name}`} disabled={!permsReady || busyId === r.id} onClick={() => setEditing(r)}>Edit</button>
                        <button className="sm danger" aria-label={`Delete ${r.name}`} disabled={!!busyId} onClick={() => remove(r)}>{busyId === r.id && <Spinner size={14} />}Delete</button>
                      </div>
                    </td>
                  ) : <td className="cell-hide-mobile" />}
                </tr>
              ))}
            </tbody>
          </table>
          {!roles.loading && !roles.error && rows.length === 0 && (
            <EmptyState icon={<ShieldCheck size={22} />} title="No roles yet" action={manage ? addButton : undefined}>
              Create a role, choose its permissions, then assign it to people.
            </EmptyState>
          )}
        </div>
      )}
      {editing && perms.data && (
        <RoleForm role={editing === 'new' ? null : editing} perms={perms.data.data} held={held} onClose={() => setEditing(null)} onDone={() => { setEditing(null); roles.reload(); }} />
      )}
    </>
  );
}

function RoleForm({ role, perms, held, onClose, onDone }: { role: Role | null; perms: Perm[]; held: ReadonlySet<string>; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(role?.permissions ?? []));
  // a new role's landing page follows its permissions until the person types their own
  const [landing, setLanding] = useState(role?.landingPath ?? '');
  const [landingTouched, setLandingTouched] = useState(!!role);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const landingRef = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => {
    const out: { key: string; items: Perm[] }[] = [];
    for (const p of perms) {
      if (p.code.startsWith('tenants.')) continue; // platform-level, never granted to a tenant role
      const key = groupKey(p.code);
      const g = out.find((x) => x.key === key);
      if (g) g.items.push(p); else out.push({ key, items: [p] });
    }
    return out;
  }, [perms]);

  const suggested = suggestLanding(selected);
  const landingValue = landingTouched ? landing : suggested;
  const problem = landingProblem(landingValue);

  const toggle = (c: string) => setSelected((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const setMany = (codes: string[], on: boolean) => setSelected((s) => { const n = new Set(s); for (const c of codes) { if (on) n.add(c); else n.delete(c); } return n; });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (problem) { landingRef.current?.focus(); return; }
    setBusy(true); setError(null);
    const body = { name: name.trim(), description: description.trim() || null, landingPath: landingValue, permissions: [...selected] };
    try {
      await api(role ? `/admin/roles/${role.id}` : '/admin/roles', { method: role ? 'PATCH' : 'POST', body });
      ui.ok(role ? `Role “${body.name}” was saved.` : `Role “${body.name}” was created.`);
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  const listId = useId();
  return (
    <Modal title={role ? `Edit ${role.name}` : 'Add role'} onClose={onClose} wide>
      <form onSubmit={submit}>
        {error && <div style={{ marginBottom: 8 }}><Alert>{error}</Alert></div>}
        <div className="form-grid">
          <div><label htmlFor="rl-name">Name</label><input id="rl-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></div>
          <div><label htmlFor="rl-desc">Description <span className="opt muted">(optional)</span></label><input id="rl-desc" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} autoComplete="off" /></div>
        </div>
        <label htmlFor="rl-landing">Landing page after sign-in</label>
        <input id="rl-landing" ref={landingRef} required list={listId} value={landingValue} placeholder="/agent" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          aria-invalid={!!problem} aria-describedby={problem ? 'rl-landing-hint rl-landing-err' : 'rl-landing-hint'}
          onChange={(e) => { setLanding(e.target.value); setLandingTouched(true); }} />
        <datalist id={listId}>{LANDING_SUGGESTIONS.map((s) => <option key={s} value={s} />)}</datalist>
        <div id="rl-landing-hint" className="field-hint">
          Where people with this role start. It must be a page of this app, such as /customer, /agent or /admin: a single leading “/”, not just “/”, and only letters, digits and / _ - [ ].
          {!landingTouched && !role && ' Suggested from the permissions you choose.'}
          {landingTouched && landingValue !== suggested && !landingProblem(suggested) && (
            <> <button type="button" className="sm ghost" style={{ minHeight: 24, padding: '0 6px' }} onClick={() => setLandingTouched(false)}>Use suggested ({suggested})</button></>
          )}
        </div>
        {problem && <div id="rl-landing-err" className="field-err">{problem}</div>}

        <div className="row spread" style={{ marginTop: 18 }}>
          <h3 style={{ margin: 0 }}>Permissions</h3>
          <span className="muted" aria-live="polite">{selected.size} selected</span>
        </div>
        {groups.map((g) => (
          <PermGroup key={g.key} title={groupTitle(g.key)} items={g.items} selected={selected} held={held} onToggle={toggle} onSetMany={setMany} />
        ))}

        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy && <Spinner />}Save role</button>
        </div>
      </form>
    </Modal>
  );
}

function PermGroup({ title, items, selected, held, onToggle, onSetMany }: {
  title: string; items: Perm[]; selected: ReadonlySet<string>; held: ReadonlySet<string>; onToggle(code: string): void; onSetMany(codes: string[], on: boolean): void;
}) {
  const selectable = items.filter((p) => held.has(p.code));
  const chosen = selectable.filter((p) => selected.has(p.code)).length;
  const all = selectable.length > 0 && chosen === selectable.length;
  const inGroup = items.filter((p) => selected.has(p.code)).length;
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = chosen > 0 && !all; }, [chosen, all]);
  return (
    <fieldset style={{ marginTop: 14 }}>
      <legend>{title} <span className="muted" style={{ fontWeight: 400 }}>({inGroup} of {items.length})</span></legend>
      <label className="perm" style={{ fontWeight: 600, borderBottom: '1px solid var(--line)', borderRadius: 0 }}>
        <input ref={ref} type="checkbox" checked={all} disabled={selectable.length === 0} onChange={() => onSetMany(selectable.map((p) => p.code), !all)} />
        <span>Select all<span className="sr-only"> {title} permissions</span></span>
      </label>
      <div className="grid2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))' }}>
        {items.map((p) => {
          const mine = held.has(p.code);
          return (
            <label key={p.code} className="perm" style={{ alignItems: 'flex-start' }}>
              <input type="checkbox" style={{ marginTop: 2 }} checked={selected.has(p.code)} disabled={!mine && !selected.has(p.code)} onChange={() => onToggle(p.code)} />
              <span>
                <span>{p.description || p.code}</span>
                <span className="muted" style={{ display: 'block', fontSize: 12 }}><code>{p.code}</code>{!mine && ' · you do not hold this, so you cannot grant it'}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
