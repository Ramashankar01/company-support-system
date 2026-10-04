'use client';
import { useState } from 'react';
import { AgentSummary } from '@/components/summaries';
import { TicketList, type QueueView } from '@/components/ticket-list';

export default function AgentHome() {
  const [view, setView] = useState<QueueView>('open');
  // a tile opens its list; bring the list into view so the click visibly does something
  const select = (v: QueueView) => { setView(v); requestAnimationFrame(() => document.getElementById('ticket-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); };
  return <TicketList base="/agent" staff view={view} onViewChange={setView} above={<AgentSummary onSelect={select} />} />;
}
