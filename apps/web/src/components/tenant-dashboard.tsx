'use client';
import { useId, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CalendarRange } from 'lucide-react';
import {
  BarList, ChartCard, ColumnChart, DashboardSkeleton, DataTable, FilterField, LineChart, Meter, RangeFilter, ReportView, StatTile, VizFrame,
  useLatest, useRangeFilter, useReport, type BarRow, type RangeOption,
} from '@/components/charts';
import { Alert, EmptyState, PageHead, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import type { Ticket } from '@/lib/tickets';

interface Kpis {
  created: number; resolved: number; escalatedTickets: number; escalationRatePct: number | null; slaBreached: number; avgFirstResponseMin: number | null;
  avgResolutionMin: number | null; slaFirstResponsePct: number | null; slaResolutionPct: number | null; csatAvg: number | null; csatCount: number;
}
interface Dash {
  range: { key: string; from: string; to: string; days: number; granularity: 'day' | 'week' }; truncated: boolean; departmentFilter: string | null;
  kpis: Kpis; previous: Kpis;
  snapshot: { openNow: number; waitingNow: number; unassignedNow: number; slaBreachedNow: number; slaAtRiskNow: number; escalatedNow: number; highRiskNow: number; avgRiskNow: number | null };
  series: { buckets: string[]; created: number[]; resolved: number[]; escalations: number[]; slaFirstResponsePct: (number | null)[]; slaResolutionPct: (number | null)[] };
  byDepartment: { id: string | null; name: string; created: number; resolved: number; avgResolutionMin: number | null; slaPct: number | null; avgSentiment?: number | null; highRiskCount?: number }[];
  byCategory: { name: string; count: number }[];
  byPriority: { name: string; count: number; avgResolutionMin: number | null }[];
  sentiment: Record<'very_negative' | 'negative' | 'neutral' | 'positive' | 'very_positive' | 'unanalysed', number>;
  agentWorkload: { id: string; name: string; open: number; resolved: number }[];
  csat: { distribution: { rating: number; count: number }[] };
}
interface Dept { id: string; name: string }

const PRESETS: readonly RangeOption[] = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['custom', 'Custom']];
const ORDINAL = ['var(--v-seq1)', 'var(--v-seq2)', 'var(--v-seq3)', 'var(--v-seq4)'];
const SENTIMENT: [keyof Dash['sentiment'], string, string][] = [
  ['very_negative', 'Very negative', 'var(--v-d-neg2)'], ['negative', 'Negative', 'var(--v-d-neg1)'], ['neutral', 'Neutral', 'var(--v-d-mid)'],
  ['positive', 'Positive', 'var(--v-d-pos1)'], ['very_positive', 'Very positive', 'var(--v-d-pos2)'],
];

export const fmtMin = (m: number | null) => (m === null ? '—' : m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} d`);
const rel = (cur: number | null, prev: number | null) => (cur === null || prev === null || prev === 0 ? null : ((cur - prev) / prev) * 100);
const pct = (v: number | null) => (v === null ? '—' : `${v}%`);

/**
 * "Mar 1, 2026 – Mar 30, 2026" in the tenant's own time zone. The API cuts days at the tenant's midnight, so formatting in the browser's zone
 * would be a day off for anyone whose zone differs. `to` is exclusive (start of the next day), hence the minus one millisecond.
 */
export function fmtRange(fromIso: string, toIso: string, timeZone: string | null): string {
  const from = new Date(fromIso), last = new Date(new Date(toIso).getTime() - 1);
  if (Number.isNaN(from.getTime()) || Number.isNaN(last.getTime())) return '';
  let f: Intl.DateTimeFormat;
  try { f = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', ...(timeZone ? { timeZone } : {}) }); } catch { f = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }); }
  const a = f.format(from), b = f.format(last);
  return a === b ? a : `${a} – ${b}`;
}

export function TenantDashboard({ title, subtitle }: { title: string; subtitle?: string }) {
  const uid = useId();
  const f = useRangeFilter('30d');
  const [dept, setDept] = useState('');
  // No applied custom dates -> no request (and no data under a "Custom" label). The department filter is never dropped.
  const url = f.query === null ? null : `/dashboard/admin?${f.query}${dept ? `&department=${encodeURIComponent(dept)}` : ''}`;
  const q = useReport<Dash>(url);
  const depts = useLatest(q.meta?.departments as Dept[] | undefined, []);
  const tz = typeof q.meta?.timezone === 'string' ? q.meta.timezone : null;

  return (
    <>
      <PageHead title={title} sub={subtitle} />
      <RangeFilter f={f} options={PRESETS}>
        <FilterField label="Department" htmlFor={`${uid}-dept`}>
          <select id={`${uid}-dept`} value={dept} onChange={(e) => setDept(e.target.value)} disabled={depts.length === 0 && !dept}>
            <option value="">All departments</option>
            {depts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </FilterField>
      </RangeFilter>
      {f.query === null ? (
        <div className="card"><EmptyState icon={<CalendarRange size={22} />} title="Choose a start and end date">Pick both dates above and press Apply to see the dashboard.</EmptyState></div>
      ) : (
        <>
          {q.data && <p className="muted" style={{ fontSize: 12.5, margin: '-6px 0 14px' }}>{fmtRange(q.data.range.from, q.data.range.to, tz)} · by {q.data.range.granularity}{tz ? ` · ${tz} time` : ''}</p>}
          <ReportView q={q} skeleton={<DashboardSkeleton tiles={8} cards={6} label="Loading the dashboard" />}>
            {(d, loading) => (
              <>
                {d.truncated && <div style={{ marginBottom: 12 }}><Alert kind="warn">This range has more tickets than the report limit; numbers cover the earliest ones. Choose a shorter range.</Alert></div>}
                <Body d={d} loading={loading} />
              </>
            )}
          </ReportView>
        </>
      )}
    </>
  );
}

export function Body({ d, loading }: { d: Dash; loading: boolean }) {
  const k = d.kpis, p = d.previous, s = d.snapshot;
  const prioColors = d.byPriority.map((_, i) => ORDINAL[Math.min(ORDINAL.length - 1, Math.round((i * (ORDINAL.length - 1)) / Math.max(1, d.byPriority.length - 1)))]);
  const sentRows: BarRow[] = SENTIMENT.map(([key, label, color]) => ({ label, value: d.sentiment[key], color }));
  const totalSent = SENTIMENT.reduce((a, [key]) => a + d.sentiment[key], 0);

  return (
    <VizFrame loading={loading}>
      <div className="viz-tiles" role="group" aria-label="Key figures">
        <StatTile label="Tickets created" value={String(k.created)} delta={{ change: rel(k.created, p.created), goodWhenUp: null }} />
        <StatTile label="Resolved" value={String(k.resolved)} delta={{ change: rel(k.resolved, p.resolved), goodWhenUp: true }} />
        <StatTile label="Open now" value={String(s.openNow + s.waitingNow)} hint={`${s.unassignedNow} unassigned · ${s.waitingNow} waiting`} />
        <StatTile label="Escalated" value={String(k.escalatedTickets)} hint={k.escalationRatePct === null ? 'no tickets' : `${k.escalationRatePct}% of created`} delta={null} />
        <StatTile label="SLA breaches" value={String(k.slaBreached)} delta={{ change: rel(k.slaBreached, p.slaBreached), goodWhenUp: false }} />
        <StatTile label="Avg first response" value={fmtMin(k.avgFirstResponseMin)} delta={{ change: rel(k.avgFirstResponseMin, p.avgFirstResponseMin), goodWhenUp: false }} />
        <StatTile label="Avg resolution" value={fmtMin(k.avgResolutionMin)} delta={{ change: rel(k.avgResolutionMin, p.avgResolutionMin), goodWhenUp: false }} />
        <StatTile label="Customer satisfaction" value={k.csatAvg === null ? '—' : `${k.csatAvg} / 5`} hint={`${k.csatCount} rating${k.csatCount === 1 ? '' : 's'}`} delta={k.csatCount && p.csatCount ? { change: rel(k.csatAvg, p.csatAvg), goodWhenUp: true } : null} />
        <StatTile label="AI high-risk open" value={String(s.highRiskNow)} hint={s.avgRiskNow === null ? 'no AI analysis yet' : `avg risk ${s.avgRiskNow}%`} />
      </div>

      <EscalationRiskWatchlist />

      <div className="viz-grid">
        <ChartCard title="Tickets over time" sub="Created and resolved per period" legend={[{ name: 'Created', color: 'var(--v-s1)' }, { name: 'Resolved', color: 'var(--v-s2)' }]}
          table={{ columns: ['Period', 'Created', 'Resolved'], rows: d.series.buckets.map((b, i) => [b, d.series.created[i] ?? null, d.series.resolved[i] ?? null]) }}>
          <LineChart label="Tickets created and resolved over time" labels={d.series.buckets} series={[{ name: 'Created', color: 'var(--v-s1)', values: d.series.created }, { name: 'Resolved', color: 'var(--v-s2)', values: d.series.resolved }]} />
        </ChartCard>

        <ChartCard title="SLA performance" sub="Share of tickets that met their deadline, by creation period" legend={[{ name: 'First response', color: 'var(--v-s1)' }, { name: 'Resolution', color: 'var(--v-s2)' }]}
          table={{ columns: ['Period', 'First response met %', 'Resolution met %'], rows: d.series.buckets.map((b, i) => [b, d.series.slaFirstResponsePct[i] ?? null, d.series.slaResolutionPct[i] ?? null]) }}>
          <Meter label="First response" pct={k.slaFirstResponsePct} />
          <Meter label="Resolution" pct={k.slaResolutionPct} />
          <LineChart label="SLA compliance over time" labels={d.series.buckets} yMax={100} fmt={(v) => `${Math.round(v)}%`} height={170}
            series={[{ name: 'First response', color: 'var(--v-s1)', values: d.series.slaFirstResponsePct }, { name: 'Resolution', color: 'var(--v-s2)', values: d.series.slaResolutionPct }]} />
        </ChartCard>

        <ChartCard title="Tickets by department" sub="Created in this period" table={{ columns: ['Department', 'Created', 'Resolved'], rows: d.byDepartment.map((x) => [x.name, x.created, x.resolved]) }}>
          <BarList name="Tickets by department" rows={d.byDepartment.map((x) => ({ label: x.name, value: x.created, extra: [`${x.resolved} resolved`] }))} />
        </ChartCard>

        <ChartCard title="Tickets by category" sub="Top categories" table={{ columns: ['Category', 'Tickets'], rows: d.byCategory.map((x) => [x.name, x.count]) }}>
          <BarList name="Tickets by category" rows={d.byCategory.map((x) => ({ label: x.name, value: x.count }))} />
        </ChartCard>

        <ChartCard title="Tickets by priority" sub="Lighter to darker = lower to higher priority" table={{ columns: ['Priority', 'Tickets'], rows: d.byPriority.map((x) => [x.name, x.count]) }}>
          <BarList name="Tickets by priority" rows={d.byPriority.map((x, i) => ({ label: x.name, value: x.count, color: prioColors[i] }))} />
        </ChartCard>

        <ChartCard title="Sentiment distribution" sub={d.sentiment.unanalysed ? `${d.sentiment.unanalysed} ticket(s) not analysed by AI` : 'AI-assessed customer sentiment'}
          table={{ columns: ['Sentiment', 'Tickets'], rows: [...SENTIMENT.map(([key, label]) => [label, d.sentiment[key]] as (string | number)[]), ['Not analysed', d.sentiment.unanalysed]] }}>
          <BarList name="Sentiment distribution" rows={totalSent ? sentRows : []} empty="No AI analyses in this period. Turn on AI under Admin > AI assistant." />
        </ChartCard>

        <ChartCard title="Escalation trend" sub="Escalations per period (automatic and manual)" table={{ columns: ['Period', 'Escalations'], rows: d.series.buckets.map((b, i) => [b, d.series.escalations[i] ?? null]) }}>
          <ColumnChart label="Escalations over time" name="Escalations" labels={d.series.buckets} values={d.series.escalations} />
        </ChartCard>

        <ChartCard title="Agent workload" sub="Open tickets now" table={{ columns: ['Agent', 'Open now', 'Resolved in period'], rows: d.agentWorkload.map((x) => [x.name, x.open, x.resolved]) }}>
          <BarList name="Agent workload" rows={d.agentWorkload.map((x) => ({ label: x.name, value: x.open, extra: [`${x.resolved} resolved in this period`] }))} empty="No tickets are assigned right now" />
        </ChartCard>

        <ChartCard title="Resolution time by priority" sub="Average time to resolve" table={{ columns: ['Priority', 'Avg resolution'], rows: d.byPriority.map((x) => [x.name, fmtMin(x.avgResolutionMin)]) }}>
          <BarList name="Average resolution time by priority" fmt={(v) => fmtMin(v)} rows={d.byPriority.filter((x) => x.avgResolutionMin !== null).map((x) => ({ label: x.name, value: x.avgResolutionMin as number }))} empty="No resolved tickets in this period" />
        </ChartCard>

        <ChartCard title="Customer satisfaction" sub={k.csatCount ? `${k.csatAvg} average from ${k.csatCount} rating(s)` : 'No ratings yet'} table={{ columns: ['Rating', 'Count'], rows: d.csat.distribution.map((x) => [`${x.rating} star${x.rating > 1 ? 's' : ''}`, x.count]) }}>
          <ColumnChart label="Ratings distribution" name="Ratings" labels={d.csat.distribution.map((x) => `${x.rating}★`)} values={d.csat.distribution.map((x) => x.count)} height={170} />
        </ChartCard>
      </div>

      <section className="viz viz-card" style={{ marginTop: 16 }}>
        <h2>Department performance</h2>
        <DataTable caption="Department performance" columns={['Department', 'Created', 'Resolved', 'Avg resolution', 'Resolution SLA met', 'Avg sentiment', 'High risk']}
          rows={d.byDepartment.map((x) => [
            x.name, x.created, x.resolved, fmtMin(x.avgResolutionMin), pct(x.slaPct),
            x.avgSentiment !== undefined && x.avgSentiment !== null ? `${x.avgSentiment >= 0 ? '+' : ''}${x.avgSentiment.toFixed(2)}` : '—',
            x.highRiskCount ?? 0,
          ])} />
      </section>
    </VizFrame>
  );
}

function EscalationRiskWatchlist() {
  const load = useLoad(() => api<Ticket[]>('/tickets?risk=high&statusKind=open&limit=5'));
  const tickets = load.data?.data;
  const meta = load.data?.meta as { risk?: Record<string, number>; people?: Record<string, string> } | undefined;
  const riskMap = meta?.risk ?? {};

  if (!tickets || tickets.length === 0) return null;

  return (
    <section className="viz viz-card" style={{ marginTop: 16, borderLeft: '4px solid var(--danger, #ef4444)' }}>
      <div className="row spread" style={{ marginBottom: 10 }}>
        <div className="row" style={{ gap: 8 }}>
          <AlertTriangle size={18} color="var(--danger, #ef4444)" aria-hidden />
          <h2 style={{ margin: 0, fontSize: 16 }}>Active Escalation Risk Watchlist</h2>
        </div>
        <Link href="/agent?view=high_risk" className="sm" style={{ fontWeight: 500 }}>
          View all high risk →
        </Link>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: '-4px 0 12px' }}>
        Live open conversations flagged by AI sentiment drop and pattern analysis (risk ≥ 70%).
      </p>
      <div className="tablewrap">
        <table className="rtable">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Subject</th>
              <th scope="col">Risk Score</th>
              <th scope="col">Assignee</th>
              <th scope="col">Last Updated</th>
              <th scope="col" style={{ textAlign: 'right' }}>Review</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map((t) => {
              const r = riskMap[t.id];
              return (
                <tr key={t.id}>
                  <td className="num muted cell-hide-mobile">#{t.number}</td>
                  <td className="cell-title">
                    <Link href={`/agent/tickets/${t.id}`}>{t.subject}</Link>
                  </td>
                  <td>
                    <span className="badge bad" style={{ fontWeight: 600 }}>{r !== undefined ? `${r}%` : 'High'}</span>
                  </td>
                  <td className="muted">{t.assigneeId ? (meta?.people?.[t.assigneeId] ?? 'Assigned') : 'Unassigned'}</td>
                  <td className="muted"><time dateTime={t.updatedAt}>{timeAgo(t.updatedAt)}</time></td>
                  <td style={{ textAlign: 'right' }}>
                    <Link href={`/agent/tickets/${t.id}`} className="btn sm">
                      Inspect
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
