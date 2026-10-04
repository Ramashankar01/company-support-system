import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  RANGE_KEYS, buildAgentDashboard, buildTenantDashboard, conflict, newId, notFound, previousRange, resolveRange, forbidden,
} from '@cs/core';
import type { TicketFact } from '@cs/core';
import { audit, ok, parse, principal, repos, requirePermission, tenantId, type Deps } from '../../context';

const FACT_CAP = 20_000;
const rangeQuery = z.object({
  range: z.enum(RANGE_KEYS).default('30d'),
  from: z.string().optional(), to: z.string().optional(),
  department: z.string().uuid().optional(),
});

function validZone(tz: unknown): string {
  if (typeof tz !== 'string') return 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}

export async function dashboardRoutes(app: FastifyInstance, deps: Deps) {
  const { store } = deps;

  async function tenantZone(tid: string) {
    const s = await store.platform.tenants.getSettings(tid);
    return validZone((s?.businessHours as { timezone?: string } | null)?.timezone);
  }

  // ---- organization dashboard (managers, admins)
  app.get('/dashboard/admin', { preHandler: requirePermission('reports.view') }, async (req) => {
    const q = parse(rangeQuery, req.query);
    const tid = tenantId(req);
    const r = repos(deps, req);
    const tz = await tenantZone(tid);
    const now = new Date();
    const range = resolveRange(q.range, now, tz, { from: q.from, to: q.to });
    const prev = previousRange(range, tz);

    const [{ facts, truncated }, active, escalations, ratings, statuses, priorities, categories, departments, users, levels, ai] = await Promise.all([
      r.analytics.ticketsInRange(prev.from, range.to, FACT_CAP), r.analytics.activeTickets(5000),
      r.analytics.escalationsInRange(prev.from, range.to), r.analytics.ratingsInRange(prev.from, range.to),
      r.ticketConfig.statuses.list(), r.ticketConfig.priorities.list(), r.ticketConfig.categories.list(), r.departments.list(),
      r.users.list({ limit: 200 }), r.hierarchy.list(), r.ai.getConfig(),
    ]);
    if (q.department && !departments.some((d) => d.id === q.department)) throw notFound('Department not found');

    const wanted = [...facts.filter((t) => t.createdAt >= range.from).map((t) => t.id), ...active.map((t) => t.id)];
    const analyses = await r.analytics.analysesFor([...new Set(wanted)]);
    return ok(buildTenantDashboard({
      range, now, tz, facts, truncated, active, escalations, analyses, ratings, statuses, priorities, categories,
      departments: departments.map((d) => ({ id: d.id, name: d.name })), users: users.items.map((u) => ({ id: u.id, name: u.name })),
      firstLevelId: levels[0]?.id ?? null, riskThreshold: ai?.riskThreshold ?? 75, departmentFilter: q.department ?? null,
    }), { departments: departments.map((d) => ({ id: d.id, name: d.name })), timezone: tz });
  });

  // ---- agent workspace summary
  app.get('/dashboard/agent', { preHandler: requirePermission('tickets.view_all') }, async (req) => {
    const p = principal(req);
    if (!p.userId) throw forbidden('This view is for signed-in agents');
    const r = repos(deps, req);
    const tz = await tenantZone(tenantId(req));
    const now = new Date();
    const today = resolveRange('today', now, tz);
    const [active, { facts }, statuses, priorities, levels, ai] = await Promise.all([
      r.analytics.activeTickets(5000), r.analytics.ticketsInRange(today.from, today.to, FACT_CAP),
      r.ticketConfig.statuses.list(), r.ticketConfig.priorities.list(), r.hierarchy.list(), r.ai.getConfig(),
    ]);
    const analyses = p.permissions.has('ai.use') ? await r.analytics.analysesFor(active.map((t) => t.id)) : {};
    const top = [...priorities].sort((a, b) => b.position - a.position)[0];
    return ok(buildAgentDashboard({
      userId: p.userId, now, active, resolvedToday: facts.filter((t: TicketFact) => t.resolvedAt && t.resolvedAt >= today.from && t.resolvedAt < today.to),
      analyses, statuses, firstLevelId: levels[0]?.id ?? null, riskThreshold: ai?.riskThreshold ?? 75, topPriorityId: top?.id ?? null,
    }), { aiRisk: p.permissions.has('ai.use') });
  });

  // ---- customer summary
  app.get('/dashboard/customer', { preHandler: requirePermission('tickets.view_own') }, async (req) => {
    const p = principal(req);
    if (!p.userId) throw forbidden('This view is for signed-in customers');
    return ok(await repos(deps, req).analytics.ownTicketKinds(p.userId));
  });

  // ---- customer satisfaction: one rating per ticket, by the requester, after resolution
  app.post('/tickets/:id/rating', { preHandler: requirePermission('tickets.view_own') }, async (req) => {
    const b = parse(z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).nullish() }), req.body);
    const p = principal(req);
    const r = repos(deps, req);
    const t = await r.tickets.get((req.params as { id: string }).id);
    if (!t || !p.userId || t.requesterId !== p.userId) throw notFound('Ticket not found'); // only the requester may rate
    const kind = (await r.ticketConfig.statuses.get(t.statusId))?.kind;
    if (kind !== 'resolved' && kind !== 'closed') throw conflict('You can rate a ticket once it is resolved');
    const rec = await r.ratings.save({ id: newId(), ticketId: t.id, userId: p.userId, rating: b.rating, comment: b.comment ?? null });
    await audit(deps, req, { action: 'ticket.rate', entity: 'Ticket', entityId: t.id, after: { rating: b.rating } });
    return ok(rec);
  });

  // ---- platform dashboard (super admin)
  app.get('/platform/dashboard', { preHandler: requirePermission('tenants.view') }, async () => {
    const now = new Date();
    const [stats, dbMs, tenants] = await Promise.all([store.platform.stats.overview(now), store.platform.stats.dbPing(), store.platform.tenants.list({ limit: 200 })]);
    const plans = new Map((await store.platform.plans.list()).map((x) => [x.id, x.code]));
    const per = new Map(stats.perTenant.map((x) => [x.tenantId, x]));
    const mem = process.memoryUsage();
    return ok({
      totals: {
        tenants: tenants.total, activeTenants: stats.tenantsByStatus.active ?? 0, tenantsByStatus: stats.tenantsByStatus, users: stats.users,
        tickets: stats.ticketsTotal, tickets30d: stats.tickets30d, aiCalls30d: stats.aiCalls30d, aiTokens30d: stats.aiTokens30d, storageBytes: stats.storageBytes,
      },
      health: {
        status: dbMs < 1000 && stats.webhooksFailed === 0 && stats.aiFailed24h === 0 ? 'ok' : 'attention',
        dbLatencyMs: dbMs, uptimeSeconds: Math.round(process.uptime()), memoryMb: Math.round(mem.rss / 1048576),
        failedJobs: stats.webhooksFailed, pendingJobs: stats.webhooksPending, failedAiCalls24h: stats.aiFailed24h,
      },
      tenants: tenants.items.map((t) => {
        const u = per.get(t.id);
        return { id: t.id, name: t.name, slug: t.slug, status: t.status, plan: t.planId ? plans.get(t.planId) ?? null : null, createdAt: t.createdAt,
          users: u?.users ?? 0, tickets: u?.tickets ?? 0, aiTokens30d: u?.aiTokens30d ?? 0, storageBytes: u?.storageBytes ?? 0 };
      }),
    });
  });
}
