'use client';
import { CustomerSummary } from '@/components/summaries';
import { TicketList } from '@/components/ticket-list';

export default function CustomerHome() {
  return <TicketList base="/customer" staff={false} above={<CustomerSummary />} />;
}
