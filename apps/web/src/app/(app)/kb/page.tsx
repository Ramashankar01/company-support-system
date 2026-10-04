'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Lock, Plus, Search, Sparkles, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { fmtDateTime, timeAgo } from '@/lib/format';
import { Alert, EmptyState, LinkButton, LoadError, PageHead, Skeleton, Spinner, errorText, useDebounced, useLoad, useUi } from '@/components/ui';

interface Article { id: string; slug: string; title: string; snippet: string; categoryId: string | null; tags: string[]; visibility: string; publishedAt: string | null; updatedAt: string }
interface Category { id: string; name: string; parentId: string | null; count: number }
interface Answer { answer: string; grounded: boolean; sources: { articleId: string; title: string; snippet: string }[] }

const PAGE = 30;
/** The API's search ignores `offset` and caps `limit` at 100, so "load more" for a search asks for a longer first page instead. */
const SEARCH_MAX = 100;

function articlesUrl(search: string, category: string, limit: number, offset: number) {
  const p = new URLSearchParams({ limit: String(limit) });
  if (search) p.set('q', search); else if (offset) p.set('offset', String(offset));
  if (category) p.set('category', category);
  return `/kb/articles?${p}`;
}

export default function HelpCentre() {
  const { can } = useAuth();
  const ui = useUi();
  const cats = useLoad(() => api<Category[]>('/kb/categories'));
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim(), 300);
  const [category, setCategory] = useState('');
  const [items, setItems] = useState<Article[]>([]);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(PAGE); // search mode: how many results were asked for
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const current = useRef('');

  useEffect(() => {
    let live = true;
    current.current = `${search}\n${category}`;
    setState('loading'); setLoadingMore(false); setLimit(PAGE);
    api<Article[]>(articlesUrl(search, category, PAGE, 0))
      .then((r) => { if (live) { setItems(r.data); setTotal(r.meta?.total ?? r.data.length); setState('ready'); } })
      .catch((e) => { if (live) { setItems([]); setError(errorText(e)); setState('error'); } });
    return () => { live = false; };
  }, [search, category, tick]);

  const searching = search !== '';
  const hasMore = searching ? items.length >= limit && limit < SEARCH_MAX : items.length < total;

  async function loadMore() {
    const mine = current.current;
    setLoadingMore(true);
    try {
      if (searching) {
        const next = Math.min(SEARCH_MAX, items.length + PAGE);
        const r = await api<Article[]>(articlesUrl(search, category, next, 0));
        if (current.current !== mine) return;
        setItems(r.data); setTotal(r.meta?.total ?? r.data.length); setLimit(next);
      } else {
        const r = await api<Article[]>(articlesUrl('', category, PAGE, items.length));
        if (current.current !== mine) return;
        setItems((prev) => { const seen = new Set(prev.map((x) => x.id)); return [...prev, ...r.data.filter((x) => !seen.has(x.id))]; });
        setTotal(r.meta?.total ?? total);
      }
    } catch (e) { if (current.current === mine) ui.err(errorText(e)); }
    finally { if (current.current === mine) setLoadingMore(false); }
  }

  const catList = cats.data?.data ?? [];
  const catName = (id: string | null) => catList.find((c) => c.id === id)?.name;
  const shownCats = catList.filter((c) => c.count > 0 || c.id === category);
  const filtered = searching || category !== '';
  const clearAll = () => { setQ(''); setCategory(''); };
  const where = category ? ` in ${catName(category) ?? 'this category'}` : '';
  const summary = searching
    ? `${total} result${total === 1 ? '' : 's'} for “${search}”${where}`
    : items.length < total ? `Showing ${items.length} of ${total} articles${where}` : `${total} article${total === 1 ? '' : 's'}${where}`;

  return (
    <>
      <PageHead title="Help centre" sub="Find answers to common questions" />

      <form className="search-hero" role="search" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="kb-search" className="sr-only">Search the help centre</label>
        <div className="input-icon">
          <Search size={20} aria-hidden style={{ left: 16 }} />
          <input id="kb-search" type="search" autoComplete="off" maxLength={200} placeholder="Search for answers…" value={q} onChange={(e) => setQ(e.target.value)} style={{ textAlign: 'left', paddingRight: 48 }} />
          {q && <button type="button" className="ghost icon sm" aria-label="Clear search" onClick={() => setQ('')} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', minHeight: 32, width: 32 }}><X size={16} aria-hidden /></button>}
        </div>
      </form>

      {can('kb.ask') && <Ask />}

      <div className="chips" role="group" aria-label="Filter by category" style={{ marginBottom: 16 }}>
        <button className="chip" aria-pressed={category === ''} onClick={() => setCategory('')}>All</button>
        {cats.loading && [60, 84, 70].map((w) => <Skeleton key={w} w={w} h={32} style={{ borderRadius: 999 }} />)}
        {shownCats.map((c) => <button key={c.id} className="chip" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>{c.name} <span className="n">{c.count}</span></button>)}
      </div>

      <div aria-busy={state === 'loading'}>
        {state === 'loading' && <ResultSkeleton />}
        {state === 'error' && <LoadError message={error} onRetry={() => setTick((t) => t + 1)} />}
        {state === 'ready' && items.length === 0 && (
          <div className="card">
            {filtered
              ? <EmptyState icon={<Search size={22} />} title="No articles found" action={<button onClick={clearAll}><X size={16} aria-hidden />Clear search</button>}>{searching ? `Nothing matches “${search}”${where}. Check the spelling or try fewer, more general words.` : 'There are no articles in this category yet.'}</EmptyState>
              : <EmptyState icon={<Search size={22} />} title="No articles yet" action={can('kb.manage') ? <LinkButton href="/admin/kb/new" variant="primary" icon={<Plus size={16} aria-hidden />}>Write the first article</LinkButton> : undefined}>Help articles will appear here once they are published.</EmptyState>}
          </div>
        )}
        {state === 'ready' && items.length > 0 && (
          <>
            <p className="muted" aria-live="polite" style={{ margin: '0 0 12px' }}>{summary}</p>
            <ul className="tilegrid" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {items.map((a) => (
                <li key={a.id}>
                  <Link href={`/kb/${encodeURIComponent(a.slug)}`} className="tile-link" style={{ height: '100%' }}>
                    <h3>{a.title}</h3>
                    {a.snippet && <p style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{a.snippet}</p>}
                    <span className="row" style={{ marginTop: 10, gap: 6 }}>
                      {catName(a.categoryId) && <span className="badge">{catName(a.categoryId)}</span>}
                      {a.visibility === 'internal' && <span className="badge brand"><Lock size={12} aria-hidden />Staff only</span>}
                      <time className="muted" dateTime={a.publishedAt ?? a.updatedAt} title={fmtDateTime(a.publishedAt ?? a.updatedAt)} style={{ fontSize: 12, marginLeft: 'auto' }}>{timeAgo(a.publishedAt ?? a.updatedAt)}</time>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {hasMore && (
              <div className="row mt" style={{ justifyContent: 'center' }}>
                <button onClick={loadMore} disabled={loadingMore}>{loadingMore && <Spinner />}{loadingMore ? 'Loading…' : searching ? 'Show more results' : `Load more (${total - items.length} left)`}</button>
              </div>
            )}
            {searching && !hasMore && items.length >= SEARCH_MAX && <p className="muted mt" style={{ textAlign: 'center' }}>Showing the best {SEARCH_MAX} matches. Try a more specific search to narrow them down.</p>}
          </>
        )}
      </div>
    </>
  );
}

function ResultSkeleton() {
  return (
    <div role="status" aria-label="Loading articles">
      <span className="sr-only">Loading articles</span>
      <div className="tilegrid" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="card" style={{ display: 'grid', gap: 8, padding: 16 }}>
            <Skeleton h={16} w="70%" /><Skeleton h={12} /><Skeleton h={12} w="85%" /><Skeleton h={12} w="40%" style={{ marginTop: 6 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

function Ask() {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null); setRes(null);
    try { setRes((await api<Answer>('/kb/ask', { method: 'POST', body: { question: question.trim() } })).data); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  return (
    <section className="card soft" aria-labelledby="ask-h" style={{ marginBottom: 20 }}>
      <h2 id="ask-h" className="row" style={{ gap: 8 }}><Sparkles size={16} aria-hidden />Ask a question</h2>
      <p className="muted">Get a short answer written from our help articles.</p>
      <form className="row" onSubmit={submit}>
        <label htmlFor="kb-ask" className="sr-only">Your question</label>
        <input id="kb-ask" placeholder="e.g. How long does a refund take?" minLength={3} maxLength={500} required value={question} onChange={(e) => setQuestion(e.target.value)} style={{ flex: '1 1 240px', width: 'auto' }} />
        <button className="primary" disabled={busy || question.trim().length < 3}>{busy ? <Spinner /> : <Sparkles size={16} aria-hidden />}{busy ? 'Searching…' : 'Ask'}</button>
      </form>
      <div aria-live="polite">
        {busy && <div className="mt" style={{ display: 'grid', gap: 8 }} aria-hidden><Skeleton h={14} /><Skeleton h={14} w="85%" /><Skeleton h={14} w="60%" /></div>}
        {error && <div className="mt"><Alert>{error}</Alert></div>}
        {res && (
          <div className="mt">
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{res.answer}</div>
            {res.sources.length > 0 && (
              <div className="mt">
                <h3>{res.grounded ? 'Sources' : 'Related articles'}</h3>
                <ul style={{ margin: 0, paddingLeft: 18 }}>{res.sources.map((s) => <li key={s.articleId}><Link href={`/kb/${encodeURIComponent(s.articleId)}`}>{s.title}</Link></li>)}</ul>
              </div>
            )}
            <div className="field-hint">Answers are generated from our help articles and can contain mistakes. Check the source articles.</div>
          </div>
        )}
      </div>
    </section>
  );
}
