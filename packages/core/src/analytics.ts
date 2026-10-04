import { buildBuckets, type DateRange, slaOutcome } from './dashboard';
import type { PriorityRecord, TicketFact } from './ports';

/* ------------------------------------------------------------------ helpers */

/** Linear-interpolated percentile of an ascending array (p in 0..100). null for no data. */
export function percentile(sortedAsc: number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (p / 100) * (sortedAsc.length - 1), lo = Math.floor(idx), hi = Math.ceil(idx);
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}
const r1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);
const mins = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;
const spread = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return { p50: r1(percentile(s, 50)), p90: r1(percentile(s, 90)), n: s.length }; };

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/* ------------------------------------------------------------------ operational analytics */

export interface AnalyticsInput {
  range: DateRange; tz: string;
  /** Tickets created in the range. */
  tickets: TicketFact[];
  analyses: Record<string, { sentimentScore: number }>;
  departments: { id: string; name: string }[];
  priorities: PriorityRecord[];
  now: Date;
}

export function buildOperationalAnalytics(i: AnalyticsInput) {
  const { buckets, keyOf } = buildBuckets(i.range, i.tz);
  const idx = new Map(buckets.map((b, n) => [b.key, n]));
  const tickets = i.tickets;

  const reopened = tickets.filter((t) => t.reopenCount > 0).length;
  const firstResp = tickets.filter((t) => t.firstResponseAt).map((t) => mins(t.createdAt, t.firstResponseAt!));
  const resolved = tickets.filter((t) => t.resolvedAt);

  const resolutionByPriority = [...i.priorities].sort((a, b) => a.position - b.position).map((p) => ({
    id: p.id, name: p.name, ...spread(resolved.filter((t) => t.priorityId === p.id).map((t) => mins(t.createdAt, t.resolvedAt!))),
  }));

  // sentiment trend: mean AI sentiment of tickets created in each bucket (only tickets that were analysed)
  const sum = buckets.map(() => 0), cnt = buckets.map(() => 0);
  for (const t of tickets) {
    const a = i.analyses[t.id]; const n = idx.get(keyOf(t.createdAt));
    if (a && n !== undefined) { sum[n] += a.sentimentScore; cnt[n]++; }
  }

  // department workload over time: top 5 departments by volume, the rest folded into "Other"
  const byDept = new Map<string, number[]>();
  for (const t of tickets) {
    const n = idx.get(keyOf(t.createdAt)); if (n === undefined) continue;
    const k = t.departmentId ?? '__none__';
    const arr = byDept.get(k) ?? buckets.map(() => 0); arr[n]++; byDept.set(k, arr);
  }
  const ranked = [...byDept.entries()].sort((a, b) => b[1].reduce((x, y) => x + y, 0) - a[1].reduce((x, y) => x + y, 0));
  const nameOf = (k: string) => (k === '__none__' ? 'No department' : i.departments.find((d) => d.id === k)?.name ?? 'Deleted department');
  const series = ranked.slice(0, 5).map(([k, values]) => ({ name: nameOf(k), values }));
  if (ranked.length > 5) series.push({ name: 'Other', values: buckets.map((_, n) => ranked.slice(5).reduce((s, [, v]) => s + v[n], 0)) });

  // when do tickets arrive? local weekday x hour
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: i.tz, weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
  const matrix = WEEKDAYS.map(() => Array.from({ length: 24 }, () => 0));
  for (const t of tickets) {
    const parts = Object.fromEntries(fmt.formatToParts(t.createdAt).map((p) => [p.type, p.value]));
    const d = WEEKDAYS.indexOf(parts.weekday as (typeof WEEKDAYS)[number]); const h = Number(parts.hour) % 24;
    if (d >= 0) matrix[d][h]++;
  }

  return {
    range: { from: i.range.from.toISOString(), to: i.range.to.toISOString(), days: i.range.days },
    kpis: {
      created: tickets.length, reopened, reopenRatePct: tickets.length ? Math.round((reopened / tickets.length) * 1000) / 10 : null,
      firstResponseMin: spread(firstResp), resolutionMin: spread(resolved.map((t) => mins(t.createdAt, t.resolvedAt!))),
      slaBreached: tickets.filter((t) => slaOutcome(t, 'firstResponse', i.now) === 'breached' || slaOutcome(t, 'resolution', i.now) === 'breached').length,
    },
    resolutionByPriority,
    sentimentTrend: { buckets: buckets.map((b) => b.label), avg: sum.map((s, n) => (cnt[n] ? Math.round((s / cnt[n]) * 100) / 100 : null)), count: cnt, analysed: cnt.reduce((a, b) => a + b, 0) },
    departmentSeries: { buckets: buckets.map((b) => b.label), series },
    peakTimes: { weekdays: [...WEEKDAYS], matrix, max: Math.max(0, ...matrix.flat()) },
  };
}
export type OperationalAnalytics = ReturnType<typeof buildOperationalAnalytics>;

/* ------------------------------------------------------------------ AI usage statistics */

export interface UsageRow { createdAt: Date; feature: string; ok: boolean; promptTokens: number; completionTokens: number; latencyMs: number }

/** Volume, cost drivers and reliability of AI calls. This is about operating the AI, not about how good its predictions are. */
export function buildAiUsage(rows: UsageRow[], range: DateRange, tz: string) {
  const { buckets, keyOf } = buildBuckets(range, tz);
  const idx = new Map(buckets.map((b, n) => [b.key, n]));
  const calls = buckets.map(() => 0), failures = buckets.map(() => 0), tokens = buckets.map(() => 0);
  const byFeature = new Map<string, UsageRow[]>();
  for (const r of rows) {
    const n = idx.get(keyOf(r.createdAt));
    if (n !== undefined) { calls[n]++; if (!r.ok) failures[n]++; tokens[n] += r.promptTokens + r.completionTokens; }
    (byFeature.get(r.feature) ?? byFeature.set(r.feature, []).get(r.feature)!).push(r);
  }
  const lat = (rs: UsageRow[]) => { const s = rs.filter((r) => r.ok).map((r) => r.latencyMs).sort((a, b) => a - b); return { p50: r1(percentile(s, 50)), p95: r1(percentile(s, 95)) }; };
  const total = rows.length, failed = rows.filter((r) => !r.ok).length;
  return {
    totals: {
      calls: total, failures: failed, failureRatePct: total ? Math.round((failed / total) * 1000) / 10 : null,
      promptTokens: rows.reduce((s, r) => s + r.promptTokens, 0), completionTokens: rows.reduce((s, r) => s + r.completionTokens, 0), latencyMs: lat(rows),
    },
    byFeature: [...byFeature.entries()].map(([feature, rs]) => ({
      feature, calls: rs.length, failures: rs.filter((r) => !r.ok).length, tokens: rs.reduce((s, r) => s + r.promptTokens + r.completionTokens, 0), latencyMs: lat(rs),
    })).sort((a, b) => b.calls - a.calls),
    series: { buckets: buckets.map((b) => b.label), calls, failures, tokens },
  };
}
export type AiUsageAnalytics = ReturnType<typeof buildAiUsage>;
