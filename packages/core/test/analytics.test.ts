import { describe, expect, it } from 'vitest';
import { buildAiUsage, buildOperationalAnalytics, percentile } from '../src/analytics';
import { calibration, classificationMetrics, confusion, evaluateRiskModel, labelRows, rocAuc, rocCurve, type LabeledScore } from '../src/ai/modelMetrics';
import { csvCell, toCsv } from '../src/csv';
import { resolveRange } from '../src/dashboard';
import type { PriorityRecord, RiskPredictionRow, TicketFact } from '../src/ports';

const ls = (...pairs: [number, boolean][]): LabeledScore[] => pairs.map(([score, positive]) => ({ score, positive }));
const T = (s: string) => new Date(s);

describe('percentile', () => {
  it('interpolates and handles tiny inputs', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([7], 90)).toBe(7);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([10, 20, 30, 40, 50], 90)).toBe(46);
    expect(percentile([10, 20, 30, 40, 50], 0)).toBe(10);
    expect(percentile([10, 20, 30, 40, 50], 100)).toBe(50);
  });
});

describe('model evaluation metrics', () => {
  it('ROC-AUC equals the share of (positive, negative) pairs ranked correctly', () => {
    // positives 0.9 0.8 0.4 vs negatives 0.7 0.3 0.2: 0.9 and 0.8 beat all three, 0.4 beats two -> 8 of 9
    expect(rocAuc(ls([0.9, true], [0.8, true], [0.4, true], [0.7, false], [0.3, false], [0.2, false]))).toBe(0.889);
    expect(rocAuc(ls([0.9, true], [0.8, true], [0.2, false], [0.1, false]))).toBe(1);
    expect(rocAuc(ls([0.1, true], [0.2, true], [0.8, false], [0.9, false]))).toBe(0);
  });
  it('gives tied scores half credit, and is undefined with one class', () => {
    expect(rocAuc(ls([5, true], [5, false]))).toBe(0.5);
    expect(rocAuc(ls([5, true], [5, true], [5, false], [5, false]))).toBe(0.5);
    expect(rocAuc(ls([1, true], [2, true]))).toBeNull();
    expect(rocAuc([])).toBeNull();
  });
  it('computes the confusion matrix and precision / recall / F1 at a threshold', () => {
    // 3 true positives, 1 false positive, 2 false negatives, 4 true negatives
    const rows = ls([90, true], [80, true], [70, true], [75, false], [60, true], [55, true], [40, false], [30, false], [20, false], [10, false]);
    const c = confusion(rows, 70);
    expect(c).toEqual({ tp: 3, fp: 1, fn: 2, tn: 4 });
    expect(classificationMetrics(c)).toEqual({ precision: 0.75, recall: 0.6, f1: 0.667, accuracy: 0.7, specificity: 0.8 });
    expect(confusion(rows, 101)).toEqual({ tp: 0, fp: 0, fn: 5, tn: 5 });
    expect(classificationMetrics(confusion(rows, 101))).toMatchObject({ precision: null, recall: 0, f1: null }); // nothing predicted positive
  });
  it('builds a monotone ROC curve from (0,0) to (1,1)', () => {
    const curve = rocCurve(ls([0.9, true], [0.8, false], [0.7, true], [0.6, false], [0.5, true], [0.1, false]));
    expect(curve[0]).toMatchObject({ fpr: 0, tpr: 0 });
    expect(curve.at(-1)).toMatchObject({ fpr: 1, tpr: 1 });
    for (let i = 1; i < curve.length; i++) { expect(curve[i].fpr).toBeGreaterThanOrEqual(curve[i - 1].fpr); expect(curve[i].tpr).toBeGreaterThanOrEqual(curve[i - 1].tpr); }
    expect(rocCurve(ls([1, true]))).toEqual([]);
  });
  it('compares predicted scores with observed rates per band', () => {
    const cal = calibration(ls([10, false], [15, false], [90, true], [95, true], [85, false]), 5);
    expect(cal).toHaveLength(5);
    expect(cal[0]).toMatchObject({ from: 0, to: 20, count: 2, observedRatePct: 0 });
    expect(cal[4]).toMatchObject({ from: 80, to: 100, count: 3, meanScore: 90 });
    expect(cal[4].observedRatePct).toBeCloseTo(66.7, 1);
    expect(cal[2]).toMatchObject({ count: 0, meanScore: null, observedRatePct: null });
  });
});

describe('outcome labelling (no peeking at unfinished tickets)', () => {
  const row = (o: Partial<RiskPredictionRow>): RiskPredictionRow => ({ ticketId: 't', firstRiskScore: 50, firstAnalysedAt: T('2026-10-01T00:00:00Z'), statusKind: 'open', escalatedAt: null, escalatedAuto: null, ...o });
  const rows = [
    row({ escalatedAt: T('2026-10-02T00:00:00Z'), escalatedAuto: false, statusKind: 'open' }), // manual escalation
    row({ escalatedAt: T('2026-10-02T00:00:00Z'), escalatedAuto: true, statusKind: 'open' }), // timeout escalation, still open
    row({ statusKind: 'resolved' }), // finished without escalation
    row({ statusKind: 'closed' }),
    row({ statusKind: 'open' }), // unfinished: outcome unknown
    row({ statusKind: 'waiting' }),
  ];
  it('counts open, un-escalated tickets as unknown instead of negative', () => {
    const any = labelRows(rows, 'any');
    expect(any.labeled.filter((r) => r.positive)).toHaveLength(2);
    expect(any.labeled.filter((r) => !r.positive)).toHaveLength(2);
    expect(any.censored).toBe(2);
  });
  it('"manual" only treats human escalations as positives; a timeout escalation of an unfinished ticket becomes unknown', () => {
    const manual = labelRows(rows, 'manual');
    expect(manual.labeled.filter((r) => r.positive)).toHaveLength(1);
    expect(manual.censored).toBe(3);
  });
});

describe('risk model evaluation', () => {
  const make = (n: number, f: (i: number) => { score: number; escalated: boolean }): RiskPredictionRow[] =>
    Array.from({ length: n }, (_, i) => { const x = f(i); return { ticketId: `t${i}`, firstRiskScore: x.score, firstAnalysedAt: T('2026-10-01T00:00:00Z'), statusKind: 'resolved', escalatedAt: x.escalated ? T('2026-10-02T00:00:00Z') : null, escalatedAuto: x.escalated ? false : null }; });

  it('refuses to report numbers it cannot back up', () => {
    const e = evaluateRiskModel(make(10, (i) => ({ score: i * 10, escalated: i > 6 })), { threshold: 70, outcome: 'any' });
    expect(e.status).toBe('insufficient_data');
    expect(e.reason).toMatch(/at least 30/);
    expect(e.metrics).toBeNull();
    expect(evaluateRiskModel([], { threshold: 70, outcome: 'any' }).status).toBe('insufficient_data');
    const oneClass = evaluateRiskModel(make(60, (i) => ({ score: i, escalated: false })), { threshold: 70, outcome: 'any' });
    expect(oneClass.status).toBe('insufficient_data');
  });
  it('reports the metrics for a model that separates the classes well', () => {
    const rows = make(100, (i) => ({ score: i, escalated: i >= 70 })); // escalations are exactly the high scores
    const e = evaluateRiskModel(rows, { threshold: 70, outcome: 'any' });
    expect(e.status).toBe('ok');
    expect(e.samples).toMatchObject({ labeled: 100, positives: 30, negatives: 70, censored: 0, prevalencePct: 30 });
    expect(e.rocAuc).toBe(1);
    expect(e.metrics).toMatchObject({ precision: 1, recall: 1, f1: 1 });
    expect(e.confusion).toEqual({ tp: 30, fp: 0, fn: 0, tn: 70 });
    // a useless model scores about 0.5
    const noise = evaluateRiskModel(make(100, (i) => ({ score: (i * 37) % 100, escalated: i % 2 === 0 })), { threshold: 50, outcome: 'any' });
    expect(Math.abs((noise.rocAuc ?? 0) - 0.5)).toBeLessThan(0.15);
  });
});

describe('operational analytics', () => {
  const NOW = T('2026-10-14T12:00:00Z');
  const range = resolveRange('7d', NOW, 'UTC');
  const base = (o: Partial<TicketFact>): TicketFact => ({
    id: 'x', createdAt: T('2026-10-13T09:00:00Z'), resolvedAt: null, firstResponseAt: null, statusId: 's', priorityId: 'high', categoryId: null, departmentId: 'billing', assigneeId: null, levelId: null,
    requesterId: 'c', slaPolicyId: null, firstResponseDueAt: null, resolutionDueAt: null, firstResponseBreachedAt: null, resolutionBreachedAt: null, firstResponseWarnedAt: null, resolutionWarnedAt: null, reopenCount: 0, ...o,
  });
  const priorities: PriorityRecord[] = [{ id: 'high', tenantId: 't', name: 'High', position: 2, isDefault: false, color: null }, { id: 'low', tenantId: 't', name: 'Low', position: 1, isDefault: false, color: null }];
  const tickets = [
    base({ id: 'a', firstResponseAt: T('2026-10-13T09:10:00Z'), resolvedAt: T('2026-10-13T11:00:00Z') }), // 10 min, 120 min
    base({ id: 'b', firstResponseAt: T('2026-10-13T09:30:00Z'), resolvedAt: T('2026-10-13T13:00:00Z'), reopenCount: 1 }), // 30 min, 240 min
    base({ id: 'c', firstResponseAt: T('2026-10-13T11:00:00Z'), resolvedAt: T('2026-10-14T09:00:00Z'), priorityId: 'low', departmentId: 'it', createdAt: T('2026-10-13T09:00:00Z') }), // 120 min, 1440 min
    base({ id: 'd', createdAt: T('2026-10-12T23:30:00Z'), departmentId: null }),
  ];
  const a = buildOperationalAnalytics({ range, tz: 'UTC', tickets, now: NOW, priorities, departments: [{ id: 'billing', name: 'Billing' }, { id: 'it', name: 'IT' }], analyses: { a: { sentimentScore: -0.5 }, b: { sentimentScore: -0.1 }, c: { sentimentScore: 0.6 } } });

  it('reports reopen rate and latency percentiles', () => {
    expect(a.kpis.created).toBe(4);
    expect(a.kpis.reopened).toBe(1);
    expect(a.kpis.reopenRatePct).toBe(25);
    expect(a.kpis.firstResponseMin).toEqual({ p50: 30, p90: 102, n: 3 });
    expect(a.kpis.resolutionMin).toEqual({ p50: 240, p90: 1200, n: 3 });
    expect(a.resolutionByPriority.map((p) => [p.name, p.p50, p.n])).toEqual([['Low', 1440, 1], ['High', 180, 2]]);
  });
  it('averages sentiment per period using only analysed tickets', () => {
    const day = a.sentimentTrend.buckets.indexOf('2026-10-13');
    expect(a.sentimentTrend.avg[day]).toBe(0); // (-0.5 - 0.1 + 0.6) / 3
    expect(a.sentimentTrend.count[day]).toBe(3);
    expect(a.sentimentTrend.avg[a.sentimentTrend.buckets.indexOf('2026-10-12')]).toBeNull(); // d has no analysis
    expect(a.sentimentTrend.analysed).toBe(3);
  });
  it('splits workload by department and shows when tickets arrive in the tenant time zone', () => {
    expect(a.departmentSeries.series.map((s) => [s.name, s.values.reduce((x, y) => x + y, 0)]).sort()).toEqual([['Billing', 2], ['IT', 1], ['No department', 1]].sort());
    expect(a.peakTimes.matrix[1][9]).toBe(3); // Tuesday 13 Oct, 09:00 UTC
    expect(a.peakTimes.matrix[0][23]).toBe(1); // Monday 12 Oct, 23:30 UTC
    const kolkata = buildOperationalAnalytics({ range: resolveRange('7d', NOW, 'Asia/Kolkata'), tz: 'Asia/Kolkata', tickets, now: NOW, priorities, departments: [], analyses: {} });
    expect(kolkata.peakTimes.matrix[1][14]).toBe(3); // 09:00 UTC is 14:30 IST
    expect(kolkata.peakTimes.matrix[1][5]).toBe(1); // 23:30 UTC on Monday is 05:00 IST on Tuesday
    expect(a.peakTimes.max).toBe(3);
  });
  it('folds long department lists into Other and survives an empty period', () => {
    const many = Array.from({ length: 8 }, (_, k) => base({ id: `m${k}`, departmentId: `d${k}` }));
    const folded = buildOperationalAnalytics({ range, tz: 'UTC', tickets: many, now: NOW, priorities, departments: [], analyses: {} });
    expect(folded.departmentSeries.series).toHaveLength(6);
    expect(folded.departmentSeries.series.at(-1)).toMatchObject({ name: 'Other' });
    const empty = buildOperationalAnalytics({ range, tz: 'UTC', tickets: [], now: NOW, priorities, departments: [], analyses: {} });
    expect(empty.kpis.reopenRatePct).toBeNull();
    expect(empty.kpis.firstResponseMin).toEqual({ p50: null, p90: null, n: 0 });
    expect(JSON.stringify(empty)).not.toContain('NaN');
  });
});

describe('AI usage statistics', () => {
  const range = resolveRange('7d', T('2026-10-14T12:00:00Z'), 'UTC');
  const row = (feature: string, ok: boolean, latencyMs: number, day = '2026-10-13') => ({ createdAt: T(`${day}T10:00:00Z`), feature, ok, promptTokens: 100, completionTokens: 50, latencyMs });
  it('totals calls, failures, tokens and latency without counting failures as slow successes', () => {
    const u = buildAiUsage([row('analyze', true, 400), row('analyze', true, 600), row('analyze', false, 5000), row('suggest_reply', true, 800, '2026-10-12')], range, 'UTC');
    expect(u.totals).toMatchObject({ calls: 4, failures: 1, failureRatePct: 25, promptTokens: 400, completionTokens: 200 });
    expect(u.totals.latencyMs).toEqual({ p50: 600, p95: 780 });
    expect(u.byFeature[0]).toMatchObject({ feature: 'analyze', calls: 3, failures: 1, tokens: 450 });
    expect(u.series.calls[u.series.buckets.indexOf('2026-10-13')]).toBe(3);
    expect(u.series.failures.reduce((a, b) => a + b, 0)).toBe(1);
    expect(buildAiUsage([], range, 'UTC').totals.failureRatePct).toBeNull();
  });
});

describe('CSV export', () => {
  it('neutralises spreadsheet formulas and quotes correctly', () => {
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe(`"'=HYPERLINK(""http://evil"",""x"")"`);
    for (const lead of ['+1', '-1', '@SUM(A1)', '\tcmd']) expect(csvCell(lead).startsWith("'")).toBe(true);
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(42)).toBe('42');
    expect(csvCell(T('2026-10-14T12:00:00Z'))).toBe('2026-10-14T12:00:00.000Z');
  });
  it('writes a header, CRLF rows and a UTF-8 byte-order mark', () => {
    const csv = toCsv(['id', 'subject'], [[1, 'Café, déjà vu'], [2, '=1+1']]);
    expect(csv.startsWith('﻿id,subject\r\n1,"Café, déjà vu"\r\n2,\'=1+1\r\n')).toBe(true);
  });
});
