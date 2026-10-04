import { describe, expect, it } from 'vitest';
import { buildAgentDashboard, buildBuckets, buildTenantDashboard, previousRange, resolveRange, slaOutcome } from '../src/dashboard';
import type { PriorityRecord, StatusRecord, TicketFact } from '../src/ports';

const NOW = new Date('2026-10-14T12:00:00Z'); // a Wednesday
const T = (s: string) => new Date(s);
let n = 0;
const fact = (o: Partial<TicketFact>): TicketFact => ({
  id: `t${++n}`, createdAt: T('2026-10-13T09:00:00Z'), resolvedAt: null, firstResponseAt: null, statusId: 'open', priorityId: 'p-med', categoryId: null, departmentId: null,
  assigneeId: null, levelId: null, requesterId: 'c1', slaPolicyId: null, firstResponseDueAt: null, resolutionDueAt: null, firstResponseBreachedAt: null,
  resolutionBreachedAt: null, firstResponseWarnedAt: null, resolutionWarnedAt: null, ...o,
});
const status = (id: string, kind: string): StatusRecord => ({ id, tenantId: 't', name: id, kind, position: 1, isDefault: id === 'open', color: null });
const prio = (id: string, position: number): PriorityRecord => ({ id, tenantId: 't', name: id, position, isDefault: false, color: null });
const statuses = [status('open', 'open'), status('wait', 'waiting'), status('done', 'resolved')];
const priorities = [prio('p-low', 1), prio('p-med', 2), prio('p-high', 3)];

describe('date ranges', () => {
  it('resolves presets to whole local days with an exclusive end', () => {
    const r7 = resolveRange('7d', NOW, 'UTC');
    expect(r7.from.toISOString()).toBe('2026-10-08T00:00:00.000Z');
    expect(r7.to.toISOString()).toBe('2026-10-15T00:00:00.000Z');
    expect(resolveRange('today', NOW, 'UTC').from.toISOString()).toBe('2026-10-14T00:00:00.000Z');
    expect(resolveRange('30d', NOW, 'UTC').days).toBe(30);
    // 18:00 UTC on the 14th is already the 15th in Kolkata (UTC+5:30)
    const ist = resolveRange('today', T('2026-10-14T20:00:00Z'), 'Asia/Kolkata');
    expect(ist.from.toISOString()).toBe('2026-10-14T18:30:00.000Z');
    expect(ist.to.toISOString()).toBe('2026-10-15T18:30:00.000Z');
  });
  it('validates custom ranges and builds an equally long previous period', () => {
    const c = resolveRange('custom', NOW, 'UTC', { from: '2026-09-01', to: '2026-09-10' });
    expect(c.days).toBe(10);
    expect(c.to.toISOString()).toBe('2026-09-11T00:00:00.000Z');
    const p = previousRange(c, 'UTC');
    expect(p.to.toISOString()).toBe(c.from.toISOString());
    expect(p.from.toISOString()).toBe('2026-08-22T00:00:00.000Z');
    expect(() => resolveRange('custom', NOW, 'UTC', { from: '2026-09-10', to: '2026-09-01' })).toThrow();
    expect(() => resolveRange('custom', NOW, 'UTC', { from: 'x', to: 'y' })).toThrow();
    expect(() => resolveRange('custom', NOW, 'UTC', { from: '2024-01-01', to: '2026-01-01' })).toThrow(/366/);
  });
  it('uses daily buckets up to 45 days and Monday-start weeks beyond', () => {
    const d = buildBuckets(resolveRange('7d', NOW, 'UTC'), 'UTC');
    expect(d.buckets.map((b) => b.key)).toEqual(['2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12', '2026-10-13', '2026-10-14']);
    expect(d.keyOf(T('2026-10-10T23:59:00Z'))).toBe('2026-10-10');
    const w = buildBuckets(resolveRange('90d', NOW, 'UTC'), 'UTC');
    expect(w.weekly).toBe(true);
    expect(w.buckets.every((b) => new Date(b.key + 'T00:00:00Z').getUTCDay() === 1)).toBe(true); // all Mondays
    expect(w.keyOf(T('2026-10-14T12:00:00Z'))).toBe('2026-10-12');
  });
});

describe('SLA outcomes', () => {
  it('classifies met, breached, pending and none', () => {
    const due = T('2026-10-13T10:00:00Z');
    expect(slaOutcome(fact({}), 'firstResponse', NOW)).toBe('none');
    expect(slaOutcome(fact({ firstResponseDueAt: due, firstResponseAt: T('2026-10-13T09:30:00Z') }), 'firstResponse', NOW)).toBe('met');
    expect(slaOutcome(fact({ firstResponseDueAt: due, firstResponseAt: T('2026-10-13T11:00:00Z') }), 'firstResponse', NOW)).toBe('breached');
    expect(slaOutcome(fact({ firstResponseDueAt: due }), 'firstResponse', NOW)).toBe('breached'); // overdue and unanswered
    expect(slaOutcome(fact({ resolutionDueAt: T('2026-10-20T00:00:00Z') }), 'resolution', NOW)).toBe('pending');
  });
});

describe('tenant dashboard', () => {
  const range = resolveRange('7d', NOW, 'UTC'); // 8 Oct .. 14 Oct
  const facts: TicketFact[] = [
    // current period
    fact({ id: 'a', departmentId: 'billing', categoryId: 'pay', priorityId: 'p-high', assigneeId: 'u1', createdAt: T('2026-10-13T09:00:00Z'), firstResponseAt: T('2026-10-13T09:30:00Z'), resolvedAt: T('2026-10-13T13:00:00Z'), statusId: 'done',
      firstResponseDueAt: T('2026-10-13T10:00:00Z'), resolutionDueAt: T('2026-10-13T17:00:00Z') }),
    fact({ id: 'b', departmentId: 'billing', categoryId: 'pay', priorityId: 'p-high', assigneeId: 'u1', createdAt: T('2026-10-13T10:00:00Z'), firstResponseAt: T('2026-10-13T12:00:00Z'), resolvedAt: T('2026-10-14T10:00:00Z'), statusId: 'done',
      firstResponseDueAt: T('2026-10-13T11:00:00Z'), resolutionDueAt: T('2026-10-14T18:00:00Z'), firstResponseBreachedAt: T('2026-10-13T11:05:00Z') }),
    fact({ id: 'c', departmentId: 'it', categoryId: 'hw', priorityId: 'p-low', assigneeId: 'u2', createdAt: T('2026-10-09T09:00:00Z'), statusId: 'open', levelId: 'L2' }),
    fact({ id: 'd', departmentId: null, categoryId: null, createdAt: T('2026-10-14T08:00:00Z'), statusId: 'open' }),
    // resolved this period but created before it
    fact({ id: 'e', departmentId: 'it', createdAt: T('2026-10-05T09:00:00Z'), resolvedAt: T('2026-10-09T09:00:00Z'), statusId: 'done', assigneeId: 'u2' }),
    // previous period (1 Oct .. 7 Oct)
    fact({ id: 'p1', createdAt: T('2026-10-02T09:00:00Z'), firstResponseAt: T('2026-10-02T10:00:00Z'), resolvedAt: T('2026-10-03T09:00:00Z'), statusId: 'done' }),
    fact({ id: 'p2', createdAt: T('2026-10-03T09:00:00Z'), statusId: 'open' }),
    fact({ id: 'p3', createdAt: T('2026-10-04T09:00:00Z'), statusId: 'open' }),
  ];
  const active = facts.filter((t) => t.statusId === 'open');
  const base = {
    range, now: NOW, tz: 'UTC', facts, truncated: false, active, statuses, priorities,
    escalations: [{ ticketId: 'c', createdAt: T('2026-10-10T09:00:00Z'), auto: true }, { ticketId: 'a', createdAt: T('2026-10-13T11:00:00Z'), auto: false }],
    analyses: { a: { sentiment: 'very_negative', riskScore: 90 }, b: { sentiment: 'neutral', riskScore: 20 }, c: { sentiment: 'negative', riskScore: 80 } },
    ratings: [
      { ticketId: 'a', userId: 'c1', rating: 5, comment: null, createdAt: T('2026-10-13T14:00:00Z') },
      { ticketId: 'b', userId: 'c1', rating: 3, comment: null, createdAt: T('2026-10-14T11:00:00Z') },
      { ticketId: 'p1', userId: 'c1', rating: 1, comment: null, createdAt: T('2026-10-03T10:00:00Z') },
    ],
    categories: [{ id: 'pay', name: 'Payments' }, { id: 'hw', name: 'Hardware' }], departments: [{ id: 'billing', name: 'Billing' }, { id: 'it', name: 'IT' }],
    users: [{ id: 'u1', name: 'Asha' }, { id: 'u2', name: 'Ben' }], firstLevelId: 'L1', riskThreshold: 70,
  };
  const d = buildTenantDashboard(base);

  it('computes headline KPIs and the previous-period comparison', () => {
    expect(d.kpis.created).toBe(4); // a b c d
    expect(d.kpis.resolved).toBe(3); // a b e
    expect(d.previous.created).toBe(4); // e (created 5 Oct) plus p1..p3
    expect(d.previous.resolved).toBe(1);
    expect(d.kpis.avgFirstResponseMin).toBe(75); // a: 30, b: 120
    expect(d.kpis.avgResolutionMin).toBe(Math.round(((4 * 60 + 24 * 60 + 4 * 24 * 60) / 3) * 10) / 10); // a 4h, b 24h, e 4d
    expect(d.kpis.slaFirstResponsePct).toBe(50); // a met, b breached
    expect(d.kpis.slaResolutionPct).toBe(100); // a and b both resolved before their deadline
    expect(d.kpis.escalatedTickets).toBe(2);
    expect(d.kpis.escalationRatePct).toBe(50);
    expect(d.kpis.csatAvg).toBe(4); // (5 + 3) / 2, the old rating belongs to the previous period
    expect(d.previous.csatAvg).toBe(1);
  });

  it('builds aligned daily series', () => {
    expect(d.series.buckets).toHaveLength(7);
    const at = (day: string) => d.series.buckets.indexOf(day);
    expect(d.series.created[at('2026-10-13')]).toBe(2);
    expect(d.series.created[at('2026-10-09')]).toBe(1);
    expect(d.series.resolved[at('2026-10-09')]).toBe(1); // e
    expect(d.series.resolved[at('2026-10-13')]).toBe(1);
    expect(d.series.escalations[at('2026-10-10')]).toBe(1);
    expect(d.series.slaFirstResponsePct[at('2026-10-13')]).toBe(50);
    expect(d.series.slaFirstResponsePct[at('2026-10-08')]).toBeNull(); // nothing to measure
    for (const s of [d.series.created, d.series.resolved, d.series.escalations]) expect(s).toHaveLength(d.series.buckets.length);
  });

  it('breaks down by department, category, priority and sentiment', () => {
    expect(d.byDepartment.map((x) => [x.name, x.created])).toEqual([['Billing', 2], ['IT', 1], ['No department', 1]]);
    expect(d.byDepartment[0]).toMatchObject({ resolved: 2, slaPct: 100 });
    expect(d.byCategory.map((x) => [x.name, x.count])).toEqual([['Payments', 2], ['Hardware', 1], ['Uncategorised', 1]]);
    expect(d.byPriority.map((x) => x.name)).toEqual(['p-low', 'p-med', 'p-high']); // configured order, zeros kept
    expect(d.byPriority.find((x) => x.name === 'p-high')).toMatchObject({ count: 2 });
    expect(d.sentiment).toMatchObject({ very_negative: 1, negative: 1, neutral: 1, positive: 0, very_positive: 0, unanalysed: 1 });
    expect(d.csat.distribution.map((x) => x.count)).toEqual([0, 0, 1, 0, 1]);
  });

  it('computes workload and the live snapshot independent of the range', () => {
    expect(d.agentWorkload.map((x) => [x.name, x.open, x.resolved])).toEqual([['Ben', 1, 1], ['Asha', 0, 2]]);
    expect(d.snapshot).toMatchObject({ openNow: 4, unassignedNow: 3, escalatedNow: 1, highRiskNow: 1 }); // open: c, d, p2, p3
    expect(d.snapshot.avgRiskNow).toBe(80);
  });

  it('scopes everything to one department when filtered, and folds long category lists', () => {
    const f = buildTenantDashboard({ ...base, departmentFilter: 'billing' });
    expect(f.kpis.created).toBe(2);
    expect(f.byDepartment).toHaveLength(1);
    expect(f.kpis.escalatedTickets).toBe(1); // only ticket a belongs to Billing
    const many = Array.from({ length: 12 }, (_, k) => fact({ categoryId: `c${k}`, createdAt: T('2026-10-13T09:00:00Z') }));
    const cats = many.map((_, k) => ({ id: `c${k}`, name: `Cat ${k}` }));
    const folded = buildTenantDashboard({ ...base, facts: many, active: [], categories: cats, escalations: [], ratings: [] });
    expect(folded.byCategory).toHaveLength(9);
    expect(folded.byCategory[8]).toMatchObject({ name: 'Other', count: 4 });
  });

  it('returns nulls, not NaN, for an empty period', () => {
    const e = buildTenantDashboard({ ...base, facts: [], active: [], escalations: [], ratings: [] });
    expect(e.kpis.avgFirstResponseMin).toBeNull();
    expect(e.kpis.slaFirstResponsePct).toBeNull();
    expect(e.kpis.escalationRatePct).toBeNull();
    expect(e.kpis.csatAvg).toBeNull();
    expect(JSON.stringify(e)).not.toContain('NaN');
  });
});

describe('agent dashboard', () => {
  it('separates my work from the shared queue', () => {
    const active = [
      fact({ id: 'm1', assigneeId: 'me', statusId: 'open', firstResponseDueAt: T('2026-10-14T10:00:00Z') }), // overdue -> breached
      fact({ id: 'm2', assigneeId: 'me', statusId: 'wait' }),
      fact({ id: 'm3', assigneeId: 'me', statusId: 'open', firstResponseWarnedAt: T('2026-10-14T11:00:00Z'), firstResponseDueAt: T('2026-10-14T18:00:00Z') }), // at risk
      fact({ id: 'x1', assigneeId: null, statusId: 'open', priorityId: 'p-high', levelId: 'L2' }),
      fact({ id: 'x2', assigneeId: 'other', statusId: 'open' }),
    ];
    const r = buildAgentDashboard({
      userId: 'me', now: NOW, active, resolvedToday: [fact({ assigneeId: 'me', resolvedAt: NOW }), fact({ assigneeId: 'other', resolvedAt: NOW })],
      analyses: { m3: { sentiment: 'negative', riskScore: 95 } }, statuses, firstLevelId: 'L1', riskThreshold: 75, topPriorityId: 'p-high',
    });
    expect(r.mine).toEqual({ open: 2, waiting: 1, slaBreached: 1, slaAtRisk: 1, highRisk: 1, resolvedToday: 1 });
    expect(r.queue).toMatchObject({ unassigned: 1, priority: 1, escalated: 1, waitingForCustomer: 1, slaBreached: 1, slaAtRisk: 1, highRisk: 1 });
  });
});
