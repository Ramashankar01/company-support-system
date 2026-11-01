'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Inbox, Plus, RefreshCw, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { slaSummary, useTicketConfig, type Ticket } from '@/lib/tickets';
import { fmtDateTime, timeAgo } from '@/lib/format';
import { Alert, EmptyState, LinkButton, PageHead, PriorityTag, StatusBadge, TableSkeleton, errorText, useDebounced } from '@/components/ui';
import { useAuth } from '@/components/auth';
import type { ReactNode } from 'react';

export const VIEWS = [
  { key: 'open', label: 'Open', query: 'statusKind=open' },
  { key: 'unassigned', label: 'Unassigned', query: 'unassigned=true' },
  { key: 'mine', label: 'Assigned to me', query: 'assignee=me&statusKind=open' },
  { key: 'waiting', label: 'Waiting', query: 'statusKind=waiting' },
  { key: 'high_risk', label: 'AI high risk', query: 'risk=high&statusKind=open' },
  { key: 'breached', label: 'SLA breached', query: 'sla=breached' },
  { key: 'at_risk', label: 'SLA at risk', query: 'sla=at_risk' },
  { key: 'resolved', label: 'Resolved', query: 'statusKind=resolved' },
  { key: 'all', label: 'All', query: '' },
  // reached from the "My work" tiles, so a tile's number matches the list it opens
  { key: 'mine_breached', label: 'My SLA breached', query: 'assignee=me&sla=breached', hidden: true },
  { key: 'mine_at_risk', label: 'My SLA at risk', query: 'assignee=me&sla=at_risk', hidden: true },
  { key: 'mine_high_risk', label: 'My AI high risk', query: 'assignee=me&risk=high&statusKind=open', hidden: true },
] as const;
export type QueueView = (typeof VIEWS)[number]['key'];

/** What a customer can filter by (they only ever see their own tickets). */
const CUSTOMER_VIEWS: { key: QueueView; label: string; query: string }[] = [
  { key: 'all', label: 'All', query: '' }, { key: 'open', label: 'Open', query: 'statusKind=open' },
  { key: 'waiting', label: 'Waiting for you', query: 'statusKind=waiting' }, { key: 'resolved', label: 'Resolved', query: 'statusKind=resolved' },
];

const LIMIT = 25;

export function TicketList({ base, staff, view: controlled, onViewChange, above }: { base: '/customer' | '/agent'; staff: boolean; view?: QueueView; onViewChange?: (v: QueueView) => void; above?: ReactNode }) {
  const { can } = useAuth();
  const cfgLoad = useTicketConfig();
  const cfg = cfgLoad.data?.data;
  const [inner, setInner] = useState<QueueView>(staff ? 'open' : 'all');
  const view = controlled ?? inner;
  const setView = (v: QueueView) => { setInner(v); onViewChange?.(v); setPage(0); };
  const urlQ = useSearchParams().get('q') ?? '';
  const [q, setQ] = useState(urlQ);
  const search = useDebounced(q.trim(), 300);
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Ticket[]>([]);
  const [total, setTotal] = useState(0);
  const [risk, setRisk] = useState<Record<string, number>>({});
  const [people, setPeople] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // a search typed in the command palette arrives as ?q=
  useEffect(() => { setQ(urlQ); setPage(0); }, [urlQ]);
  useEffect(() => { setPage(0); }, [search, controlled]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    const all = [...VIEWS, ...CUSTOMER_VIEWS];
    const v = all.find((x) => x.key === view) ?? VIEWS[0];
    const params = [v.query, search ? `q=${encodeURIComponent(search)}` : '', `limit=${LIMIT}`, `offset=${page * LIMIT}`].filter(Boolean).join('&');
    api<Ticket[]>(`/tickets?${params}`)
      .then((r) => {
        if (!live) return;
        const meta = r.meta as { risk?: Record<string, number>; people?: Record<string, string> } | undefined;
        setRows(r.data); setTotal(r.meta?.total ?? 0); setRisk(meta?.risk ?? {}); setPeople(meta?.people ?? {}); setError(null);
      })
      .catch((e) => live && setError(errorText(e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [view, search, page, tick]);

  const status = (id: string) => cfg?.statuses.find((s) => s.id === id);
  const priority = (id: string) => cfg?.priorities.find((p) => p.id === id);
  const level = (id: string | null) => cfg?.levels.find((l) => l.id === id)?.name;
  const isOpen = (id: string) => ['open', 'waiting'].includes(status(id)?.kind ?? '');
  const showRisk = staff && Object.keys(risk).length > 0;
  const cols = staff ? 7 + (showRisk ? 1 : 0) : 4;
  const chips: { key: QueueView; label: string }[] = staff ? VIEWS.filter((v) => !('hidden' in v) || v.key === view) : CUSTOMER_VIEWS;
  const from = total === 0 ? 0 : page * LIMIT + 1, to = Math.min(total, (page + 1) * LIMIT);
  const ready = !loading && !!cfg;
  const newHref = `${base}/tickets/new`;

  return (
    <>
      <PageHead title={staff ? 'Ticket queue' : 'My tickets'} sub={cfg || !loading ? `${total} ticket${total === 1 ? '' : 's'}${search ? ` matching “${search}”` : ''}` : ' '}
        action={can('tickets.create') ? <LinkButton href={newHref} variant="primary" icon={<Plus size={16} aria-hidden />}>New ticket</LinkButton> : undefined} />
      {above}
      <div id="ticket-list" style={{ scrollMarginTop: 72 }} />
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Show">
          {chips.map((v) => <button key={v.key} className="chip" aria-pressed={view === v.key} onClick={() => setView(v.key)}>{v.label}</button>)}
        </div>
        <div className="input-icon grow" style={{ maxWidth: 360, marginLeft: 'auto' }}>
          <Search size={16} aria-hidden />
          <input type="search" aria-label="Search tickets" placeholder="Search subject or #number" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="icon" aria-label="Refresh the list" title="Refresh" onClick={() => setTick((t) => t + 1)} disabled={loading}><RefreshCw size={16} className={loading ? 'spin' : ''} aria-hidden /></button>
      </div>
      {(error || cfgLoad.error) && <div style={{ marginBottom: 12 }}><Alert>{error ?? cfgLoad.error} <button className="sm" style={{ marginLeft: 8 }} onClick={() => { setTick((t) => t + 1); cfgLoad.reload(); }}>Retry</button></Alert></div>}
      <div className="card tablewrap" aria-busy={!ready}>
        <table className="rtable">
          <caption className="sr-only">{staff ? 'Tickets in the queue' : 'Your tickets'}</caption>
          <thead><tr><th scope="col">#</th><th scope="col">Subject</th><th scope="col">Status</th><th scope="col">Priority</th>
            {staff && <><th scope="col">Assignee</th><th scope="col">SLA</th></>}{showRisk && <th scope="col">AI risk</th>}{staff && <th scope="col">Level</th>}<th scope="col">Updated</th></tr></thead>
          <tbody>
            {!ready && !error && <TableSkeleton cols={cols + 1} />}
            {ready && rows.map((t) => {
              const st = status(t.statusId), pr = priority(t.priorityId), s = slaSummary(t, isOpen(t.statusId));
              return (
                <tr key={t.id}>
                  <td data-label="Ticket" className="num muted cell-hide-mobile">{t.number}</td>
                  <td className="cell-title"><Link href={`${base}/tickets/${t.id}`}>{t.subject}</Link><span className="muted sr-only"> number {t.number}</span></td>
                  <td data-label="Status">{st ? <StatusBadge name={st.name} kind={st.kind} color={st.color} /> : '—'}</td>
                  <td data-label="Priority">{pr ? <PriorityTag name={pr.name} color={pr.color} /> : '—'}</td>
                  {staff && <td data-label="Assignee">{t.assigneeId ? (people[t.assigneeId] ?? 'Assigned') : <span className="muted">Unassigned</span>}</td>}
                  {staff && <td data-label="SLA"><span className={`badge ${s.tone === 'bad' ? 'bad' : s.tone === 'warn' ? 'warn' : s.tone === 'ok' ? 'ok' : ''}`}>{s.label}</span></td>}
                  {showRisk && <td data-label="AI risk">{risk[t.id] === undefined ? <span className="muted">—</span> : <span className={`badge ${risk[t.id]! >= 70 ? 'bad' : risk[t.id]! >= 40 ? 'warn' : 'ok'}`}>{risk[t.id]}%</span>}</td>}
                  {staff && <td data-label="Level" className="cell-hide-mobile">{level(t.levelId) ?? <span className="muted">—</span>}</td>}
                  <td data-label="Updated"><time dateTime={t.updatedAt} title={fmtDateTime(t.updatedAt)} className="muted">{timeAgo(t.updatedAt)}</time></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {ready && rows.length === 0 && !error && (
          search || view !== (staff ? 'open' : 'all')
            ? <EmptyState icon={<Search size={22} />} title="No tickets match" action={<button onClick={() => { setQ(''); setView(staff ? 'open' : 'all'); }}><X size={16} aria-hidden />Clear filters</button>}>Try a different view or search term.</EmptyState>
            : <EmptyState icon={<Inbox size={22} />} title={staff ? 'The queue is empty' : 'You have no tickets yet'} action={can('tickets.create') ? <LinkButton href={newHref} variant="primary" icon={<Plus size={16} aria-hidden />}>{staff ? 'Create a ticket' : 'Create your first ticket'}</LinkButton> : undefined}>
              {staff ? 'Nothing needs attention right now.' : 'When you need help, create a ticket and we will get back to you.'}
            </EmptyState>
        )}
      </div>
      {total > LIMIT && (
        <div className="row spread mt">
          <span className="muted" aria-live="polite">Showing {from}–{to} of {total}</span>
          <div className="row"><button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button disabled={(page + 1) * LIMIT >= total} onClick={() => setPage(page + 1)}>Next</button></div>
        </div>
      )}
    </>
  );
}
