import { badRequest } from './errors';
import { localDate, zonedToUtc } from './sla';
import type { PriorityRecord, RatingRecord, StatusRecord, TicketFact } from './ports';

/* ------------------------------------------------------------------ date ranges */

export const RANGE_KEYS = ['today', '7d', '30d', '90d', 'custom'] as const;
export type RangeKey = (typeof RANGE_KEYS)[number];
export interface DateRange { key: RangeKey; from: Date; to: Date; days: number }

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Start (UTC instant) of the local calendar day `offset` days from the day containing `instant`. */
function localDayStart(instant: number, tz: string, offset = 0): number {
  const ld = localDate(instant, tz);
  const d = new Date(Date.UTC(ld.y, ld.m - 1, ld.d + offset));
  return zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, 0, tz);
}

/** Whole local days from the start of the range; `to` is exclusive (start of the day after the last day). */
export function resolveRange(key: RangeKey, now: Date, tz: string, custom?: { from?: string; to?: string }): DateRange {
  const t = now.getTime();
  if (key === 'custom') {
    const ok = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
    if (!ok(custom?.from) || !ok(custom?.to)) throw badRequest('custom range needs from and to as YYYY-MM-DD');
    const [fy, fm, fd] = custom!.from!.split('-').map(Number);
    const [ty, tm, td] = custom!.to!.split('-').map(Number);
    const from = zonedToUtc(fy, fm, fd, 0, 0, tz);
    const to = zonedToUtc(ty, tm, td + 1, 0, 0, tz);
    if (to <= from) throw badRequest('"to" must not be before "from"');
    const days = Math.round((to - from) / DAY);
    if (days > 366) throw badRequest('Range is limited to 366 days');
    return { key, from: new Date(from), to: new Date(to), days };
  }
  const n = key === 'today' ? 1 : key === '7d' ? 7 : key === '30d' ? 30 : 90;
  const from = localDayStart(t, tz, -(n - 1));
  const to = localDayStart(t, tz, 1);
  return { key, from: new Date(from), to: new Date(to), days: n };
}

export function previousRange(r: DateRange, tz: string): { from: Date; to: Date } {
  const to = r.from.getTime();
  return { from: new Date(localDayStart(to, tz, -r.days)), to: new Date(to) };
}

export interface Bucket { key: string; label: string }
/** Day buckets up to 45 days, Monday-start week buckets beyond. Keys are local dates. */
export function buildBuckets(r: DateRange, tz: string): { buckets: Bucket[]; weekly: boolean; keyOf(d: Date): string } {
  const weekly = r.days > 45;
  const weekKey = (dayKey: string) => {
    const [y, m, d] = dayKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return isoDay(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * DAY);
  };
  const keyOf = (d: Date) => { const l = localDate(d.getTime(), tz); const k = `${l.key}`; return weekly ? weekKey(k) : k; };
  const seen = new Set<string>();
  const buckets: Bucket[] = [];
  const first = localDate(r.from.getTime(), tz);
  for (let i = 0; i < 400; i++) {
    const dayMs = Date.UTC(first.y, first.m - 1, first.d + i);
    const start = zonedToUtc(new Date(dayMs).getUTCFullYear(), new Date(dayMs).getUTCMonth() + 1, new Date(dayMs).getUTCDate(), 0, 0, tz);
    if (start >= r.to.getTime()) break;
    const k = weekly ? weekKey(isoDay(dayMs)) : isoDay(dayMs);
    if (!seen.has(k)) { seen.add(k); buckets.push({ key: k, label: k }); }
  }
  return { buckets, weekly, keyOf };
}

/* ------------------------------------------------------------------ metric helpers */

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const minutes = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;
const inRange = (d: Date | null, from: Date, to: Date) => !!d && d >= from && d < to;
const round1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);

export interface SlaCounts { met: number; breached: number; pending: number }
export type SlaKind = 'firstResponse' | 'resolution';
/** Outcome of one SLA clock: met if done by the deadline, breached if done late / flagged / past due, else pending. */
export function slaOutcome(t: TicketFact, kind: SlaKind, now: Date): 'met' | 'breached' | 'pending' | 'none' {
  const due = kind === 'firstResponse' ? t.firstResponseDueAt : t.resolutionDueAt;
  const done = kind === 'firstResponse' ? t.firstResponseAt : t.resolvedAt;
  const flagged = kind === 'firstResponse' ? t.firstResponseBreachedAt : t.resolutionBreachedAt;
  if (!due) return 'none';
  if (done) return done <= due && !flagged ? 'met' : 'breached';
  return flagged || due <= now ? 'breached' : 'pending';
}
function slaPct(tickets: TicketFact[], kind: SlaKind, now: Date): number | null {
  let met = 0, breached = 0;
  for (const t of tickets) { const o = slaOutcome(t, kind, now); if (o === 'met') met++; else if (o === 'breached') breached++; }
  return met + breached === 0 ? null : Math.round((met / (met + breached)) * 1000) / 10;
}

export interface Kpis {
  created: number; resolved: number; escalatedTickets: number; escalationRatePct: number | null; slaBreached: number;
  avgFirstResponseMin: number | null; avgResolutionMin: number | null; slaFirstResponsePct: number | null; slaResolutionPct: number | null;
  csatAvg: number | null; csatCount: number;
}

function kpisFor(p: { from: Date; to: Date }, facts: TicketFact[], escalated: Set<string>, ratings: RatingRecord[], now: Date): Kpis {
  const created = facts.filter((t) => inRange(t.createdAt, p.from, p.to));
  const resolved = facts.filter((t) => inRange(t.resolvedAt, p.from, p.to));
  const esc = created.filter((t) => escalated.has(t.id)).length;
  const rs = ratings.filter((r) => r.createdAt >= p.from && r.createdAt < p.to);
  return {
    created: created.length, resolved: resolved.length, escalatedTickets: esc,
    escalationRatePct: created.length ? Math.round((esc / created.length) * 1000) / 10 : null,
    slaBreached: created.filter((t) => slaOutcome(t, 'firstResponse', now) === 'breached' || slaOutcome(t, 'resolution', now) === 'breached').length,
    avgFirstResponseMin: round1(mean(created.filter((t) => t.firstResponseAt).map((t) => minutes(t.createdAt, t.firstResponseAt!)))),
    avgResolutionMin: round1(mean(resolved.map((t) => minutes(t.createdAt, t.resolvedAt!)))),
    slaFirstResponsePct: slaPct(created, 'firstResponse', now), slaResolutionPct: slaPct(created, 'resolution', now),
    csatAvg: round1(mean(rs.map((r) => r.rating))), csatCount: rs.length,
  };
}

/* ------------------------------------------------------------------ tenant dashboard */

export const SENTIMENT_ORDER = ['very_negative', 'negative', 'neutral', 'positive', 'very_positive'] as const;

export interface DashboardInput {
  range: DateRange; now: Date; tz: string;
  /** Tickets created or resolved from the previous period start through the end of the range. */
  facts: TicketFact[]; truncated: boolean; active: TicketFact[];
  escalations: { ticketId: string; createdAt: Date; auto: boolean }[];
  analyses: Record<string, { sentiment: string; riskScore: number; sentimentScore?: number }>;
  ratings: RatingRecord[];
  statuses: StatusRecord[]; priorities: PriorityRecord[];
  categories: { id: string; name: string }[]; departments: { id: string; name: string }[]; users: { id: string; name: string }[];
  firstLevelId: string | null; riskThreshold: number; departmentFilter?: string | null;
}

export function buildTenantDashboard(i: DashboardInput) {
  const { range, now, tz } = i;
  const prev = previousRange(range, tz);
  const dept = i.departmentFilter ?? null;
  const facts = dept ? i.facts.filter((t) => t.departmentId === dept) : i.facts;
  const active = dept ? i.active.filter((t) => t.departmentId === dept) : i.active;
  const factIds = new Set(facts.map((t) => t.id));
  const escalations = i.escalations.filter((e) => factIds.has(e.ticketId));
  const escalatedAny = new Set(escalations.map((e) => e.ticketId));
  const kind = new Map(i.statuses.map((s) => [s.id, s.kind]));

  const kpis = kpisFor(range, facts, escalatedAny, i.ratings, now);
  const previous = kpisFor(prev, facts, escalatedAny, i.ratings, now);

  const created = facts.filter((t) => inRange(t.createdAt, range.from, range.to));
  const resolved = facts.filter((t) => inRange(t.resolvedAt, range.from, range.to));

  // time series
  const { buckets, weekly, keyOf } = buildBuckets(range, tz);
  const idx = new Map(buckets.map((b, n) => [b.key, n]));
  const zeros = () => buckets.map(() => 0);
  const createdS = zeros(), resolvedS = zeros(), escS = zeros();
  const slaBuckets: TicketFact[][] = buckets.map(() => []);
  for (const t of created) { const n = idx.get(keyOf(t.createdAt)); if (n !== undefined) { createdS[n]++; slaBuckets[n].push(t); } }
  for (const t of resolved) { const n = idx.get(keyOf(t.resolvedAt!)); if (n !== undefined) resolvedS[n]++; }
  for (const e of escalations) if (inRange(e.createdAt, range.from, range.to)) { const n = idx.get(keyOf(e.createdAt)); if (n !== undefined) escS[n]++; }

  // breakdowns (tickets created in range)
  const count = <K extends string>(rows: TicketFact[], key: (t: TicketFact) => K | null) => {
    const m = new Map<string, TicketFact[]>();
    for (const t of rows) { const k = key(t) ?? '__none__'; (m.get(k) ?? m.set(k, []).get(k)!).push(t); }
    return m;
  };
  const byDept = [...count(created, (t) => t.departmentId).entries()].map(([id, ts]) => {
    const scores = ts.map((t) => i.analyses[t.id]?.sentimentScore).filter((x): x is number => typeof x === 'number');
    const highRisks = ts.filter((t) => (i.analyses[t.id]?.riskScore ?? 0) >= i.riskThreshold).length;
    return {
      id: id === '__none__' ? null : id, name: id === '__none__' ? 'No department' : i.departments.find((d) => d.id === id)?.name ?? 'Deleted department',
      created: ts.length, resolved: ts.filter((t) => t.resolvedAt).length,
      avgResolutionMin: round1(mean(ts.filter((t) => t.resolvedAt).map((t) => minutes(t.createdAt, t.resolvedAt!)))),
      slaPct: slaPct(ts, 'resolution', now),
      avgSentiment: scores.length ? round1(mean(scores)) : null,
      highRiskCount: highRisks,
    };
  }).sort((a, b) => b.created - a.created);

  const catRows = [...count(created, (t) => t.categoryId).entries()].map(([id, ts]) => ({
    id: id === '__none__' ? null : id, name: id === '__none__' ? 'Uncategorised' : i.categories.find((c) => c.id === id)?.name ?? 'Deleted category', count: ts.length,
  })).sort((a, b) => b.count - a.count);
  const TOP = 8;
  const byCategory = catRows.length > TOP + 1
    ? [...catRows.slice(0, TOP), { id: null, name: 'Other', count: catRows.slice(TOP).reduce((s, r) => s + r.count, 0) }]
    : catRows;

  const prioMap = count(created, (t) => t.priorityId);
  const resolvedByPrio = count(resolved, (t) => t.priorityId);
  const byPriority = [...i.priorities].sort((a, b) => a.position - b.position).map((p) => ({
    id: p.id, name: p.name, count: prioMap.get(p.id)?.length ?? 0,
    avgResolutionMin: round1(mean((resolvedByPrio.get(p.id) ?? []).map((t) => minutes(t.createdAt, t.resolvedAt!)))),
  }));

  const sentiment = Object.fromEntries(SENTIMENT_ORDER.map((s) => [s, 0])) as Record<(typeof SENTIMENT_ORDER)[number], number>;
  let unanalysed = 0;
  for (const t of created) {
    const a = i.analyses[t.id];
    if (a && a.sentiment in sentiment) sentiment[a.sentiment as keyof typeof sentiment]++; else unanalysed++;
  }

  // workload
  const openBy = count(active, (t) => t.assigneeId);
  const resBy = count(resolved, (t) => t.assigneeId);
  const ids = new Set([...openBy.keys(), ...resBy.keys()].filter((k) => k !== '__none__'));
  const agentWorkload = [...ids].map((id) => ({
    id, name: i.users.find((u) => u.id === id)?.name ?? 'Former user', open: openBy.get(id)?.length ?? 0, resolved: resBy.get(id)?.length ?? 0,
  })).sort((a, b) => b.open - a.open || b.resolved - a.resolved).slice(0, 15);

  // CSAT distribution
  const rs = i.ratings.filter((r) => r.createdAt >= range.from && r.createdAt < range.to && (!dept || factIds.has(r.ticketId)));
  const csatDistribution = [1, 2, 3, 4, 5].map((n) => ({ rating: n, count: rs.filter((r) => r.rating === n).length }));

  const snapshot = {
    openNow: active.filter((t) => kind.get(t.statusId) === 'open').length,
    waitingNow: active.filter((t) => kind.get(t.statusId) === 'waiting').length,
    unassignedNow: active.filter((t) => !t.assigneeId).length,
    slaBreachedNow: active.filter((t) => slaOutcome(t, 'firstResponse', now) === 'breached' || slaOutcome(t, 'resolution', now) === 'breached').length,
    slaAtRiskNow: active.filter((t) => (t.firstResponseWarnedAt || t.resolutionWarnedAt)
      && slaOutcome(t, 'firstResponse', now) !== 'breached' && slaOutcome(t, 'resolution', now) !== 'breached').length,
    escalatedNow: i.firstLevelId ? active.filter((t) => t.levelId && t.levelId !== i.firstLevelId).length : 0,
    highRiskNow: active.filter((t) => (i.analyses[t.id]?.riskScore ?? 0) >= i.riskThreshold).length,
    avgRiskNow: round1(mean(active.map((t) => i.analyses[t.id]?.riskScore).filter((x): x is number => x !== undefined))),
  };

  return {
    range: { key: range.key, from: range.from.toISOString(), to: range.to.toISOString(), days: range.days, granularity: weekly ? 'week' : 'day' },
    truncated: i.truncated, departmentFilter: dept,
    kpis, previous, snapshot,
    series: {
      buckets: buckets.map((b) => b.label), created: createdS, resolved: resolvedS, escalations: escS,
      slaFirstResponsePct: slaBuckets.map((ts) => slaPct(ts, 'firstResponse', now)),
      slaResolutionPct: slaBuckets.map((ts) => slaPct(ts, 'resolution', now)),
    },
    byDepartment: byDept, byCategory, byPriority, sentiment: { ...sentiment, unanalysed }, agentWorkload, csat: { distribution: csatDistribution },
  };
}
export type TenantDashboard = ReturnType<typeof buildTenantDashboard>;

/* ------------------------------------------------------------------ agent dashboard */

export function buildAgentDashboard(i: {
  userId: string; now: Date; active: TicketFact[]; resolvedToday: TicketFact[];
  analyses: Record<string, { sentiment: string; riskScore: number; sentimentScore?: number }>; statuses: StatusRecord[]; firstLevelId: string | null; riskThreshold: number; topPriorityId: string | null;
}) {
  const kind = new Map(i.statuses.map((s) => [s.id, s.kind]));
  const mine = i.active.filter((t) => t.assigneeId === i.userId);
  const breached = (t: TicketFact) => slaOutcome(t, 'firstResponse', i.now) === 'breached' || slaOutcome(t, 'resolution', i.now) === 'breached';
  const atRisk = (t: TicketFact) => !breached(t) && !!(t.firstResponseWarnedAt || t.resolutionWarnedAt);
  const risky = (t: TicketFact) => (i.analyses[t.id]?.riskScore ?? 0) >= i.riskThreshold;
  return {
    mine: {
      open: mine.filter((t) => kind.get(t.statusId) === 'open').length, waiting: mine.filter((t) => kind.get(t.statusId) === 'waiting').length,
      slaBreached: mine.filter(breached).length, slaAtRisk: mine.filter(atRisk).length, highRisk: mine.filter(risky).length,
      resolvedToday: i.resolvedToday.filter((t) => t.assigneeId === i.userId).length,
    },
    queue: {
      unassigned: i.active.filter((t) => !t.assigneeId).length,
      priority: i.topPriorityId ? i.active.filter((t) => t.priorityId === i.topPriorityId).length : 0,
      escalated: i.firstLevelId ? i.active.filter((t) => t.levelId && t.levelId !== i.firstLevelId).length : 0,
      slaBreached: i.active.filter(breached).length, slaAtRisk: i.active.filter(atRisk).length, highRisk: i.active.filter(risky).length,
      waitingForCustomer: i.active.filter((t) => kind.get(t.statusId) === 'waiting').length,
    },
  };
}
