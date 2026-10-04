import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  RANGE_KEYS, buildAiUsage, buildOperationalAnalytics, evaluateRiskModel, notFound, resolveRange, slaOutcome, toCsv,
} from '@cs/core';
import { audit, ok, parse, repos, requirePermission, tenantId, type Deps } from '../../context';

const CAP = 20_000;
const rangeQuery = z.object({
  range: z.enum(RANGE_KEYS).default('30d'), from: z.string().optional(), to: z.string().optional(),
  department: z.string().uuid().optional(),
});
const modelQuery = rangeQuery.extend({
  threshold: z.coerce.number().int().min(1).max(100).optional(),
  outcome: z.enum(['any', 'manual']).default('any'),
});

function validZone(tz: unknown): string {
  if (typeof tz !== 'string') return 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}

/** Deeper analytics for managers. AI model quality lives apart from operational numbers on purpose. */
export async function analyticsRoutes(app: FastifyInstance, deps: Deps) {
  const view = requirePermission('reports.view');
  const exportLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

  async function context(req: Parameters<typeof repos>[1], q: z.infer<typeof rangeQuery>) {
    const tid = tenantId(req);
    const settings = await deps.store.platform.tenants.getSettings(tid);
    const tz = validZone((settings?.businessHours as { timezone?: string } | null)?.timezone);
    const now = new Date();
    return { tid, tz, now, range: resolveRange(q.range, now, tz, { from: q.from, to: q.to }), r: repos(deps, req) };
  }

  app.get('/analytics/overview', { preHandler: view }, async (req) => {
    const q = parse(rangeQuery, req.query);
    const { tz, now, range, r } = await context(req, q);
    const [{ facts, truncated }, departments, priorities] = await Promise.all([r.analytics.ticketsInRange(range.from, range.to, CAP), r.departments.list(), r.ticketConfig.priorities.list()]);
    if (q.department && !departments.some((d) => d.id === q.department)) throw notFound('Department not found');
    const tickets = facts.filter((t) => t.createdAt >= range.from && t.createdAt < range.to && (!q.department || t.departmentId === q.department));
    const analyses = await r.analytics.analysesFor(tickets.map((t) => t.id));
    return ok(buildOperationalAnalytics({ range, tz, tickets, analyses, departments: departments.map((d) => ({ id: d.id, name: d.name })), priorities, now }),
      { truncated, timezone: tz, departments: departments.map((d) => ({ id: d.id, name: d.name })) });
  });

  app.get('/analytics/ai-usage', { preHandler: view }, async (req) => {
    const q = parse(rangeQuery, req.query);
    const { tz, range, r } = await context(req, q);
    const rows = await r.ai.usageRows(range.from, range.to, 50_000);
    return ok(buildAiUsage(rows, range, tz), { rows: rows.length });
  });

  app.get('/analytics/ai-model', { preHandler: view }, async (req) => {
    const q = parse(modelQuery, req.query);
    const { range, r } = await context(req, q);
    const cfg = await r.ai.getConfig();
    const threshold = q.threshold ?? cfg?.riskThreshold ?? 75;
    const rows = await r.analytics.riskPredictions(range.from, range.to, CAP);
    return ok(evaluateRiskModel(rows, { threshold, outcome: q.outcome }), {
      model: 'escalation-risk heuristic',
      note: 'Scores each ticket by its first prediction and compares with what happened next. Tickets still open and not escalated are excluded because their outcome is unknown.',
    });
  });

  app.get('/analytics/export/tickets.csv', { preHandler: view, config: exportLimit }, async (req, reply) => {
    const q = parse(rangeQuery, req.query);
    const { now, range, r } = await context(req, q);
    const [tickets, statuses, priorities, categories, departments, users] = await Promise.all([
      r.analytics.ticketRecordsInRange(range.from, range.to, CAP), r.ticketConfig.statuses.list(), r.ticketConfig.priorities.list(),
      r.ticketConfig.categories.list(), r.departments.list(), r.users.list({ limit: 200 }),
    ]);
    const rows = tickets.filter((t) => !q.department || t.departmentId === q.department);
    const analyses = await r.analytics.analysesFor(rows.map((t) => t.id));
    const name = <T extends { id: string; name: string }>(list: T[], id: string | null) => list.find((x) => x.id === id)?.name ?? '';
    const mins = (a: Date, b: Date | null) => (b ? Math.round(((b.getTime() - a.getTime()) / 60_000) * 10) / 10 : '');
    const header = ['number', 'subject', 'status', 'priority', 'category', 'department', 'assignee', 'created_at', 'first_response_at', 'resolved_at', 'closed_at',
      'first_response_minutes', 'resolution_minutes', 'sla_first_response', 'sla_resolution', 'reopen_count', 'ai_sentiment', 'ai_risk_score'];
    const csv = toCsv(header, rows.map((t) => {
      const fact = { ...t } as never;
      return [t.number, t.subject, name(statuses, t.statusId), name(priorities, t.priorityId), name(categories, t.categoryId), name(departments, t.departmentId),
        users.items.find((u) => u.id === t.assigneeId)?.name ?? '', t.createdAt, t.firstResponseAt, t.resolvedAt, t.closedAt, mins(t.createdAt, t.firstResponseAt), mins(t.createdAt, t.resolvedAt),
        slaOutcome(fact, 'firstResponse', now), slaOutcome(fact, 'resolution', now), t.reopenCount, analyses[t.id]?.sentiment ?? '', analyses[t.id]?.riskScore ?? ''];
    }));
    await audit(deps, req, { action: 'analytics.export', entity: 'Ticket', after: { rows: rows.length, from: range.from.toISOString(), to: range.to.toISOString() } });
    return reply.header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="tickets-${range.from.toISOString().slice(0, 10)}_${new Date(range.to.getTime() - 1).toISOString().slice(0, 10)}.csv"`)
      .header('cache-control', 'private, no-store').send(csv);
  });
}
