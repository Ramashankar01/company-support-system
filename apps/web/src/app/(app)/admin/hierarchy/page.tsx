'use client';
import { useState, type FormEvent } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, Layers, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Alert, EmptyState, LoadError, Modal, PageHead, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';

interface Level { id: string; name: string; position: number; description: string | null; escalationTimeoutMinutes: number | null; escalatesToId: string | null }

export default function HierarchyPage() {
  const { can } = useAuth();
  const ui = useUi();
  const levels = useLoad(() => api<Level[]>('/admin/hierarchy'));
  const [editing, setEditing] = useState<Level | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState('');
  const manage = can('hierarchy.manage');
  const list = levels.data?.data ?? [];
  const nameOf = (id: string | null) => list.find((l) => l.id === id)?.name;
  // Every change is computed from the list on screen, so nothing may start while a request or the reload that follows it is in flight.
  const locked = busy || levels.refreshing || levels.loading;

  async function move(i: number, dir: -1 | 1) {
    if (locked) return;
    const other = list[i + dir], me = list[i];
    if (!other || !me) return;
    const ids = list.map((l) => l.id);
    [ids[i], ids[i + dir]] = [other.id, me.id];
    setBusy(true);
    try {
      await api('/admin/hierarchy/order', { method: 'PUT', body: { ids } });
      setAnnounce(`${me.name} moved to position ${i + dir + 1} of ${list.length}.`);
      levels.reload(); // starts in the same tick as setBusy(false) below, so the buttons never re-enable against stale data
    } catch (e) { ui.err(errorText(e)); } finally { setBusy(false); }
  }

  async function remove(l: Level) {
    if (locked) return;
    const yes = await ui.confirm({
      title: `Delete level “${l.name}”?`,
      body: 'This cannot be undone. It is refused while anyone in a department is still assigned to this level, so move them first.',
      confirmLabel: 'Delete level', danger: true,
    });
    if (!yes) return;
    setBusy(true);
    try { await api(`/admin/hierarchy/${l.id}`, { method: 'DELETE' }); ui.ok(`Level “${l.name}” was deleted.`); levels.reload(); } catch (e) { ui.err(errorText(e)); } finally { setBusy(false); }
  }

  const addButton = <button className="primary" disabled={locked} onClick={() => setEditing('new')}><Plus size={16} aria-hidden />Add level</button>;

  return (
    <>
      <PageHead title="Hierarchy" sub="Support levels from first contact upward. Tickets escalate along this order; you define the names, the order and the rules." action={manage ? addButton : undefined} />
      <div className="sr-only" role="status" aria-live="polite">{announce}</div>
      {levels.error && levels.data && (
        <div style={{ marginBottom: 12 }}><Alert>{levels.error} <button className="sm" style={{ marginLeft: 8 }} disabled={levels.refreshing} onClick={() => levels.reload()}>Retry</button></Alert></div>
      )}
      {levels.error && !levels.data ? <LoadError message={levels.error} onRetry={() => levels.reload()} /> : (
        <>
          {list.length > 1 && (
            <section className="card soft" aria-label="Escalation order" style={{ marginBottom: 16 }}>
              <h2>Escalation order</h2>
              <ol className="row" role="list" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 6 }}>
                {list.map((l, i) => (
                  <li key={l.id} className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    {i > 0 && <ArrowRight size={16} className="muted" aria-hidden />}
                    <span className="badge brand num" aria-hidden>{i + 1}</span>
                    <span style={{ fontWeight: 600 }}>{l.name}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          <div className="card tablewrap" aria-busy={levels.loading || levels.refreshing}>
            <table className="rtable">
              <caption className="sr-only">Support levels, in escalation order</caption>
              <thead><tr><th scope="col">Level</th><th scope="col">Escalates to</th><th scope="col">After</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {levels.loading && <TableSkeleton cols={4} />}
                {list.map((l, i) => (
                  <tr key={l.id}>
                    <td className="cell-title">
                      <span className="badge brand num" style={{ marginRight: 8 }}><span className="sr-only">Position </span>{i + 1}</span>
                      <strong>{l.name}</strong>
                      {l.description && <div className="muted" style={{ fontWeight: 400, fontSize: 13.5, marginTop: 2 }}>{l.description}</div>}
                    </td>
                    <td data-label="Escalates to">{nameOf(l.escalatesToId) ?? <span className="muted">Nobody (top of chain)</span>}</td>
                    <td data-label="After">{l.escalationTimeoutMinutes ? `${l.escalationTimeoutMinutes} min` : <span className="muted">Not set</span>}</td>
                    {manage ? (
                      <td data-label="Actions">
                        <div className="tbl-actions">
                          <button className="sm icon" aria-label={`Move ${l.name} up`} title="Move up" disabled={locked || i === 0} onClick={() => move(i, -1)}><ChevronUp size={16} aria-hidden /></button>
                          <button className="sm icon" aria-label={`Move ${l.name} down`} title="Move down" disabled={locked || i === list.length - 1} onClick={() => move(i, 1)}><ChevronDown size={16} aria-hidden /></button>
                          <button className="sm" aria-label={`Edit ${l.name}`} disabled={locked} onClick={() => setEditing(l)}>Edit</button>
                          <button className="sm danger" aria-label={`Delete ${l.name}`} disabled={locked} onClick={() => remove(l)}>Delete</button>
                        </div>
                      </td>
                    ) : <td className="cell-hide-mobile" />}
                  </tr>
                ))}
              </tbody>
            </table>
            {!levels.loading && !levels.error && list.length === 0 && (
              <EmptyState icon={<Layers size={22} />} title="No levels yet" action={manage ? addButton : undefined}>
                Add your first support level, for example the team that answers new tickets, then the levels they escalate to.
              </EmptyState>
            )}
          </div>
          {busy || levels.refreshing ? <p className="muted mt-sm" role="status"><Spinner size={14} /> Updating…</p> : null}
        </>
      )}
      {editing && <LevelForm level={editing === 'new' ? null : editing} all={list} onClose={() => setEditing(null)} onDone={() => { setEditing(null); levels.reload(); }} />}
    </>
  );
}

function LevelForm({ level, all, onClose, onDone }: { level: Level | null; all: Level[]; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const [f, setF] = useState({ name: level?.name ?? '', description: level?.description ?? '', timeout: level?.escalationTimeoutMinutes?.toString() ?? '', to: level?.escalatesToId ?? '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    const body = { name: f.name.trim(), description: f.description.trim() || null, escalationTimeoutMinutes: f.timeout ? Number(f.timeout) : null, escalatesToId: f.to || null };
    try {
      await api(level ? `/admin/hierarchy/${level.id}` : '/admin/hierarchy', { method: level ? 'PATCH' : 'POST', body });
      ui.ok(level ? `Level “${body.name}” was saved.` : `Level “${body.name}” was added at the end of the list.`);
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }
  return (
    <Modal title={level ? `Edit ${level.name}` : 'Add level'} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div style={{ marginBottom: 8 }}><Alert>{error}</Alert></div>}
        <label htmlFor="lv-name">Name</label>
        <input id="lv-name" required maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" />
        <label htmlFor="lv-desc">Description <span className="opt muted">(optional)</span></label>
        <input id="lv-desc" maxLength={500} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} autoComplete="off" />
        <label htmlFor="lv-timeout">Escalate if unresolved after (minutes)</label>
        <input id="lv-timeout" type="number" min={1} max={525600} inputMode="numeric" value={f.timeout} onChange={(e) => setF({ ...f, timeout: e.target.value })} aria-describedby="lv-timeout-hint" />
        <div id="lv-timeout-hint" className="field-hint">Leave empty to escalate only by hand.</div>
        <label htmlFor="lv-to">Escalates to</label>
        <select id="lv-to" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>
          <option value="">Nobody (top of chain)</option>
          {all.filter((l) => l.id !== level?.id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        {!level && <div className="field-hint">New levels are added at the end. Use the arrows on the list to change the order.</div>}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy && <Spinner />}Save</button>
        </div>
      </form>
    </Modal>
  );
}
