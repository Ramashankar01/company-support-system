'use client';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Users as UsersIcon } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Alert, EmptyState, LoadError, Modal, PageHead, Skeleton, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';

interface User { id: string; email: string; name: string; status: string; roleIds?: string[] }
interface Role { id: string; name: string }
type RolesState = 'ready' | 'loading' | 'hidden' | 'error';

const PAGE = 25;
const PASSWORD_RULE = 'At least 10 characters, with an upper-case letter, a lower-case letter and a digit.';

/** Mirrors the server's password policy so people hear about it before submitting. The server still enforces it. */
function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'The password needs at least 10 characters.';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return 'The password needs an upper-case letter, a lower-case letter and a digit.';
  return null;
}

export default function UsersPage() {
  const { can, session } = useAuth();
  const ui = useUi();
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<User | null>(null);
  const canSeeRoles = can('roles.view');
  const users = useLoad(() => api<User[]>(`/admin/users?limit=${PAGE}&offset=${page * PAGE}`), [page]);
  const roles = useLoad(() => (canSeeRoles ? api<Role[]>('/admin/roles') : Promise.resolve({ data: [] as Role[] })), [canSeeRoles]);

  const rows = users.data?.data ?? [];
  const total = users.data?.meta?.total ?? rows.length;
  const roleById = useMemo(() => new Map((roles.data?.data ?? []).map((r) => [r.id, r.name])), [roles.data]);
  const rolesState: RolesState = !canSeeRoles ? 'hidden' : roles.loading ? 'loading' : roles.error && !roles.data ? 'error' : 'ready';
  const org = session?.tenant?.name;
  const from = total === 0 ? 0 : page * PAGE + 1;
  const to = Math.min(total, page * PAGE + rows.length);

  // If the list shrank while someone was on its last page, step back instead of showing an empty page.
  useEffect(() => {
    if (users.data && rows.length === 0 && total > 0 && page > 0) setPage(Math.ceil(total / PAGE) - 1);
  }, [users.data, rows.length, total, page]);

  async function setStatus(u: User, status: 'active' | 'disabled') {
    if (busyId) return;
    if (status === 'disabled') {
      const yes = await ui.confirm({
        title: `Disable ${u.name}?`,
        body: `${u.name} will be signed out everywhere and will not be able to sign in until you enable the account again. Their tickets and history are kept.`,
        confirmLabel: 'Disable user', danger: true,
      });
      if (!yes) return;
    }
    setBusyId(u.id);
    try {
      await api(`/admin/users/${u.id}`, { method: 'PATCH', body: { status } });
      ui.ok(status === 'disabled' ? `${u.name} was disabled.` : `${u.name} was enabled.`);
      users.reload();
    } catch (e) { ui.err(errorText(e)); } finally { setBusyId(null); }
  }

  const sub = users.data ? `${total} ${total === 1 ? 'person' : 'people'}${org ? ` in ${org}` : ''}` : undefined;

  return (
    <>
      <PageHead title="Users" sub={sub}
        action={can('users.create') ? <button className="primary" onClick={() => setOpen(true)}><Plus size={16} aria-hidden />Add user</button> : undefined} />
      {users.error && users.data && (
        <div style={{ marginBottom: 12 }}><Alert>{users.error} <button className="sm" style={{ marginLeft: 8 }} disabled={users.refreshing} onClick={() => users.reload()}>Retry</button></Alert></div>
      )}
      {users.error && !users.data ? <LoadError message={users.error} onRetry={() => users.reload()} /> : (
        <>
          <div className="card tablewrap" aria-busy={users.loading}>
            <table className="rtable">
              <caption className="sr-only">People in your organization</caption>
              <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Roles</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {users.loading && <TableSkeleton cols={5} />}
                {rows.map((u) => {
                  const self = u.id === session?.user.id;
                  const canEdit = can('users.edit');
                  const canToggle = canEdit && !self;
                  return (
                    <tr key={u.id}>
                      <td className="cell-title">{u.name}{self && <span className="badge brand" style={{ marginLeft: 8 }}>You</span>}</td>
                      <td data-label="Email" style={{ overflowWrap: 'anywhere' }}>{u.email}</td>
                      <td data-label="Roles"><RoleCell ids={u.roleIds} byId={roleById} state={rolesState} /></td>
                      <td data-label="Status"><span className={`badge ${u.status === 'active' ? 'ok' : 'bad'}`}>{u.status === 'active' ? 'Active' : 'Disabled'}</span></td>
                      {canEdit ? (
                        <td data-label="Actions">
                          <div className="tbl-actions">
                            <button className="sm" aria-label={`Edit ${u.name}`} disabled={!!busyId} onClick={() => setEditing(u)}>Edit</button>
                            {!canToggle ? null : u.status === 'active'
                              ? <button className="sm danger" aria-label={`Disable ${u.name}`} disabled={!!busyId} onClick={() => setStatus(u, 'disabled')}>{busyId === u.id && <Spinner size={14} />}Disable</button>
                              : <button className="sm" aria-label={`Enable ${u.name}`} disabled={!!busyId} onClick={() => setStatus(u, 'active')}>{busyId === u.id && <Spinner size={14} />}Enable</button>}
                          </div>
                        </td>
                      ) : <td className="cell-hide-mobile" />}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!users.loading && !users.error && rows.length === 0 && (
              <EmptyState icon={<UsersIcon size={22} />} title="No users yet"
                action={can('users.create') ? <button className="primary" onClick={() => setOpen(true)}><Plus size={16} aria-hidden />Add the first user</button> : undefined}>
                People you add here can sign in and use the roles you give them.
              </EmptyState>
            )}
          </div>
          {total > 0 && (
            <div className="row spread mt">
              <span className="muted" aria-live="polite">Showing {from}–{to} of {total}</span>
              {total > PAGE && (
                <div className="row">
                  <button disabled={page === 0 || users.loading} onClick={() => setPage(page - 1)}>Previous</button>
                  <button disabled={(page + 1) * PAGE >= total || users.loading} onClick={() => setPage(page + 1)}>Next</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {open && <AddUser roles={roles.data?.data ?? []} rolesState={rolesState} onClose={() => setOpen(false)} onDone={() => { setOpen(false); users.reload(); }} />}
      {editing && <EditUser user={editing} self={editing.id === session?.user.id} roles={roles.data?.data ?? []} rolesState={rolesState} onClose={() => setEditing(null)} onDone={() => { setEditing(null); users.reload(); }} />}
    </>
  );
}

/** Role names for one person. Never a stuck placeholder: without roles.view (or if the roles failed to load) it shows a dash. */
function RoleCell({ ids, byId, state }: { ids?: string[]; byId: Map<string, string>; state: RolesState }) {
  if (!ids) return <span className="muted">—</span>;
  if (ids.length === 0) return <span className="badge warn" title="This person cannot see anything until they are given a role">No role</span>;
  if (state === 'hidden') return <span className="muted">—<span className="sr-only"> role names are not available to you</span></span>;
  if (state === 'loading') return <Skeleton w={90} />;
  const names = ids.map((id) => byId.get(id)).filter((n): n is string => !!n);
  return names.length ? <>{names.join(', ')}</> : <span className="muted">—<span className="sr-only"> role names could not be loaded</span></span>;
}

function AddUser({ roles, rolesState, onClose, onDone }: { roles: Role[]; rolesState: RolesState; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const [f, setF] = useState({ name: '', email: '', password: '', roleId: '' });
  const [error, setError] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(f.password);
    if (problem) { setPwError(problem); return; }
    setBusy(true); setError(null);
    try {
      await api('/admin/users', { method: 'POST', body: { name: f.name.trim(), email: f.email.trim(), password: f.password, roleIds: f.roleId ? [f.roleId] : [] } });
      ui.ok(`${f.name.trim()} was added.`);
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  const roleHint = rolesState === 'ready'
    ? (f.roleId ? 'They get exactly the permissions this role grants.' : 'Without a role, this person can sign in but cannot see or do anything. Choose a role unless you plan to assign one later.')
    : rolesState === 'loading' ? 'Loading roles…'
    : rolesState === 'hidden' ? 'You cannot view roles, so this person is created without one and cannot see anything until a role is assigned.'
    : 'The roles could not be loaded, so this person is created without one and cannot see anything until a role is assigned.';

  return (
    <Modal title="Add user" onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div style={{ marginBottom: 8 }}><Alert>{error}</Alert></div>}
        <label htmlFor="au-name">Name</label>
        <input id="au-name" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" />
        <label htmlFor="au-email">Email</label>
        <input id="au-email" type="email" required maxLength={254} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" />
        <label htmlFor="au-pw">Temporary password</label>
        <input id="au-pw" type="password" required minLength={10} value={f.password} autoComplete="new-password"
          aria-invalid={!!pwError} aria-describedby={pwError ? 'au-pw-hint au-pw-err' : 'au-pw-hint'}
          onChange={(e) => { setF({ ...f, password: e.target.value }); setPwError(null); }} />
        <div id="au-pw-hint" className="field-hint">{PASSWORD_RULE}</div>
        {pwError && <div id="au-pw-err" className="field-err" role="alert">{pwError}</div>}
        <label htmlFor="au-role">Role</label>
        <select id="au-role" value={f.roleId} disabled={rolesState !== 'ready'} aria-describedby="au-role-hint" onChange={(e) => setF({ ...f, roleId: e.target.value })}>
          <option value="">No role</option>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <div id="au-role-hint" className="field-hint" style={rolesState !== 'loading' && !f.roleId ? { color: 'var(--warn)' } : undefined}>{roleHint}</div>
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy && <Spinner />}Create user</button>
        </div>
      </form>
    </Modal>
  );
}

/** Change a person's name or roles, or set a new password. Roles are only editable by someone who can see the role list, and never for yourself (you could lock yourself out). */
function EditUser({ user, self, roles, rolesState, onClose, onDone }: { user: User; self: boolean; roles: Role[]; rolesState: RolesState; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const [name, setName] = useState(user.name);
  const [roleIds, setRoleIds] = useState<string[]>(user.roleIds ?? []);
  const [password, setPassword] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rolesEditable = rolesState === 'ready' && !self;
  const sameRoles = roleIds.length === (user.roleIds ?? []).length && roleIds.every((r) => (user.roleIds ?? []).includes(r));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    if (name.trim() !== user.name) body.name = name.trim();
    if (rolesEditable && !sameRoles) body.roleIds = roleIds;
    if (password) {
      const problem = passwordProblem(password);
      if (problem) { setPwError(problem); return; }
      body.password = password;
    }
    if (Object.keys(body).length === 0) { onClose(); return; }
    setBusy(true); setError(null);
    try {
      await api(`/admin/users/${user.id}`, { method: 'PATCH', body });
      ui.ok(body.password ? `${user.name} was updated and signed out of all devices.` : `${user.name} was updated.`);
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  return (
    <Modal title={`Edit ${user.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div style={{ marginBottom: 8 }}><Alert>{error}</Alert></div>}
        <label htmlFor="eu-name">Name</label>
        <input id="eu-name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        <div className="field-hint">Email: {user.email} (cannot be changed here)</div>

        <fieldset>
          <legend>Roles</legend>
          {rolesState === 'hidden' && <div className="field-hint">You cannot view roles, so you cannot change them.</div>}
          {rolesState === 'loading' && <Skeleton w="60%" />}
          {rolesState === 'error' && <div className="field-hint">The roles could not be loaded.</div>}
          {self && rolesState === 'ready' && <div className="field-hint">You cannot change your own roles. Ask another administrator.</div>}
          {rolesState === 'ready' && roles.map((r) => (
            <label key={r.id} className="perm">
              <input type="checkbox" disabled={!rolesEditable} checked={roleIds.includes(r.id)} onChange={(e) => setRoleIds(e.target.checked ? [...roleIds, r.id] : roleIds.filter((x) => x !== r.id))} />{r.name}
            </label>
          ))}
          {rolesEditable && roleIds.length === 0 && <div className="field-hint" style={{ color: 'var(--warn)' }}>With no role this person can sign in but cannot see or do anything.</div>}
        </fieldset>

        <label htmlFor="eu-pw">Set a new password <span className="opt muted">(optional)</span></label>
        <input id="eu-pw" type="password" value={password} autoComplete="new-password" aria-invalid={!!pwError} aria-describedby={pwError ? 'eu-pw-hint eu-pw-err' : 'eu-pw-hint'}
          onChange={(e) => { setPassword(e.target.value); setPwError(null); }} />
        <div id="eu-pw-hint" className="field-hint">{PASSWORD_RULE} Setting one signs them out of every device.</div>
        {pwError && <div id="eu-pw-err" className="field-err" role="alert">{pwError}</div>}

        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy && <Spinner />}Save changes</button>
        </div>
      </form>
    </Modal>
  );
}
