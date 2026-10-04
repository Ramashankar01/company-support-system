'use client';
import { useCallback, useDeferredValue, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Archive, Eye, Pencil, RotateCcw, Save, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { Markdown } from '@/components/markdown';
import { fmtDateTime } from '@/lib/format';
import { Alert, LoadError, PageHead, PageLoading, Spinner, errorText, useUi } from '@/components/ui';

interface Article {
  id: string; title: string; body: string; tags: string[]; categoryId: string | null; visibility: string; status: string;
  currentVersion: number; publishedVersion: number | null; hasUnpublishedChanges: boolean; versions?: { version: number; note: string | null; createdAt: string }[];
}
interface Category { id: string; name: string }
interface Form { title: string; body: string; tags: string; categoryId: string; visibility: string; note: string }

const EMPTY: Form = { title: '', body: '', tags: '', categoryId: '', visibility: 'public', note: '' };
const BODY_MAX = 50_000;
const fromArticle = (a: Article): Form => ({ title: a.title, body: a.body, tags: a.tags.join(', '), categoryId: a.categoryId ?? '', visibility: a.visibility, note: '' });
/** What counts as "changed": everything except the optional change note. */
const snapshot = (f: Form) => JSON.stringify([f.title, f.body, f.tags, f.categoryId, f.visibility]);
const payload = (f: Form, existing: boolean) => ({
  title: f.title.trim(), body: f.body, tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean), categoryId: f.categoryId || null, visibility: f.visibility,
  ...(existing && f.note.trim() ? { note: f.note.trim() } : {}),
});
const enc = encodeURIComponent;
const STATUS_TONE: Record<string, string> = { published: 'ok', draft: 'info', archived: '' };
const STATUS_LABEL: Record<string, string> = { published: 'Published', draft: 'Draft', archived: 'Archived' };

/** Below this width the editor and the preview share the screen as two tabs; above it they sit side by side. */
const NARROW = '(max-width: 1100px)';
const subscribeNarrow = (cb: () => void) => { const m = window.matchMedia(NARROW); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches, () => false);

type Busy = null | 'save' | 'publish' | 'archive' | 'restore';
type Notice = { kind: 'err' | 'warn'; text: string } | null;

export default function ArticleEditor() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const ui = useUi();
  const isNew = id === 'new';
  const narrow = useNarrow();
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const [a, setA] = useState<Article | null>(null);
  const [cats, setCats] = useState<Category[]>([]);
  const [catsState, setCatsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [f, setF] = useState<Form>(EMPTY);
  const [saved, setSaved] = useState(() => snapshot(EMPTY)); // what the server holds, so "dirty" is a comparison and not a flag to forget
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>(isNew ? 'ready' : 'loading');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const seq = useRef(0);
  const asking = useRef(false);

  // A new article gets an id with its first successful save. From then on every save updates that article, even if the page has not
  // navigated yet, so a failed publish can never lead to a second, duplicate draft.
  const articleId = isNew ? createdId : id;
  const dirty = snapshot(f) !== saved;
  const deferredBody = useDeferredValue(f.body);

  /** Loads the article. `resetForm` replaces what is in the editor with the server's copy. Returns false when a newer request made this one obsolete. */
  const fetchArticle = useCallback(async (resetForm: boolean): Promise<boolean> => {
    const mine = ++seq.current;
    try {
      const r = await api<Article>(`/admin/kb/articles/${enc(id)}`);
      if (seq.current !== mine) return false;
      setA(r.data);
      if (resetForm) { const nf = fromArticle(r.data); setF(nf); setSaved(snapshot(nf)); }
      return true;
    } catch (e) { if (seq.current !== mine) return false; throw e; }
  }, [id]);

  const loadExisting = useCallback(() => {
    setLoad('loading'); setA(null);
    fetchArticle(true).then((ok) => { if (ok) setLoad('ready'); }).catch((e) => { setLoadError(errorText(e)); setLoad('error'); });
  }, [fetchArticle]);

  useEffect(() => {
    if (isNew) { setLoad('ready'); return; }
    loadExisting();
    return () => { seq.current++; };
  }, [isNew, loadExisting]);

  useEffect(() => {
    let live = true;
    api<Category[]>('/kb/categories').then((r) => { if (live) { setCats(r.data); setCatsState('ready'); } }).catch(() => { if (live) setCatsState('error'); });
    return () => { live = false; };
  }, []);

  // Unsaved changes: the browser asks before a reload/close, and in-app links (breadcrumb, menu, ...) ask through our own dialog.
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    const onClick = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname + url.search === window.location.pathname + window.location.search) return;
      e.preventDefault(); e.stopPropagation();
      if (asking.current) return;
      asking.current = true;
      void ui.confirm({ title: 'Leave without saving?', body: 'You have changes to this article that have not been saved. If you leave now they will be lost.', confirmLabel: 'Discard changes', danger: true })
        .then((leave) => { if (leave) router.push(url.pathname + url.search + url.hash); })
        .finally(() => { asking.current = false; });
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true); // capture: runs before the router's own link handler
    return () => { window.removeEventListener('beforeunload', beforeUnload); document.removeEventListener('click', onClick, true); };
  }, [dirty, router, ui]);

  const titleOk = f.title.trim().length >= 3;
  const bodyOk = f.body.trim().length > 0;
  const hint = !titleOk ? 'Add a title of at least 3 characters to save.' : !bodyOk ? 'Add some content to publish. You can still save a draft.' : null;
  const set = (patch: Partial<Form>) => setF((cur) => ({ ...cur, ...patch }));

  async function save(publish: boolean) {
    if (busy) return;
    setBusy(publish ? 'publish' : 'save'); setNotice(null);
    const sent = snapshot(f);
    const body = payload(f, !!articleId);
    let target = articleId;
    const wasNew = !target;
    try {
      if (!target) { target = (await api<Article>('/admin/kb/articles', { method: 'POST', body })).data.id; setCreatedId(target); }
      else await api(`/admin/kb/articles/${enc(target)}`, { method: 'PATCH', body });
    } catch (e) { setNotice({ kind: 'err', text: errorText(e) }); setBusy(null); return; }
    // The article exists on the server now: remember what was saved before anything else can fail.
    setSaved(sent); set({ note: '' });

    if (publish) {
      try {
        const r = await api<{ index?: { warning?: string | null } }>(`/admin/kb/articles/${enc(target)}/publish`, { method: 'POST', body: {} });
        ui.ok('Saved and published');
        if (r.data?.index?.warning) setNotice({ kind: 'warn', text: `Published, with a warning: ${r.data.index.warning}` });
      } catch (e) {
        const text = `Your changes were saved as a draft, but publishing failed: ${errorText(e)}`;
        setNotice({ kind: 'err', text }); ui.err(text);
      }
    } else ui.ok(wasNew ? 'Draft created' : 'Draft saved');

    if (wasNew) router.replace(`/admin/kb/${enc(target)}`);
    else await fetchArticle(false).catch(() => ui.err('Saved, but the version details could not be refreshed. Reload the page to see them.'));
    setBusy(null);
  }

  async function restore(version: number) {
    if (busy || !articleId) return;
    const ok = await ui.confirm({
      title: `Restore version ${version}?`,
      body: `It becomes a new version and is not published until you publish.${dirty ? ' The text you are editing now is replaced, and your unsaved changes are lost.' : ''}`,
      confirmLabel: 'Restore version',
    });
    if (!ok) return;
    setBusy('restore'); setNotice(null);
    try { await api(`/admin/kb/articles/${enc(articleId)}/restore`, { method: 'POST', body: { version } }); await fetchArticle(true); ui.ok(`Restored version ${version} as a new version`); }
    catch (e) { setNotice({ kind: 'err', text: errorText(e) }); }
    finally { setBusy(null); }
  }

  async function archive() {
    if (busy || !articleId) return;
    const ok = await ui.confirm({ title: 'Archive this article?', body: 'It disappears from search and the help centre. You can republish it later.', confirmLabel: 'Archive', danger: true });
    if (!ok) return;
    setBusy('archive'); setNotice(null);
    try { await api(`/admin/kb/articles/${enc(articleId)}/archive`, { method: 'POST', body: {} }); await fetchArticle(false); ui.ok('Article archived'); }
    catch (e) { setNotice({ kind: 'err', text: errorText(e) }); }
    finally { setBusy(null); }
  }

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 'edit' : e.key === 'End' ? 'preview' : tab === 'edit' ? 'preview' : 'edit';
    setTab(next); document.getElementById(`kb-tab-${next}`)?.focus();
  }

  const back = { href: '/admin/kb', label: 'All articles' };
  if (load === 'loading') return <PageLoading rows={6} />;
  if (load === 'error') return <><PageHead title="Article" back={back} /><LoadError message={loadError} onRetry={loadExisting} /></>;

  const showEdit = !narrow || tab === 'edit', showPreview = !narrow || tab === 'preview';
  const panel = (name: 'edit' | 'preview') => (narrow ? { role: 'tabpanel' as const, 'aria-labelledby': `kb-tab-${name}` } : {});
  const unknownCategory = catsState === 'ready' && f.categoryId !== '' && !cats.some((c) => c.id === f.categoryId);

  return (
    <>
      <PageHead title={isNew ? 'New article' : a?.title || 'Article'} back={back}
        sub={a
          ? <span className="row" style={{ gap: 8 }}><span className={`badge ${STATUS_TONE[a.status] ?? ''}`}>{STATUS_LABEL[a.status] ?? a.status}</span><span>Version {a.currentVersion}{a.hasUnpublishedChanges ? ` · live version is ${a.publishedVersion}` : ''}</span></span>
          : 'Drafts stay private to editors until you publish them.'} />

      {a?.status === 'archived' && <div style={{ marginBottom: 14 }}><Alert kind="info">This article is archived and hidden from readers. Publishing it makes it visible again.</Alert></div>}

      {narrow && (
        <div className="seg" role="tablist" aria-label="Editor view" style={{ marginBottom: 14 }}>
          <button role="tab" id="kb-tab-edit" aria-selected={tab === 'edit'} aria-controls="kb-panel-edit" tabIndex={tab === 'edit' ? 0 : -1} onClick={() => setTab('edit')} onKeyDown={onTabKey}><Pencil size={14} aria-hidden />Edit</button>
          <button role="tab" id="kb-tab-preview" aria-selected={tab === 'preview'} aria-controls="kb-panel-preview" tabIndex={tab === 'preview' ? 0 : -1} onClick={() => setTab('preview')} onKeyDown={onTabKey}><Eye size={14} aria-hidden />Preview</button>
        </div>
      )}

      <div className="cols">
        <section className="card" id="kb-panel-edit" hidden={!showEdit} {...panel('edit')}>
          <label htmlFor="kb-title" style={{ marginTop: 0 }}>Title</label>
          <input id="kb-title" value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={200} aria-describedby="kb-title-hint" aria-invalid={f.title !== '' && !titleOk} autoFocus={isNew} />
          <div id="kb-title-hint" className={f.title !== '' && !titleOk ? 'field-err' : 'field-hint'}>At least 3 characters.</div>

          <div className="form-grid">
            <div>
              <label htmlFor="kb-cat">Category</label>
              <select id="kb-cat" value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })} disabled={catsState === 'error'} aria-describedby={catsState === 'error' ? 'kb-cat-err' : undefined}>
                <option value="">None</option>
                {unknownCategory && <option value={f.categoryId}>Unknown category</option>}
                {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {catsState === 'error' && <div id="kb-cat-err" className="field-err">Categories could not be loaded. Reload the page to change the category.</div>}
            </div>
            <div>
              <label htmlFor="kb-vis">Audience</label>
              <select id="kb-vis" value={f.visibility} onChange={(e) => set({ visibility: e.target.value })}>
                <option value="public">Everyone (customers and staff)</option>
                <option value="internal">Staff only</option>
              </select>
            </div>
          </div>

          <label htmlFor="kb-tags">Tags <span className="muted">(comma separated)</span></label>
          <input id="kb-tags" value={f.tags} onChange={(e) => set({ tags: e.target.value })} />

          <label htmlFor="kb-body">Content <span className="muted">(Markdown: # headings, **bold**, - lists, [links](https://…))</span></label>
          <textarea id="kb-body" rows={18} value={f.body} maxLength={BODY_MAX} onChange={(e) => set({ body: e.target.value })} aria-describedby="kb-body-count" spellCheck style={{ fontFamily: 'var(--mono)' }} />
          <div id="kb-body-count" className="field-hint" style={{ textAlign: 'right' }}>{f.body.length.toLocaleString()} / {BODY_MAX.toLocaleString()} characters</div>

          {articleId && <><label htmlFor="kb-note">Change note <span className="opt muted">(optional)</span></label><input id="kb-note" value={f.note} maxLength={200} onChange={(e) => set({ note: e.target.value })} /></>}

          {notice && <div style={{ marginTop: 14 }}><Alert kind={notice.kind} onClose={() => setNotice(null)}>{notice.text}</Alert></div>}
          <div className="field-hint" id="kb-save-hint" role="status" style={{ marginTop: 14, minHeight: 20 }}>
            {hint ?? (dirty ? '● You have unsaved changes.' : articleId ? 'All changes saved.' : '')}
          </div>
          <div className="form-actions" style={{ marginTop: 8 }}>
            {a && a.status !== 'archived' && <button type="button" className="danger" style={{ marginRight: 'auto' }} disabled={!!busy} onClick={archive}>{busy === 'archive' ? <Spinner /> : <Archive size={16} aria-hidden />}Archive</button>}
            <button type="button" disabled={!!busy || !titleOk} aria-describedby={hint ? 'kb-save-hint' : undefined} onClick={() => save(false)}>{busy === 'save' ? <Spinner /> : <Save size={16} aria-hidden />}Save draft</button>
            <button type="button" className="primary" disabled={!!busy || !titleOk || !bodyOk} aria-describedby={hint ? 'kb-save-hint' : undefined} onClick={() => save(true)}>{busy === 'publish' ? <Spinner /> : <Send size={16} aria-hidden />}Save and publish</button>
          </div>
        </section>

        <section className="card" id="kb-panel-preview" hidden={!showPreview} {...panel('preview')} style={narrow ? undefined : { position: 'sticky', top: 72, maxHeight: 'calc(100vh - 92px)', overflow: 'auto' }}>
          <h2>Preview</h2>
          <p className="field-hint" style={{ marginTop: 0 }}>How readers will see this text once it is published.</p>
          {showPreview && (
            <div className="article" style={{ opacity: deferredBody === f.body ? 1 : 0.6 }}>
              <div style={{ fontSize: 22, fontWeight: 650, letterSpacing: '-.012em', lineHeight: 1.25, margin: '10px 0 12px', overflowWrap: 'anywhere' }}>{f.title.trim() || 'Untitled article'}</div>
              {deferredBody.trim() ? <Markdown source={deferredBody} /> : <p className="muted">Nothing to preview yet. Start writing and it appears here.</p>}
            </div>
          )}
        </section>
      </div>

      {a?.versions && a.versions.length > 0 && (
        <section className="mt" aria-labelledby="kb-versions">
          <h2 id="kb-versions">Version history</h2>
          <div className="card tablewrap">
            <table className="rtable">
              <thead><tr><th scope="col">Version</th><th scope="col">Change note</th><th scope="col">Saved</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {a.versions.map((v) => (
                  <tr key={v.version}>
                    <td className="cell-title"><span className="row" style={{ gap: 6 }}>v{v.version}{v.version === a.publishedVersion && <span className="badge ok">Live</span>}{v.version === a.currentVersion && <span className="badge">Latest</span>}</span></td>
                    <td data-label="Change note" className="muted">{v.note ?? '—'}</td>
                    <td data-label="Saved" className="muted">{fmtDateTime(v.createdAt)}</td>
                    <td><div className="tbl-actions">{v.version !== a.currentVersion && <button className="sm" disabled={!!busy} onClick={() => restore(v.version)} aria-label={`Restore version ${v.version}`}>{busy === 'restore' ? <Spinner size={14} /> : <RotateCcw size={14} aria-hidden />}Restore</button>}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
