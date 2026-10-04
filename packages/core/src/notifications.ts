import { NOTIFICATION_CHANNELS, NOTIFICATION_EVENTS, TEMPLATE_VARIABLES } from '@cs/shared';
import { newId } from './crypto';
import type { DataStore, NotificationRuleRecord, NotificationTemplateRecord, TicketRecord, UserRecord } from './ports';

/* ------------------------------------------------------------------ templates */

const VAR = /\{\{\s*([a-z_.]+)\s*\}\}/gi;
const ALLOWED = new Set<string>(TEMPLATE_VARIABLES);

/** Variables a template references that are not in the supported list. */
export function unknownVariables(text: string): string[] {
  return [...new Set([...text.matchAll(VAR)].map((m) => m[1].toLowerCase()).filter((v) => !ALLOWED.has(v)))];
}

const clean = (v: unknown, max = 300) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/**
 * Substitutes {{variables}} from a fixed whitelist. There is no expression language: unknown variables become empty text
 * and values are stripped of control characters, so a template can never run code or pull in anything unlisted.
 */
export function renderTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(VAR, (_m, name: string) => (ALLOWED.has(name.toLowerCase()) ? clean(vars[name.toLowerCase()]) : ''));
}

/** Built-in wording used when a rule has no template, and the starter set for new tenants. */
export const DEFAULT_TEMPLATES: Record<keyof typeof NOTIFICATION_EVENTS, { title: string; body: string }> = {
  'ticket.created': { title: 'We received your ticket #{{ticket.id}}', body: 'Thanks {{customer.name}}. We will get back to you about "{{ticket.subject}}".' },
  'ticket.assigned': { title: 'Ticket #{{ticket.id}} assigned to you', body: '{{ticket.subject}} (priority: {{ticket.priority}}).' },
  'ticket.message': { title: 'New message on ticket #{{ticket.id}}', body: '{{ticket.subject}}: open the ticket to read and reply.' },
  'ticket.escalated': { title: 'Ticket #{{ticket.id}} was escalated', body: '{{ticket.subject}} moved from {{event.from}} to {{event.to}}. Reason: {{event.reason}}.' },
  'ticket.sla_warning': { title: 'SLA nearing breach on ticket #{{ticket.id}}', body: '{{ticket.subject}}: the {{event.kind}} deadline is close.' },
  'ticket.sla_breached': { title: 'SLA breached on ticket #{{ticket.id}}', body: '{{ticket.subject}}: the {{event.kind}} deadline was missed.' },
  'ticket.resolved': { title: 'Ticket #{{ticket.id}} was resolved', body: '"{{ticket.subject}}" is resolved. Please tell us how we did.' },
  'ticket.escalation_risk': { title: 'High escalation risk on ticket #{{ticket.id}}', body: '{{ticket.subject}} has an AI escalation risk of {{event.risk_score}}%.' },
};

/** Starter rules, created for each new tenant as ordinary editable data. */
const STARTER_RULES: { event: keyof typeof NOTIFICATION_EVENTS; audience: string; condition: string; templateOf?: keyof typeof NOTIFICATION_EVENTS; title?: string; body?: string }[] = [
  { event: 'ticket.created', audience: 'requester', condition: 'any' },
  { event: 'ticket.assigned', audience: 'assignee', condition: 'any' },
  { event: 'ticket.message', audience: 'requester', condition: 'staff_message', title: 'New reply on your ticket #{{ticket.id}}', body: 'We replied to "{{ticket.subject}}". Open the ticket to read it.' },
  { event: 'ticket.message', audience: 'assignee', condition: 'requester_message', title: 'Customer replied on ticket #{{ticket.id}}', body: '{{customer.name}} replied to "{{ticket.subject}}".' },
  { event: 'ticket.escalated', audience: 'assignee', condition: 'any' },
  { event: 'ticket.escalated', audience: 'department_manager', condition: 'any' },
  { event: 'ticket.sla_warning', audience: 'assignee', condition: 'any' },
  { event: 'ticket.sla_warning', audience: 'department_manager', condition: 'any' },
  { event: 'ticket.sla_breached', audience: 'assignee', condition: 'any' },
  { event: 'ticket.sla_breached', audience: 'department_manager', condition: 'any' },
  { event: 'ticket.resolved', audience: 'requester', condition: 'any' },
  { event: 'ticket.escalation_risk', audience: 'assignee', condition: 'any' },
  { event: 'ticket.escalation_risk', audience: 'department_manager', condition: 'any' },
];

/** Creates the starter templates and rules if the tenant has none. Everything it makes can be edited or deleted. */
export async function seedNotificationStarter(store: DataStore, tenantId: string) {
  const n = store.forTenant(tenantId).notifications;
  if ((await n.rules.list()).length > 0 || (await n.templates.list()).length > 0) return;
  const byKey = new Map<string, string>();
  let pos = 0;
  for (const r of STARTER_RULES) {
    const key = `${r.event}|${r.title ?? ''}`;
    let templateId = byKey.get(key);
    if (!templateId) {
      const base = DEFAULT_TEMPLATES[r.event];
      const t = await n.templates.create({ id: newId(), name: r.title ? `${NOTIFICATION_EVENTS[r.event]} (${r.audience})` : NOTIFICATION_EVENTS[r.event], event: r.event, title: r.title ?? base.title, body: r.body ?? base.body, position: ++pos });
      templateId = t.id; byKey.set(key, t.id);
    }
    await n.rules.create({ id: newId(), event: r.event, audience: r.audience, condition: r.condition, templateId, position: ++pos });
  }
}

/* ------------------------------------------------------------------ dispatch */

type EventData = { id?: unknown; actorId?: unknown; fromRequester?: unknown; [k: string]: unknown };

/**
 * Turns a platform event into in-app notifications according to the tenant's rules. Only the in-app channel delivers today;
 * rules for other channels are ignored until those channels exist. Best-effort: callers never see a failure here.
 */
export async function dispatchNotifications(store: DataStore, tenantId: string, event: string, data: EventData): Promise<number> {
  if (!(event in NOTIFICATION_EVENTS) || typeof data.id !== 'string') return 0;
  const repos = store.forTenant(tenantId);
  const rules = (await repos.notifications.rules.list()).filter((r) => r.active && r.event === event && NOTIFICATION_CHANNELS[r.channel as keyof typeof NOTIFICATION_CHANNELS]?.available);
  if (rules.length === 0) return 0;
  const ticket = await repos.tickets.get(data.id);
  if (!ticket) return 0;

  const [templates, status, priority, dept, userPage] = await Promise.all([
    repos.notifications.templates.list(), repos.ticketConfig.statuses.get(ticket.statusId), repos.ticketConfig.priorities.get(ticket.priorityId),
    ticket.departmentId ? repos.departments.get(ticket.departmentId) : Promise.resolve(null), repos.users.list({ limit: 200 }),
  ]);
  const users = new Map<string, UserRecord & { roleIds: string[] }>(userPage.items.map((u) => [u.id, u]));
  const actorId = typeof data.actorId === 'string' ? data.actorId : null;

  const base: Record<string, string> = {
    'customer.name': users.get(ticket.requesterId)?.name ?? '', 'ticket.id': String(ticket.number), 'ticket.number': String(ticket.number), 'ticket.subject': ticket.subject,
    'ticket.priority': priority?.name ?? '', 'ticket.status': status?.name ?? '', 'ticket.department': dept?.name ?? '', 'department.name': dept?.name ?? '',
    'agent.name': ticket.assigneeId ? users.get(ticket.assigneeId)?.name ?? '' : '', 'actor.name': actorId ? users.get(actorId)?.name ?? '' : '',
    'event.from': clean(data.from), 'event.to': clean(data.to), 'event.reason': clean(data.reason), 'event.kind': clean(String(data.kind ?? '').replace('_', ' ')),
    'event.due_at': clean(data.dueAt), 'event.risk_score': clean(data.riskScore),
  };

  const audienceIds = (r: NotificationRuleRecord, t: TicketRecord): string[] => {
    switch (r.audience) {
      case 'requester': return [t.requesterId];
      case 'assignee': return t.assigneeId ? [t.assigneeId] : [];
      case 'department_manager': return dept?.managerId ? [dept.managerId] : [];
      case 'role': return r.audienceId ? [...users.values()].filter((u) => u.roleIds.includes(r.audienceId!)).map((u) => u.id) : [];
      default: return [];
    }
  };

  const told = new Set<string>(); // one notification per person per event, even if several rules match them
  let sent = 0;
  for (const rule of [...rules].sort((a, b) => a.position - b.position)) {
    if (event === 'ticket.message') {
      if (rule.condition === 'requester_message' && data.fromRequester !== true) continue;
      if (rule.condition === 'staff_message' && data.fromRequester !== false) continue;
    }
    const tpl: Pick<NotificationTemplateRecord, 'title' | 'body'> =
      templates.find((t) => t.id === rule.templateId && t.active) ?? templates.find((t) => t.active && t.event === event && t.channel === rule.channel) ?? DEFAULT_TEMPLATES[event as keyof typeof NOTIFICATION_EVENTS];
    for (const uid of audienceIds(rule, ticket)) {
      const u = users.get(uid);
      // Never notify people about their own actions, except the acknowledgement to a customer who has just filed their ticket.
      const ownAction = uid === actorId && !(event === 'ticket.created' && uid === ticket.requesterId);
      if (!u || u.status !== 'active' || ownAction || told.has(uid)) continue;
      told.add(uid);
      // customers never see staff-side detail (reasons, risk scores, who acted), whatever the template says
      const isRequester = uid === ticket.requesterId;
      const vars = isRequester ? { ...base, 'event.from': '', 'event.to': '', 'event.reason': '', 'event.kind': '', 'event.due_at': '', 'event.risk_score': '', 'actor.name': '' } : base;
      await repos.notifications.inbox.create({
        id: newId(), userId: uid, event, ticketId: ticket.id,
        title: renderTemplate(tpl.title, vars).slice(0, 200), body: renderTemplate(tpl.body, vars).slice(0, 1000),
        link: isRequester ? `/customer/tickets/${ticket.id}` : `/agent/tickets/${ticket.id}`,
      });
      sent++;
    }
  }
  return sent;
}
