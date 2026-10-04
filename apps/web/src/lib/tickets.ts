import { api } from '@/lib/api';
import { useLoad } from '@/components/ui';

export interface Status { id: string; name: string; kind: string; position: number; isDefault: boolean; color: string | null }
export interface Priority { id: string; name: string; position: number; isDefault: boolean; color: string | null }
export interface Category { id: string; name: string; parentId: string | null; departmentId: string | null; position: number; active: boolean }
export interface Field { id: string; key: string; label: string; type: string; required: boolean; options: string[]; categoryId: string | null; departmentId: string | null; position: number; active: boolean }
export interface DeptRef { id: string; name: string; code: string }
export interface LevelRef { id: string; name: string; position: number; escalatesToId: string | null }
export interface TicketConfig { statuses: Status[]; priorities: Priority[]; categories: Category[]; fields: Field[]; departments: DeptRef[]; levels: LevelRef[] }
export interface Ticket {
  id: string; number: number; subject: string; description: string; statusId: string; priorityId: string; categoryId: string | null; departmentId: string | null;
  requesterId: string; assigneeId: string | null; fieldValues: Record<string, unknown>; createdAt: string; updatedAt: string;
  firstResponseAt: string | null; resolvedAt: string | null; closedAt: string | null;
  levelId: string | null; levelEnteredAt: string | null;
  firstResponseDueAt: string | null; firstResponseWarnedAt: string | null; firstResponseBreachedAt: string | null;
  resolutionDueAt: string | null; resolutionWarnedAt: string | null; resolutionBreachedAt: string | null;
}
export interface AiAnalysis {
  id: string; ticketId: string; sentiment: string; sentimentScore: number; emotion: string | null; intent: string | null; urgency: string | null;
  frustration: number; summary: string | null; suggestions: { categoryId?: string; departmentId?: string; priorityId?: string };
  sentimentTrend: number[]; riskScore: number; riskFactors: { name: string; contribution: number; detail: string }[]; riskAlertedAt: string | null; model: string; updatedAt: string;
}
export interface Escalation { id: string; fromLevelId: string | null; toLevelId: string; reason: string; auto: boolean; actorId: string | null; createdAt: string }
export interface Message { id: string; authorId: string | null; kind: 'public' | 'internal' | 'system'; body: string; createdAt: string }
export interface Attachment { id: string; messageId: string | null; filename: string; size: number; createdAt: string }

export const useTicketConfig = (all = false) => useLoad(() => api<TicketConfig>(`/tickets/config${all ? '?all=true' : ''}`), [all]);

/** Fields that apply to the chosen category (and its parents) and department. Mirrors the server rule; the server re-validates. */
export function fieldsFor(cfg: TicketConfig, categoryId: string | null, departmentId: string | null): Field[] {
  const chain: string[] = [];
  for (let c = cfg.categories.find((x) => x.id === categoryId); c && !chain.includes(c.id); c = cfg.categories.find((x) => x.id === c!.parentId)) chain.push(c.id);
  return cfg.fields.filter((f) => f.active && (!f.categoryId || chain.includes(f.categoryId)) && (!f.departmentId || f.departmentId === departmentId)).sort((a, b) => a.position - b.position);
}

export function fmtDuration(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
}

/** Human summary of the SLA clock that matters right now. `tone` maps to a CSS colour class. */
export function slaSummary(t: Ticket, isOpen: boolean, now = Date.now()): { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' } {
  if (!isOpen) return { label: t.resolutionBreachedAt || t.firstResponseBreachedAt ? 'Breached' : 'Met', tone: t.resolutionBreachedAt || t.firstResponseBreachedAt ? 'bad' : 'ok' };
  const waitingFirst = !t.firstResponseAt && t.firstResponseDueAt;
  const due = waitingFirst ? t.firstResponseDueAt : t.resolutionDueAt;
  const breached = waitingFirst ? t.firstResponseBreachedAt : t.resolutionBreachedAt;
  const warned = waitingFirst ? t.firstResponseWarnedAt : t.resolutionWarnedAt;
  if (!due) return { label: 'No SLA', tone: 'muted' };
  const what = waitingFirst ? 'response' : 'resolution';
  const left = new Date(due).getTime() - now;
  if (left <= 0) return { label: `${what} overdue ${fmtDuration(left)}`, tone: 'bad' };
  if (breached) return { label: `${what} deadline breached`, tone: 'bad' }; // flagged by the scheduler, e.g. before the due date was moved
  return { label: `${what} due in ${fmtDuration(left)}`, tone: warned ? 'warn' : 'ok' };
}
export const toneClass = (t: 'ok' | 'warn' | 'bad' | 'muted') => (t === 'ok' ? 'okc' : t === 'bad' ? 'err' : t === 'warn' ? 'warnc' : 'muted');
