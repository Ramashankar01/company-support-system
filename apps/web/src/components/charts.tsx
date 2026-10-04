'use client';
import { useCallback, useEffect, useId, useLayoutEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Table2 } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, LoadError, Skeleton, errorText } from '@/components/ui';
import styles from './charts.module.css';

/* Dependency-free SVG/HTML charts following the data-viz method: thin marks, 2px lines, 4px rounded data-ends on a square baseline,
   hairline grid, a legend for 2+ series, hover/focus tooltips (never the only way to read a value), and a table view for every chart.
   Colours come from CSS variables (.viz tokens in globals.css), so light and dark each use their own validated steps.

   Accessibility model: each plot is ONE role="img" SVG with a text alternative. Keyboard users focus it and use the arrow keys; the value
   they land on is announced by a visually hidden live region that sits OUTSIDE the image (children of role="img" are presentational, so
   anything inside would never be read). The "Table" toggle on every card is the complete, screen-reader friendly alternative. */

export type Fmt = (v: number) => string;
const plain: Fmt = (v) => (Math.abs(v) >= 1000 ? v.toLocaleString() : String(Math.round(v * 10) / 10));

/** Narrowest plot we draw. Below the card width we simply shrink; this only protects the maths from a 0px container. */
const MIN_PLOT_W = 120;
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Measures the width of an element. Returns a callback ref (so it also works when the element appears later) and the width, 0 until measured. */
function useMeasure() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  useIsoLayoutEffect(() => {
    if (!el) return;
    setW(Math.floor(el.clientWidth));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => { const e = entries[0]; if (e) setW(Math.floor(e.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w] as const;
}

/** Round the axis maximum to a clean number and give evenly spaced ticks. */
export function niceScale(max: number, steps = 4) {
  if (!(max > 0)) return { max: 1, ticks: [0, 1] };
  const raw = max / steps, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const top = Math.ceil(max / step) * step;
  return { max: top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, k) => Math.round(k * step * 1e6) / 1e6) };
}

const shortDate = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(5) : s);

/** Evenly spread axis label positions, as many as fit (about 64px each). */
function axisTicks(n: number, innerWidth: number) {
  const count = Math.min(n, Math.max(2, Math.min(6, Math.floor(innerWidth / 64))));
  return Array.from(new Set(Array.from({ length: count }, (_, k) => Math.round((k * (n - 1)) / Math.max(1, count - 1)))));
}

/* ---------------------------------------------------------------- loading, error and frame helpers */

/** Wraps a report. Dims while a new request is in flight; `aria-busy` plus a status line tell assistive tech the numbers are changing. */
export function VizFrame({ loading, children }: { loading?: boolean; children: ReactNode }) {
  return (
    <div className={`viz-frame${loading ? ' loading' : ''}`} aria-busy={loading ? true : undefined}>
      <span className="sr-only" role="status">{loading ? 'Updating the report' : ''}</span>
      {children}
    </div>
  );
}

/** Placeholder with the shape of a report (a row of tiles and a grid of cards) for the first load. */
export function DashboardSkeleton({ tiles = 5, cards = 4, label = 'Loading the report' }: { tiles?: number; cards?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="viz-tiles" aria-hidden>
        {Array.from({ length: tiles }, (_, i) => (
          <div key={i} className="viz viz-tile"><Skeleton w="55%" h={12} /><Skeleton w="40%" h={26} style={{ marginTop: 10 }} /><Skeleton w="70%" h={11} style={{ marginTop: 10 }} /></div>
        ))}
      </div>
      <div className="viz-grid" aria-hidden>
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} className="viz viz-card"><Skeleton w="38%" h={16} /><Skeleton w="55%" h={11} style={{ marginTop: 8 }} /><Skeleton h={170} style={{ marginTop: 16 }} /></div>
        ))}
      </div>
    </div>
  );
}

export interface Report<T> { data: T | null; meta: Record<string, unknown> | null; error: string | null; loading: boolean; retry(): void }

/**
 * Fetches a report. Unlike a bare fetch effect it (a) keeps the previous result on screen while a new URL loads (so filters feel instant and nothing
 * flashes), (b) never shows a result that belongs to a different URL after a failure, and (c) can retry. `url = null` means "nothing to ask yet".
 * Use one component per report shape: this hook returns whatever the last successful response was.
 */
export function useReport<T>(url: string | null): Report<T> {
  const [state, setState] = useState<{ data: T | null; meta: Record<string, unknown> | null; dataUrl: string | null; error: string | null; loading: boolean }>(
    { data: null, meta: null, dataUrl: null, error: null, loading: !!url });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!url) { setState((s) => (s.loading ? { ...s, loading: false } : s)); return; }
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    api<T>(url)
      .then((r) => { if (live) setState({ data: r.data, meta: (r.meta as unknown as Record<string, unknown> | undefined) ?? null, dataUrl: url, error: null, loading: false }); })
      .catch((e) => { if (live) setState((s) => ({ ...s, error: errorText(e), loading: false })); });
    return () => { live = false; };
  }, [url, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const hide = !!state.error && state.dataUrl !== url; // a failed reload must not leave the old numbers under the new filter
  return { data: hide ? null : state.data, meta: hide ? null : state.meta, error: state.error, loading: state.loading, retry };
}

/** Remembers the last defined value (for example a department list that must survive a failed reload). */
export function useLatest<T>(value: T | undefined, initial: T): T {
  const [v, setV] = useState(initial);
  useEffect(() => { if (value !== undefined) setV(value); }, [value]);
  return v;
}

/** The standard states of a report: skeleton on first load, error with Retry, and stale data kept (and dimmed by the caller) on reload. */
export function ReportView<T>({ q, skeleton, children }: { q: Report<T>; skeleton?: ReactNode; children: (data: T, loading: boolean) => ReactNode }) {
  if (q.data === null) {
    if (q.error) return <LoadError message={q.error} onRetry={q.retry} />;
    return q.loading ? <>{skeleton ?? <DashboardSkeleton />}</> : null;
  }
  return (
    <>
      {q.error && (
        <div style={{ marginBottom: 12 }}>
          <Alert kind="err"><div className="row spread" style={{ flexWrap: 'nowrap' }}><span>{q.error}</span><button type="button" className="sm" onClick={q.retry}>Retry</button></div></Alert>
        </div>
      )}
      {children(q.data, q.loading)}
    </>
  );
}

/* ---------------------------------------------------------------- date range + filter fields */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
export type RangeOption = readonly [key: string, label: string];

/** Why a custom range cannot be applied (the API refuses these too), or null when it is fine. */
export function customProblem(from: string, to: string): string | null {
  if (!ISO_DAY.test(from) || !ISO_DAY.test(to)) return 'Choose a start and end date.';
  const a = Date.parse(from), b = Date.parse(to);
  if (Number.isNaN(a) || Number.isNaN(b)) return 'Choose a valid start and end date.';
  if (a > b) return 'The start date must not be after the end date.';
  if (Math.round((b - a) / DAY_MS) + 1 > 366) return 'Choose a range of 366 days or fewer.';
  return null;
}

/**
 * State of the date-range control. `query` is the API query string, or null while "Custom" is selected but no dates have been applied yet
 * (callers must then show an empty state instead of silently asking for some other range).
 */
export function useRangeFilter(initial = '30d') {
  const [range, setRange] = useState(initial);
  const [draft, setDraft] = useState({ from: '', to: '' });
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(null);
  const problem = customProblem(draft.from, draft.to);
  const apply = () => { if (!problem) setApplied({ ...draft }); };
  const query = range !== 'custom' ? `range=${range}` : applied ? `range=custom&from=${applied.from}&to=${applied.to}` : null;
  const pending = range === 'custom' && !!applied && (applied.from !== draft.from || applied.to !== draft.to);
  return { range, setRange, draft, setDraft, applied, apply, problem, query, pending };
}
export type RangeFilterState = ReturnType<typeof useRangeFilter>;

/** A labelled control in the filter bar. */
export function FilterField({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.field}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <div className="field-hint" style={{ margin: 0 }}>{hint}</div>}
    </div>
  );
}

/** One row of filters: segmented date range (with From/To + Apply for "Custom"), then any extra fields passed as children. Wraps at phone widths. */
export function RangeFilter({ f, options, children }: { f: RangeFilterState; options: readonly RangeOption[]; children?: ReactNode }) {
  const id = useId();
  const custom = f.range === 'custom';
  const err = f.draft.from && f.draft.to ? f.problem : null;
  return (
    <div className={styles.filters} role="group" aria-label="Filters">
      <div className={styles.field}>
        <span className={styles.lab} id={`${id}-range`}>Date range</span>
        <div className="seg" role="group" aria-labelledby={`${id}-range`}>
          {options.map(([k, l]) => <button type="button" key={k} aria-pressed={f.range === k} onClick={() => f.setRange(k)}>{l}</button>)}
        </div>
      </div>
      {custom && (
        <form className={styles.dates} noValidate onSubmit={(e) => { e.preventDefault(); f.apply(); }}>
          <div className={styles.field}>
            <label htmlFor={`${id}-from`}>From</label>
            <input id={`${id}-from`} type="date" value={f.draft.from} max={f.draft.to || undefined} aria-invalid={err ? true : undefined} onChange={(e) => f.setDraft({ ...f.draft, from: e.target.value })} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-to`}>To</label>
            <input id={`${id}-to`} type="date" value={f.draft.to} min={f.draft.from || undefined} aria-invalid={err ? true : undefined} onChange={(e) => f.setDraft({ ...f.draft, to: e.target.value })} />
          </div>
          <button type="submit" className="primary" disabled={!!f.problem}>Apply</button>
        </form>
      )}
      {children}
      {err && <p className={`field-err ${styles.full}`} role="alert">{err}</p>}
      {custom && f.pending && !err && <p className={`field-hint ${styles.full}`}>Dates changed. Press Apply to update the report.</p>}
    </div>
  );
}

/* ---------------------------------------------------------------- card, legend, table */

export interface LegendItem { name: string; color: string; kind?: 'line' | 'rect' }
export interface TableData { columns: string[]; rows: (string | number | null)[][] }

export function ChartCard({ title, sub, legend, table, children, loading }: { title: string; sub?: string; legend?: LegendItem[]; table: TableData; children: ReactNode; loading?: boolean }) {
  const [asTable, setAsTable] = useState(false);
  const bodyId = useId();
  return (
    <section className="viz viz-card">
      <div className="row spread" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
        <div style={{ minWidth: 0 }}><h2>{title}</h2>{sub && <div className="viz-sub">{sub}</div>}</div>
        {/* one stable name; the pressed state says which view is showing */}
        <button type="button" className="chip" style={{ flex: 'none' }} aria-pressed={asTable} aria-controls={bodyId} aria-label={`Table view: ${title}`} onClick={() => setAsTable((v) => !v)}>
          <Table2 size={14} aria-hidden />Table
        </button>
      </div>
      {legend && legend.length >= 2 && !asTable && (
        <ul className="viz-legend" role="list" aria-label="Legend" style={{ listStyle: 'none', padding: 0 }}>
          {legend.map((l) => (
            <li key={l.name}>{l.kind === 'rect' ? <i className="viz-sw" style={{ background: l.color }} aria-hidden /> : <i className="viz-key" style={{ borderColor: l.color }} aria-hidden />} {l.name}</li>
          ))}
        </ul>
      )}
      <div id={bodyId} className={`viz-frame${loading ? ' loading' : ''}`} aria-busy={loading ? true : undefined}>
        {asTable ? <DataTable {...table} caption={title} /> : children}
      </div>
    </section>
  );
}

export function DataTable({ columns, rows, caption }: TableData & { caption?: string }) {
  return (
    // scrollable, so it must be reachable by keyboard; the region gives it a name
    <div className="tablewrap" role="region" aria-label={caption ? `${caption}, table` : 'Data table'} tabIndex={0} style={{ maxHeight: 280, overflow: 'auto' }}>
      <table>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead><tr>{columns.map((c, i) => <th key={i} scope="col">{c || <span className="sr-only">Row</span>}</th>)}</tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={Math.max(1, columns.length)}>No data</td></tr> : rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c ?? '—'}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function EmptyChart({ text = 'No data in this period' }: { text?: string }) {
  return <div className="viz-sub" style={{ padding: '36px 0', textAlign: 'center' }}>{text}</div>;
}

/* ---------------------------------------------------------------- scrubbing (pointer + keyboard share one index) */

function useScrub(n: number) {
  const [raw, setRaw] = useState<number | null>(null);
  const [byKeyboard, setByKeyboard] = useState(false);
  const idx = raw !== null && raw >= 0 && raw < n ? raw : null; // data may shrink under a focused chart
  const point = (i: number | null) => { setByKeyboard(false); setRaw(i); };
  const key = (e: KeyboardEvent) => {
    let next: number;
    switch (e.key) {
      case 'ArrowRight': next = Math.min(n - 1, (idx ?? -1) + 1); break;
      case 'ArrowLeft': next = Math.max(0, (idx ?? n) - 1); break;
      case 'Home': next = 0; break;
      case 'End': next = n - 1; break;
      case 'Escape': setRaw(null); return;
      default: return;
    }
    e.preventDefault(); setByKeyboard(true); setRaw(next);
  };
  const blur = () => { setRaw(null); setByKeyboard(false); };
  // only keyboard navigation is announced; sweeping a mouse over the chart must not make a screen reader chatter
  return { idx, point, key, blur, announce: byKeyboard && idx !== null };
}

/** Visually hidden, always mounted (a live region must exist before its text changes). Lives beside the chart image, never inside it. */
function Live({ text }: { text: string }) {
  return <div className="sr-only" aria-live="polite" aria-atomic="true">{text}</div>;
}

function Tip({ x, w, children }: { x: number; w: number; children: ReactNode }) {
  const flip = x > w * 0.55;
  // visual duplicate of what the live region says, so it is hidden from assistive tech
  return <div className="viz-tip" aria-hidden="true" style={{ top: 8, ...(flip ? { right: Math.max(0, w - x + 12) } : { left: x + 12 }) }}>{children}</div>;
}

const chartBox = { position: 'relative', width: '100%', minWidth: 0 } as const;

/* ---------------------------------------------------------------- line chart */

export interface LineSeries { name: string; color: string; values: (number | null)[] }

export function LineChart({ labels, series, fmt = plain, height = 220, yMax, label }: { labels: string[]; series: LineSeries[]; fmt?: Fmt; height?: number; yMax?: number; label: string }) {
  const [ref, measured] = useMeasure();
  const hasData = labels.length > 0 && series.some((s) => s.values.some((v) => v !== null));
  return (
    <div ref={ref} style={chartBox}>
      {!hasData ? <EmptyChart /> : measured === 0 ? <div style={{ height }} aria-hidden /> : <LinePlot labels={labels} series={series} fmt={fmt} height={height} yMax={yMax} label={label} w={Math.max(MIN_PLOT_W, measured)} />}
    </div>
  );
}

function LinePlot({ labels, series, fmt, height, yMax, label, w }: { labels: string[]; series: LineSeries[]; fmt: Fmt; height: number; yMax?: number; label: string; w: number }) {
  const { idx, point, key, blur, announce } = useScrub(labels.length);
  const m = { l: 40, r: series.length <= 4 && w >= 240 ? 40 : 12, t: 10, b: 24 };
  const iw = w - m.l - m.r, ih = height - m.t - m.b;
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const { max, ticks } = niceScale(Math.max(yMax ?? 0, ...all));
  const n = labels.length;
  const X = (i: number) => m.l + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
  const Y = (v: number) => m.t + ih - (v / max) * ih;
  const path = (vals: (number | null)[]) => { let d = '', pen = false; vals.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; }); return d; };
  const xTicks = axisTicks(n, iw);
  const ends = series.map((s) => { let i = s.values.length - 1; while (i >= 0 && s.values[i] === null) i--; return i >= 0 ? { s, i, y: Y(s.values[i] as number), v: s.values[i] as number } : null; }).filter(Boolean) as { s: LineSeries; i: number; y: number; v: number }[];
  const labelsFit = series.length <= 4 && m.r >= 40 && ends.every((a, ai) => ends.every((b, bi) => ai === bi || Math.abs(a.y - b.y) >= 14));

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    point(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))));
  };
  const valueText = (v: number | null) => (v === null ? 'no data' : fmt(v));
  const alt = `${label}. ${n} point${n === 1 ? '' : 's'}, from ${labels[0]} to ${labels[n - 1]}. Focus the chart and use the left and right arrow keys to read each value, or open the Table view.`;

  return (
    <>
      <svg width={w} height={height} role="img" aria-label={alt} tabIndex={0} onKeyDown={key} onBlur={blur} style={{ display: 'block', touchAction: 'pan-y' }}>
        {ticks.map((t) => (<g key={t}><line x1={m.l} x2={w - m.r} y1={Y(t)} y2={Y(t)} style={{ stroke: t === 0 ? 'var(--v-base)' : 'var(--v-grid)' }} strokeWidth={1} /><text x={m.l - 6} y={Y(t) + 4} textAnchor="end">{fmt(t)}</text></g>))}
        {xTicks.map((i) => <text key={i} x={X(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{shortDate(labels[i]!)}</text>)}
        {series.map((s) => <path key={s.name} d={path(s.values)} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ stroke: s.color }} />)}
        {ends.map(({ s, i, y, v }) => (
          <g key={s.name}>
            <circle cx={X(i)} cy={y} r={4} strokeWidth={2} style={{ fill: s.color, stroke: 'var(--v-surface)' }} />
            {labelsFit && <text x={X(i) + 9} y={y + 4} style={{ fill: 'var(--v-ink)', fontWeight: 600 }}>{fmt(v)}</text>}
          </g>
        ))}
        {idx !== null && (<g>
          <line x1={X(idx)} x2={X(idx)} y1={m.t} y2={m.t + ih} style={{ stroke: 'var(--v-base)' }} strokeWidth={1} />
          {series.map((s) => s.values[idx] != null && <circle key={s.name} cx={X(idx)} cy={Y(s.values[idx] as number)} r={4} strokeWidth={2} style={{ fill: s.color, stroke: 'var(--v-surface)' }} />)}
        </g>)}
        <rect x={m.l} y={m.t} width={Math.max(0, iw)} height={Math.max(0, ih)} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => { if (e.pointerType !== 'touch') point(null); }} />
      </svg>
      {idx !== null && (
        <Tip x={X(idx)} w={w}>
          <div className="n" style={{ marginBottom: 4 }}>{labels[idx]}</div>
          {series.map((s) => <div key={s.name} className="row2"><i className="viz-key" style={{ borderColor: s.color }} /><b>{valueText(s.values[idx] ?? null)}</b><span className="n">{s.name}</span></div>)}
        </Tip>
      )}
      <Live text={announce && idx !== null ? `${labels[idx]}: ${series.map((s) => `${s.name} ${valueText(s.values[idx] ?? null)}`).join(', ')}` : ''} />
    </>
  );
}

/* ---------------------------------------------------------------- column chart (one series over time or a small ordered set) */

export function ColumnChart({ labels, values, color = 'var(--v-s1)', name, fmt = plain, height = 200, colors, label }: {
  labels: string[]; values: number[]; color?: string; name: string; fmt?: Fmt; height?: number; colors?: string[]; label: string;
}) {
  const [ref, measured] = useMeasure();
  const hasData = labels.length > 0 && values.some((v) => !!v);
  return (
    <div ref={ref} style={chartBox}>
      {!hasData ? <EmptyChart /> : measured === 0 ? <div style={{ height }} aria-hidden /> : <ColumnPlot labels={labels} values={values} color={color} name={name} fmt={fmt} height={height} colors={colors} label={label} w={Math.max(MIN_PLOT_W, measured)} />}
    </div>
  );
}

function ColumnPlot({ labels, values, color, name, fmt, height, colors, label, w }: { labels: string[]; values: number[]; color: string; name: string; fmt: Fmt; height: number; colors?: string[]; label: string; w: number }) {
  const { idx, point, key, blur, announce } = useScrub(labels.length);
  const m = { l: 40, r: 8, t: 10, b: 24 };
  const iw = w - m.l - m.r, ih = height - m.t - m.b, n = labels.length;
  const { max, ticks } = niceScale(Math.max(...values.map((v) => v || 0)));
  const band = iw / n, bw = Math.max(2, Math.min(24, band - 2)); // 2px surface gap between neighbours, bars capped at 24px
  const Y = (v: number) => m.t + ih - (v / max) * ih;
  const xTicks = axisTicks(n, iw);
  const bar = (i: number) => {
    const v = values[i] ?? 0;
    const x = m.l + band * i + (band - bw) / 2, y = Y(v), base = m.t + ih, r = Math.min(4, bw / 2, base - y);
    return v <= 0 ? '' : `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${base}Z`;
  };
  const alt = `${label}. ${n} bar${n === 1 ? '' : 's'}, from ${labels[0]} to ${labels[n - 1]}. Focus the chart and use the left and right arrow keys to read each value, or open the Table view.`;
  return (
    <>
      <svg width={w} height={height} role="img" aria-label={alt} tabIndex={0} onKeyDown={key} onBlur={blur} style={{ display: 'block', touchAction: 'pan-y' }}>
        {ticks.map((t) => (<g key={t}><line x1={m.l} x2={w - m.r} y1={Y(t)} y2={Y(t)} style={{ stroke: t === 0 ? 'var(--v-base)' : 'var(--v-grid)' }} strokeWidth={1} /><text x={m.l - 6} y={Y(t) + 4} textAnchor="end">{fmt(t)}</text></g>))}
        {xTicks.map((i) => <text key={i} x={m.l + band * i + band / 2} y={height - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{shortDate(labels[i]!)}</text>)}
        {values.map((_, i) => <path key={i} d={bar(i)} style={{ fill: colors?.[i] ?? color, filter: idx === i ? 'brightness(1.18)' : undefined }} />)}
        {idx !== null && (values[idx] ?? 0) > 0 && <text x={m.l + band * idx + band / 2} y={Y(values[idx]!) - 5} textAnchor="middle" style={{ fill: 'var(--v-ink)', fontWeight: 600 }}>{fmt(values[idx]!)}</text>}
        {labels.map((_, i) => <rect key={i} x={m.l + band * i} y={m.t} width={band} height={Math.max(0, ih)} fill="transparent" onPointerEnter={() => point(i)} onPointerDown={() => point(i)} onPointerLeave={(e) => { if (e.pointerType !== 'touch') point(null); }} />)}
      </svg>
      {idx !== null && <Tip x={m.l + band * idx + band / 2} w={w}><div className="n" style={{ marginBottom: 2 }}>{labels[idx]}</div><div className="row2"><i className="viz-sw" style={{ background: colors?.[idx] ?? color }} /><b>{fmt(values[idx] ?? 0)}</b><span className="n">{name}</span></div></Tip>}
      <Live text={announce && idx !== null ? `${labels[idx]}: ${name} ${fmt(values[idx] ?? 0)}` : ''} />
    </>
  );
}

/* ---------------------------------------------------------------- horizontal bars (categories ranked by value) */

export interface BarRow { label: string; value: number; color?: string; extra?: string[] }

export function BarList({ rows, color = 'var(--v-s1)', fmt = plain, name, empty }: { rows: BarRow[]; color?: string; fmt?: Fmt; name: string; empty?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (rows.length === 0 || max === 0) return <EmptyChart text={empty} />;
  return (
    // A real list. Each item's text already carries label, value and the extra detail (screen readers read the list as it is);
    // rows that have extra detail are focusable only so keyboard users can reveal the same detail as a tooltip.
    <ul className="viz-bars" role="list" aria-label={name} style={{ position: 'relative', listStyle: 'none', padding: 0, marginBottom: 0 }}>
      {rows.map((r, i) => {
        const pct = (r.value / max) * 82; // leave room for the value at the bar tip
        const has = !!r.extra?.length;
        const shown = has && (hover === i || focus === i);
        return (
          <li key={r.label + i} className="viz-bar" tabIndex={has ? 0 : undefined}
            onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setFocus(i)} onBlur={() => setFocus(null)}>
            <span className="lab" title={r.label}>{r.label}</span>
            <span className="track">
              <span className="fill" style={{ width: `${pct}%`, background: r.color ?? color, filter: hover === i || focus === i ? 'brightness(1.15)' : undefined }} aria-hidden />
              <span className="val" style={{ left: `calc(${pct}% + 6px)` }}>{fmt(r.value)}</span>
              {has && <span className="sr-only">, {r.extra!.join(', ')}</span>}
              {shown && <span className="viz-tip" aria-hidden="true" style={{ top: 22, left: `min(${pct}%, 55%)` }}>{[r.label, ...r.extra!].map((t, k) => <div key={k} className={k ? 'n' : ''}>{t}</div>)}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------------------------------------------------------- stat tile + meter */

export function StatTile({ label, value, delta, hint, onClick }: {
  label: string; value: string; hint?: string; onClick?: () => void;
  /** `change` is the signed relative change vs the previous period; `goodWhenUp` says which direction is good. */
  delta?: { change: number | null; goodWhenUp: boolean | null } | null;
}) {
  const detailId = useId();
  const detail = delta ? deltaText(delta.change, delta.goodWhenUp) : hint ?? '';
  if (onClick) {
    // a real button: its name is the label and the value, and the hint/delta is the description (not part of the name)
    const block = { display: 'block' } as const;
    return (
      <button type="button" className="viz viz-tile" onClick={onClick} aria-label={`${label}: ${value}`} aria-describedby={detail ? detailId : undefined}>
        <span className="l" style={block}>{label}</span>
        <span className="v" style={block}>{value}</span>
        <span className="d" id={detailId} style={block}>{detail}</span>
      </button>
    );
  }
  return (
    <div className="viz viz-tile">
      <div className="l">{label}</div>
      <div className="v">{value}</div>
      <div className="d">{detail}</div>
    </div>
  );
}

function deltaText(change: number | null, goodWhenUp: boolean | null) {
  if (change === null) return <span>no previous data</span>;
  if (Math.abs(change) < 0.5) return <span><span aria-hidden>▬ </span>flat vs previous</span>;
  const up = change > 0, good = up === goodWhenUp;
  // colour follows direction x whether up is good (neutral metrics stay uncoloured); the arrow, the word and the sign carry it without colour
  return <span className={goodWhenUp === null ? undefined : good ? 'viz-up-good' : 'viz-down-bad'}><span aria-hidden>{up ? '▲' : '▼'} </span><span className="sr-only">{up ? 'Up ' : 'Down '}</span>{Math.abs(Math.round(change))}% <span style={{ color: 'var(--v-ink2)' }}>vs previous</span></span>;
}

/** Percentage meter; the fill carries severity and a text label repeats it so colour is never the only signal. */
export function Meter({ label, pct, target = 90, warn = 75 }: { label: string; pct: number | null; target?: number; warn?: number }) {
  const state = pct === null ? null : pct >= target ? 'On target' : pct >= warn ? 'Below target' : 'Off target';
  const color = pct === null ? 'transparent' : pct >= target ? 'var(--v-s1)' : pct >= warn ? 'var(--v-warn)' : 'var(--v-crit)';
  return (
    <div className="viz" style={{ marginBottom: 10 }}>
      <div className="row spread" style={{ fontSize: 13 }}><span>{label}</span><span><b>{pct === null ? '—' : `${pct}%`}</b> <span className="viz-sub">{state ?? 'no data'}</span></span></div>
      <div className="viz-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0} aria-valuetext={pct === null ? 'No data' : `${pct}%, ${state}`}><div style={{ width: `${pct ?? 0}%`, background: color }} /></div>
    </div>
  );
}

/* ---------------------------------------------------------------- heatmap (rows x columns of counts) */

const HEAT = ['var(--v-grid)', 'var(--v-seq1)', 'var(--v-seq2)', 'var(--v-seq3)', 'var(--v-seq4)'];

export function Heatmap({ rowLabels, colLabels, matrix, max, unit, label }: { rowLabels: string[]; colLabels: string[]; matrix: number[][]; max: number; unit: string; label: string }) {
  const [ref, measured] = useMeasure();
  return (
    <div ref={ref} style={chartBox}>
      {max === 0 ? <EmptyChart /> : measured === 0 ? <div style={{ height: 180 }} aria-hidden /> : <HeatPlot rowLabels={rowLabels} colLabels={colLabels} matrix={matrix} max={max} unit={unit} label={label} w={Math.max(MIN_PLOT_W, measured)} />}
    </div>
  );
}

function HeatPlot({ rowLabels, colLabels, matrix, max, unit, label, w }: { rowLabels: string[]; colLabels: string[]; matrix: number[][]; max: number; unit: string; label: string; w: number }) {
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null);
  const left = 36, top = 6, bottom = 22;
  const cw = Math.max(8, Math.floor((w - left) / colLabels.length)), ch = 22, gap = 2;
  const width = Math.max(w, left + colLabels.length * cw); // at very narrow widths the grid scrolls instead of being cut off
  const height = top + rowLabels.length * ch + bottom;
  const bin = (v: number) => (v === 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  const hv = hover ? matrix[hover.r]?.[hover.c] : undefined;
  return (
    <>
      <div style={{ overflowX: 'auto' }}>
        <svg width={width} height={height} role="img" aria-label={`${label}. Darker cells mean more ${unit}. Use the Table view for exact numbers.`} style={{ display: 'block' }}>
          {rowLabels.map((rl, r) => <text key={rl} x={left - 6} y={top + r * ch + ch / 2 + 4} textAnchor="end">{rl}</text>)}
          {colLabels.map((cl, c) => (c % 3 === 0 ? <text key={cl} x={left + c * cw + cw / 2} y={height - 6} textAnchor="middle">{cl}</text> : null))}
          {matrix.map((row, r) => row.map((v, c) => (
            <rect key={`${r}-${c}`} x={left + c * cw} y={top + r * ch} width={cw - gap} height={ch - gap} rx={3} style={{ fill: HEAT[bin(v)], filter: hover?.r === r && hover.c === c ? 'brightness(1.2)' : undefined }}
              onPointerEnter={() => setHover({ r, c })} onPointerLeave={() => setHover(null)} />
          )))}
        </svg>
      </div>
      {hover && hv !== undefined && <Tip x={left + hover.c * cw + cw / 2} w={w}><div className="n">{rowLabels[hover.r]} {colLabels[hover.c]}</div><div className="row2"><b>{hv}</b><span className="n">{unit}</span></div></Tip>}
      <div className="viz-legend" aria-hidden="true"><span>Fewer</span>{HEAT.map((c, i) => <i key={i} className="viz-sw" style={{ background: c }} />)}<span>More (max {max})</span></div>
    </>
  );
}
