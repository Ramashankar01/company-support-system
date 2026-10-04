/**
 * Escalation-risk score (0-100). A transparent heuristic, not a trained model: a logistic over named features,
 * so every score comes with the factors that produced it. Human agents and supervisors decide; this only flags.
 * (Trained-model evaluation metrics belong in the analytics phase and are kept separate from operations.)
 */
export interface RiskInput {
  /** Customer message sentiments in order, each -1 (very negative) .. +1 (very positive). */
  sentimentTrend: number[];
  /** 0..1, from the language model. */
  frustration: number;
  customerMessages: number;
  /** True when the customer wrote last and no staff public reply followed. */
  waitingOnUs: boolean;
  hoursWaiting: number;
  slaBreached: boolean;
  slaWarned: boolean;
  reopens: number;
  previousEscalations: number;
  /** 0 (lowest priority) .. 1 (highest) */
  priorityWeight: number;
  ageHours: number;
}
export interface RiskFactor { name: string; contribution: number; detail: string }
export interface RiskResult { score: number; level: 'low' | 'medium' | 'high'; factors: RiskFactor[] }

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const BIAS = -2.4;

export function escalationRisk(i: RiskInput): RiskResult {
  const t = i.sentimentTrend;
  const latest = t.length ? t[t.length - 1] : 0;
  const first = t.length ? t[0] : 0;
  const parts: [string, number, string][] = [
    ['Negative latest message', 1.8 * clamp(-latest), `latest sentiment ${latest.toFixed(2)}`],
    ['Worsening sentiment', t.length >= 2 ? 1.2 * clamp((first - latest) / 2) : 0, t.length >= 2 ? `from ${first.toFixed(2)} to ${latest.toFixed(2)}` : 'needs two customer messages'],
    ['Share of negative messages', 0.8 * (t.length ? t.filter((x) => x < -0.2).length / t.length : 0), `${t.filter((x) => x < -0.2).length} of ${t.length}`],
    ['Customer frustration', 1.2 * clamp(i.frustration), `frustration ${i.frustration.toFixed(2)}`],
    ['SLA breached', i.slaBreached ? 1.0 : i.slaWarned ? 0.5 : 0, i.slaBreached ? 'a deadline was missed' : i.slaWarned ? 'a deadline is close' : 'on track'],
    ['Customer waiting on us', i.waitingOnUs ? 0.8 * clamp(i.hoursWaiting / 24) : 0, i.waitingOnUs ? `${i.hoursWaiting.toFixed(1)} h without a reply` : 'answered'],
    ['Reopened', 1.0 * clamp(i.reopens / 3), `${i.reopens} reopen(s)`],
    ['Previously escalated', 0.8 * clamp(i.previousEscalations / 3), `${i.previousEscalations} escalation(s)`],
    ['Priority', 0.6 * clamp(i.priorityWeight), `priority weight ${i.priorityWeight.toFixed(2)}`],
    ['Back-and-forth volume', 0.4 * clamp(i.customerMessages / 6), `${i.customerMessages} customer message(s)`],
    ['Ticket age', 0.4 * clamp(i.ageHours / 72), `${i.ageHours.toFixed(1)} h old`],
  ];
  const z = BIAS + parts.reduce((s, p) => s + p[1], 0);
  const score = Math.round(100 / (1 + Math.exp(-z)));
  return {
    score,
    level: score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low',
    factors: parts.filter((p) => p[1] > 0.01).map(([name, contribution, detail]) => ({ name, contribution: Math.round(contribution * 100) / 100, detail })).sort((a, b) => b.contribution - a.contribution),
  };
}

export const SENTIMENT_LABELS = ['very_negative', 'negative', 'neutral', 'positive', 'very_positive'] as const;
export function labelFor(score: number): (typeof SENTIMENT_LABELS)[number] {
  return score <= -0.6 ? 'very_negative' : score <= -0.2 ? 'negative' : score < 0.2 ? 'neutral' : score < 0.6 ? 'positive' : 'very_positive';
}
