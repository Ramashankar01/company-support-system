import { describe, expect, it } from 'vitest';
import { addWorkingMinutes, computeSla, matchSlaPolicy, readCalendar } from '../src/sla';
import { evaluateRules } from '../src/routing';
import type { RoutingRuleRecord, SlaPolicyRecord } from '../src/ports';

const weekdays = { mon: [{ start: '09:00', end: '17:00' }], tue: [{ start: '09:00', end: '17:00' }], wed: [{ start: '09:00', end: '17:00' }], thu: [{ start: '09:00', end: '17:00' }], fri: [{ start: '09:00', end: '17:00' }] };
const cal = (extra: object = {}) => readCalendar({ timezone: 'UTC', weekly: weekdays, ...extra });
const iso = (d: Date) => d.toISOString();

describe('working-time arithmetic', () => {
  it('is plain elapsed time without a calendar', () => {
    expect(iso(addWorkingMinutes(new Date('2026-10-02T16:00:00Z'), 90, null))).toBe('2026-10-02T17:30:00.000Z');
    expect(readCalendar({})).toBeNull(); // empty calendar = always open
  });

  it('carries over the weekend', () => {
    // Friday 16:00 + 2h = 1h Friday + 1h Monday
    expect(iso(addWorkingMinutes(new Date('2026-10-02T16:00:00Z'), 120, cal()))).toBe('2026-10-05T10:00:00.000Z');
  });

  it('starts counting at opening time when the ticket arrives outside hours', () => {
    expect(iso(addWorkingMinutes(new Date('2026-10-03T12:00:00Z'), 30, cal()))).toBe('2026-10-05T09:30:00.000Z'); // Saturday noon
    expect(iso(addWorkingMinutes(new Date('2026-10-02T06:00:00Z'), 30, cal()))).toBe('2026-10-02T09:30:00.000Z'); // before opening
  });

  it('skips holidays', () => {
    expect(iso(addWorkingMinutes(new Date('2026-10-02T16:00:00Z'), 120, cal({ holidays: ['2026-10-05'] })))).toBe('2026-10-06T10:00:00.000Z');
  });

  it('handles split shifts and multi-day durations', () => {
    const split = readCalendar({ timezone: 'UTC', weekly: { mon: [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }] } })!;
    expect(iso(addWorkingMinutes(new Date('2026-10-05T11:00:00Z'), 120, split))).toBe('2026-10-05T14:00:00.000Z'); // 1h morning + lunch gap + 1h
    // 8h/day x 2 days from Monday 09:00 = Tuesday 17:00 on a Mon-Fri calendar
    expect(iso(addWorkingMinutes(new Date('2026-10-05T09:00:00Z'), 16 * 60, cal()))).toBe('2026-10-06T17:00:00.000Z');
  });

  it('respects the tenant time zone', () => {
    const ist = readCalendar({ timezone: 'Asia/Kolkata', weekly: weekdays })!; // UTC+5:30
    // Friday 16:30 IST (11:00Z) + 1h = 30 min Friday + 30 min Monday 09:30 IST (= 04:00Z)
    expect(iso(addWorkingMinutes(new Date('2026-10-02T11:00:00Z'), 60, ist))).toBe('2026-10-05T04:00:00.000Z');
  });

  it('is correct across a daylight-saving change', () => {
    const ny = readCalendar({ timezone: 'America/New_York', weekly: weekdays })!;
    // Fri 6 Mar 2026 16:00 EST (21:00Z) + 2h: 1h Friday, then Monday 9 Mar 09:00 EDT (13:00Z) + 1h = 14:00Z
    expect(iso(addWorkingMinutes(new Date('2026-03-06T21:00:00Z'), 120, ny))).toBe('2026-03-09T14:00:00.000Z');
  });

  it('rejects malformed calendars instead of guessing', () => {
    expect(readCalendar({ timezone: 'Mars/Base', weekly: weekdays })).toBeNull();
    expect(readCalendar({ weekly: { mon: [{ start: '17:00', end: '09:00' }] } })).toBeNull();
  });
});

const policy = (o: Partial<SlaPolicyRecord>): SlaPolicyRecord => ({
  id: o.id ?? 'p', tenantId: 't', name: 'n', priorityId: null, departmentId: null, categoryId: null, firstResponseMinutes: 30, resolutionMinutes: 240,
  businessHoursOnly: false, warnPercent: 80, position: 1, active: true, ...o,
});

describe('SLA policy matching', () => {
  const t = { priorityId: 'high', departmentId: 'billing', categoryId: 'refund', categoryChain: ['refund', 'payments'] };
  it('prefers the most specific policy, then position', () => {
    const def = policy({ id: 'default' });
    const byPrio = policy({ id: 'prio', priorityId: 'high' });
    const byBoth = policy({ id: 'both', priorityId: 'high', departmentId: 'billing' });
    expect(matchSlaPolicy([def, byPrio, byBoth], t)?.id).toBe('both');
    expect(matchSlaPolicy([def, byPrio], t)?.id).toBe('prio');
    expect(matchSlaPolicy([policy({ id: 'a', position: 2, priorityId: 'high' }), policy({ id: 'b', position: 1, priorityId: 'high' })], t)?.id).toBe('b');
  });
  it('matches category policies through the parent chain and ignores inactive or non-matching ones', () => {
    expect(matchSlaPolicy([policy({ id: 'parent', categoryId: 'payments' })], t)?.id).toBe('parent');
    expect(matchSlaPolicy([policy({ id: 'x', priorityId: 'low' })], t)).toBeNull();
    expect(matchSlaPolicy([policy({ id: 'off', active: false })], t)).toBeNull();
  });
  it('computes due and warning times from the policy', () => {
    const from = new Date('2026-10-05T09:00:00Z');
    const r = computeSla(policy({ firstResponseMinutes: 60, resolutionMinutes: 600, warnPercent: 50 }), from, null);
    expect(iso(r.firstResponseDueAt!)).toBe('2026-10-05T10:00:00.000Z');
    expect(iso(r.firstResponseWarnAt!)).toBe('2026-10-05T09:30:00.000Z');
    expect(iso(r.resolutionDueAt!)).toBe('2026-10-05T19:00:00.000Z');
    // business hours only: 10h of work from Mon 09:00 = Tue 11:00
    const bh = computeSla(policy({ resolutionMinutes: 600, businessHoursOnly: true }), from, cal());
    expect(iso(bh.resolutionDueAt!)).toBe('2026-10-06T11:00:00.000Z');
    expect(computeSla(null, from, null).resolutionDueAt).toBeNull();
  });
});

const rule = (o: Partial<RoutingRuleRecord>): RoutingRuleRecord => ({ id: 'r', tenantId: 't', name: 'rule', position: 1, active: true, conditions: [], actions: { departmentId: '11111111-1111-4111-8111-111111111111' }, ...o });
const D1 = '11111111-1111-4111-8111-111111111111';
const D2 = '22222222-2222-4222-8222-222222222222';
const C1 = '33333333-3333-4333-8333-333333333333';
const ctx = { subject: 'Payment deducted but transaction failed', description: 'Charged twice', priorityId: 'p1', departmentId: null, categoryId: C1, categoryChain: [C1], fieldValues: { store: 'Store 105', tags: ['vip'] } };

describe('routing rules', () => {
  it('keyword, category and field conditions are ANDed; first match by position wins', () => {
    const hit = evaluateRules([
      rule({ id: 'late', name: 'late', position: 2, conditions: [], actions: { departmentId: D2 } }),
      rule({ id: 'first', name: 'first', position: 1, conditions: [{ type: 'keywords', words: ['PAYMENT'] }, { type: 'category', ids: [C1] }, { type: 'field', key: 'store', value: 'Store 105' }] }),
    ], ctx);
    expect(hit?.rule.id).toBe('first');
    expect(hit?.actions.departmentId).toBe(D1);
  });
  it('does not match when one condition fails, skips inactive and malformed rules, and supports catch-all', () => {
    expect(evaluateRules([rule({ conditions: [{ type: 'keywords', words: ['refund'] }] })], ctx)).toBeNull();
    expect(evaluateRules([rule({ active: false })], ctx)).toBeNull();
    expect(evaluateRules([rule({ conditions: [{ type: 'bogus' }] }), rule({ id: 'ok', position: 2, conditions: [] })], ctx)?.rule.id).toBe('ok');
    expect(evaluateRules([rule({ conditions: [{ type: 'field', key: 'tags', value: 'vip' }] })], ctx)).not.toBeNull(); // array field contains value
    expect(evaluateRules([rule({ conditions: [{ type: 'department', ids: [D1] }] })], ctx)).toBeNull(); // ticket has no department yet
  });
});
