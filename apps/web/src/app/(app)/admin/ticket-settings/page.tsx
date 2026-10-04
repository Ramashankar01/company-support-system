'use client';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { CircleDot, Flag, FolderTree, ListChecks, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useTicketConfig, type Category, type Field, type Priority, type Status, type TicketConfig } from '@/lib/tickets';
import { Alert, EmptyState, LoadError, Modal, PageHead, PriorityTag, Spinner, StatusBadge, TableSkeleton, errorText, useUi } from '@/components/ui';

/* ------------------------------------------------------------------------------------------------ constants and helpers */

const KINDS = ['open', 'waiting', 'resolved', 'closed'] as const;
const KIND_HELP: Record<string, string> = {
  open: 'Work is needed from your team.',
  waiting: 'Paused until the customer replies.',
  resolved: 'Answered. A customer reply reopens it.',
  closed: 'Finished. Closed tickets stay closed.',
};
const TYPES = ['text', 'textarea', 'number', 'dropdown', 'multiselect', 'radio', 'checkbox', 'date', 'datetime', 'user', 'department'];
const CHOICE = ['dropdown', 'multiselect', 'radio'];
const HEX6 = /^#[0-9a-f]{6}$/i;
const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;

type Kind = 'status' | 'priority' | 'category' | 'field';
type Row = Status | Priority | Category | Field;
type Editing = { kind: Kind; row: Row | null };
type Busy = { op: 'del' | 'def'; id: string } | null;

const META: Record<Kind, { tab: string; hash: string; noun: string; base: string; icon: ReactNode }> = {
  status: { tab: 'Statuses', hash: 'statuses', noun: 'status', base: 'ticket-statuses', icon: <CircleDot size={22} /> },
  priority: { tab: 'Priorities', hash: 'priorities', noun: 'priority', base: 'ticket-priorities', icon: <Flag size={22} /> },
  category: { tab: 'Categories', hash: 'categories', noun: 'category', base: 'ticket-categories', icon: <FolderTree size={22} /> },
  field: { tab: 'Fields', hash: 'fields', noun: 'form field', base: 'ticket-fields', icon: <ListChecks size={22} /> },
};
const ORDER: Kind[] = ['status', 'priority', 'category', 'field'];

const rowName = (kind: Kind, row: Row) => (kind === 'field' ? (row as Field).label : (row as Status | Priority | Category).name);
const countOf = (cfg: TicketConfig | undefined, kind: Kind) => (cfg ? { status: cfg.statuses, priority: cfg.priorities, category: cfg.categories, field: cfg.fields }[kind].length : undefined);

/** Every category below `id` (children, grandchildren, ...). Guards against cycles already stored in the data. */
function descendantsOf(id: string, cats: Category[]): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const c of cats) if (c.parentId === cur && !out.has(c.id)) { out.add(c.id); stack.push(c.id); }
  }
  return out;
}

/** Categories in tree order (parents before their children) with their depth. Categories caught in a cycle are still listed. */
function treeOrder(cats: Category[]): { cat: Category; depth: number }[] {
  const ids = new Set(cats.map((c) => c.id));
  const byParent = new Map<string | null, Category[]>();
  for (const c of [...cats].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))) {
    const key = c.parentId && ids.has(c.parentId) ? c.parentId : null;
    const list = byParent.get(key);
    if (list) list.push(c); else byParent.set(key, [c]);
  }
  const out: { cat: Category; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const c of byParent.get(parent) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id); out.push({ cat: c, depth }); walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  for (const c of cats) if (!seen.has(c.id)) { seen.add(c.id); out.push({ cat: c, depth: 0 }); walk(c.id, 1); }
  return out;
}

/** "Billing › Refunds" */
function pathLabel(id: string | null | undefined, cats: Category[]): string {
  const names: string[] = [];
  const seen = new Set<string>();
  for (let c = cats.find((x) => x.id === id); c && !seen.has(c.id); c = cats.find((x) => x.id === c!.parentId)) { seen.add(c.id); names.unshift(c.name); }
  return names.join(' › ');
}

/* ------------------------------------------------------------------------------------------------ page */

export default function TicketSettings() {
  const ui = useUi();
  const load = useTicketConfig(true);
  const cfg = load.data?.data;
  const [tab, setTab] = useState<Kind>('status');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const tabRefs = useRef<Partial<Record<Kind, HTMLButtonElement | null>>>({});

  // Deep links such as #categories open that section.
  useEffect(() => {
    const fromHash = () => { const k = ORDER.find((x) => META[x].hash === window.location.hash.slice(1)); if (k) setTab(k); };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);

  const choose = (k: Kind) => {
    setTab(k);
    try { window.history.replaceState(null, '', `#${META[k].hash}`); } catch { /* the address bar is a convenience only */ }
  };
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = ORDER.indexOf(tab);
    const next = e.key === 'ArrowRight' ? ORDER[(i + 1) % ORDER.length] : e.key === 'ArrowLeft' ? ORDER[(i + ORDER.length - 1) % ORDER.length] : e.key === 'Home' ? ORDER[0] : e.key === 'End' ? ORDER[ORDER.length - 1] : null;
    if (!next) return;
    e.preventDefault(); choose(next); tabRefs.current[next]?.focus();
  };

  async function remove(kind: Kind, row: Row) {
    const m = META[kind];
    const name = rowName(kind, row);
    if ((kind === 'status' || kind === 'priority') && (row as Status | Priority).isDefault) {
      ui.err(`“${name}” is the default ${m.noun}. Make another one the default before deleting it.`);
      return;
    }
    const body: Record<Kind, string> = {
      status: 'This cannot be undone. A status that tickets still use cannot be deleted.',
      priority: 'This cannot be undone. A priority that tickets still use cannot be deleted.',
      category: 'This cannot be undone. A category that has subcategories, tickets or form fields attached cannot be deleted; deactivate it instead.',
      field: 'The field stops appearing on ticket forms. Existing tickets keep the values they already have, and you can turn the field back on by editing it.',
    };
    const yes = await ui.confirm({
      title: kind === 'field' ? `Deactivate “${name}”?` : `Delete ${m.noun} “${name}”?`, body: body[kind],
      confirmLabel: kind === 'field' ? 'Deactivate' : 'Delete', danger: true,
    });
    if (!yes) return;
    setBusy({ op: 'del', id: row.id });
    try {
      await api(`/admin/${m.base}/${row.id}`, { method: 'DELETE' });
      ui.ok(kind === 'field' ? `Field “${name}” deactivated.` : `${m.noun[0]!.toUpperCase()}${m.noun.slice(1)} “${name}” deleted.`);
      load.reload();
    } catch (e) {
      ui.err(`Could not ${kind === 'field' ? 'deactivate' : 'delete'} “${name}”: ${errorText(e)}`);
    } finally { setBusy(null); }
  }

  async function makeDefault(kind: 'status' | 'priority', row: Status | Priority) {
    const m = META[kind];
    setBusy({ op: 'def', id: row.id });
    try {
      await api(`/admin/${m.base}/${row.id}`, { method: 'PATCH', body: { isDefault: true } });
      ui.ok(`“${row.name}” is now the default ${m.noun}.`);
      load.reload();
    } catch (e) {
      ui.err(`Could not change the default: ${errorText(e)}`);
    } finally { setBusy(null); }
  }

  const head = <PageHead title="Ticket settings" sub="Statuses, priorities, categories and extra form fields. Everything here is configuration: rename, reorder or replace it to fit your organization." />;
  if (!cfg && load.error) return <>{head}<LoadError message={load.error} onRetry={load.reload} /></>;

  const h: Handlers = { busy, onEdit: (kind, row) => setEditing({ kind, row }), onDelete: remove, onDefault: makeDefault };
  const loading = !cfg;

  return (
    <>
      {head}
      {load.error && <div style={{ marginBottom: 12 }}><Alert kind="err">{load.error} <button className="sm" style={{ marginLeft: 8 }} onClick={load.reload}>Retry</button></Alert></div>}

      <div className="row spread" style={{ marginBottom: 14 }}>
        <div className="seg" role="tablist" aria-label="Ticket settings sections" onKeyDown={onTabKey} style={{ flexWrap: 'wrap' }}>
          {ORDER.map((k) => {
            const n = countOf(cfg, k);
            return (
              <button key={k} role="tab" id={`ts-tab-${k}`} aria-selected={tab === k} aria-controls={`ts-panel-${k}`} tabIndex={tab === k ? 0 : -1}
                ref={(el) => { tabRefs.current[k] = el; }} onClick={() => choose(k)}>
                {META[k].tab}{n !== undefined && <span className="muted" style={{ marginLeft: 6, fontWeight: 400 }}>{n}</span>}
              </button>
            );
          })}
        </div>
        {load.refreshing && <span className="muted row" role="status" style={{ gap: 6 }}><Spinner size={14} />Refreshing…</span>}
      </div>

      {tab === 'status' && (
        <Panel kind="status" title="Statuses" hint="The kind decides behaviour: resolved and closed stamp times, and a customer reply reopens a resolved ticket." onAdd={() => setEditing({ kind: 'status', row: null })}>
          <ListCard label="Statuses" cols={4} loading={loading} count={cfg?.statuses.length ?? 0} kind="status" onAdd={() => setEditing({ kind: 'status', row: null })}
            head={<><th scope="col">Name</th><th scope="col">Kind</th><th scope="col" className="cell-hide-mobile">Order</th><th scope="col"><span className="sr-only">Actions</span></th></>}>
            {cfg?.statuses.map((s) => (
              <tr key={s.id}>
                <td className="cell-title"><div className="row" style={{ gap: 8 }}><StatusBadge name={s.name} kind={s.kind} color={s.color} />{s.isDefault && <span className="badge ok">Default</span>}</div></td>
                <td data-label="Kind">{s.kind}</td>
                <td data-label="Order" className="num cell-hide-mobile">{s.position}</td>
                <RowActions kind="status" row={s} h={h} />
              </tr>
            ))}
          </ListCard>
        </Panel>
      )}

      {tab === 'priority' && (
        <Panel kind="priority" title="Priorities" hint="Shown in this order. The default is used when the requester does not choose one." onAdd={() => setEditing({ kind: 'priority', row: null })}>
          <ListCard label="Priorities" cols={3} loading={loading} count={cfg?.priorities.length ?? 0} kind="priority" onAdd={() => setEditing({ kind: 'priority', row: null })}
            head={<><th scope="col">Name</th><th scope="col" className="cell-hide-mobile">Order</th><th scope="col"><span className="sr-only">Actions</span></th></>}>
            {cfg?.priorities.map((p) => (
              <tr key={p.id}>
                <td className="cell-title"><div className="row" style={{ gap: 8 }}><PriorityTag name={p.name} color={p.color} />{p.isDefault && <span className="badge ok">Default</span>}</div></td>
                <td data-label="Order" className="num cell-hide-mobile">{p.position}</td>
                <RowActions kind="priority" row={p} h={h} />
              </tr>
            ))}
          </ListCard>
        </Panel>
      )}

      {tab === 'category' && (
        <Panel kind="category" title="Categories" hint="Categories can have subcategories and can belong to a department. Inactive categories are hidden from the ticket form." onAdd={() => setEditing({ kind: 'category', row: null })}>
          <ListCard label="Categories" cols={5} loading={loading} count={cfg?.categories.length ?? 0} kind="category" onAdd={() => setEditing({ kind: 'category', row: null })}
            head={<><th scope="col">Name</th><th scope="col">Parent</th><th scope="col">Department</th><th scope="col">Active</th><th scope="col"><span className="sr-only">Actions</span></th></>}>
            {cfg && <CategoryRows cfg={cfg} h={h} />}
          </ListCard>
        </Panel>
      )}

      {tab === 'field' && (
        <Panel kind="field" title="Form fields" hint="Extra fields on the ticket form. Limit a field to a category or department to show it only there." onAdd={() => setEditing({ kind: 'field', row: null })}>
          <ListCard label="Form fields" cols={7} loading={loading} count={cfg?.fields.length ?? 0} kind="field" onAdd={() => setEditing({ kind: 'field', row: null })}
            head={<><th scope="col">Label</th><th scope="col" className="cell-hide-mobile">Key</th><th scope="col">Type</th><th scope="col">Applies to</th><th scope="col">Required</th><th scope="col">Active</th><th scope="col"><span className="sr-only">Actions</span></th></>}>
            {cfg?.fields.map((f) => {
              const where = [pathLabel(f.categoryId, cfg.categories), cfg.departments.find((d) => d.id === f.departmentId)?.name].filter(Boolean).join(' · ');
              return (
                <tr key={f.id}>
                  <td className="cell-title">{f.label}</td>
                  <td data-label="Key" className="cell-hide-mobile"><code>{f.key}</code></td>
                  <td data-label="Type">{f.type}</td>
                  <td data-label="Applies to">{where || <span className="muted">All tickets</span>}</td>
                  <td data-label="Required">{f.required ? 'Yes' : <span className="muted">No</span>}</td>
                  <td data-label="Active">{f.active ? <span className="badge ok">Active</span> : <span className="badge">Inactive</span>}</td>
                  <RowActions kind="field" row={f} h={h} />
                </tr>
              );
            })}
          </ListCard>
        </Panel>
      )}

      {editing && cfg && <EditModal editing={editing} cfg={cfg} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load.reload(); }} />}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ module-level pieces (never define components inside the page: they would remount on every render) */

interface Handlers {
  busy: Busy;
  onEdit(kind: Kind, row: Row): void;
  onDelete(kind: Kind, row: Row): void;
  onDefault(kind: 'status' | 'priority', row: Status | Priority): void;
}

function Panel({ kind, title, hint, onAdd, children }: { kind: Kind; title: string; hint: string; onAdd(): void; children: ReactNode }) {
  return (
    <section role="tabpanel" id={`ts-panel-${kind}`} aria-labelledby={`ts-tab-${kind}`}>
      <div className="row spread" style={{ alignItems: 'flex-start', marginBottom: 12 }}>
        <div style={{ minWidth: 0, flex: '1 1 320px' }}><h2 style={{ marginBottom: 2 }}>{title}</h2><div className="muted">{hint}</div></div>
        <button className="primary" onClick={onAdd}><Plus size={16} aria-hidden />Add {META[kind].noun}</button>
      </div>
      {children}
    </section>
  );
}

/** Table card with a skeleton while the first load runs and a real empty state when there is nothing yet. */
function ListCard({ label, head, cols, loading, count, kind, onAdd, children }: { label: string; head: ReactNode; cols: number; loading: boolean; count: number; kind: Kind; onAdd(): void; children: ReactNode }) {
  const empty: Record<Kind, string> = {
    status: 'Add a status to start tracking where tickets are in your process. The first one you add becomes the default.',
    priority: 'Add priorities so requesters and agents can say how urgent a ticket is. The first one you add becomes the default.',
    category: 'Categories help route and report on tickets. Add one, then nest subcategories under it.',
    field: 'Add a field to collect extra details on the ticket form, such as an order number or an asset tag.',
  };
  return (
    <div className="card tablewrap" aria-busy={loading}>
      {(loading || count > 0) && (
        <table className="rtable">
          <caption className="sr-only">{label}</caption>
          <thead><tr>{head}</tr></thead>
          <tbody>{loading ? <TableSkeleton cols={cols} rows={4} /> : children}</tbody>
        </table>
      )}
      {!loading && count === 0 && (
        <EmptyState icon={META[kind].icon} title={`No ${kind === 'field' ? 'form fields' : META[kind].tab.toLowerCase()} yet`}
          action={<button className="primary" onClick={onAdd}><Plus size={16} aria-hidden />Add {META[kind].noun}</button>}>{empty[kind]}</EmptyState>
      )}
    </div>
  );
}

function RowActions({ kind, row, h }: { kind: Kind; row: Row; h: Handlers }) {
  const name = rowName(kind, row);
  const defaultable = kind === 'status' || kind === 'priority';
  const isDefault = defaultable && (row as Status | Priority).isDefault;
  const running = (op: 'del' | 'def') => h.busy?.op === op && h.busy.id === row.id;
  const any = h.busy !== null;
  const canRemove = kind !== 'field' || (row as Field).active;
  return (
    <td>
      <div className="tbl-actions">
        <button className="sm" aria-label={`Edit ${name}`} disabled={any} onClick={() => h.onEdit(kind, row)}><Pencil size={14} aria-hidden />Edit</button>
        {defaultable && !isDefault && (
          <button className="sm" aria-label={`Make ${name} the default ${META[kind].noun}`} disabled={any} onClick={() => h.onDefault(kind as 'status' | 'priority', row as Status | Priority)}>
            {running('def') ? <Spinner size={14} /> : <Star size={14} aria-hidden />}Make default
          </button>
        )}
        {canRemove && (
          <button className="sm danger" aria-label={`${kind === 'field' ? 'Deactivate' : 'Delete'} ${name}`} disabled={any} onClick={() => h.onDelete(kind, row)}>
            {running('del') ? <Spinner size={14} /> : <Trash2 size={14} aria-hidden />}{kind === 'field' ? 'Deactivate' : 'Delete'}
          </button>
        )}
      </div>
    </td>
  );
}

function CategoryRows({ cfg, h }: { cfg: TicketConfig; h: Handlers }) {
  const rows = useMemo(() => treeOrder(cfg.categories), [cfg.categories]);
  return (
    <>
      {rows.map(({ cat: c, depth }) => (
        <tr key={c.id}>
          <td className="cell-title"><span style={{ paddingLeft: depth * 18 }}>{depth > 0 && <span className="muted" aria-hidden>↳ </span>}{c.name}</span></td>
          <td data-label="Parent">{c.parentId ? (cfg.categories.find((x) => x.id === c.parentId)?.name ?? '—') : <span className="muted">Top level</span>}</td>
          <td data-label="Department">{cfg.departments.find((d) => d.id === c.departmentId)?.name ?? <span className="muted">Any</span>}</td>
          <td data-label="Active">{c.active ? <span className="badge ok">Active</span> : <span className="badge">Inactive</span>}</td>
          <RowActions kind="category" row={c} h={h} />
        </tr>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ add / edit dialog */

function EditModal({ editing, cfg, onClose, onDone }: { editing: Editing; cfg: TicketConfig; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const uid = useId();
  const { kind, row } = editing;
  const m = META[kind];
  const r = (row ?? {}) as Partial<Status & Priority & Category & Field>;
  const id = (k: string) => `${uid}-${k}`;

  // A category may not become a child of itself or of anything below it (that would make a loop).
  const blockedParents = useMemo(() => (kind === 'category' && row ? new Set([row.id, ...descendantsOf(row.id, cfg.categories)]) : new Set<string>()), [kind, row, cfg.categories]);
  const initialColor = r.color ?? '';
  const [f, setF] = useState({
    name: r.name ?? '', label: r.label ?? '', key: r.key ?? '', type: r.type ?? 'text', statusKind: r.kind ?? 'open',
    position: r.position === undefined ? '' : String(r.position), required: !!r.required, active: r.active ?? true,
    options: (r.options ?? []).join('\n'), parentId: r.parentId && !blockedParents.has(r.parentId) ? r.parentId : '',
    departmentId: r.departmentId ?? '', categoryId: r.categoryId ?? '', color: initialColor,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));

  const hasColour = kind === 'status' || kind === 'priority';
  const colour = f.color.trim();
  const colourBad = hasColour && colour !== initialColor && colour !== '' && !HEX6.test(colour);
  const fieldType = kind === 'field' && row ? (row as Field).type : f.type;
  const options = f.options.split('\n').map((x) => x.trim()).filter(Boolean);
  const optionsBad = kind === 'field' && CHOICE.includes(fieldType) && options.length === 0;
  const keyBad = kind === 'field' && !row && !KEY_RE.test(f.key);
  const posNum = Number(f.position);
  const posBad = f.position !== '' && !(Number.isInteger(posNum) && posNum >= 0 && posNum <= 1000);
  const label = kind === 'field' ? f.label : f.name;
  const labelBad = label.trim() === '';
  const invalid = labelBad || colourBad || optionsBad || keyBad || posBad;

  const parents = useMemo(() => treeOrder(cfg.categories).filter((x) => !blockedParents.has(x.cat.id)), [cfg.categories, blockedParents]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (invalid) return;
    const pos = f.position === '' ? {} : { position: posNum };
    const colourPart = hasColour ? (colour !== initialColor ? { color: colour || null } : {}) : {};
    let body: object;
    if (kind === 'status') body = { name: f.name.trim(), kind: f.statusKind, ...pos, ...colourPart };
    else if (kind === 'priority') body = { name: f.name.trim(), ...pos, ...colourPart };
    else if (kind === 'category') body = { name: f.name.trim(), parentId: f.parentId || null, departmentId: f.departmentId || null, active: f.active, ...pos };
    else {
      const common = { label: f.label.trim(), required: f.required, active: f.active, options: CHOICE.includes(fieldType) ? options : [], categoryId: f.categoryId || null, departmentId: f.departmentId || null, ...pos };
      body = row ? common : { key: f.key, type: f.type, ...common };
    }
    setBusy(true); setError(null);
    try {
      await api(row ? `/admin/${m.base}/${row.id}` : `/admin/${m.base}`, { method: row ? 'PATCH' : 'POST', body });
      ui.ok(`${m.noun[0]!.toUpperCase()}${m.noun.slice(1)} “${label.trim()}” ${row ? 'saved' : 'added'}.`);
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  return (
    <Modal title={`${row ? 'Edit' : 'Add'} ${m.noun}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        {kind !== 'field' && (
          <>
            <label htmlFor={id('name')}>Name</label>
            <input id={id('name')} required maxLength={kind === 'category' ? 80 : 60} value={f.name} aria-invalid={tried && labelBad} aria-describedby={tried && labelBad ? id('name-err') : undefined} onChange={(e) => set('name', e.target.value)} />
            {tried && labelBad && <div className="field-err" id={id('name-err')}>Enter a name.</div>}
          </>
        )}

        {kind === 'status' && (
          <>
            <label htmlFor={id('kind')}>Kind</label>
            <select id={id('kind')} value={f.statusKind} onChange={(e) => set('statusKind', e.target.value)}>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
            <div className="field-hint">{KIND_HELP[f.statusKind]}</div>
          </>
        )}

        {hasColour && (
          <>
            <label htmlFor={id('hex')}>Colour <span className="opt muted">(optional)</span></label>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="color" aria-label="Pick a colour" value={HEX6.test(colour) ? colour : '#808080'} onChange={(e) => set('color', e.target.value)} />
              <input id={id('hex')} value={f.color} placeholder="#3b5bdb" maxLength={7} spellCheck={false} autoCapitalize="none" autoComplete="off" style={{ maxWidth: 140 }}
                aria-invalid={colourBad} aria-describedby={colourBad ? id('hex-err') : undefined}
                onChange={(e) => set('color', e.target.value)}
                onBlur={() => { if (/^[0-9a-f]{6}$/i.test(colour)) set('color', `#${colour}`); }} />
              {f.color && <button type="button" className="ghost sm" onClick={() => set('color', '')}>Clear</button>}
              <span className="grow" />
              {kind === 'status'
                ? <StatusBadge name={f.name.trim() || 'Preview'} kind={f.statusKind} color={HEX6.test(colour) ? colour : null} />
                : <PriorityTag name={f.name.trim() || 'Preview'} color={HEX6.test(colour) ? colour : null} />}
            </div>
            {colourBad
              ? <div className="field-err" id={id('hex-err')}>Use a 6-digit hex colour such as #3b5bdb.</div>
              : <div className="field-hint">Shown as a small dot next to the name. Leave empty for no colour.</div>}
          </>
        )}

        {kind === 'category' && (
          <div className="form-grid">
            <div>
              <label htmlFor={id('parent')}>Parent category</label>
              <select id={id('parent')} value={f.parentId} onChange={(e) => set('parentId', e.target.value)}>
                <option value="">None (top level)</option>
                {parents.map(({ cat }) => <option key={cat.id} value={cat.id}>{pathLabel(cat.id, cfg.categories)}{cat.active ? '' : ' (inactive)'}</option>)}
              </select>
              {row && <div className="field-hint">A category cannot sit under itself or one of its own subcategories.</div>}
            </div>
            <div>
              <label htmlFor={id('dept')}>Department</label>
              <select id={id('dept')} value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}><option value="">Any</option>{cfg.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            </div>
          </div>
        )}

        {kind === 'field' && (
          <>
            <label htmlFor={id('label')}>Label</label>
            <input id={id('label')} required maxLength={120} value={f.label} aria-invalid={tried && labelBad} aria-describedby={tried && labelBad ? id('label-err') : undefined} onChange={(e) => set('label', e.target.value)} />
            {tried && labelBad && <div className="field-err" id={id('label-err')}>Enter a label.</div>}
            {row ? (
              <div className="field-hint">Key <code>{(row as Field).key}</code> and type <strong>{(row as Field).type}</strong> cannot be changed after the field is created.</div>
            ) : (
              <div className="form-grid">
                <div>
                  <label htmlFor={id('key')}>Key</label>
                  <input id={id('key')} required maxLength={40} value={f.key} onChange={(e) => set('key', e.target.value)} placeholder="asset_id" autoCapitalize="none" spellCheck={false}
                    aria-invalid={tried && keyBad} aria-describedby={id('key-hint')} />
                  <div id={id('key-hint')} className={tried && keyBad ? 'field-err' : 'field-hint'}>Lowercase letters, digits and underscores, starting with a letter. Cannot be changed later.</div>
                </div>
                <div>
                  <label htmlFor={id('type')}>Type</label>
                  <select id={id('type')} value={f.type} onChange={(e) => set('type', e.target.value)}>{TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
                </div>
              </div>
            )}
            {CHOICE.includes(fieldType) && (
              <>
                <label htmlFor={id('opts')}>Options (one per line)</label>
                <textarea id={id('opts')} rows={4} value={f.options} onChange={(e) => set('options', e.target.value)} aria-invalid={tried && optionsBad} aria-describedby={tried && optionsBad ? id('opts-err') : undefined} />
                {tried && optionsBad && <div className="field-err" id={id('opts-err')}>Choice fields need at least one option.</div>}
              </>
            )}
            <div className="form-grid">
              <div>
                <label htmlFor={id('cat')}>Show only for category</label>
                <select id={id('cat')} value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                  <option value="">Any category</option>
                  {treeOrder(cfg.categories).map(({ cat }) => <option key={cat.id} value={cat.id}>{pathLabel(cat.id, cfg.categories)}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={id('fdept')}>Show only for department</label>
                <select id={id('fdept')} value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}><option value="">Any department</option>{cfg.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
              </div>
            </div>
            <label className="perm" style={{ marginTop: 8 }}><input type="checkbox" checked={f.required} onChange={(e) => set('required', e.target.checked)} />Required on the ticket form</label>
          </>
        )}

        {(kind === 'category' || (kind === 'field' && row)) && (
          <label className="perm" style={{ marginTop: 4 }}><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} />Active</label>
        )}

        <label htmlFor={id('pos')}>Order <span className="opt muted">(optional)</span></label>
        <input id={id('pos')} type="number" min={0} max={1000} step={1} value={f.position} onChange={(e) => set('position', e.target.value)} placeholder="Add at the end" style={{ maxWidth: 160 }}
          aria-invalid={posBad} aria-describedby={posBad ? id('pos-err') : undefined} />
        {posBad ? <div className="field-err" id={id('pos-err')}>Enter a whole number from 0 to 1000.</div> : <div className="field-hint">Lower numbers are listed first.</div>}

        {error && <div style={{ marginTop: 12 }}><Alert kind="err">{error}</Alert></div>}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{busy && <Spinner size={14} />}{row ? 'Save changes' : `Add ${m.noun}`}</button>
        </div>
      </form>
    </Modal>
  );
}
