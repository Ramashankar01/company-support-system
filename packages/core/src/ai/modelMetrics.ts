import type { RiskPredictionRow } from '../ports';

/**
 * Evaluation of the escalation-risk model, kept apart from operational dashboards. The "model" predicts, at the time of a
 * ticket's first analysis, how likely it is to be escalated. We compare that FIRST score with what really happened next.
 *
 *  - positive: the ticket was escalated after the prediction;
 *  - negative: it reached resolved/closed with no escalation after the prediction;
 *  - censored: still open and not escalated, so the outcome is unknown. These are excluded, never counted as negatives
 *    (counting them would reward a model for tickets that simply have not finished yet).
 */
export interface LabeledScore { score: number; positive: boolean }
export type OutcomeDefinition = 'any' | 'manual';

export function labelRows(rows: RiskPredictionRow[], outcome: OutcomeDefinition) {
  const labeled: LabeledScore[] = [];
  let censored = 0;
  for (const r of rows) {
    const escalated = !!r.escalatedAt && (outcome === 'any' || r.escalatedAuto === false);
    if (escalated) labeled.push({ score: r.firstRiskScore, positive: true });
    else if (r.statusKind === 'resolved' || r.statusKind === 'closed') labeled.push({ score: r.firstRiskScore, positive: false });
    else censored++;
  }
  return { labeled, censored };
}

export interface Confusion { tp: number; fp: number; tn: number; fn: number }
export function confusion(rows: LabeledScore[], threshold: number): Confusion {
  const c = { tp: 0, fp: 0, tn: 0, fn: 0 };
  for (const r of rows) {
    const predicted = r.score >= threshold;
    if (predicted && r.positive) c.tp++; else if (predicted) c.fp++; else if (r.positive) c.fn++; else c.tn++;
  }
  return c;
}

const ratio = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 1000) / 1000);
export function classificationMetrics(c: Confusion) {
  const precision = ratio(c.tp, c.tp + c.fp), recall = ratio(c.tp, c.tp + c.fn);
  const f1 = precision === null || recall === null || precision + recall === 0 ? null : Math.round(((2 * precision * recall) / (precision + recall)) * 1000) / 1000;
  return { precision, recall, f1, accuracy: ratio(c.tp + c.tn, c.tp + c.fp + c.tn + c.fn), specificity: ratio(c.tn, c.tn + c.fp) };
}

/** Area under the ROC curve via the rank-sum (Mann-Whitney) identity, with tied scores sharing their average rank. */
export function rocAuc(rows: LabeledScore[]): number | null {
  const pos = rows.filter((r) => r.positive).length, neg = rows.length - pos;
  if (pos === 0 || neg === 0) return null;
  const sorted = [...rows].sort((a, b) => a.score - b.score);
  let rankSumPos = 0;
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j < sorted.length && sorted[j].score === sorted[i].score) j++;
    const avgRank = (i + 1 + j) / 2; // ranks are 1-based: i+1 .. j
    for (let k = i; k < j; k++) if (sorted[k].positive) rankSumPos += avgRank;
    i = j;
  }
  return Math.round(((rankSumPos - (pos * (pos + 1)) / 2) / (pos * neg)) * 1000) / 1000;
}

export interface RocPoint { fpr: number; tpr: number; threshold: number | null }
export function rocCurve(rows: LabeledScore[]): RocPoint[] {
  const pos = rows.filter((r) => r.positive).length, neg = rows.length - pos;
  if (pos === 0 || neg === 0) return [];
  const pts: RocPoint[] = [{ fpr: 0, tpr: 0, threshold: null }];
  let tp = 0, fp = 0;
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j < sorted.length && sorted[j].score === sorted[i].score) { if (sorted[j].positive) tp++; else fp++; j++; }
    pts.push({ fpr: Math.round((fp / neg) * 1000) / 1000, tpr: Math.round((tp / pos) * 1000) / 1000, threshold: sorted[i].score });
    i = j;
  }
  return pts;
}

/** Does a score of 70 mean roughly 70% of such tickets escalate? Compares average score with the observed rate per band. */
export function calibration(rows: LabeledScore[], bins = 5) {
  const width = 100 / bins;
  return Array.from({ length: bins }, (_, b) => {
    const lo = b * width, hi = b === bins - 1 ? 100.0001 : (b + 1) * width;
    const inBin = rows.filter((r) => r.score >= lo && r.score < hi);
    return {
      from: Math.round(lo), to: Math.round(b === bins - 1 ? 100 : hi), count: inBin.length,
      meanScore: inBin.length ? Math.round(inBin.reduce((s, r) => s + r.score, 0) / inBin.length) : null,
      observedRatePct: inBin.length ? Math.round((inBin.filter((r) => r.positive).length / inBin.length) * 1000) / 10 : null,
    };
  });
}

export interface ModelEvaluation {
  status: 'ok' | 'insufficient_data';
  reason: string | null;
  outcome: OutcomeDefinition; threshold: number;
  samples: { labeled: number; positives: number; negatives: number; censored: number; prevalencePct: number | null };
  confusion: Confusion | null;
  metrics: ReturnType<typeof classificationMetrics> | null;
  rocAuc: number | null; roc: RocPoint[]; calibration: ReturnType<typeof calibration>;
}

export function evaluateRiskModel(rows: RiskPredictionRow[], o: { threshold: number; outcome: OutcomeDefinition; minLabeled?: number; minPerClass?: number }): ModelEvaluation {
  const { labeled, censored } = labelRows(rows, o.outcome);
  const positives = labeled.filter((r) => r.positive).length, negatives = labeled.length - positives;
  const samples = { labeled: labeled.length, positives, negatives, censored, prevalencePct: labeled.length ? Math.round((positives / labeled.length) * 1000) / 10 : null };
  const minLabeled = o.minLabeled ?? 30, minPerClass = o.minPerClass ?? 5;
  const base = { outcome: o.outcome, threshold: o.threshold, samples };
  if (labeled.length < minLabeled || positives < minPerClass || negatives < minPerClass) {
    return {
      ...base, status: 'insufficient_data', confusion: null, metrics: null, rocAuc: null, roc: [], calibration: [],
      reason: `Needs at least ${minLabeled} tickets with a known outcome and ${minPerClass} of each kind (escalated / not escalated); there are ${labeled.length} (${positives} escalated, ${negatives} not).`,
    };
  }
  const c = confusion(labeled, o.threshold);
  return { ...base, status: 'ok', reason: null, confusion: c, metrics: classificationMetrics(c), rocAuc: rocAuc(labeled), roc: rocCurve(labeled), calibration: calibration(labeled) };
}
