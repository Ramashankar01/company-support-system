'use client';
import { useParams } from 'next/navigation';
import { TicketDetail } from '@/components/ticket-detail';

export default function AgentTicket() {
  const { id } = useParams<{ id: string }>();
  return <TicketDetail id={id} base="/agent" />;
}
