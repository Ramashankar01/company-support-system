'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDateTime, timeAgo } from '@/lib/format';
import { safeLink, type Note } from '@/components/notification-bell';
import { Alert, EmptyState, LoadError, PageHead, Skeleton, Spinner, errorText, useLoad, useUi } from '@/components/ui';

const LIMIT = 25;

/** The bell in the top bar polls every 30 s; it also refreshes when the tab becomes visible, so nudge it after we change what is unread. */
const pingBell = () => document.dispatchEvent(new Event('visibilitychange'));

export default function NotificationsPage() {
  const router = useRouter();
  const ui = useUi();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [markingAll, setMarkingAll] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);

  const list = useLoad(() => api<Note[]>(`/notifications?limit=${LIMIT}&offset=${page * LIMIT}${unreadOnly ? '&unread=true' : ''}`), [page, unreadOnly]);
  const items = list.data?.data ?? [];
  const total = list.data?.meta?.total ?? 0;
  const unread = (list.data?.meta as { unread?: number } | undefined)?.unread ?? 0;
  const from = total === 0 ? 0 : page * LIMIT + 1, to = Math.min(total, page * LIMIT + items.length);

  // marking the last row on the last page as read (in "unread" view) leaves an empty page behind
  useEffect(() => { if (list.data && items.length === 0 && total > 0 && page > 0) setPage(Math.ceil(total / LIMIT) - 1); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [list.data]);

  function show(only: boolean) { setUnreadOnly(only); setPage(0); }

  async function markAll() {
    if (markingAll) return;
    setMarkingAll(true);
    try {
      await api('/notifications/read-all', { method: 'POST', body: {} });
      ui.ok('All notifications marked as read');
      pingBell(); list.reload();
    } catch (e) { ui.err(`Could not mark notifications as read: ${errorText(e)}`); }
    finally { setMarkingAll(false); }
  }

  async function open(n: Note) {
    if (opening) return;
    const to = safeLink(n.link); // the link comes from the server as free text: only in-app paths are followed
    if (!n.readAt) {
      setOpening(n.id);
      try { await api(`/notifications/${encodeURIComponent(n.id)}/read`, { method: 'POST', body: {} }); pingBell(); }
      catch (e) { ui.err(`Could not mark the notification as read: ${errorText(e)}`); }
      finally { setOpening(null); }
    }
    if (to) router.push(to); else list.reload();
  }

  const loading = list.loading;
  return (
    <>
      <PageHead title="Notifications" sub={list.data ? (unread > 0 ? `${unread} unread` : 'You’re all caught up') : ' '}
        action={<button disabled={unread === 0 || markingAll || loading} onClick={markAll}>{markingAll ? <Spinner /> : <CheckCheck size={16} aria-hidden />}Mark all read</button>} />

      <div className="seg" role="group" aria-label="Show" style={{ marginBottom: 14 }}>
        <button aria-pressed={!unreadOnly} onClick={() => show(false)}>All</button>
        <button aria-pressed={unreadOnly} onClick={() => show(true)}>Unread{list.data && unread > 0 ? ` (${unread})` : ''}</button>
      </div>

      {list.error && !list.data && <LoadError message={list.error} onRetry={() => list.reload()} />}
      {list.error && list.data && <div style={{ marginBottom: 12 }}><Alert>{list.error} <button className="sm" style={{ marginLeft: 8 }} onClick={() => list.reload()}>Retry</button></Alert></div>}

      {!(list.error && !list.data) && (
        <div className="card flush" aria-busy={loading} style={{ overflow: 'hidden' }}>
          {loading && (
            <div role="status" aria-label="Loading notifications">
              <span className="sr-only">Loading notifications</span>
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} aria-hidden style={{ display: 'grid', gap: 8, padding: '14px 16px', borderBottom: '1px solid var(--line)' }}><Skeleton h={14} w={`${55 - (i % 3) * 10}%`} /><Skeleton h={12} w="80%" /><Skeleton h={11} w={70} /></div>
              ))}
            </div>
          )}
          {!loading && items.length === 0 && !list.error && (
            unreadOnly
              ? <EmptyState icon={<CheckCheck size={22} />} title="You’re all caught up" action={<button onClick={() => show(false)}>Show all notifications</button>}>There are no unread notifications.</EmptyState>
              : <EmptyState icon={<Bell size={22} />} title="No notifications yet">We’ll let you know here when something needs your attention.</EmptyState>
          )}
          {!loading && items.length > 0 && (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {items.map((n) => {
                const isUnread = !n.readAt, to = safeLink(n.link);
                const body = (
                  <>
                    <span className="t" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {isUnread ? <span className="dot" style={{ background: 'var(--brand)' }} aria-hidden /> : <span style={{ width: 8, flex: 'none' }} aria-hidden />}
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{n.title}</span>
                      {isUnread && <span className="badge brand" style={{ marginLeft: 'auto', padding: '2px 7px' }}>New</span>}
                    </span>
                    {n.body && <span className="b" style={{ whiteSpace: 'normal', paddingLeft: 16, overflowWrap: 'anywhere' }}>{n.body}</span>}
                    <span className="w" style={{ paddingLeft: 16 }}><time dateTime={n.createdAt} title={fmtDateTime(n.createdAt)}>{timeAgo(n.createdAt)}</time></span>
                  </>
                );
                const cls = `note-item${isUnread ? ' unread' : ''}`;
                return (
                  <li key={n.id}>
                    {isUnread || to
                      ? <button className={cls} onClick={() => open(n)} disabled={opening === n.id}>{body}</button>
                      : <div className={cls}>{body}</div>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {total > LIMIT && !list.error && (
        <div className="row spread mt">
          <span className="muted" aria-live="polite">Showing {from}–{to} of {total}</span>
          <div className="row"><button disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Previous</button><button disabled={(page + 1) * LIMIT >= total || loading} onClick={() => setPage(page + 1)}>Next</button></div>
        </div>
      )}
    </>
  );
}
