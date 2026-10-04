'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Archive, BookOpen, FolderTree, Lock, Plus, RefreshCw, Search, Send, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDateTime, timeAgo } from '@/lib/format';
import { Alert, EmptyState, LinkButton, LoadError, Modal, PageHead, Skeleton, Spinner, TableSkeleton, errorText, useDebounced, useLoad, useUi } from '@/components/ui';

interface Article { id: string; slug: string; title: string; status: string; visibility: string; categoryId: string | null; currentVersion: number; publishedVersion: number | null; hasUnpublishedChanges: boolean; updatedAt: string }
interface Category { id: string; name: string; parentId: string | null; count?: number }

const LIMIT = 50;
const STATUSES: [string, string][] = [['', 'All'], ['draft', 'Drafts'], ['published', 'Published'], ['archived', 'Archived']];
const STATUS_TONE: Record<string, string> = { published: 'ok', draft: 'info', archived: '' };
const STATUS_LABEL: Record<string, string> = { published: 'Published', draft: 'Draft', archived: 'Archived' };

export default function KbAdmin() {
  const ui = useUi();
  const cats = useLoad(() => api<Category[]>('/kb/categories'));
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim(), 300);
  const [showCats, setShowCats] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // The page number belongs to one status+search combination; a different one starts again at the first page without a second fetch.
  const filterKey = `${status}\n${search}`;
  const [pg, setPg] = useState({ key: filterKey, page: 0 });
  const page = pg.key === filterKey ? pg.page : 0;
  const setPage = (p: number) => setPg({ key: filterKey, page: p });

  const list = useLoad(() => {
    const params = new URLSearchParams({ limit: String(LIMIT), offset: String(page * LIMIT) });
    if (status) params.set('status', status);
    if (search) params.set('q', search);
    return api<Article[]>(`/admin/kb/articles?${params}`);
  }, [status, search, page]);
  const rows = list.data?.data ?? [];
  const total = list.data?.meta?.total ?? 0;
  const from = total === 0 ? 0 : page * LIMIT + 1, to = Math.min(total, page * LIMIT + rows.length);
  const firstLoad = list.loading;
  const filtered = status !== '' || search !== '';

  // archiving the last row of the last page leaves an empty page behind
  useEffect(() => { if (list.data && rows.length === 0 && total > 0 && page > 0) setPage(Math.ceil(total / LIMIT) - 1); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [list.data]);

  const catName = (id: string | null) => cats.data?.data.find((c) => c.id === id)?.name;

  async function act(a: Article, kind: 'publish' | 'archive') {
    if (busyId) return;
    if (kind === 'archive' && !(await ui.confirm({ title: `Archive “${a.title}”?`, body: 'It disappears from search and the help centre. You can republish it later.', confirmLabel: 'Archive', danger: true }))) return;
    setBusyId(a.id);
    try {
      const r = await api<{ index?: { warning?: string | null } }>(`/admin/kb/articles/${encodeURIComponent(a.id)}/${kind}`, { method: 'POST', body: {} });
      ui.ok(kind === 'archive' ? `Archived “${a.title}”` : `Published “${a.title}”`);
      if (kind === 'publish' && r.data?.index?.warning) ui.info(`Published, with a warning: ${r.data.index.warning}`);
      list.reload();
    } catch (e) { ui.err(`Could not ${kind} “${a.title}”: ${errorText(e)}`); }
    finally { setBusyId(null); }
  }

  return (
    <>
      <PageHead title="Knowledge base" sub={list.data ? `${total} article${total === 1 ? '' : 's'}${filtered ? ' match your filters' : ''}` : ' '}
        action={<>
          <button onClick={() => setShowCats(true)}><FolderTree size={16} aria-hidden />Categories</button>
          <LinkButton href="/admin/kb/new" variant="primary" icon={<Plus size={16} aria-hidden />}>New article</LinkButton>
        </>} />

      <div className="toolbar">
        <div className="chips" role="group" aria-label="Status">
          {STATUSES.map(([k, label]) => <button key={k} className="chip" aria-pressed={status === k} onClick={() => setStatus(k)}>{label}</button>)}
        </div>
        <div className="input-icon grow" style={{ maxWidth: 360, marginLeft: 'auto' }}>
          <Search size={16} aria-hidden />
          <input type="search" aria-label="Search article titles" placeholder="Search titles" maxLength={200} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="icon" aria-label="Refresh the list" title="Refresh" onClick={() => list.reload()} disabled={list.loading || list.refreshing}><RefreshCw size={16} className={list.refreshing ? 'spin' : ''} aria-hidden /></button>
      </div>

      {list.error ? <LoadError message={list.error} onRetry={() => list.reload()} /> : (
        <div className="card tablewrap" aria-busy={firstLoad}>
          <table className="rtable">
            <caption className="sr-only">Knowledge base articles</caption>
            <thead><tr><th scope="col">Title</th><th scope="col">Category</th><th scope="col">Status</th><th scope="col">Audience</th><th scope="col" className="cell-hide-mobile">Version</th><th scope="col">Updated</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {firstLoad && <TableSkeleton cols={7} />}
              {!firstLoad && rows.map((a) => {
                const busy = busyId === a.id;
                return (
                  <tr key={a.id}>
                    <td className="cell-title"><Link href={`/admin/kb/${encodeURIComponent(a.id)}`}>{a.title}</Link></td>
                    <td data-label="Category">{catName(a.categoryId) ?? <span className="muted">—</span>}</td>
                    <td data-label="Status">
                      <div className="row" style={{ gap: 6 }}>
                        <span className={`badge ${STATUS_TONE[a.status] ?? ''}`}>{STATUS_LABEL[a.status] ?? a.status}</span>
                        {a.hasUnpublishedChanges && <span className="badge warn">Unpublished changes</span>}
                      </div>
                    </td>
                    <td data-label="Audience">{a.visibility === 'internal' ? <span className="badge brand"><Lock size={12} aria-hidden />Staff only</span> : <span className="muted">Everyone</span>}</td>
                    <td data-label="Version" className="num cell-hide-mobile">v{a.currentVersion}</td>
                    <td data-label="Updated"><time dateTime={a.updatedAt} title={fmtDateTime(a.updatedAt)} className="muted">{timeAgo(a.updatedAt)}</time></td>
                    <td>
                      <div className="tbl-actions">
                        <Link className="btn sm" href={`/admin/kb/${encodeURIComponent(a.id)}`} aria-label={`Edit ${a.title}`}>Edit</Link>
                        {a.status !== 'archived' && (a.status !== 'published' || a.hasUnpublishedChanges) && (
                          <button className="sm" disabled={busy} onClick={() => act(a, 'publish')} aria-label={`Publish ${a.title}`}>{busy ? <Spinner size={14} /> : <Send size={14} aria-hidden />}{a.status === 'published' ? 'Publish changes' : 'Publish'}</button>
                        )}
                        {a.status === 'archived' && <button className="sm" disabled={busy} onClick={() => act(a, 'publish')} aria-label={`Republish ${a.title}`}>{busy ? <Spinner size={14} /> : <Send size={14} aria-hidden />}Republish</button>}
                        {a.status === 'published' && <button className="sm danger" disabled={busy} onClick={() => act(a, 'archive')} aria-label={`Archive ${a.title}`}>{busy ? <Spinner size={14} /> : <Archive size={14} aria-hidden />}Archive</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!firstLoad && rows.length === 0 && (
            filtered
              ? <EmptyState icon={<Search size={22} />} title="No articles match" action={<button onClick={() => { setQ(''); setStatus(''); }}><X size={16} aria-hidden />Clear filters</button>}>Try a different status or search term.</EmptyState>
              : <EmptyState icon={<BookOpen size={22} />} title="No articles yet" action={<LinkButton href="/admin/kb/new" variant="primary" icon={<Plus size={16} aria-hidden />}>Write the first article</LinkButton>}>Articles you publish appear in the help centre and power suggested answers on tickets.</EmptyState>
          )}
        </div>
      )}
      {total > LIMIT && !list.error && (
        <div className="row spread mt">
          <span className="muted" aria-live="polite">Showing {from}–{to} of {total}</span>
          <div className="row"><button disabled={page === 0 || list.loading} onClick={() => setPage(page - 1)}>Previous</button><button disabled={(page + 1) * LIMIT >= total || list.loading} onClick={() => setPage(page + 1)}>Next</button></div>
        </div>
      )}
      {showCats && <Categories onClose={() => { setShowCats(false); cats.reload(); }} />}
    </>
  );
}

function Categories({ onClose }: { onClose(): void }) {
  const ui = useUi();
  const load = useLoad(() => api<Category[]>('/kb/categories'));
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const list = load.data?.data ?? [];

  async function add(e: FormEvent) {
    e.preventDefault();
    if (adding || !name.trim()) return;
    setAdding(true);
    try { await api('/admin/kb/categories', { method: 'POST', body: { name: name.trim(), parentId: parent || null } }); ui.ok(`Added category “${name.trim()}”`); setName(''); load.reload(); }
    catch (err) { ui.err(errorText(err)); }
    finally { setAdding(false); }
  }
  async function remove(c: Category) {
    if (removing) return;
    if (!(await ui.confirm({ title: `Delete the category “${c.name}”?`, body: 'Articles in it must be moved first, and it must have no subcategories.', confirmLabel: 'Delete category', danger: true }))) return;
    setRemoving(c.id);
    try { await api(`/admin/kb/categories/${encodeURIComponent(c.id)}`, { method: 'DELETE' }); ui.ok(`Deleted “${c.name}”`); load.reload(); }
    catch (err) { ui.err(errorText(err)); }
    finally { setRemoving(null); }
  }

  return (
    <Modal title="Knowledge base categories" onClose={onClose}>
      {load.error && <div style={{ marginBottom: 10 }}><Alert>{load.error} <button className="sm" style={{ marginLeft: 8 }} onClick={() => load.reload()}>Retry</button></Alert></div>}
      <div style={{ maxHeight: 260, overflowY: 'auto', margin: '0 -4px' }}>
        {load.loading && <div role="status" aria-label="Loading categories" style={{ display: 'grid', gap: 10, padding: '6px 4px' }}><Skeleton h={16} w="60%" /><Skeleton h={16} w="45%" /><Skeleton h={16} w="55%" /></div>}
        {!load.loading && !load.error && list.length === 0 && <p className="muted">No categories yet. Add the first one below.</p>}
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {list.map((c) => (
            <li key={c.id} className="row spread" style={{ padding: '6px 4px', borderBottom: '1px solid var(--line)', flexWrap: 'nowrap' }}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere', paddingLeft: c.parentId ? 18 : 0 }}>
                {c.parentId && <span aria-hidden>↳ </span>}{c.name} <span className="muted">({c.count ?? 0} published)</span>
              </span>
              <button type="button" className="danger sm" disabled={removing === c.id} onClick={() => remove(c)} aria-label={`Delete category ${c.name}`}>{removing === c.id ? <Spinner size={14} /> : <Trash2 size={14} aria-hidden />}Delete</button>
            </li>
          ))}
        </ul>
      </div>
      <form onSubmit={add}>
        <div className="form-grid">
          <div><label htmlFor="cat-name">New category</label><input id="cat-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label htmlFor="cat-parent">Parent <span className="opt muted">(optional)</span></label><select id="cat-parent" value={parent} onChange={(e) => setParent(e.target.value)}><option value="">None</option>{list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        </div>
        <div className="form-actions"><button type="button" onClick={onClose}>Done</button><button className="primary" disabled={adding || !name.trim()}>{adding && <Spinner />}Add category</button></div>
      </form>
    </Modal>
  );
}
