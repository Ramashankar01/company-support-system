'use client';
import { useMemo, useState, type FormEvent } from 'react';
import { Building2, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Alert, EmptyState, LoadError, Modal, PageHead, Skeleton, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';

interface Dept { id: string; name: string; code: string; description: string | null; managerId: string | null; status: string; memberCount: number }
interface User { id: string; name: string; email: string; status: string }
interface Level { id: string; name: string }
interface Member { userId: string; levelId: string | null }

/** People are listed 200 at a time by the API; names are needed for managers and members, so fetch every page (bounded). */
async function loadAllUsers(): Promise<{ data: User[] }> {
  const out: User[] = [];
  let total = Infinity;
  for (let offset = 0; offset < total && offset < 5000; offset += 200) {
    const r = await api<User[]>(`/admin/users?limit=200&offset=${offset}`);
    out.push(...r.data);
    total = r.meta?.total ?? out.length;
    if (r.data.length === 0) break;
  }
  return { data: out };
}

const NO_USERS = Promise.resolve({ data: [] as User[] });

export default function DepartmentsPage() {
  const { can } = useAuth();
  const ui = useUi();
  const canSeeUsers = can('users.view');
  const depts = useLoad(() => api<Dept[]>('/admin/departments'));
  const users = useLoad(() => (canSeeUsers ? loadAllUsers() : NO_USERS), [canSeeUsers]);
  const [editing, setEditing] = useState<Dept | 'new' | null>(null);
  const [members, setMembers] = useState<Dept | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const manage = can('departments.manage');
  const userList = useMemo(() => users.data?.data ?? [], [users.data]);
  const userById = useMemo(() => new Map(userList.map((u) => [u.id, u])), [userList]);
  const rows = depts.data?.data ?? [];

  async function remove(d: Dept) {
    if (busyId) return;
    const yes = await ui.confirm({
      title: `Delete department “${d.name}”?`,
      body: `Its ${d.memberCount === 1 ? '1 member assignment is' : `${d.memberCount} member assignments are`} removed. The people themselves are not affected. This cannot be undone.`,
      confirmLabel: 'Delete department', danger: true,
    });
    if (!yes) return;
    setBusyId(d.id);
    try { await api(`/admin/departments/${d.id}`, { method: 'DELETE' }); ui.ok(`Department “${d.name}” was deleted.`); depts.reload(); } catch (e) { ui.err(errorText(e)); } finally { setBusyId(null); }
  }

  const addButton = <button className="primary" onClick={() => setEditing('new')}><Plus size={16} aria-hidden />Add department</button>;

  return (
    <>
      <PageHead title="Departments" sub="Teams that tickets can be routed to, each with an optional manager and members." action={manage ? addButton : undefined} />
      {depts.error && depts.data && (
        <div style={{ marginBottom: 12 }}><Alert>{depts.error} <button className="sm" style={{ marginLeft: 8 }} disabled={depts.refreshing} onClick={() => depts.reload()}>Retry</button></Alert></div>
      )}
      {canSeeUsers && users.error && (
        <div style={{ marginBottom: 12 }}>
          <Alert kind="warn">People could not be loaded, so manager and member names are hidden. <button className="sm" style={{ marginLeft: 8 }} disabled={users.refreshing} onClick={() => users.reload()}>Retry</button></Alert>
        </div>
      )}
      {depts.error && !depts.data ? <LoadError message={depts.error} onRetry={() => depts.reload()} /> : (
        <div className="card tablewrap" aria-busy={depts.loading}>
          <table className="rtable">
            <caption className="sr-only">Departments</caption>
            <thead><tr><th scope="col">Name</th><th scope="col">Code</th><th scope="col">Manager</th><th scope="col">Members</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {depts.loading && <TableSkeleton cols={6} />}
              {rows.map((d) => (
                <tr key={d.id}>
                  <td className="cell-title"><strong>{d.name}</strong>{d.description && <div className="muted" style={{ fontWeight: 400, fontSize: 13.5 }}>{d.description}</div>}</td>
                  <td data-label="Code"><code>{d.code}</code></td>
                  <td data-label="Manager"><ManagerCell id={d.managerId} user={d.managerId ? userById.get(d.managerId) : undefined} loading={canSeeUsers && users.loading} /></td>
                  <td data-label="Members" className="num">{d.memberCount}</td>
                  <td data-label="Status"><span className={`badge ${d.status === 'active' ? 'ok' : ''}`}>{d.status === 'active' ? 'Active' : 'Inactive'}</span></td>
                  <td data-label="Actions">
                    <div className="tbl-actions">
                      <button className="sm" aria-label={`Members of ${d.name}`} onClick={() => setMembers(d)}>Members</button>
                      {manage && <>
                        <button className="sm" aria-label={`Edit ${d.name}`} disabled={busyId === d.id} onClick={() => setEditing(d)}>Edit</button>
                        <button className="sm danger" aria-label={`Delete ${d.name}`} disabled={!!busyId} onClick={() => remove(d)}>{busyId === d.id && <Spinner size={14} />}Delete</button>
                      </>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!depts.loading && !depts.error && rows.length === 0 && (
            <EmptyState icon={<Building2 size={22} />} title="No departments yet" action={manage ? addButton : undefined}>
              Departments group your people so tickets can be routed to the right team.
            </EmptyState>
          )}
        </div>
      )}
      {editing && <DeptForm dept={editing === 'new' ? null : editing} users={userList} onClose={() => setEditing(null)} onDone={() => { setEditing(null); depts.reload(); }} />}
      {members && (
        <Members dept={members} userById={userById} usersState={!canSeeUsers ? 'hidden' : users.loading ? 'loading' : users.error ? 'error' : 'ready'} users={userList}
          manage={manage} canSeeLevels={can('hierarchy.view')} onClose={() => { setMembers(null); depts.reload(); }} />
      )}
    </>
  );
}

/** The saved manager. Without users.view (or if people failed to load) the name is simply not known: say so neutrally. */
function ManagerCell({ id, user, loading }: { id: string | null; user?: User; loading: boolean }) {
  if (!id) return <span className="muted">None</span>;
  if (user) return <>{user.name}{user.status !== 'active' && <span className="muted"> (disabled)</span>}</>;
  if (loading) return <Skeleton w={90} />;
  return <span className="muted">Assigned</span>;
}

function DeptForm({ dept, users, onClose, onDone }: { dept: Dept | null; users: User[]; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const [f, setF] = useState({ name: dept?.name ?? '', code: dept?.code ?? '', description: dept?.description ?? '', managerId: dept?.managerId ?? '', status: dept?.status ?? 'active' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const active = users.filter((u) => u.status === 'active');
  const saved = dept?.managerId ?? null;
  const savedUser = saved ? users.find((u) => u.id === saved) : undefined;
  // the saved manager must stay selectable even when their account is disabled (or their name is not visible to this viewer)
  const keepSaved = !!saved && !active.some((u) => u.id === saved);
  const savedDisabled = keepSaved && !!savedUser;

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    // The server only accepts ACTIVE users as managers, so an unchanged (disabled) manager must not be sent again.
    const managerChanged = !dept || f.managerId !== (dept.managerId ?? '');
    const body = { name: f.name.trim(), code: f.code.trim(), description: f.description.trim() || null, ...(managerChanged ? { managerId: f.managerId || null } : {}), ...(dept ? { status: f.status } : {}) };
    try {
      await api(dept ? `/admin/departments/${dept.id}` : '/admin/departments', { method: dept ? 'PATCH' : 'POST', body });
      ui.ok(dept ? `Department “${body.name}” was saved.` : `Department “${body.name}” was created.`);
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  return (
    <Modal title={dept ? `Edit ${dept.name}` : 'Add department'} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div style={{ marginBottom: 8 }}><Alert>{error}</Alert></div>}
        <label htmlFor="dp-name">Name</label>
        <input id="dp-name" required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" />
        <label htmlFor="dp-code">Code</label>
        <input id="dp-code" required pattern="[A-Za-z0-9_\-]{2,20}" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="BILL" autoComplete="off" aria-describedby="dp-code-hint" />
        <div id="dp-code-hint" className="field-hint">2–20 letters, digits, “-” or “_”. Saved in upper case.</div>
        <label htmlFor="dp-desc">Description <span className="opt muted">(optional)</span></label>
        <input id="dp-desc" maxLength={500} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} autoComplete="off" />
        <label htmlFor="dp-mgr">Manager</label>
        <select id="dp-mgr" value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })} aria-describedby={savedDisabled ? 'dp-mgr-hint' : undefined}>
          <option value="">None</option>
          {keepSaved && saved && <option value={saved}>{savedUser ? `${savedUser.name} (disabled)` : 'Current manager (name not available)'}</option>}
          {active.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
        </select>
        {savedDisabled && <div id="dp-mgr-hint" className="field-hint">This manager’s account is disabled. You can keep them or choose someone else.</div>}
        {dept && (
          <>
            <label htmlFor="dp-status">Status</label>
            <select id="dp-status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></select>
          </>
        )}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy && <Spinner />}Save</button>
        </div>
      </form>
    </Modal>
  );
}

function Members({ dept, users, userById, usersState, manage, canSeeLevels, onClose }: {
  dept: Dept; users: User[]; userById: Map<string, User>; usersState: 'ready' | 'loading' | 'hidden' | 'error'; manage: boolean; canSeeLevels: boolean; onClose(): void;
}) {
  const ui = useUi();
  const detail = useLoad(() => api<{ members: Member[] }>(`/admin/departments/${dept.id}`), [dept.id]);
  const levels = useLoad(() => (canSeeLevels ? api<Level[]>('/admin/hierarchy') : Promise.resolve({ data: [] as Level[] })), [canSeeLevels]);
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(false);
  const members = detail.data?.data.members ?? [];
  const lv = levels.data?.data ?? [];
  const namesKnown = usersState === 'ready';
  const levelsReady = canSeeLevels && !levels.loading && !levels.error;
  const nameOf = (id: string) => userById.get(id)?.name ?? 'Unknown user';

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await work(); } catch (e) { ui.err(errorText(e)); } finally { setBusy(false); }
  }
  const setLevel = (userId: string, levelId: string | null) => run(async () => {
    await api(`/admin/departments/${dept.id}/members/${userId}`, { method: 'PUT', body: { levelId } });
    ui.ok(`${nameOf(userId)}’s level was updated.`); detail.reload();
  });
  const addMember = (userId: string) => run(async () => {
    await api(`/admin/departments/${dept.id}/members/${userId}`, { method: 'PUT', body: { levelId: null } });
    ui.ok(`${nameOf(userId)} was added to ${dept.name}.`); setAdd(''); detail.reload();
  });
  async function removeMember(userId: string) {
    const name = nameOf(userId);
    const yes = await ui.confirm({ title: `Remove ${name}?`, body: `${name} will no longer be a member of ${dept.name}. Their account and tickets are not affected.`, confirmLabel: 'Remove member', danger: true });
    if (!yes) return;
    await run(async () => { await api(`/admin/departments/${dept.id}/members/${userId}`, { method: 'DELETE' }); ui.ok(`${name} was removed from ${dept.name}.`); detail.reload(); });
  }

  const candidates = users.filter((u) => u.status === 'active' && !members.some((m) => m.userId === u.id));

  return (
    <Modal title={`${dept.name}: members`} onClose={onClose}>
      {detail.error && <div style={{ marginBottom: 8 }}><Alert>{detail.error} <button className="sm" style={{ marginLeft: 8 }} disabled={detail.refreshing} onClick={() => detail.reload()}>Retry</button></Alert></div>}
      {usersState === 'error' && <div style={{ marginBottom: 8 }}><Alert kind="warn">People could not be loaded, so names are hidden.</Alert></div>}
      {levels.error && <div style={{ marginBottom: 8 }}><Alert kind="warn">Levels could not be loaded, so they cannot be changed right now.</Alert></div>}

      {!namesKnown && usersState !== 'loading' ? (
        <p role="status">{detail.loading ? 'Loading members…' : `${members.length} ${members.length === 1 ? 'member' : 'members'}`}{usersState === 'hidden' && <span className="muted"> · Names are hidden because you do not have access to the people list.</span>}</p>
      ) : (
        <div className="tablewrap" aria-busy={detail.loading || usersState === 'loading'}>
          <table className="rtable">
            <caption className="sr-only">Members of {dept.name}</caption>
            <thead><tr><th scope="col">Person</th><th scope="col">Level</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {(detail.loading || usersState === 'loading') && <TableSkeleton cols={3} rows={3} />}
              {!detail.loading && usersState !== 'loading' && !detail.error && members.length === 0 && <tr><td colSpan={3} className="muted">No members yet.</td></tr>}
              {!detail.loading && usersState !== 'loading' && members.map((m) => {
                const name = nameOf(m.userId);
                const known = lv.some((l) => l.id === m.levelId);
                return (
                  <tr key={m.userId}>
                    <td className="cell-title">{name}</td>
                    <td data-label="Level">
                      <select aria-label={`Level for ${name}`} disabled={!manage || !levelsReady || busy} value={m.levelId ?? ''} onChange={(e) => setLevel(m.userId, e.target.value || null)}>
                        <option value="">No level</option>
                        {m.levelId && !known && <option value={m.levelId}>Assigned level</option>}
                        {lv.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                      </select>
                    </td>
                    {manage
                      ? <td data-label="Actions"><div className="tbl-actions"><button className="sm danger" aria-label={`Remove ${name} from ${dept.name}`} disabled={busy} onClick={() => removeMember(m.userId)}>Remove</button></div></td>
                      : <td className="cell-hide-mobile" />}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {manage && namesKnown && (
        <div className="mt">
          <label htmlFor="dm-add">Add a member</label>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <select id="dm-add" value={add} onChange={(e) => setAdd(e.target.value)} className="grow" disabled={busy}>
              <option value="">{candidates.length ? 'Choose a person…' : 'Everyone active is already a member'}</option>
              {candidates.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
            </select>
            <button className="primary" disabled={!add || busy} onClick={() => addMember(add)}>{busy && <Spinner />}Add</button>
          </div>
        </div>
      )}
      <div className="form-actions"><button onClick={onClose}>Done</button></div>
    </Modal>
  );
}
