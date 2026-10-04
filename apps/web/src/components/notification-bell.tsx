'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { errorText, Skeleton, useUi } from '@/components/ui';

export { timeAgo };
export interface Note { id: string; event: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

/** A notification link is an in-app path. Anything else (another site, a script URL) is ignored. */
export const safeLink = (l: string | null) => (l && /^\/(?!\/|\\)/.test(l) ? l : null);

/** Unread count in the top bar, refreshed every 30 s while the tab is visible. Opens a short list of recent notifications. */
export function NotificationBell() {
  const router = useRouter();
  const ui = useUi();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Note[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const refreshCount = useCallback(() => {
    if (document.visibilityState === 'hidden') return;
    api<{ count: number }>('/notifications/unread-count').then((r) => setCount(r.data.count)).catch(() => undefined);
  }, []);
  useEffect(() => {
    refreshCount();
    const t = setInterval(refreshCount, 30_000);
    document.addEventListener('visibilitychange', refreshCount);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', refreshCount); };
  }, [refreshCount]);

  useEffect(() => {
    if (!open) return;
    setItems(null); setError(null);
    api<Note[]>('/notifications?limit=8').then((r) => setItems(r.data)).catch((e) => setError(errorText(e)));
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  async function openNote(n: Note) {
    setOpen(false);
    if (!n.readAt) { setCount((c) => Math.max(0, c - 1)); api(`/notifications/${n.id}/read`, { method: 'POST', body: {} }).catch(() => refreshCount()); }
    const to = safeLink(n.link);
    if (to) router.push(to);
  }
  async function readAll() {
    try {
      await api('/notifications/read-all', { method: 'POST', body: {} });
      setCount(0); setItems((xs) => xs && xs.map((x) => ({ ...x, readAt: x.readAt ?? new Date().toISOString() })));
    } catch (e) { ui.err(errorText(e)); }
  }

  return (
    <div ref={box} className="pop">
      <button ref={trigger} className="ghost icon" aria-label={count ? `Notifications, ${count} unread` : 'Notifications'} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)} style={{ position: 'relative' }}>
        <Bell size={18} aria-hidden />
        {count > 0 && <span className="badge err" style={{ position: 'absolute', top: 2, right: 0, padding: '2px 5px', fontSize: 10.5, background: 'var(--danger)', color: '#fff', minWidth: 17, justifyContent: 'center' }} aria-hidden>{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <div role="region" aria-label="Recent notifications" className="menu" style={{ width: 'min(380px, calc(100vw - 24px))', padding: 0 }}>
          <div className="row spread" style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
            <strong>Notifications</strong>
            <button className="ghost sm" onClick={readAll} disabled={count === 0} style={{ width: 'auto' }}><CheckCheck size={15} aria-hidden />Mark all read</button>
          </div>
          <div style={{ maxHeight: 380, overflowY: 'auto' }} aria-live="polite">
            {items === null && !error && <div style={{ padding: 14, display: 'grid', gap: 10 }}><Skeleton h={14} /><Skeleton h={12} w="70%" /><Skeleton h={14} /></div>}
            {error && <div className="err" style={{ padding: 14 }}>{error}</div>}
            {items?.length === 0 && <div className="muted" style={{ padding: 20, textAlign: 'center' }}>You’re all caught up.</div>}
            {items?.map((n) => (
              <button key={n.id} className={`note-item${n.readAt ? '' : ' unread'}`} onClick={() => openNote(n)}>
                <span className="t">{n.title}</span>
                <span className="b">{n.body}</span>
                <span className="w">{timeAgo(n.createdAt)}</span>
              </button>
            ))}
          </div>
          <div style={{ padding: '8px 14px', borderTop: '1px solid var(--line)' }}><Link href="/notifications" onClick={() => setOpen(false)}>See all notifications</Link></div>
        </div>
      )}
    </div>
  );
}
