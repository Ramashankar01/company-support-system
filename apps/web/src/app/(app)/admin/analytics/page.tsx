'use client';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { CalendarRange, Download } from 'lucide-react';
import { downloadFile } from '@/lib/api';
import {
  BarList, ChartCard, ColumnChart, DashboardSkeleton, DataTable, FilterField, Heatmap, LineChart, RangeFilter, ReportView, StatTile, VizFrame,
  useRangeFilter, useReport, type RangeOption,
} from '@/components/charts';
import { Alert, EmptyState, PageHead, Spinner, errorText, useDebounced, useUi } from '@/components/ui';
import styles from './analytics.module.css';

const PRESETS: readonly RangeOption[] = [['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['custom', 'Custom']];
const TABS = [['ops', 'Operations'], ['ai', 'AI usage'], ['model', 'AI model quality']] as const;
type TabKey = (typeof TABS)[number][0];
const TAB_ID = 'analytics-tab';
const PANEL_ID = 'analytics-panel';

/** Categorical colours in their fixed order. A series never gets a colour twice: beyond the top few, the rest are folded into one neutral "Other". */
const SERIES_COLORS = ['var(--v-s1)', 'var(--v-s2)', 'var(--v-s3)', 'var(--v-s4)', 'var(--v-s5)'];
const OTHER_COLOR = 'var(--v-muted)';

interface Dept { id: string; name: string }
interface Spread { p50: number | null; p90: number | null; n: number }
interface Ops {
  kpis: { created: number; reopened: number; reopenRatePct: number | null; firstResponseMin: Spread; resolutionMin: Spread; slaBreached: number };
  resolutionByPriority: ({ id: string; name: string } & Spread)[];
  sentimentTrend: { buckets: string[]; avg: (number | null)[]; count: number[]; analysed: number };
  departmentSeries: { buckets: string[]; series: { name: string; values: number[] }[] };
  peakTimes: { weekdays: string[]; matrix: number[][]; max: number };
}
interface Usage {
  totals: { calls: number; failures: number; failureRatePct: number | null; promptTokens: number; completionTokens: number; latencyMs: { p50: number | null; p95: number | null } };
  byFeature: { feature: string; calls: number; failures: number; tokens: number; latencyMs: { p50: number | null; p95: number | null } }[];
  series: { buckets: string[]; calls: number[]; failures: number[]; tokens: number[] };
}
interface Model {
  status: 'ok' | 'insufficient_data'; reason: string | null; threshold: number; outcome: string;
  samples: { labeled: number; positives: number; negatives: number; censored: number; prevalencePct: number | null };
  confusion: { tp: number; fp: number; tn: number; fn: number } | null;
  metrics: { precision: number | null; recall: number | null; f1: number | null; accuracy: number | null; specificity: number | null } | null;
  rocAuc: number | null; roc: { fpr: number; tpr: number }[]; calibration: { from: number; to: number; count: number; meanScore: number | null; observedRatePct: number | null }[];
}

const fmtMinutes = (m: number | null | undefined) => (m == null ? '—' : m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} d`);
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
const n3 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(3));
const NO_SPREAD: Spread = { p50: null, p90: null, n: 0 };

type Threshold = { ok: true; value: number | null } | { ok: false };
/** Empty means "use the AI assistant's own threshold"; otherwise a whole number from 1 to 100 (the API refuses anything else). */
function parseThreshold(text: string): Threshold {
  const t = text.trim();
  if (t === '') return { ok: true, value: null };
  if (!/^\d{1,3}$/.test(t)) return { ok: false };
  const n = Number(t);
  return n >= 1 && n <= 100 ? { ok: true, value: n } : { ok: false };
}

/** Keeps the top departments by volume and folds the rest into one neutral series, so no colour is ever reused. */
function foldDepartments(ds: Ops['departmentSeries']) {
  const ranked = ds.series.map((s) => ({ ...s, total: s.values.reduce((a, v) => a + (v || 0), 0) })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const top = ranked.slice(0, SERIES_COLORS.length), rest = ranked.slice(SERIES_COLORS.length);
  const series = top.map((s, i) => ({ name: s.name, color: SERIES_COLORS[i]!, values: s.values }));
  if (rest.length) series.push({ name: `Other (${rest.length})`, color: OTHER_COLOR, values: ds.buckets.map((_, i) => rest.reduce((a, s) => a + (s.values[i] ?? 0), 0)) });
  return { series, folded: rest.length };
}

/* ---------------------------------------------------------------- page */

export default function AnalyticsPage() {
  const ui = useUi();
  const uid = useId();
  const [tab, setTab] = useState<TabKey>('ops');
  const f = useRangeFilter('30d');
  const [dept, setDept] = useState('');
  const [depts, setDepts] = useState<Dept[]>([]);
  const [outcome, setOutcome] = useState<'any' | 'manual'>('any');
  const [thrText, setThrText] = useState('');
  const [threshold, setThreshold] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  // The threshold is only sent once typing pauses and only when it is valid, so there is no request per keystroke.
  const settled = useDebounced(thrText, 500);
  useEffect(() => { const p = parseThreshold(settled); if (p.ok) setThreshold(p.value); }, [settled]);
  const thrInvalid = !parseThreshold(thrText).ok;
  const onThreshold = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 3);
    setThrText(digits !== '' && Number(digits) > 100 ? '100' : digits);
  };

  async function exportCsv() {
    if (!f.query || exporting) return;
    setExporting(true);
    try {
      // the CSV carries exactly the filters on screen: the department select only exists (and so only applies) on the Operations tab
      await downloadFile(`/analytics/export/tickets.csv?${f.query}${dept ? `&department=${encodeURIComponent(dept)}` : ''}`, f.applied && f.range === 'custom' ? `tickets-${f.applied.from}_${f.applied.to}.csv` : `tickets-${f.range}.csv`);
      ui.ok('The ticket export was downloaded.');
    } catch (e) { ui.err(errorText(e)); } finally { setExporting(false); }
  }

  return (
    <>
      <PageHead title="Analytics" sub="Trends, response times, AI usage and AI model quality"
        action={tab === 'ops' ? <button type="button" onClick={exportCsv} disabled={!f.query || exporting}>{exporting ? <Spinner /> : <Download size={16} aria-hidden />}Export tickets (CSV)</button> : undefined} />
      <SectionTabs value={tab} onChange={setTab} />
      <RangeFilter f={f} options={PRESETS}>
        {tab === 'ops' && (
          <FilterField label="Department" htmlFor={`${uid}-dept`}>
            <select id={`${uid}-dept`} value={dept} onChange={(e) => setDept(e.target.value)} disabled={depts.length === 0 && !dept}>
              <option value="">All departments</option>
              {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </FilterField>
        )}
        {tab === 'model' && (
          <>
            <FilterField label="Alert threshold (1–100)" htmlFor={`${uid}-thr`} hint={thrInvalid ? undefined : 'Empty uses the AI setting'}>
              <input id={`${uid}-thr`} inputMode="numeric" autoComplete="off" placeholder="Default" style={{ width: 130 }} value={thrText} aria-invalid={thrInvalid ? true : undefined} aria-describedby={thrInvalid ? `${uid}-thr-err` : undefined}
                onChange={(e) => onThreshold(e.target.value)} onBlur={() => { if (thrText !== '' && Number(thrText) < 1) setThrText('1'); }} />
              {thrInvalid && <div className="field-err" id={`${uid}-thr-err`} role="alert">Enter a whole number from 1 to 100.</div>}
            </FilterField>
            <FilterField label="What counts as escalated" htmlFor={`${uid}-outcome`}>
              <select id={`${uid}-outcome`} value={outcome} onChange={(e) => setOutcome(e.target.value as 'any' | 'manual')}>
                <option value="any">Escalated (manual or automatic)</option>
                <option value="manual">Escalated by a person only</option>
              </select>
            </FilterField>
          </>
        )}
      </RangeFilter>
      <div role="tabpanel" id={PANEL_ID} aria-labelledby={`${TAB_ID}-${tab}`} tabIndex={0} className={styles.panel}>
        {f.query === null ? (
          <div className="card"><EmptyState icon={<CalendarRange size={22} />} title="Choose a start and end date">Pick both dates above and press Apply to see this report.</EmptyState></div>
        ) : tab === 'ops' ? <OpsPanel query={f.query} dept={dept} onDepartments={setDepts} />
          : tab === 'ai' ? <UsagePanel query={f.query} />
            : <ModelPanel query={f.query} outcome={outcome} threshold={threshold} />}
      </div>
    </>
  );
}

/** Tablist with roving tabindex: Left/Right (and Home/End) move between tabs. All tabs control the one panel below. */
function SectionTabs({ value, onChange }: { value: TabKey; onChange: (k: TabKey) => void }) {
  const refs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});
  const go = (i: number) => { const k = TABS[(i + TABS.length) % TABS.length]![0]; onChange(k); refs.current[k]?.focus(); };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.findIndex(([k]) => k === value);
    if (e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowLeft') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(TABS.length - 1);
    else return;
    e.preventDefault();
  };
  return (
    <div className={styles.tabs} role="tablist" aria-label="Analytics section" onKeyDown={onKeyDown}>
      {TABS.map(([k, l]) => (
        <button key={k} ref={(el) => { refs.current[k] = el; }} type="button" role="tab" id={`${TAB_ID}-${k}`} className={styles.tab}
          aria-selected={value === k} aria-controls={PANEL_ID} tabIndex={value === k ? 0 : -1} onClick={() => onChange(k)}>{l}</button>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- one component per tab: each owns its request, so its data always has its own shape */

function OpsPanel({ query, dept, onDepartments }: { query: string; dept: string; onDepartments: (d: Dept[]) => void }) {
  const q = useReport<Ops>(`/analytics/overview?${query}${dept ? `&department=${encodeURIComponent(dept)}` : ''}`);
  const list = q.meta?.departments as Dept[] | undefined;
  useEffect(() => { if (list) onDepartments(list); }, [list, onDepartments]);
  const tz = typeof q.meta?.timezone === 'string' ? q.meta.timezone : null;
  return (
    <ReportView q={q} skeleton={<DashboardSkeleton tiles={5} cards={4} label="Loading the operations report" />}>
      {(d, loading) => <VizFrame loading={loading}><OpsView d={d} tz={tz} /></VizFrame>}
    </ReportView>
  );
}

function UsagePanel({ query }: { query: string }) {
  const q = useReport<Usage>(`/analytics/ai-usage?${query}`);
  return (
    <ReportView q={q} skeleton={<DashboardSkeleton tiles={4} cards={3} label="Loading AI usage" />}>
      {(d, loading) => <VizFrame loading={loading}><UsageView d={d} /></VizFrame>}
    </ReportView>
  );
}

function ModelPanel({ query, outcome, threshold }: { query: string; outcome: string; threshold: number | null }) {
  const q = useReport<Model>(`/analytics/ai-model?${query}&outcome=${outcome}${threshold ? `&threshold=${threshold}` : ''}`);
  return (
    <ReportView q={q} skeleton={<DashboardSkeleton tiles={5} cards={3} label="Loading AI model quality" />}>
      {(d, loading) => <VizFrame loading={loading}><ModelView d={d} /></VizFrame>}
    </ReportView>
  );
}

function Unexpected() {
  return <Alert kind="warn">This report came back in a format the page does not understand. Reload the page, and if it keeps happening tell your administrator.</Alert>;
}

/* ---------------------------------------------------------------- views (defensive: a missing section shows a notice instead of crashing the page) */

function OpsView({ d, tz }: { d: Ops; tz: string | null }) {
  if (!d?.kpis || !d.sentimentTrend || !d.departmentSeries || !d.peakTimes) return <Unexpected />;
  const k = d.kpis;
  const first = k.firstResponseMin ?? NO_SPREAD, resolution = k.resolutionMin ?? NO_SPREAD;
  // Sentiment runs -1..1; the chart axis starts at zero, so it is shown as an index where 50 is neutral.
  const index = d.sentimentTrend.avg.map((v) => (v === null ? null : Math.round(((v + 1) / 2) * 100)));
  const dep = foldDepartments(d.departmentSeries);
  const hours = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
  const matrix = d.peakTimes.matrix ?? [];
  return (
    <>
      <div className="viz-tiles">
        <StatTile label="Tickets created" value={String(k.created)} />
        <StatTile label="Reopen rate" value={k.reopenRatePct === null ? '—' : `${k.reopenRatePct}%`} hint={`${k.reopened} reopened at least once`} />
        <StatTile label="First response (median)" value={fmtMinutes(first.p50)} hint={`90% within ${fmtMinutes(first.p90)} · ${first.n} tickets`} />
        <StatTile label="Resolution (median)" value={fmtMinutes(resolution.p50)} hint={`90% within ${fmtMinutes(resolution.p90)} · ${resolution.n} tickets`} />
        <StatTile label="SLA breaches" value={String(k.slaBreached)} />
      </div>
      <div className="viz-grid">
        <ChartCard title="Sentiment trend" sub={`AI-assessed, ${d.sentimentTrend.analysed} tickets analysed. 50 = neutral, above is happier.`}
          table={{ columns: ['Period', 'Avg sentiment (-1 to 1)', 'Index (0-100)', 'Tickets analysed'], rows: d.sentimentTrend.buckets.map((b, i) => [b, d.sentimentTrend.avg[i] ?? null, index[i] ?? null, d.sentimentTrend.count[i] ?? null]) }}>
          {d.sentimentTrend.analysed === 0 ? <div className="viz-sub" style={{ padding: '36px 0', textAlign: 'center' }}>No AI analyses in this period. Turn on AI under Admin &gt; AI assistant.</div>
            : <LineChart label="Average customer sentiment over time" labels={d.sentimentTrend.buckets} yMax={100} fmt={(v) => String(Math.round(v))} series={[{ name: 'Sentiment index', color: 'var(--v-s1)', values: index }]} />}
        </ChartCard>

        <ChartCard title="Workload by department" sub={dep.folded ? `Tickets created per period. The top ${SERIES_COLORS.length} departments are shown; the other ${dep.folded} are grouped as Other. The table lists every department.` : 'Tickets created per period'}
          legend={dep.series.map((s) => ({ name: s.name, color: s.color }))}
          table={{ columns: ['Period', ...d.departmentSeries.series.map((s) => s.name)], rows: d.departmentSeries.buckets.map((b, i) => [b, ...d.departmentSeries.series.map((s) => s.values[i] ?? null)]) }}>
          <LineChart label="Tickets per department over time" labels={d.departmentSeries.buckets} series={dep.series} />
        </ChartCard>

        <ChartCard title="When tickets arrive" sub={tz ? `Created by weekday and hour (${tz} time)` : 'Created by weekday and hour'}
          table={{ columns: ['Day', ...hours.map((h) => `${h}:00`)], rows: d.peakTimes.weekdays.map((w, r) => [w, ...(matrix[r] ?? [])]) }}>
          <Heatmap label="Tickets by weekday and hour" unit="tickets" rowLabels={d.peakTimes.weekdays} colLabels={hours} matrix={matrix} max={d.peakTimes.max} />
        </ChartCard>

        <ChartCard title="Time to resolve by priority" sub="Median; the tooltip shows the 90th percentile"
          table={{ columns: ['Priority', 'Median', '90th percentile', 'Tickets'], rows: d.resolutionByPriority.map((p) => [p.name, fmtMinutes(p.p50), fmtMinutes(p.p90), p.n]) }}>
          <BarList name="Median resolution time by priority" fmt={(v) => fmtMinutes(v)} rows={d.resolutionByPriority.filter((p) => p.p50 !== null).map((p) => ({ label: p.name, value: p.p50 as number, extra: [`90% resolved within ${fmtMinutes(p.p90)}`, `${p.n} tickets`] }))} empty="No resolved tickets in this period" />
        </ChartCard>
      </div>
    </>
  );
}

function UsageView({ d }: { d: Usage }) {
  if (!d?.totals || !d.series || !d.byFeature) return <Unexpected />;
  const t = d.totals;
  const latency = t.latencyMs ?? { p50: null, p95: null };
  return (
    <>
      <div className="viz-tiles">
        <StatTile label="AI calls" value={compact(t.calls)} />
        <StatTile label="Failure rate" value={t.failureRatePct === null ? '—' : `${t.failureRatePct}%`} hint={`${t.failures} failed`} />
        <StatTile label="Tokens used" value={compact(t.promptTokens + t.completionTokens)} hint={`${compact(t.promptTokens)} in · ${compact(t.completionTokens)} out`} />
        <StatTile label="Typical latency" value={latency.p50 === null ? '—' : `${(latency.p50 / 1000).toFixed(1)} s`} hint={latency.p95 === null ? undefined : `95% under ${(latency.p95 / 1000).toFixed(1)} s`} />
      </div>
      <div className="viz-grid">
        <ChartCard title="Calls per period" legend={[{ name: 'Calls', color: 'var(--v-s1)' }, { name: 'Failed', color: 'var(--v-s2)' }]}
          table={{ columns: ['Period', 'Calls', 'Failed', 'Tokens'], rows: d.series.buckets.map((b, i) => [b, d.series.calls[i] ?? null, d.series.failures[i] ?? null, d.series.tokens[i] ?? null]) }}>
          <LineChart label="AI calls and failures over time" labels={d.series.buckets} series={[{ name: 'Calls', color: 'var(--v-s1)', values: d.series.calls }, { name: 'Failed', color: 'var(--v-s2)', values: d.series.failures }]} />
        </ChartCard>
        <ChartCard title="Tokens per period" table={{ columns: ['Period', 'Tokens'], rows: d.series.buckets.map((b, i) => [b, d.series.tokens[i] ?? null]) }}>
          <ColumnChart label="Tokens used over time" name="Tokens" labels={d.series.buckets} values={d.series.tokens} fmt={compact} />
        </ChartCard>
        <ChartCard title="Calls by feature" table={{ columns: ['Feature', 'Calls', 'Failed', 'Tokens', 'Median latency (ms)', '95th percentile (ms)'], rows: d.byFeature.map((x) => [x.feature, x.calls, x.failures, x.tokens, x.latencyMs?.p50 ?? null, x.latencyMs?.p95 ?? null]) }}>
          <BarList name="AI calls by feature" rows={d.byFeature.map((x) => ({ label: x.feature, value: x.calls, extra: [`${x.failures} failed`, `${compact(x.tokens)} tokens`, x.latencyMs?.p50 == null ? 'no latency data' : `median ${x.latencyMs.p50} ms`] }))} empty="No AI calls in this period" />
        </ChartCard>
      </div>
    </>
  );
}

function ModelView({ d }: { d: Model }) {
  if (!d?.samples) return <Unexpected />;
  const s = d.samples;
  const roc = d.roc ?? [], calibration = d.calibration ?? [];
  // sample the ROC curve on an even grid so it fits the standard line chart
  const grid = Array.from({ length: 21 }, (_, i) => i / 20);
  const tprAt = (x: number) => { let best = 0; for (const p of roc) if (p.fpr <= x + 1e-9) best = Math.max(best, p.tpr); return best; };
  const c = d.confusion, m = d.metrics;
  const ready = d.status === 'ok' && !!c && !!m;
  return (
    <>
      <div className="card soft" style={{ marginBottom: 16 }}>
        <h2>How good are the AI&apos;s escalation predictions?</h2>
        <div className="muted">This is a quality check on the AI, separate from your service numbers. For each ticket it compares the <em>first</em> risk score with what really happened next: escalated, or resolved without escalation. Tickets still open and not escalated are left out because their outcome is not known yet. The score is a transparent formula, not a trained model.</div>
      </div>
      <div className="viz-tiles">
        <StatTile label="Tickets with a known outcome" value={String(s.labeled)} hint={`${s.positives} escalated · ${s.negatives} not · ${s.censored} still open`} />
        <StatTile label="ROC-AUC" value={n3(d.rocAuc)} hint="1 = perfect, 0.5 = guessing" />
        <StatTile label="Precision" value={n3(m?.precision)} hint={`of tickets flagged at ${d.threshold}+`} />
        <StatTile label="Recall" value={n3(m?.recall)} hint="of escalations that were flagged" />
        <StatTile label="F1" value={n3(m?.f1)} hint="balance of precision and recall" />
      </div>
      {!ready ? (
        <div className="card" role="status"><h2>Not enough data yet</h2><div className="muted">{d.reason ?? 'There are not enough tickets with a known outcome in this period. Try a longer date range.'}</div></div>
      ) : (
        <div className="viz-grid">
          <ChartCard title="ROC curve" sub="Higher and further left is better; the second line is guessing. Across: false positive rate. Up: true positive rate." legend={[{ name: 'Risk score', color: 'var(--v-s1)' }, { name: 'Guessing', color: 'var(--v-s2)' }]}
            table={{ columns: ['False positive rate', 'True positive rate'], rows: roc.map((p) => [p.fpr, p.tpr]) }}>
            <LineChart label="ROC curve of the escalation risk score" labels={grid.map((x) => x.toFixed(2))} yMax={1} fmt={(v) => v.toFixed(1)}
              series={[{ name: 'Risk score', color: 'var(--v-s1)', values: grid.map(tprAt) }, { name: 'Guessing', color: 'var(--v-s2)', values: grid }]} />
          </ChartCard>
          <ChartCard title={`Outcomes at threshold ${d.threshold}`} sub="Rows: what the AI flagged. Columns: what happened."
            table={{ columns: ['', 'Escalated', 'Not escalated'], rows: [['Flagged', c.tp, c.fp], ['Not flagged', c.fn, c.tn]] }}>
            <DataTable caption={`Outcomes at threshold ${d.threshold}`} columns={['', 'Escalated', 'Not escalated']} rows={[['Flagged (score ≥ threshold)', c.tp, c.fp], ['Not flagged', c.fn, c.tn]]} />
            <div className="muted mt">
              {[`Accuracy ${n3(m.accuracy)}`, `specificity ${n3(m.specificity)}`, s.prevalencePct === null ? 'escalation rate not available' : `${s.prevalencePct}% of these tickets escalated`].join(' · ')}.
            </div>
          </ChartCard>
          <ChartCard title="Calibration" sub="Do higher scores really escalate more often?"
            table={{ columns: ['Score band', 'Tickets', 'Average score', 'Escalated %'], rows: calibration.map((b) => [`${b.from}–${b.to}`, b.count, b.meanScore, b.observedRatePct]) }}>
            <ColumnChart label="Share of tickets escalated by score band" name="Escalated" fmt={(v) => `${Math.round(v)}%`} labels={calibration.map((b) => `${b.from}–${b.to}`)} values={calibration.map((b) => b.observedRatePct ?? 0)} height={180} />
          </ChartCard>
        </div>
      )}
    </>
  );
}
