'use client';
import { api } from '@/lib/api';
import { StatTile } from '@/components/charts';
import { useAuth } from '@/components/auth';
import { Alert, Skeleton, useLoad } from '@/components/ui';
import type { QueueView } from '@/components/ticket-list';

interface AgentDash {
  mine: { open: number; waiting: number; slaBreached: number; slaAtRisk: number; highRisk: number; resolvedToday: number };
  queue: { unassigned: number; priority: number; escalated: number; slaBreached: number; slaAtRisk: number; highRisk: number; waitingForCustomer: number };
}

function TileSkeleton({ n }: { n: number }) {
  return <div className="viz-tiles" aria-hidden>{Array.from({ length: n }, (_, i) => <div key={i} className="viz-tile" style={{ display: 'grid', gap: 8 }}><Skeleton h={12} w="60%" /><Skeleton h={26} w="35%" /><Skeleton h={12} w="50%" /></div>)}</div>;
}

/** The agent's own numbers and the shared queue. Tiles that map to a queue view are buttons that switch the list below, and each opens exactly what its number counts. */
export function AgentSummary({ onSelect }: { onSelect(v: QueueView): void }) {
  const { can } = useAuth();
  const load = useLoad(() => api<AgentDash>('/dashboard/agent'));
  const d = load.data?.data;
  if (load.error && !d) return <div style={{ marginBottom: 16 }}><Alert>{load.error} <button className="sm" style={{ marginLeft: 8 }} onClick={load.reload}>Retry</button></Alert></div>;
  const ai = can('ai.use');
  return (
    <section aria-label="Overview" style={{ marginBottom: 8 }}>
      <h2>My work</h2>
      {!d ? <TileSkeleton n={4} /> : (
        <div className="viz-tiles">
          <StatTile label="My open tickets" value={String(d.mine.open)} hint={d.mine.waiting ? `${d.mine.waiting} waiting on customer` : undefined} onClick={() => onSelect('mine')} />
          <StatTile label="My SLA at risk" value={String(d.mine.slaAtRisk)} hint="deadline close" onClick={() => onSelect('mine_at_risk')} />
          <StatTile label="My SLA breached" value={String(d.mine.slaBreached)} hint="deadline missed" onClick={() => onSelect('mine_breached')} />
          {ai && <StatTile label="My AI risk alerts" value={String(d.mine.highRisk)} hint="high escalation risk" onClick={() => onSelect('mine_high_risk')} />}
          <StatTile label="Resolved today" value={String(d.mine.resolvedToday)} />
        </div>
      )}
      <h2>Queue</h2>
      {!d ? <TileSkeleton n={6} /> : (
        <div className="viz-tiles">
          <StatTile label="Unassigned" value={String(d.queue.unassigned)} onClick={() => onSelect('unassigned')} />
          <StatTile label="Top priority" value={String(d.queue.priority)} hint="highest priority, open" />
          <StatTile label="Escalated" value={String(d.queue.escalated)} hint="above the first level" />
          <StatTile label="SLA at risk" value={String(d.queue.slaAtRisk)} onClick={() => onSelect('at_risk')} />
          <StatTile label="SLA breached" value={String(d.queue.slaBreached)} onClick={() => onSelect('breached')} />
          {ai && <StatTile label="AI risk alerts" value={String(d.queue.highRisk)} hint="high escalation risk" onClick={() => onSelect('high_risk')} />}
          <StatTile label="Waiting for customer" value={String(d.queue.waitingForCustomer)} onClick={() => onSelect('waiting')} />
        </div>
      )}
    </section>
  );
}

export function CustomerSummary() {
  const load = useLoad(() => api<Record<string, number>>('/dashboard/customer'));
  const d = load.data?.data;
  if (load.error && !d) return <div style={{ marginBottom: 16 }}><Alert>{load.error} <button className="sm" style={{ marginLeft: 8 }} onClick={load.reload}>Retry</button></Alert></div>;
  if (!d) return <TileSkeleton n={4} />;
  return (
    <section className="viz-tiles" aria-label="Your tickets at a glance">
      <StatTile label="Open" value={String(d.open ?? 0)} />
      <StatTile label="Waiting for you" value={String(d.waiting ?? 0)} hint="we need your reply" />
      <StatTile label="Resolved" value={String(d.resolved ?? 0)} hint="rate your experience" />
      <StatTile label="Closed" value={String(d.closed ?? 0)} />
    </section>
  );
}
