import { PERMISSION_CODES } from '@cs/shared';
import type { AppConfig } from './config';
import { newId } from './crypto';
import { badRequest, conflict } from './errors';
import { emitEvent } from './integrations';
import { permissionsFor } from './auth/service';
import { categoryChain } from './ticketFields';
import { computeSla, matchSlaPolicy, readCalendar, type BusinessCalendar, type SlaTimes } from './sla';
import { evaluateRules } from './routing';
import type { DataStore, TenantScopedRepos, TicketRecord } from './ports';

const AGENT_PERMISSION = PERMISSION_CODES.find((c) => c === 'tickets.view_all')!;

export async function loadCalendar(store: DataStore, tenantId: string): Promise<BusinessCalendar | null> {
  const s = await store.platform.tenants.getSettings(tenantId);
  return readCalendar(s?.businessHours);
}

/** Active members (optionally at one level) who can work tickets, ranked by open ticket count. */
export async function pickLeastLoaded(store: DataStore, tenantId: string, departmentId: string, levelId: string | null): Promise<string | null> {
  const repos = store.forTenant(tenantId);
  const members = (await repos.departments.listMembers(departmentId)).filter((m) => !levelId || m.levelId === levelId);
  const eligible: string[] = [];
  for (const m of members) {
    const u = await store.platform.auth.getUser(m.userId);
    if (u && u.tenantId === tenantId && u.status === 'active' && permissionsFor(u, u.roles).has(AGENT_PERMISSION)) eligible.push(u.id);
  }
  if (eligible.length === 0) return null;
  const counts = await repos.tickets.openCountByAssignee(eligible);
  return eligible.sort((a, b) => (counts[a] ?? 0) - (counts[b] ?? 0) || a.localeCompare(b))[0];
}

export interface RoutedTicket {
  departmentId: string | null; priorityId: string; levelId: string | null; assigneeId: string | null; ruleName: string | null;
}

/** Applies the first matching routing rule, then picks the starting hierarchy level (lowest by position unless the rule says otherwise). */
export async function routeNewTicket(
  store: DataStore, tenantId: string,
  t: { subject: string; description: string; priorityId: string; departmentId: string | null; categoryId: string | null; fieldValues: Record<string, unknown> },
): Promise<RoutedTicket> {
  const repos = store.forTenant(tenantId);
  const [categories, rules, levels] = await Promise.all([repos.ticketConfig.categories.list(), repos.ticketConfig.routingRules.list(), repos.hierarchy.list()]);
  const out: RoutedTicket = { departmentId: t.departmentId, priorityId: t.priorityId, levelId: levels[0]?.id ?? null, assigneeId: null, ruleName: null };
  const hit = evaluateRules(rules, { ...t, categoryChain: categoryChain(t.categoryId, categories) });
  if (!hit) return out;

  const { actions } = hit;
  out.ruleName = hit.rule.name;
  // Targets are re-checked at run time: a rule may reference something deleted after it was saved.
  if (actions.departmentId && (await repos.departments.get(actions.departmentId))?.status === 'active') out.departmentId = actions.departmentId;
  if (actions.priorityId && (await repos.ticketConfig.priorities.get(actions.priorityId))) out.priorityId = actions.priorityId;
  if (actions.levelId && levels.some((l) => l.id === actions.levelId)) out.levelId = actions.levelId;
  if (actions.assigneeId) {
    const u = await store.platform.auth.getUser(actions.assigneeId);
    if (u && u.tenantId === tenantId && u.status === 'active' && permissionsFor(u, u.roles).has(AGENT_PERMISSION)) out.assigneeId = u.id;
  } else if (actions.assignStrategy === 'least_loaded' && out.departmentId) {
    out.assigneeId = await pickLeastLoaded(store, tenantId, out.departmentId, out.levelId);
  }
  return out;
}

/** SLA due/warn times for a ticket's current priority/department/category, measured from `from`. */
export async function slaFor(store: DataStore, tenantId: string, t: { priorityId: string; departmentId: string | null; categoryId: string | null }, from: Date): Promise<SlaTimes> {
  const repos = store.forTenant(tenantId);
  const [policies, categories, cal] = await Promise.all([repos.ticketConfig.slaPolicies.list(), repos.ticketConfig.categories.list(), loadCalendar(store, tenantId)]);
  const policy = matchSlaPolicy(policies, { ...t, categoryChain: categoryChain(t.categoryId, categories) });
  return computeSla(policy, from, cal);
}

/** Recomputes SLA after priority/category/department change. Flags are cleared only when the new deadline is still in the future. */
export async function recomputeSla(store: DataStore, tenantId: string, t: TicketRecord, now = new Date()) {
  const times = await slaFor(store, tenantId, t, t.createdAt);
  const fr = times.firstResponseDueAt && times.firstResponseDueAt > now;
  const rs = times.resolutionDueAt && times.resolutionDueAt > now;
  return {
    ...times,
    ...(fr ? { firstResponseWarnedAt: null, firstResponseBreachedAt: null } : {}),
    ...(rs ? { resolutionWarnedAt: null, resolutionBreachedAt: null } : {}),
  };
}

export async function escalateTicket(
  store: DataStore, tenantId: string, ticket: TicketRecord,
  opts: { auto: boolean; reason: string; actorId?: string | null; now?: Date },
): Promise<TicketRecord> {
  const repos = store.forTenant(tenantId);
  if (!ticket.levelId) throw badRequest('This ticket has no hierarchy level');
  const from = await repos.hierarchy.get(ticket.levelId);
  if (!from) throw badRequest('The ticket\'s level no longer exists');
  if (!from.escalatesToId) throw conflict(`${from.name} is the top of the escalation chain`);
  const to = await repos.hierarchy.get(from.escalatesToId);
  if (!to) throw conflict('The next level no longer exists');

  const now = opts.now ?? new Date();
  const assigneeId = ticket.departmentId ? await pickLeastLoaded(store, tenantId, ticket.departmentId, to.id) : null;
  const updated = await repos.tickets.update(ticket.id, { levelId: to.id, levelEnteredAt: now, assigneeId });
  await repos.tickets.addEscalation({ id: newId(), ticketId: ticket.id, fromLevelId: from.id, toLevelId: to.id, reason: opts.reason, auto: opts.auto, actorId: opts.actorId });
  await repos.tickets.addMessage({ id: newId(), ticketId: ticket.id, authorId: opts.actorId ?? null, kind: 'system', body: `${opts.auto ? 'Automatically escalated' : 'Escalated'} from ${from.name} to ${to.name}: ${opts.reason}` });
  await repos.audit.write({ actorId: opts.actorId ?? null, actorType: opts.auto ? 'system' : 'user', action: 'ticket.escalate', entity: 'Ticket', entityId: ticket.id, before: { levelId: from.id }, after: { levelId: to.id, assigneeId } });
  await emitEvent(store, tenantId, 'ticket.escalated', { id: ticket.id, number: ticket.number, from: from.name, to: to.name, auto: opts.auto, reason: opts.reason, actorId: opts.actorId ?? null });
  return updated!;
}

export interface AutomationResult { warnings: number; breaches: number; escalations: number; tenants: number }

/**
 * One scheduler pass over every active tenant: SLA warnings, SLA breaches, timed escalation.
 * Idempotent (state lives in ticket columns), so it is safe to run on any interval or from a queue worker.
 * Tickets in a "waiting" status are skipped: the clock is the customer's.
 */
export async function runAutomation(store: DataStore, _cfg: AppConfig, now = new Date()): Promise<AutomationResult> {
  const result: AutomationResult = { warnings: 0, breaches: 0, escalations: 0, tenants: 0 };
  for (let offset = 0; ; offset += 100) {
    const page = await store.platform.tenants.list({ limit: 100, offset });
    for (const tenant of page.items.filter((x) => x.status === 'active')) {
      result.tenants++;
      try { await tenantPass(store, tenant.id, now, result); } catch { /* one tenant's failure must not stop the others */ }
    }
    if (offset + 100 >= page.total) break;
  }
  return result;
}

async function tenantPass(store: DataStore, tenantId: string, now: Date, result: AutomationResult) {
  const repos: TenantScopedRepos = store.forTenant(tenantId);
  const [statuses, levels, tickets] = await Promise.all([repos.ticketConfig.statuses.list(), repos.hierarchy.list(), repos.tickets.listActive(500)]);
  const kindOf = new Map(statuses.map((s) => [s.id, s.kind]));
  const levelOf = new Map(levels.map((l) => [l.id, l]));

  for (let t of tickets) {
    if (kindOf.get(t.statusId) !== 'open') continue;
    try {
      const patch: Parameters<TenantScopedRepos['tickets']['update']>[1] = {};
      const events: [string, object][] = [];
      const check = (kind: 'first_response' | 'resolution', done: Date | null, due: Date | null, warn: Date | null, warned: Date | null, breached: Date | null) => {
        if (done || !due || breached) return;
        const k = kind === 'first_response' ? 'firstResponse' : 'resolution';
        if (due <= now) {
          patch[`${k}BreachedAt` as 'resolutionBreachedAt'] = now;
          if (!warned) patch[`${k}WarnedAt` as 'resolutionWarnedAt'] = now;
          events.push(['ticket.sla_breached', { id: t.id, number: t.number, kind, dueAt: due.toISOString() }]);
          result.breaches++;
        } else if (warn && warn <= now && !warned) {
          patch[`${k}WarnedAt` as 'resolutionWarnedAt'] = now;
          events.push(['ticket.sla_warning', { id: t.id, number: t.number, kind, dueAt: due.toISOString() }]);
          result.warnings++;
        }
      };
      check('first_response', t.firstResponseAt, t.firstResponseDueAt, t.firstResponseWarnAt, t.firstResponseWarnedAt, t.firstResponseBreachedAt);
      check('resolution', t.resolvedAt, t.resolutionDueAt, t.resolutionWarnAt, t.resolutionWarnedAt, t.resolutionBreachedAt);
      if (Object.keys(patch).length) {
        t = (await repos.tickets.update(t.id, patch)) ?? t;
        for (const [name, data] of events) await emitEvent(store, tenantId, name, data as never);
      }

      const level = t.levelId ? levelOf.get(t.levelId) : undefined;
      if (level?.escalationTimeoutMinutes && level.escalatesToId) {
        const since = (t.levelEnteredAt ?? t.createdAt).getTime();
        if (since + level.escalationTimeoutMinutes * 60_000 <= now.getTime()) {
          await escalateTicket(store, tenantId, t, { auto: true, reason: `unresolved for ${level.escalationTimeoutMinutes} min at ${level.name}`, now });
          result.escalations++;
        }
      }
    } catch { /* skip this ticket; it will be retried on the next pass */ }
  }
}
