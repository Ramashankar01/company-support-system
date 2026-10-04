'use client';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Lock, Pencil, Plus, RotateCcw, Route, Save, Timer, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/components/auth';
import type { TicketConfig } from '@/lib/tickets';
import { Alert, EmptyState, Modal, PageHead, Skeleton, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';

/* ------------------------------------------------------------------------------------------------ types */

interface Sla { id: string; name: string; priorityId: string | null; departmentId: string | null; categoryId: string | null; firstResponseMinutes: number; resolutionMinutes: number; businessHoursOnly: boolean; warnPercent: number; position: number; active: boolean }
type Cond = { type: 'category' | 'department' | 'priority'; ids: string[] } | { type: 'keywords'; words: string[] } | { type: 'field'; key: string; value: string | number | boolean };
interface Actions { departmentId?: string | null; levelId?: string | null; priorityId?: string | null; assigneeId?: string | null; assignStrategy?: 'least_loaded' | null }
interface Rule { id: string; name: string; position: number; active: boolean; conditions: Cond[]; actions: Actions }
interface UserRef { id: string; name: string; status: string }
interface NamedRef { id: string; name: string }

const fmtMin = (m: number) => (m % 1440 === 0 ? `${m / 1440} d` : m % 60 === 0 ? `${m / 60} h` : `${m} min`);
const cap = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}`;

/** "Billing › Refunds" for a category, so subcategories with the same name can be told apart. */
function catPath(id: string | null | undefined, cats: TicketConfig['categories']): string {
  const names: string[] = [];
  const seen = new Set<string>();
  for (let c = cats.find((x) => x.id === id); c && !seen.has(c.id); c = cats.find((x) => x.id === c!.parentId)) { seen.add(c.id); names.unshift(c.name); }
  return names.join(' › ');
}

/* ------------------------------------------------------------------------------------------------ page */

export default function AutomationPage() {
  const { can } = useAuth();
  const canSla = can('sla.manage'), canRouting = can('routing.manage');
  const needCfg = canSla || canRouting;
  // Priorities, departments, categories, levels and form fields: only needed (and only fetched) for the SLA and routing sections.
  const cfgLoad = useLoad<{ data: TicketConfig | null }>(() => (needCfg ? api<TicketConfig>('/tickets/config?all=true') : Promise.resolve({ data: null })), [needCfg]);
  const cfg = cfgLoad.data?.data ?? undefined;
  const cfgProblem = !cfg && cfgLoad.error ? { message: cfgLoad.error, retry: cfgLoad.reload, retrying: cfgLoad.refreshing } : undefined;

  const sections = [
    { id: 'hours', label: 'Business hours', show: true },
    { id: 'sla', label: 'SLA policies', show: canSla },
    { id: 'routing', label: 'Routing rules', show: canRouting },
  ].filter((s) => s.show);

  return (
    <>
      <PageHead title="SLA & routing" sub={<>Deadlines, working hours, and how new tickets are routed. Escalation timing is set per level under {can('hierarchy.view') ? <Link href="/admin/hierarchy">Hierarchy</Link> : 'Hierarchy'}.</>} />
      {sections.length > 1 && (
        <nav aria-label="On this page" className="chips" style={{ marginBottom: 20 }}>
          {sections.map((s) => <a key={s.id} href={`#${s.id}`} className="btn chip">{s.label}</a>)}
        </nav>
      )}

      {can('settings.view') ? <BusinessHours canEdit={can('settings.manage')} /> : <HoursNoAccess />}
      {canSla && <SlaSection cfg={cfg} problem={cfgProblem} />}
      {canRouting && <RoutingSection cfg={cfg} problem={cfgProblem} />}
    </>
  );
}

interface CfgProblem { message: string; retry(): void; retrying: boolean }

/* ------------------------------------------------------------------------------------------------ shared small pieces (module scope on purpose) */

function SectionHead({ id, title, hint, action }: { id: string; title: string; hint: ReactNode; action?: ReactNode }) {
  return (
    <div id={id} className="row spread" style={{ alignItems: 'flex-start', marginBottom: 12, scrollMarginTop: 72 }}>
      <div style={{ minWidth: 0, flex: '1 1 320px', maxWidth: '70ch' }}><h2 style={{ marginBottom: 2 }}>{title}</h2><div className="muted">{hint}</div></div>
      {action}
    </div>
  );
}

function RetryAlert({ message, onRetry, busy }: { message: string; onRetry(): void; busy?: boolean }) {
  return <Alert kind="err">{message} <button className="sm" style={{ marginLeft: 8 }} onClick={onRetry} disabled={busy}>{busy && <Spinner size={14} />}Retry</button></Alert>;
}

/** After a reorder the list re-renders in its new order; put keyboard focus back on the button the person just used. */
function useRefocus(dep: unknown, locked: boolean) {
  const target = useRef<string | null>(null);
  useEffect(() => {
    if (target.current && !locked) { document.getElementById(target.current)?.focus(); target.current = null; }
  }, [dep, locked]);
  return target;
}

function MoveButtons({ idBase, name, index, count, locked, onMove }: { idBase: string; name: string; index: number; count: number; locked: boolean; onMove(dir: -1 | 1): void }) {
  return (
    <>
      <button id={`${idBase}-up`} className="sm icon" aria-label={`Move ${name} up`} title="Move up" disabled={locked || index === 0} onClick={() => onMove(-1)}><ArrowUp size={14} aria-hidden /></button>
      <button id={`${idBase}-down`} className="sm icon" aria-label={`Move ${name} down`} title="Move down" disabled={locked || index === count - 1} onClick={() => onMove(1)}><ArrowDown size={14} aria-hidden /></button>
    </>
  );
}

/** Puts `list[i]` where `list[j]` is. The API keeps one `position` number per row, so the whole list is renumbered 1..n: only rows whose number changes are sent. */
async function moveInList(base: string, list: { id: string; position: number }[], i: number, j: number) {
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  await Promise.all(next.flatMap((x, k) => (x.position === k + 1 ? [] : [api(`/admin/${base}/${x.id}`, { method: 'PATCH', body: { position: k + 1 } })])));
}

/* ------------------------------------------------------------------------------------------------ business hours */

const DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']] as const;
type Day = (typeof DAYS)[number][0];
interface Slot { start: string; end: string }
interface Calendar { timezone: string; weekly: Record<Day, Slot[]>; holidays: string[] }
/** What the form edits. Holidays stay a RAW string while typing and are only parsed on blur and on save. */
interface Draft { timezone: string; weekly: Record<Day, Slot[]>; holidaysText: string }
interface SettingsRecord { businessHours?: unknown; locale?: unknown }

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

function toCalendar(raw: unknown, fallbackTz: string): Calendar {
  const o = isObj(raw) ? raw : {};
  const wk = isObj(o.weekly) ? o.weekly : {};
  const weekly = Object.fromEntries(DAYS.map(([k]) => {
    const arr = wk[k];
    return [k, Array.isArray(arr) ? arr.filter(isObj).map((s) => ({ start: String(s.start ?? ''), end: String(s.end ?? '') })) : []];
  })) as Record<Day, Slot[]>;
  const has = DAYS.some(([k]) => weekly[k].length > 0);
  // The server reads a missing zone as UTC. When nothing is configured yet, start from the organization's or the browser's zone instead of a silent UTC.
  const timezone = typeof o.timezone === 'string' && o.timezone ? o.timezone : has ? 'UTC' : fallbackTz;
  return { timezone, weekly, holidays: Array.isArray(o.holidays) ? o.holidays.filter((h): h is string => typeof h === 'string') : [] };
}
const toDraft = (c: Calendar): Draft => ({ timezone: c.timezone, weekly: c.weekly, holidaysText: c.holidays.join('\n') });
const hasHours = (w: Record<Day, Slot[]>) => DAYS.some(([k]) => w[k].length > 0);

function validTz(tz: string) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz.trim() !== ''; } catch { return false; } }
function zoneNow(tz: string): string | null {
  try { return new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(new Date()); } catch { return null; }
}
function allZones(): string[] {
  let z: string[] = [];
  try { z = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []; } catch { z = []; }
  return z.includes('UTC') ? z : ['UTC', ...z];
}

const isRealDate = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = +m[1]!, mo = +m[2]!, d = +m[3]!;
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
};
/** Dates may be separated by new lines, spaces or commas. */
function parseHolidays(text: string) {
  const dates: string[] = [], invalid: string[] = [];
  for (const t of text.split(/[\s,;]+/).filter(Boolean)) {
    if (!isRealDate(t)) invalid.push(t); else if (!dates.includes(t)) dates.push(t);
  }
  return { dates: dates.sort(), invalid, tooMany: dates.length > 400 };
}

/** Per-day problems: errors block saving, warnings do not. */
function checkDay(slots: Slot[]) {
  const errors: string[] = [], warnings: string[] = [];
  const bad = slots.map(() => false);
  slots.forEach((s, i) => {
    const n = slots.length > 1 ? `Hours ${i + 1}: ` : '';
    if (!HHMM.test(s.start) || !HHMM.test(s.end)) { errors.push(`${n}set both an opening and a closing time.`); bad[i] = true; }
    else if (s.start >= s.end) { errors.push(`${n}opening time (${s.start}) must be before closing time (${s.end}).`); bad[i] = true; }
  });
  const good = slots.filter((_, i) => !bad[i]).sort((a, b) => a.start.localeCompare(b.start));
  for (let k = 1; k < good.length; k++) {
    const p = good[k - 1]!, c = good[k]!;
    if (c.start < p.end) warnings.push(`${p.start}–${p.end} overlaps ${c.start}–${c.end}. Overlapping time is counted twice when deadlines are calculated, so merge them into one interval.`);
  }
  return { errors, warnings, bad };
}

function nextSlot(slots: Slot[]): Slot {
  const last = slots[slots.length - 1];
  if (!last || !HHMM.test(last.end)) return { start: '09:00', end: '17:00' };
  const h = +last.end.slice(0, 2);
  return { start: last.end, end: h < 23 ? `${String(h + 1).padStart(2, '0')}${last.end.slice(2)}` : '23:59' };
}

function HoursNoAccess() {
  return (
    <section style={{ marginBottom: 28 }}>
      <SectionHead id="hours" title="Business hours" hint="The working hours that SLA policies set to “Business hours” are counted in." />
      <div className="card">
        <EmptyState icon={<Lock size={22} />} title="You can’t view business hours">
          Your role doesn’t include the “View settings” permission, so the current hours can’t be shown here. Editing is switched off too, so nothing can be overwritten without seeing it first. Ask an administrator to add that permission to your role.
        </EmptyState>
      </div>
    </section>
  );
}

function DayRow({ id, label, slots, check, canEdit, onChange }: { id: string; label: string; slots: Slot[]; check: ReturnType<typeof checkDay>; canEdit: boolean; onChange(next: Slot[]): void }) {
  const update = (i: number, patch: Partial<Slot>) => onChange(slots.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const errId = `${id}-err`;
  return (
    <div style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
      <div className="row spread">
        <strong id={id}>{label}</strong>
        {canEdit && slots.length < 4 && <button type="button" className="sm" aria-label={`Add opening hours on ${label}`} onClick={() => onChange([...slots, nextSlot(slots)])}><Plus size={14} aria-hidden />Add hours</button>}
      </div>
      {slots.length === 0 && <div className="muted">Closed</div>}
      {slots.map((s, i) => (
        <div key={i} className="row" style={{ marginTop: 6 }}>
          {canEdit ? (
            <>
              <input type="time" aria-label={`${label}${slots.length > 1 ? ` hours ${i + 1}` : ''} opens`} value={s.start} style={{ width: 132 }} aria-invalid={check.bad[i]} aria-describedby={check.errors.length ? errId : undefined} onChange={(e) => update(i, { start: e.target.value })} />
              <span aria-hidden>to</span>
              <input type="time" aria-label={`${label}${slots.length > 1 ? ` hours ${i + 1}` : ''} closes`} value={s.end} style={{ width: 132 }} aria-invalid={check.bad[i]} aria-describedby={check.errors.length ? errId : undefined} onChange={(e) => update(i, { end: e.target.value })} />
              <button type="button" className="ghost icon sm" aria-label={`Remove ${label}${slots.length > 1 ? ` hours ${i + 1}` : ' hours'}`} onClick={() => onChange(slots.filter((_, j) => j !== i))}><X size={16} aria-hidden /></button>
            </>
          ) : <span className="num">{s.start} – {s.end}</span>}
        </div>
      ))}
      <div id={errId}>
        {check.errors.map((m, i) => <div key={i} className="field-err">{m}</div>)}
        {check.warnings.map((m, i) => <div key={i} className="field-hint warnc"><strong>Warning:</strong> {m}</div>)}
      </div>
    </div>
  );
}

function BusinessHours({ canEdit }: { canEdit: boolean }) {
  const ui = useUi();
  const uid = useId();
  const load = useLoad(() => api<SettingsRecord | null>('/settings'));
  const [saved, setSaved] = useState<Calendar | null>(null); // what the server holds right after our own save, until a fresh fetch replaces it
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [holChecked, setHolChecked] = useState(false);
  useEffect(() => { setSaved(null); }, [load.data]);

  const loaded = load.data !== null; // a tenant that never saved settings answers with null: that is a valid, empty calendar
  const record = load.data?.data ?? null;
  const localeTz = isObj(record?.locale) && typeof record.locale.timezone === 'string' ? record.locale.timezone : '';
  const fallbackTz = localeTz || browserTz();
  const baseline = useMemo(() => saved ?? toCalendar(record?.businessHours, fallbackTz), [saved, record, fallbackTz]);
  const cur = draft ?? toDraft(baseline);
  const dirty = draft !== null;
  const zones = useMemo(() => (loaded && canEdit ? allZones() : []), [loaded, canEdit]);

  const checks = DAYS.map(([k]) => checkDay(cur.weekly[k]));
  const hol = parseHolidays(cur.holidaysText);
  const tzOk = validTz(cur.timezone);
  const open = hasHours(cur.weekly);
  const problems = checks.some((c) => c.errors.length > 0) || !tzOk || hol.invalid.length > 0 || hol.tooMany;
  const edit = (patch: Partial<Draft>) => { setDraft({ ...cur, ...patch }); setSaveError(null); };

  async function save() {
    setHolChecked(true);
    if (problems) { ui.err('Fix the highlighted problems before saving.'); return; }
    if (!open && hasHours(baseline.weekly)) {
      const yes = await ui.confirm({ title: 'Remove all business hours?', body: 'With no hours set, the business is treated as open around the clock. SLA policies set to “Business hours” will then count every minute, the same as 24/7 ones.', confirmLabel: 'Remove hours', danger: true });
      if (!yes) return;
    }
    const weekly = Object.fromEntries(DAYS.filter(([k]) => cur.weekly[k].length > 0).map(([k]) => [k, [...cur.weekly[k]].sort((a, b) => a.start.localeCompare(b.start))]));
    const businessHours = { timezone: cur.timezone.trim(), weekly, holidays: hol.dates };
    setBusy(true); setSaveError(null);
    try {
      const r = await api<SettingsRecord>('/settings', { method: 'PUT', body: { businessHours } });
      setSaved(toCalendar(r.data?.businessHours ?? businessHours, fallbackTz));
      setDraft(null); setHolChecked(false);
      ui.ok('Business hours saved.');
    } catch (e) { setSaveError(errorText(e)); }
    setBusy(false);
  }

  const hint = <>Used by SLA policies set to “Business hours”. Days with no hours are closed; holidays are closed all day.</>;
  const now = tzOk ? zoneNow(cur.timezone) : null;

  return (
    <section style={{ marginBottom: 28 }} aria-busy={!loaded && !load.error}>
      <SectionHead id="hours" title="Business hours" hint={hint} />
      {!loaded && load.error && (
        <div className="card stack">
          <RetryAlert message={`We couldn’t load your business hours (${load.error}). Editing is turned off until they load, so saving can’t overwrite the real hours with empty ones.`} onRetry={load.reload} busy={load.refreshing} />
        </div>
      )}
      {!loaded && !load.error && (
        <div className="card" role="status" aria-label="Loading business hours" style={{ display: 'grid', gap: 12 }}>
          <Skeleton h={36} w="min(320px, 100%)" />{DAYS.map(([k]) => <Skeleton key={k} h={18} w="60%" />)}
        </div>
      )}
      {loaded && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
          {load.error && <div style={{ marginBottom: 12 }}><RetryAlert message={`Could not refresh: ${load.error}`} onRetry={load.reload} busy={load.refreshing} /></div>}
          {!open && (
            <div style={{ marginBottom: 12 }}>
              <Alert kind="info"><strong>No business hours are set.</strong> Until you add some, the business counts as open 24 hours a day, 7 days a week, so SLA policies set to “Business hours” run around the clock.</Alert>
            </div>
          )}

          <label htmlFor={`${uid}-tz`} style={{ marginTop: 0 }}>Time zone</label>
          {canEdit ? (
            <>
              <input id={`${uid}-tz`} list={`${uid}-zones`} value={cur.timezone} style={{ maxWidth: 360 }} autoComplete="off" spellCheck={false}
                aria-invalid={!tzOk} aria-describedby={`${uid}-tz-note`} onChange={(e) => edit({ timezone: e.target.value })} />
              <datalist id={`${uid}-zones`}>{zones.map((z) => <option key={z} value={z} />)}</datalist>
            </>
          ) : <div id={`${uid}-tz`}><strong>{cur.timezone}</strong></div>}
          <div id={`${uid}-tz-note`} className={tzOk ? 'field-hint' : 'field-err'}>
            {tzOk ? <>The hours below are in this zone{now ? <> (right now it is {now} there)</> : null}.</> : 'This is not a known time zone. Start typing a city or region, for example Asia/Kolkata or Europe/London.'}
          </div>

          <h3 className="mt" style={{ marginBottom: 2 }}>Weekly hours</h3>
          {DAYS.map(([k, label], i) => (
            <DayRow key={k} id={`${uid}-${k}`} label={label} slots={cur.weekly[k]} check={checks[i]!} canEdit={canEdit}
              onChange={(next) => edit({ weekly: { ...cur.weekly, [k]: next } })} />
          ))}

          <label htmlFor={`${uid}-hol`}>Holidays</label>
          <textarea id={`${uid}-hol`} rows={4} disabled={!canEdit} value={cur.holidaysText} placeholder={'2026-12-25\n2027-01-01'} spellCheck={false} style={{ maxWidth: 360 }}
            aria-invalid={holChecked && (hol.invalid.length > 0 || hol.tooMany)} aria-describedby={`${uid}-hol-note`}
            onChange={(e) => { edit({ holidaysText: e.target.value }); setHolChecked(false); }}
            onBlur={() => {
              setHolChecked(true);
              if (canEdit && hol.invalid.length === 0 && !hol.tooMany && hol.dates.join('\n') !== cur.holidaysText) edit({ holidaysText: hol.dates.join('\n') });
            }} />
          <div id={`${uid}-hol-note`}>
            {holChecked && hol.invalid.length > 0
              ? <div className="field-err">Not a valid date: {hol.invalid.slice(0, 5).join(', ')}{hol.invalid.length > 5 ? ` and ${hol.invalid.length - 5} more` : ''}. Use YYYY-MM-DD, one per line.</div>
              : holChecked && hol.tooMany
                ? <div className="field-err">At most 400 holidays can be saved.</div>
                : <div className="field-hint">One date per line, as YYYY-MM-DD. {hol.dates.length === 0 ? 'No holidays set.' : `${hol.dates.length} holiday${hol.dates.length === 1 ? '' : 's'} listed.`}</div>}
          </div>

          {canEdit ? (
            <>
              {saveError && <div className="mt-sm"><Alert kind="err" onClose={() => setSaveError(null)}>{saveError}</Alert></div>}
              <div className="form-actions" style={{ justifyContent: 'flex-start', alignItems: 'center' }}>
                <button type="submit" className="primary" disabled={busy || !dirty}>{busy ? <Spinner size={14} /> : <Save size={16} aria-hidden />}Save business hours</button>
                {dirty && <button type="button" disabled={busy} onClick={() => { setDraft(null); setSaveError(null); setHolChecked(false); }}><RotateCcw size={14} aria-hidden />Discard changes</button>}
                {dirty && !busy && <span className="muted" role="status">Unsaved changes</span>}
              </div>
            </>
          ) : <div className="field-hint mt-sm">You can view business hours but not change them. Changing them needs the “Manage settings” permission.</div>}
        </form>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------ SLA policies */

function SlaSection({ cfg, problem }: { cfg: TicketConfig | undefined; problem?: CfgProblem }) {
  const ui = useUi();
  const sla = useLoad(() => api<Sla[]>('/admin/sla-policies'));
  const [edit, setEdit] = useState<Sla | 'new' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const list = sla.data?.data;
  const locked = busy !== null || sla.refreshing;
  const focusAfter = useRefocus(list, locked);
  const name = (l: NamedRef[], id: string | null) => l.find((x) => x.id === id)?.name ?? 'unknown';

  async function remove(p: Sla) {
    const yes = await ui.confirm({ title: `Delete SLA policy “${p.name}”?`, body: 'This cannot be undone. New tickets will no longer be matched to it.', confirmLabel: 'Delete', danger: true });
    if (!yes) return;
    setBusy(p.id);
    try { await api(`/admin/sla-policies/${p.id}`, { method: 'DELETE' }); ui.ok(`SLA policy “${p.name}” deleted.`); sla.reload(); }
    catch (e) { ui.err(`Could not delete “${p.name}”: ${errorText(e)}`); }
    finally { setBusy(null); }
  }
  async function move(i: number, dir: -1 | 1) {
    if (!list) return;
    const j = i + dir, p = list[i]!;
    if (!list[j]) return;
    const atEdge = dir === -1 ? j === 0 : j === list.length - 1; // that arrow is now disabled: keep focus on the other one
    focusAfter.current = `sla-${p.id}-${atEdge ? (dir === -1 ? 'down' : 'up') : (dir === -1 ? 'up' : 'down')}`;
    setBusy(p.id);
    try { await moveInList('sla-policies', list, i, j); ui.ok(`“${p.name}” moved ${dir === -1 ? 'up' : 'down'} to position ${j + 1}.`); }
    catch (e) { focusAfter.current = null; ui.err(`Could not change the order: ${errorText(e)}`); }
    finally { setBusy(null); sla.reload(); }
  }

  const ready = !!list && !!cfg;
  const add = <button className="primary" disabled={!cfg} onClick={() => setEdit('new')}><Plus size={16} aria-hidden />Add policy</button>;

  return (
    <section style={{ marginBottom: 28 }}>
      <SectionHead id="sla" title="SLA policies" action={add}
        hint="Each ticket gets the most specific matching policy: one that sets priority, department and category beats one that sets fewer. If two policies are equally specific, the one higher in this list wins." />
      {sla.error && <div style={{ marginBottom: 12 }}><RetryAlert message={sla.error} onRetry={sla.reload} busy={sla.refreshing} /></div>}
      {problem && <div style={{ marginBottom: 12 }}><RetryAlert message={`Priorities, departments and categories could not be loaded: ${problem.message}`} onRetry={problem.retry} busy={problem.retrying} /></div>}
      <div className="card tablewrap" aria-busy={!ready && !sla.error && !problem}>
        {(!ready && !sla.error && !problem) || (ready && list.length > 0) ? (
          <table className="rtable">
            <caption className="sr-only">SLA policies, in tie-break order</caption>
            <thead><tr><th scope="col">Order</th><th scope="col">Policy</th><th scope="col">Applies to</th><th scope="col">First response</th><th scope="col">Resolution</th><th scope="col">Clock</th><th scope="col">Active</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {!ready ? <TableSkeleton cols={8} rows={3} /> : list.map((p, i) => (
                <tr key={p.id}>
                  <td data-label="Order" className="num muted">{i + 1}</td>
                  <td className="cell-title">{p.name}</td>
                  <td data-label="Applies to">{[p.priorityId && `Priority ${name(cfg.priorities, p.priorityId)}`, p.departmentId && `Department ${name(cfg.departments, p.departmentId)}`, p.categoryId && `Category ${catPath(p.categoryId, cfg.categories) || 'unknown'}`].filter(Boolean).join(' + ') || 'All tickets'}</td>
                  <td data-label="First response" className="num">{fmtMin(p.firstResponseMinutes)}</td>
                  <td data-label="Resolution" className="num">{fmtMin(p.resolutionMinutes)}</td>
                  <td data-label="Clock">{p.businessHoursOnly ? 'Business hours' : '24/7'}</td>
                  <td data-label="Active">{p.active ? <span className="badge ok">Active</span> : <span className="badge">Off</span>}</td>
                  <td>
                    <div className="tbl-actions">
                      <MoveButtons idBase={`sla-${p.id}`} name={p.name} index={i} count={list.length} locked={locked} onMove={(d) => move(i, d)} />
                      <button className="sm" aria-label={`Edit ${p.name}`} disabled={locked} onClick={() => setEdit(p)}><Pencil size={14} aria-hidden />Edit</button>
                      <button className="sm danger" aria-label={`Delete ${p.name}`} disabled={locked} onClick={() => remove(p)}>{busy === p.id ? <Spinner size={14} /> : <Trash2 size={14} aria-hidden />}Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {ready && list.length === 0 && (
          <EmptyState icon={<Timer size={22} />} title="No SLA policies yet" action={add}>Without a policy, tickets have no response or resolution deadlines and nothing is ever flagged as late.</EmptyState>
        )}
      </div>
      {edit && cfg && <SlaForm policy={edit === 'new' ? null : edit} cfg={cfg} onClose={() => setEdit(null)} onDone={() => { setEdit(null); sla.reload(); }} />}
    </section>
  );
}

function SlaForm({ policy, cfg, onClose, onDone }: { policy: Sla | null; cfg: TicketConfig; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const uid = useId();
  const [f, setF] = useState({
    name: policy?.name ?? '', priorityId: policy?.priorityId ?? '', departmentId: policy?.departmentId ?? '', categoryId: policy?.categoryId ?? '',
    first: String(policy?.firstResponseMinutes ?? 60), resolve: String(policy?.resolutionMinutes ?? 480), bh: policy?.businessHoursOnly ?? false,
    warn: String(policy?.warnPercent ?? 80), active: policy?.active ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));

  const first = Number(f.first), resolve = Number(f.resolve), warn = Number(f.warn);
  const int = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
  const firstBad = !int(first, 1, 525600), resolveBad = !int(resolve, 1, 525600), warnBad = !int(warn, 1, 99);
  const orderBad = !firstBad && !resolveBad && resolve < first;
  const nameBad = f.name.trim() === '';
  const invalid = nameBad || firstBad || resolveBad || warnBad || orderBad;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (invalid) return;
    const body = { name: f.name.trim(), priorityId: f.priorityId || null, departmentId: f.departmentId || null, categoryId: f.categoryId || null, firstResponseMinutes: first, resolutionMinutes: resolve, businessHoursOnly: f.bh, warnPercent: warn, active: f.active };
    setBusy(true); setError(null);
    try {
      await api(policy ? `/admin/sla-policies/${policy.id}` : '/admin/sla-policies', { method: policy ? 'PATCH' : 'POST', body });
      ui.ok(`SLA policy “${body.name}” ${policy ? 'saved' : 'added'}.`);
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }
  const sel = (id: string, label: string, key: 'priorityId' | 'departmentId' | 'categoryId', list: NamedRef[]) => (
    <div>
      <label htmlFor={`${uid}-${id}`}>{label}</label>
      <select id={`${uid}-${id}`} value={f[key]} onChange={(e) => set(key, e.target.value)}><option value="">Any</option>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
    </div>
  );
  const minutesHint = (n: number, bad: boolean, id: string, msg?: string) => (bad || msg)
    ? <div className="field-err" id={id}>{msg ?? 'Enter a whole number of minutes, from 1 to 525600.'}</div>
    : <div className="field-hint" id={id}>{Number.isFinite(n) && n > 0 ? `That is ${fmtMin(n)}.` : ' '}</div>;

  return (
    <Modal title={policy ? `Edit ${policy.name}` : 'Add SLA policy'} onClose={onClose} wide>
      <form onSubmit={submit} noValidate>
        <label htmlFor={`${uid}-name`}>Name</label>
        <input id={`${uid}-name`} required maxLength={80} value={f.name} aria-invalid={tried && nameBad} aria-describedby={tried && nameBad ? `${uid}-name-err` : undefined} onChange={(e) => set('name', e.target.value)} />
        {tried && nameBad && <div className="field-err" id={`${uid}-name-err`}>Enter a name.</div>}

        <h3 className="mt" style={{ marginBottom: 0 }}>Applies to</h3>
        <div className="field-hint">Leave a field on “Any” to match every ticket. A policy with nothing set is the default for all tickets.</div>
        <div className="form-grid">
          {sel('p', 'Priority', 'priorityId', cfg.priorities)}
          {sel('d', 'Department', 'departmentId', cfg.departments)}
          {sel('c', 'Category', 'categoryId', cfg.categories.map((c) => ({ id: c.id, name: catPath(c.id, cfg.categories) })))}
        </div>

        <h3 className="mt" style={{ marginBottom: 0 }}>Deadlines</h3>
        <div className="form-grid">
          <div>
            <label htmlFor={`${uid}-first`}>First response within (minutes)</label>
            <input id={`${uid}-first`} type="number" min={1} max={525600} step={1} required value={f.first} onChange={(e) => set('first', e.target.value)} aria-invalid={tried && firstBad} aria-describedby={`${uid}-first-n`} />
            {minutesHint(first, tried && firstBad, `${uid}-first-n`)}
          </div>
          <div>
            <label htmlFor={`${uid}-res`}>Resolution within (minutes)</label>
            <input id={`${uid}-res`} type="number" min={1} max={525600} step={1} required value={f.resolve} onChange={(e) => set('resolve', e.target.value)} aria-invalid={tried && (resolveBad || orderBad)} aria-describedby={`${uid}-res-n`} />
            {minutesHint(resolve, tried && resolveBad, `${uid}-res-n`, orderBad ? 'Resolution time must not be shorter than the first response time.' : undefined)}
          </div>
          <div>
            <label htmlFor={`${uid}-warn`}>Warn at (% of time elapsed)</label>
            <input id={`${uid}-warn`} type="number" min={1} max={99} step={1} required value={f.warn} onChange={(e) => set('warn', e.target.value)} aria-invalid={tried && warnBad} aria-describedby={`${uid}-warn-n`} />
            {tried && warnBad ? <div className="field-err" id={`${uid}-warn-n`}>Enter a whole number from 1 to 99.</div> : <div className="field-hint" id={`${uid}-warn-n`}>Tickets are flagged “at risk” from this point.</div>}
          </div>
        </div>

        <label className="perm" style={{ marginTop: 12 }}><input type="checkbox" checked={f.bh} onChange={(e) => set('bh', e.target.checked)} />Count business hours only</label>
        <div className="field-hint" style={{ marginTop: 0, paddingLeft: 32 }}>Off means the clock runs 24/7. If no business hours are set, both behave the same.</div>
        <label className="perm"><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} />Active</label>

        {error && <div style={{ marginTop: 12 }}><Alert kind="err">{error}</Alert></div>}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{busy && <Spinner size={14} />}{policy ? 'Save changes' : 'Add policy'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------------------------------------ routing rules */

function describeCond(c: Cond, cfg: TicketConfig): string {
  const names = (list: NamedRef[], ids: string[]) => ids.map((i) => list.find((x) => x.id === i)?.name ?? 'unknown').join(' or ');
  switch (c.type) {
    case 'category': return `Category is ${c.ids.map((i) => catPath(i, cfg.categories) || 'unknown').join(' or ')}`;
    case 'department': return `Department is ${names(cfg.departments, c.ids)}`;
    case 'priority': return `Priority is ${names(cfg.priorities, c.ids)}`;
    case 'keywords': return `Text contains ${c.words.join(' or ')}`;
    case 'field': return `${cfg.fields.find((f) => f.key === c.key)?.label ?? c.key} = ${String(c.value)}`;
  }
}
function describeActions(a: Actions, cfg: TicketConfig, users: UserRef[]): string {
  const out: string[] = [];
  if (a.departmentId) out.push(`department ${cfg.departments.find((d) => d.id === a.departmentId)?.name ?? 'unknown'}`);
  if (a.priorityId) out.push(`priority ${cfg.priorities.find((p) => p.id === a.priorityId)?.name ?? 'unknown'}`);
  if (a.levelId) out.push(`start at ${cfg.levels.find((l) => l.id === a.levelId)?.name ?? 'unknown'}`);
  if (a.assigneeId) out.push(`assign to ${users.find((u) => u.id === a.assigneeId)?.name ?? 'a specific agent'}`);
  if (a.assignStrategy === 'least_loaded') out.push('assign to least-loaded agent');
  return out.join(', ');
}

function RoutingSection({ cfg, problem }: { cfg: TicketConfig | undefined; problem?: CfgProblem }) {
  const { can } = useAuth();
  const ui = useUi();
  const rules = useLoad(() => api<Rule[]>('/admin/routing-rules'));
  const users = useLoad(() => (can('users.view') ? api<UserRef[]>('/admin/users?limit=200') : Promise.resolve({ data: [] as UserRef[] })));
  const [edit, setEdit] = useState<Rule | 'new' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const list = rules.data?.data;
  const people = users.data?.data ?? [];
  const locked = busy !== null || rules.refreshing;
  const focusAfter = useRefocus(list, locked);

  async function remove(r: Rule) {
    const yes = await ui.confirm({ title: `Delete routing rule “${r.name}”?`, body: 'This cannot be undone. Tickets created from now on will no longer be routed by it.', confirmLabel: 'Delete', danger: true });
    if (!yes) return;
    setBusy(r.id);
    try { await api(`/admin/routing-rules/${r.id}`, { method: 'DELETE' }); ui.ok(`Routing rule “${r.name}” deleted.`); rules.reload(); }
    catch (e) { ui.err(`Could not delete “${r.name}”: ${errorText(e)}`); }
    finally { setBusy(null); }
  }
  async function move(i: number, dir: -1 | 1) {
    if (!list) return;
    const j = i + dir, r = list[i]!;
    if (!list[j]) return;
    const atEdge = dir === -1 ? j === 0 : j === list.length - 1;
    focusAfter.current = `rule-${r.id}-${atEdge ? (dir === -1 ? 'down' : 'up') : (dir === -1 ? 'up' : 'down')}`;
    setBusy(r.id);
    try { await moveInList('routing-rules', list, i, j); ui.ok(`“${r.name}” moved ${dir === -1 ? 'up' : 'down'} to position ${j + 1}.`); }
    catch (e) { focusAfter.current = null; ui.err(`Could not change the order: ${errorText(e)}`); }
    finally { setBusy(null); rules.reload(); }
  }

  const ready = !!list && !!cfg;
  const add = <button className="primary" disabled={!cfg} onClick={() => setEdit('new')}><Plus size={16} aria-hidden />Add rule</button>;

  return (
    <section style={{ marginBottom: 28 }}>
      <SectionHead id="routing" title="Routing rules" action={add}
        hint="When a ticket is created, rules are checked from top to bottom (order 1 first) and the first active rule whose conditions all match is applied; later rules are ignored. Use the arrows to change the order. If no rule matches, the ticket starts at the first hierarchy level, unassigned." />
      {rules.error && <div style={{ marginBottom: 12 }}><RetryAlert message={rules.error} onRetry={rules.reload} busy={rules.refreshing} /></div>}
      {problem && <div style={{ marginBottom: 12 }}><RetryAlert message={`Priorities, departments and categories could not be loaded: ${problem.message}`} onRetry={problem.retry} busy={problem.retrying} /></div>}
      <div className="card tablewrap" aria-busy={!ready && !rules.error && !problem}>
        {(!ready && !rules.error && !problem) || (ready && list.length > 0) ? (
          <table className="rtable">
            <caption className="sr-only">Routing rules, in the order they are checked</caption>
            <thead><tr><th scope="col">Order</th><th scope="col">Rule</th><th scope="col">When</th><th scope="col">Then</th><th scope="col">Active</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {!ready ? <TableSkeleton cols={6} rows={3} /> : list.map((r, i) => (
                <tr key={r.id}>
                  <td data-label="Order" className="num muted">{i + 1}</td>
                  <td className="cell-title">{r.name}</td>
                  <td data-label="When">{!Array.isArray(r.conditions) || r.conditions.length === 0 ? 'Always' : <div>{r.conditions.map((c, k) => <div key={k}>{describeCond(c, cfg)}</div>)}</div>}</td>
                  <td data-label="Then">{describeActions(isObj(r.actions) ? r.actions : {}, cfg, people) || <span className="muted">—</span>}</td>
                  <td data-label="Active">{r.active ? <span className="badge ok">Active</span> : <span className="badge">Off (skipped)</span>}</td>
                  <td>
                    <div className="tbl-actions">
                      <MoveButtons idBase={`rule-${r.id}`} name={r.name} index={i} count={list.length} locked={locked} onMove={(d) => move(i, d)} />
                      <button className="sm" aria-label={`Edit ${r.name}`} disabled={locked} onClick={() => setEdit(r)}><Pencil size={14} aria-hidden />Edit</button>
                      <button className="sm danger" aria-label={`Delete ${r.name}`} disabled={locked} onClick={() => remove(r)}>{busy === r.id ? <Spinner size={14} /> : <Trash2 size={14} aria-hidden />}Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {ready && list.length === 0 && (
          <EmptyState icon={<Route size={22} />} title="No routing rules yet" action={add}>New tickets start at the first hierarchy level and stay unassigned until someone picks them up.</EmptyState>
        )}
      </div>
      {edit && cfg && <RuleForm rule={edit === 'new' ? null : edit} cfg={cfg} users={people} onClose={() => setEdit(null)} onDone={() => { setEdit(null); rules.reload(); }} />}
    </section>
  );
}

/** A condition as the form edits it: keywords stay the RAW text the person typed and are split on save only. */
type FormCond = { uid: number } & (
  | { type: 'category' | 'department' | 'priority'; ids: string[] }
  | { type: 'keywords'; text: string }
  | { type: 'field'; key: string; value: string }
);
let condSeq = 0;
const toForm = (c: Cond): FormCond => (c.type === 'keywords' ? { uid: ++condSeq, type: 'keywords', text: c.words.join(', ') } : c.type === 'field' ? { uid: ++condSeq, type: 'field', key: c.key, value: String(c.value) } : { uid: ++condSeq, type: c.type, ids: c.ids });

function parseWords(text: string): string[] {
  const out: string[] = [];
  for (const w of text.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) if (!out.some((x) => x.toLowerCase() === w.toLowerCase())) out.push(w);
  return out;
}
/** Form-field values are compared strictly on the server, so numbers and yes/no fields must be sent as numbers and booleans. */
function coerceValue(type: string | undefined, text: string): string | number | boolean {
  if (type === 'checkbox') return text === 'true' ? true : text === 'false' ? false : text;
  if (type === 'number') { const n = Number(text); return text.trim() !== '' && Number.isFinite(n) ? n : text; }
  return text;
}
function condError(c: FormCond): string | null {
  if (c.type === 'keywords') {
    const w = parseWords(c.text);
    if (w.length === 0) return 'Enter at least one keyword, separated by commas.';
    if (w.length > 50) return 'Use at most 50 keywords.';
    if (w.some((x) => x.length > 60)) return 'Each keyword can be at most 60 characters.';
    return null;
  }
  if (c.type === 'field') return !c.key ? 'Choose a form field.' : !c.value.trim() ? 'Enter the value to match.' : c.value.length > 200 ? 'The value can be at most 200 characters.' : null;
  return c.ids.length === 0 ? `Choose at least one ${c.type}.` : null;
}

function PickOne({ id, label, value, list, missing, onChange }: { id: string; label: string; value: string | null | undefined; list: NamedRef[]; missing?: string; onChange(v: string | null): void }) {
  const known = !value || list.some((x) => x.id === value);
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Leave as is</option>
        {!known && <option value={value!}>{missing ?? 'Current setting (no longer in the list)'}</option>}
        {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </div>
  );
}

const COND_LABEL = { keywords: 'Text contains', category: 'Category is', department: 'Department is', priority: 'Priority is', field: 'Form field equals' } as const;

function RuleForm({ rule, cfg, users, onClose, onDone }: { rule: Rule | null; cfg: TicketConfig; users: UserRef[]; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const uid = useId();
  const [name, setName] = useState(rule?.name ?? '');
  const [active, setActive] = useState(rule?.active ?? true);
  const [conds, setConds] = useState<FormCond[]>(() => (Array.isArray(rule?.conditions) ? rule.conditions : []).map(toForm));
  const [a, setA] = useState<Actions>(isObj(rule?.actions) ? rule.actions : {});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const pools = { category: cfg.categories.map((c) => ({ id: c.id, name: catPath(c.id, cfg.categories) })), department: cfg.departments, priority: cfg.priorities } as const;
  const agents = users.filter((u) => u.status === 'active');

  const addCond = (type: Cond['type']) => setConds((c) => [...c, type === 'keywords' ? { uid: ++condSeq, type, text: '' } : type === 'field' ? { uid: ++condSeq, type, key: '', value: '' } : { uid: ++condSeq, type, ids: [] }]);
  const upd = (uidKey: number, patch: Partial<FormCond>) => setConds((all) => all.map((x) => (x.uid === uidKey ? ({ ...x, ...patch } as FormCond) : x)));

  const actions = Object.fromEntries(Object.entries(a).filter(([, v]) => v));
  const noActions = Object.keys(actions).length === 0;
  const condProblems = conds.map(condError);
  const nameBad = name.trim() === '';
  const invalid = nameBad || noActions || condProblems.some(Boolean);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (invalid) return;
    const conditions: Cond[] = conds.map((c) => (c.type === 'keywords' ? { type: 'keywords', words: parseWords(c.text) } : c.type === 'field' ? { type: 'field', key: c.key, value: coerceValue(cfg.fields.find((f) => f.key === c.key)?.type, c.value.trim()) } : { type: c.type, ids: c.ids }));
    setBusy(true); setError(null);
    try {
      await api(rule ? `/admin/routing-rules/${rule.id}` : '/admin/routing-rules', { method: rule ? 'PATCH' : 'POST', body: { name: name.trim(), active, conditions, actions } });
      ui.ok(`Routing rule “${name.trim()}” ${rule ? 'saved' : 'added'}.`);
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  return (
    <Modal title={rule ? `Edit ${rule.name}` : 'Add routing rule'} onClose={onClose} wide>
      <form onSubmit={submit} noValidate>
        <label htmlFor={`${uid}-name`}>Name</label>
        <input id={`${uid}-name`} required maxLength={80} value={name} aria-invalid={tried && nameBad} aria-describedby={tried && nameBad ? `${uid}-name-err` : undefined} onChange={(e) => setName(e.target.value)} />
        {tried && nameBad && <div className="field-err" id={`${uid}-name-err`}>Enter a name.</div>}
        {!rule && <div className="field-hint">New rules go to the end of the list. You can move them afterwards.</div>}

        <h3 className="mt" style={{ marginBottom: 2 }}>When (all conditions must match)</h3>
        {conds.length === 0 && <div className="muted">No conditions: the rule matches every ticket.</div>}
        <div className="stack" style={{ marginTop: 8 }}>
          {conds.map((c, i) => {
            const cid = `${uid}-c${c.uid}`;
            const problem = tried ? condProblems[i] : null;
            const fieldDef = c.type === 'field' ? cfg.fields.find((f) => f.key === c.key) : undefined;
            const choices = fieldDef?.type === 'checkbox' ? ['true', 'false'] : fieldDef && ['dropdown', 'radio', 'multiselect'].includes(fieldDef.type) && fieldDef.options.length ? fieldDef.options : null;
            return (
              <div key={c.uid} className="card soft" style={{ padding: 12 }}>
                <div className="row spread">
                  <strong id={`${cid}-t`}>{COND_LABEL[c.type]}</strong>
                  <button type="button" className="ghost icon sm" aria-label={`Remove condition: ${COND_LABEL[c.type]}`} onClick={() => setConds(conds.filter((x) => x.uid !== c.uid))}><X size={16} aria-hidden /></button>
                </div>
                {(c.type === 'category' || c.type === 'department' || c.type === 'priority') && (
                  <div className="grid2" role="group" aria-labelledby={`${cid}-t`}>
                    {pools[c.type].map((p) => <label key={p.id} className="perm"><input type="checkbox" checked={c.ids.includes(p.id)} onChange={(e) => upd(c.uid, { ids: e.target.checked ? [...c.ids, p.id] : c.ids.filter((x) => x !== p.id) })} />{p.name}</label>)}
                  </div>
                )}
                {c.type === 'keywords' && (
                  <>
                    <label htmlFor={cid} className="sr-only">Keywords, comma separated</label>
                    <input id={cid} placeholder="payment, refund, invoice" value={c.text} aria-invalid={!!problem} aria-describedby={`${cid}-n`} autoComplete="off" onChange={(e) => upd(c.uid, { text: e.target.value })} />
                    <div id={`${cid}-n`} className={problem ? 'field-err' : 'field-hint'}>{problem ?? 'Separate keywords with commas. The rule matches if the subject or description contains any one of them (not case-sensitive).'}</div>
                  </>
                )}
                {c.type === 'field' && (
                  <>
                    <div className="form-grid">
                      <div>
                        <label htmlFor={cid}>Field</label>
                        <select id={cid} value={c.key} onChange={(e) => upd(c.uid, { key: e.target.value, value: '' })}><option value="">Choose a field…</option>{cfg.fields.map((f) => <option key={f.id} value={f.key}>{f.label}</option>)}</select>
                      </div>
                      <div>
                        <label htmlFor={`${cid}-v`}>Equals</label>
                        {choices
                          ? <select id={`${cid}-v`} value={c.value} onChange={(e) => upd(c.uid, { value: e.target.value })}><option value="">Choose…</option>{choices.map((o) => <option key={o} value={o}>{fieldDef?.type === 'checkbox' ? (o === 'true' ? 'Yes (ticked)' : 'No (not ticked)') : o}</option>)}</select>
                          : <input id={`${cid}-v`} value={c.value} onChange={(e) => upd(c.uid, { value: e.target.value })} aria-describedby={problem ? `${cid}-n` : undefined} />}
                      </div>
                    </div>
                    {problem && <div id={`${cid}-n`} className="field-err">{problem}</div>}
                  </>
                )}
                {(c.type === 'category' || c.type === 'department' || c.type === 'priority') && problem && <div className="field-err">{problem}</div>}
              </div>
            );
          })}
        </div>
        {conds.length < 10 && (
          <div className="row mt-sm" role="group" aria-label="Add a condition">
            {(['keywords', 'category', 'department', 'priority', 'field'] as const).map((t) => <button key={t} type="button" className="sm" onClick={() => addCond(t)}><Plus size={14} aria-hidden />{t === 'field' ? 'Form field' : t === 'keywords' ? 'Keywords' : cap(t)}</button>)}
          </div>
        )}

        <h3 className="mt" style={{ marginBottom: 0 }}>Then</h3>
        <div className="field-hint">Choose at least one action. Anything left as is keeps the ticket’s own value.</div>
        <div className="form-grid">
          <PickOne id={`${uid}-ad`} label="Set department" value={a.departmentId} list={cfg.departments} onChange={(v) => setA({ ...a, departmentId: v })} />
          <PickOne id={`${uid}-ap`} label="Set priority" value={a.priorityId} list={cfg.priorities} onChange={(v) => setA({ ...a, priorityId: v })} />
          <PickOne id={`${uid}-al`} label="Start at level" value={a.levelId} list={cfg.levels} onChange={(v) => setA({ ...a, levelId: v })} />
          <PickOne id={`${uid}-aa`} label="Assign to agent" value={a.assigneeId} list={agents} missing={agents.length === 0 ? 'Current agent' : 'Current agent (not active)'} onChange={(v) => setA({ ...a, assigneeId: v })} />
        </div>
        <label className="perm" style={{ marginTop: 8 }}><input type="checkbox" checked={a.assignStrategy === 'least_loaded'} onChange={(e) => setA({ ...a, assignStrategy: e.target.checked ? 'least_loaded' : null })} />Assign to the least-loaded agent in the department (at the starting level)</label>
        {tried && noActions && <div className="field-err" role="alert">Choose at least one action for this rule.</div>}

        <label className="perm" style={{ marginTop: 12 }}><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active (inactive rules are skipped)</label>

        {error && <div style={{ marginTop: 12 }}><Alert kind="err">{error}</Alert></div>}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{busy && <Spinner size={14} />}{rule ? 'Save changes' : 'Add rule'}</button>
        </div>
      </form>
    </Modal>
  );
}
