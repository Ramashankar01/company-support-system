import { z } from 'zod';
import { WEEKDAYS } from '@cs/shared';
import type { SlaPolicyRecord } from './ports';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM (24h)');
const window = z.object({ start: hhmm, end: hhmm }).refine((w) => w.start < w.end, 'start must be before end');

/** Tenant business calendar, stored in TenantSettings.businessHours. An empty calendar means "always open". */
export const calendarSchema = z.object({
  timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } }, 'unknown timezone').default('UTC'),
  weekly: z.record(z.enum(WEEKDAYS), z.array(window).max(4)).default({}),
  holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(400).default([]),
});
export type BusinessCalendar = z.infer<typeof calendarSchema>;

/** Returns a usable calendar, or null (24x7) when none is configured or it has no working windows. */
export function readCalendar(raw: unknown): BusinessCalendar | null {
  const r = calendarSchema.safeParse(raw ?? {});
  if (!r.success) return null;
  const hasWindows = Object.values(r.data.weekly).some((w) => (w?.length ?? 0) > 0);
  return hasWindows ? r.data : null;
}

/** UTC offset (ms) of a time zone at a given instant. */
function tzOffset(instant: number, tz: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(instant)).map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(instant / 1000) * 1000;
}

/** Wall-clock time in `tz` -> UTC instant (ms). Two passes handle DST transitions. */
export function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = guess - tzOffset(guess, tz);
  return guess - tzOffset(first, tz);
}

export function localDate(instant: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  const y = +p.year, m = +p.month, d = +p.day;
  const weekday = WEEKDAYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7]; // Mon=0
  return { y, m, d, weekday, key: `${p.year}-${p.month}-${p.day}` };
}

/**
 * Adds `minutes` of working time to `start`. With no calendar it is plain elapsed time.
 * Working time = the configured weekly windows in the tenant's time zone, minus holidays.
 */
export function addWorkingMinutes(start: Date, minutes: number, cal: BusinessCalendar | null): Date {
  if (!cal) return new Date(start.getTime() + minutes * 60_000);
  let remaining = minutes;
  let cursor = start.getTime();
  for (let day = 0; day < 800 && remaining > 0; day++) {
    const ld = localDate(cursor, cal.timezone);
    if (!cal.holidays.includes(ld.key)) {
      const windows = [...(cal.weekly[ld.weekday] ?? [])].sort((a, b) => a.start.localeCompare(b.start));
      for (const w of windows) {
        const ws = zonedToUtc(ld.y, ld.m, ld.d, +w.start.slice(0, 2), +w.start.slice(3), cal.timezone);
        const we = zonedToUtc(ld.y, ld.m, ld.d, +w.end.slice(0, 2), +w.end.slice(3), cal.timezone);
        const from = Math.max(ws, cursor);
        if (we <= from) continue;
        const avail = (we - from) / 60_000;
        if (remaining <= avail) return new Date(from + remaining * 60_000);
        remaining -= avail;
      }
    }
    const next = new Date(Date.UTC(ld.y, ld.m - 1, ld.d + 1));
    cursor = zonedToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, cal.timezone);
  }
  return new Date(cursor + remaining * 60_000); // calendar unusable (e.g. every day a holiday): fall back to elapsed time
}

export interface SlaMatchInput { priorityId: string | null; departmentId: string | null; categoryId: string | null; categoryChain: string[] }

/**
 * Picks the most specific active policy whose set criteria all match (a null criterion matches anything).
 * Ties go to the lower position. A policy with no criteria acts as the tenant default.
 */
export function matchSlaPolicy(policies: SlaPolicyRecord[], t: SlaMatchInput): SlaPolicyRecord | null {
  const matching = policies.filter((p) =>
    p.active
    && (!p.priorityId || p.priorityId === t.priorityId)
    && (!p.departmentId || p.departmentId === t.departmentId)
    && (!p.categoryId || t.categoryChain.includes(p.categoryId)));
  const score = (p: SlaPolicyRecord) => (p.priorityId ? 1 : 0) + (p.departmentId ? 1 : 0) + (p.categoryId ? 1 : 0);
  return matching.sort((a, b) => score(b) - score(a) || a.position - b.position)[0] ?? null;
}

export interface SlaTimes {
  slaPolicyId: string | null;
  firstResponseDueAt: Date | null; firstResponseWarnAt: Date | null;
  resolutionDueAt: Date | null; resolutionWarnAt: Date | null;
}

export function computeSla(policy: SlaPolicyRecord | null, from: Date, cal: BusinessCalendar | null): SlaTimes {
  if (!policy) return { slaPolicyId: null, firstResponseDueAt: null, firstResponseWarnAt: null, resolutionDueAt: null, resolutionWarnAt: null };
  const c = policy.businessHoursOnly ? cal : null;
  const warn = (mins: number) => addWorkingMinutes(from, Math.max(1, Math.floor((mins * policy.warnPercent) / 100)), c);
  return {
    slaPolicyId: policy.id,
    firstResponseDueAt: addWorkingMinutes(from, policy.firstResponseMinutes, c), firstResponseWarnAt: warn(policy.firstResponseMinutes),
    resolutionDueAt: addWorkingMinutes(from, policy.resolutionMinutes, c), resolutionWarnAt: warn(policy.resolutionMinutes),
  };
}
