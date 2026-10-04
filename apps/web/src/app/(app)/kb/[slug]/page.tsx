'use client';
import { useParams } from 'next/navigation';
import { FileQuestion, Lock, Plus } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Markdown } from '@/components/markdown';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { EmptyState, LinkButton, LoadError, PageHead, PageLoading, errorText, useLoad } from '@/components/ui';

interface Article { id: string; title: string; body: string; tags: string[]; visibility: string; publishedAt: string | null; updatedAt: string }
interface Result { key: string; article: Article | null; error: string | null }

/** The router may hand the segment over still percent-encoded; decode first so encoding it for the API never doubles up. */
const decodeSegment = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export default function ArticlePage() {
  const { slug } = useParams<{ slug: string }>();
  const { can } = useAuth();
  const key = decodeSegment(slug);
  // Re-runs for every slug. The result carries the slug it belongs to, so for the moment between a navigation and its fetch the previous
  // article is never shown under the new address. A 404 is an answer ("not found"), not a failure.
  const load = useLoad<Result>(async () => {
    try { return { key, article: (await api<Article>(`/kb/articles/${encodeURIComponent(key)}`)).data, error: null }; }
    catch (e) { return { key, article: null, error: e instanceof ApiError && e.status === 404 ? null : errorText(e) }; }
  }, [key]);
  const back = { href: '/kb', label: 'Help centre' };

  const res = load.data?.key === key ? load.data : null;
  if (!res) return <PageLoading rows={6} />;
  if (res.error) return <><PageHead title="Article" back={back} /><LoadError message={res.error} onRetry={() => load.reload()} /></>;
  const a = res.article;
  if (!a) {
    return (
      <>
        <PageHead title="Article not found" back={back} />
        <div className="card">
          <EmptyState icon={<FileQuestion size={22} />} title="We couldn’t find that article"
            action={<LinkButton href="/kb" variant="primary">Back to the help centre</LinkButton>}>
            It may have been moved, unpublished, or is only available to staff. Try searching the help centre instead.
          </EmptyState>
        </div>
      </>
    );
  }

  const updated = a.publishedAt ?? a.updatedAt;
  const newTicket = can('tickets.view_all') ? '/agent/tickets/new' : '/customer/tickets/new';
  return (
    <>
      <PageHead title={a.title} back={back}
        sub={<span className="row" style={{ gap: 8 }}><span>Last updated <time dateTime={updated} title={fmtDateTime(updated)}>{fmtDate(updated)}</time></span>{a.visibility === 'internal' && <span className="badge brand"><Lock size={12} aria-hidden />Staff only</span>}</span>} />
      <article className="card article narrow-col">
        <Markdown source={a.body} />
        {a.tags.length > 0 && <ul className="row mt" style={{ listStyle: 'none', margin: '16px 0 0', padding: 0 }} aria-label="Tags">{a.tags.map((t) => <li key={t}><span className="badge">{t}</span></li>)}</ul>}
      </article>
      {can('tickets.create') && (
        <div className="card soft narrow-col mt row spread" style={{ padding: '14px 18px' }}>
          <div><strong>Still need help?</strong><div className="muted">If this article didn’t answer your question, we’re happy to help.</div></div>
          <LinkButton href={newTicket} icon={<Plus size={16} aria-hidden />}>Create a ticket</LinkButton>
        </div>
      )}
    </>
  );
}
