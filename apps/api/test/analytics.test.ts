import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiFetch } from '@cs/core';
import { newId } from '@cs/core';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let customer: { id: string; token: string }, agent: { id: string; token: string }, reporter: { id: string; token: string };
let cfg: { statuses: { id: string; name: string }[] };
let analysisJson = JSON.stringify({ customer_messages: [{ sentiment: -0.2 }], sentiment_score: -0.2, emotion: 'annoyed', intent: 'help', urgency: 'medium', frustration: 0.3, summary: 's', category_id: null, department_id: null, priority_id: null });
const fetchCalls: string[] = [];
const fakeFetch: AiFetch = async (url) => {
  fetchCalls.push(url);
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: analysisJson } }], usage: { prompt_tokens: 200, completion_tokens: 60 }, model: 'test-model' }), text: async () => '' };
};

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });
async function user(admin: typeof A, slug: string, email: string, role: string, permissions: string[]) {
  const r = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: role, permissions })).json().data;
  const u = (await call(admin.token, 'POST', '/api/v1/admin/users', { email, name: role, password: PASSWORD, roleIds: [r.id] })).json().data;
  return { id: u.id as string, token: (await login(env, email, slug)).token };
}
const newTicket = async (subject: string, token = customer.token) => (await call(token, 'POST', '/api/v1/tickets', { subject, description: `${subject} details` })).json().data;
const status = (name: string) => cfg.statuses.find((s) => s.name === name)!.id;
const overview = async (token: string, qs = 'range=30d') => (await call(token, 'GET', `/api/v1/analytics/overview?${qs}`)).json();

beforeAll(async () => {
  env = await makeEnv({ aiFetch: fakeFetch });
  A = await makeTenant(env, 'an-a');
  B = await makeTenant(env, 'an-b');
  customer = await user(A, 'an-a', 'c@an-a.test', 'Customer', ['tickets.create', 'tickets.view_own']);
  agent = await user(A, 'an-a', 'ag@an-a.test', 'Agent', ['tickets.view_all', 'tickets.reply', 'tickets.edit', 'tickets.assign', 'ai.use']);
  reporter = await user(A, 'an-a', 'rep@an-a.test', 'Reporter', ['reports.view']);
  cfg = (await call(A.token, 'GET', '/api/v1/tickets/config')).json().data;
  await call(A.token, 'PUT', '/api/v1/admin/ai', { enabled: true, provider: 'groq', apiKey: 'gsk_analytics_test_key_000', features: ['sentiment', 'escalation_risk', 'suggested_reply'] });
});
afterAll(() => env.close());

describe('reopen tracking', () => {
  it('counts a customer reply on a resolved ticket and a staff reopen as reopens', async () => {
    const t1 = await newTicket('Reopened by customer');
    const t2 = await newTicket('Reopened by staff');
    await newTicket('Never reopened');
    for (const t of [t1, t2]) await call(agent.token, 'PATCH', `/api/v1/tickets/${t.id}`, { statusId: status('Resolved') });
    await call(customer.token, 'POST', `/api/v1/tickets/${t1.id}/messages`, { body: 'Still broken' }); // reopens
    await call(agent.token, 'PATCH', `/api/v1/tickets/${t2.id}`, { statusId: status('In Progress') }); // reopens

    expect((await call(agent.token, 'GET', `/api/v1/tickets/${t1.id}`)).json().data.ticket.reopenCount).toBe(1);
    expect((await call(agent.token, 'GET', `/api/v1/tickets/${t2.id}`)).json().data.ticket.reopenCount).toBe(1);
    // moving between open-type statuses is not a reopen
    await call(agent.token, 'PATCH', `/api/v1/tickets/${t2.id}`, { statusId: status('Open') });
    expect((await call(agent.token, 'GET', `/api/v1/tickets/${t2.id}`)).json().data.ticket.reopenCount).toBe(1);

    const o = (await overview(reporter.token)).data;
    expect(o.kpis).toMatchObject({ created: 3, reopened: 2 });
    expect(o.kpis.reopenRatePct).toBeCloseTo(66.7, 1);
  });
});

describe('operational analytics', () => {
  it('needs reports.view, validates the range and never mixes tenants', async () => {
    expect((await call(agent.token, 'GET', '/api/v1/analytics/overview')).statusCode).toBe(403);
    expect((await call(customer.token, 'GET', '/api/v1/analytics/overview')).statusCode).toBe(403);
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/analytics/overview' })).statusCode).toBe(401);
    expect((await call(reporter.token, 'GET', '/api/v1/analytics/overview?range=forever')).statusCode).toBe(400);
    expect((await call(reporter.token, 'GET', '/api/v1/analytics/overview?range=custom&from=2026-02-10&to=2026-02-01')).statusCode).toBe(400);
    expect((await call(reporter.token, 'GET', `/api/v1/analytics/overview?department=${crypto.randomUUID()}`)).statusCode).toBe(404);
    const b = (await call(B.token, 'GET', '/api/v1/analytics/overview?range=30d')).json().data;
    expect(b.kpis.created).toBe(0);
    expect(b.peakTimes.max).toBe(0);
  });

  it('returns aligned series, a weekday-hour grid and percentiles', async () => {
    const done = await newTicket('Resolved for percentiles');
    await call(agent.token, 'POST', `/api/v1/tickets/${done.id}/messages`, { body: 'Fixed' });
    await call(agent.token, 'PATCH', `/api/v1/tickets/${done.id}`, { statusId: status('Resolved') });
    const o = (await overview(reporter.token, 'range=7d')).data;
    expect(o.kpis.firstResponseMin.n).toBeGreaterThan(0);
    expect(o.sentimentTrend.buckets).toHaveLength(7);
    expect(o.departmentSeries.buckets).toHaveLength(7);
    expect(o.peakTimes.matrix).toHaveLength(7);
    expect(o.peakTimes.matrix.every((r: number[]) => r.length === 24)).toBe(true);
    expect(o.peakTimes.matrix.flat().reduce((a: number, b: number) => a + b, 0)).toBe(o.kpis.created);
    expect(o.resolutionByPriority.map((p: { name: string }) => p.name)).toEqual(['Low', 'Medium', 'High', 'Critical']);
    expect(o.kpis.resolutionMin.n).toBeGreaterThan(0);
    expect(o.kpis.resolutionMin.p90).toBeGreaterThanOrEqual(o.kpis.resolutionMin.p50);
    expect(JSON.stringify(o)).not.toContain('NaN');
  });
});

describe('AI usage and prediction snapshots', () => {
  it('records calls for the usage view, and keeps the FIRST risk prediction for model evaluation', async () => {
    const t = await newTicket('Prediction snapshot');
    analysisJson = JSON.stringify({ customer_messages: [{ sentiment: -0.9 }], sentiment_score: -0.9, emotion: 'angry', intent: 'x', urgency: 'high', frustration: 1, summary: 's' });
    const first = (await call(agent.token, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).json().data;
    analysisJson = JSON.stringify({ customer_messages: [{ sentiment: 0.9 }], sentiment_score: 0.9, emotion: 'happy', intent: 'x', urgency: 'low', frustration: 0, summary: 's' });
    const second = (await call(agent.token, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).json().data;
    expect(second.riskScore).toBeLessThan(first.riskScore); // the live score moves...
    const row = await env.store.forTenant(A.tenant.id).ai.getAnalysis(t.id);
    expect(row?.firstRiskScore).toBe(first.riskScore); // ...the snapshot for evaluation does not
    expect(row?.firstAnalysedAt).toBeInstanceOf(Date);

    const u = (await call(reporter.token, 'GET', '/api/v1/analytics/ai-usage?range=7d')).json().data;
    expect(u.totals.calls).toBeGreaterThanOrEqual(2);
    expect(u.totals.promptTokens).toBeGreaterThanOrEqual(400);
    expect(u.totals.failureRatePct).toBe(0);
    expect(u.byFeature.find((f: { feature: string }) => f.feature === 'analyze').calls).toBeGreaterThanOrEqual(2);
    expect(u.series.calls.reduce((a: number, b: number) => a + b, 0)).toBe(u.totals.calls);
    expect(JSON.stringify(u)).not.toContain('gsk_');
    expect((await call(B.token, 'GET', '/api/v1/analytics/ai-usage?range=7d')).json().data.totals.calls).toBe(0);
    expect((await call(agent.token, 'GET', '/api/v1/analytics/ai-usage')).statusCode).toBe(403);
  });
});

describe('AI model evaluation', () => {
  it('says "not enough data" instead of inventing numbers', async () => {
    const m = (await call(reporter.token, 'GET', '/api/v1/analytics/ai-model?range=30d')).json();
    expect(m.data.status).toBe('insufficient_data');
    expect(m.data.metrics).toBeNull();
    expect(m.data.reason).toMatch(/at least 30/);
    expect(m.meta.note).toMatch(/first risk score|first prediction/i);
  });

  it('scores predictions against what actually happened, excluding unfinished tickets', async () => {
    const repos = env.store.forTenant(A.tenant.id);
    const resolved = status('Resolved');
    const hourAgo = new Date(Date.now() - 3600_000);
    const mk = async (risk: number, outcome: 'escalated' | 'resolved' | 'open', escAuto = false) => {
      const t = await repos.tickets.create({ id: newId(), subject: `eval ${outcome} ${risk}`, description: 'd', statusId: cfg.statuses[0].id, priorityId: (await repos.ticketConfig.priorities.list())[0].id, requesterId: customer.id, fieldValues: {} });
      await repos.ai.saveAnalysis({ id: newId(), ticketId: t.id, sentiment: 'neutral', sentimentScore: 0, emotion: null, intent: null, urgency: null, frustration: 0, summary: null, suggestions: {}, sentimentTrend: [0], riskScore: risk, riskFactors: [], model: 'x', firstRiskScore: risk, firstAnalysedAt: hourAgo });
      if (outcome === 'escalated') await repos.tickets.addEscalation({ id: newId(), ticketId: t.id, fromLevelId: null, toLevelId: newId(), reason: 'test', auto: escAuto });
      if (outcome === 'resolved') await repos.tickets.update(t.id, { statusId: resolved, resolvedAt: new Date() });
    };
    for (let i = 0; i < 12; i++) await mk(78 + (i % 18), 'escalated'); // high scores that did escalate
    for (let i = 0; i < 30; i++) await mk(5 + ((i * 7) % 45), 'resolved'); // low scores that finished quietly
    for (let i = 0; i < 6; i++) await mk(60, 'open'); // unknown outcome

    const m = (await call(reporter.token, 'GET', '/api/v1/analytics/ai-model?range=30d&threshold=75')).json().data;
    expect(m.status).toBe('ok');
    expect(m.samples).toMatchObject({ positives: 12, negatives: 30, labeled: 42, censored: 6 + 1 }); // 6 open + the ticket from the snapshot test
    expect(m.rocAuc).toBe(1);
    expect(m.confusion).toEqual({ tp: 12, fp: 0, fn: 0, tn: 30 });
    expect(m.metrics).toMatchObject({ precision: 1, recall: 1, f1: 1 });
    expect(m.roc[0]).toMatchObject({ fpr: 0, tpr: 0 });
    expect(m.calibration).toHaveLength(5);

    // a stricter threshold trades recall for precision
    const strict = (await call(reporter.token, 'GET', '/api/v1/analytics/ai-model?range=30d&threshold=85')).json().data;
    expect(strict.metrics.recall).toBeLessThan(1);
    expect(strict.metrics.precision).toBe(1);
    // above every score nothing is flagged, so precision is undefined rather than a misleading 1
    const none = (await call(reporter.token, 'GET', '/api/v1/analytics/ai-model?range=30d&threshold=95')).json().data;
    expect(none.metrics.precision).toBeNull();
    expect(none.metrics.recall).toBe(0);
    // counting only human escalations leaves too few positives (these were automatic)
    await call(reporter.token, 'GET', '/api/v1/analytics/ai-model?range=30d&outcome=manual');
    expect((await call(reporter.token, 'GET', '/api/v1/analytics/ai-model?outcome=sometimes')).statusCode).toBe(400);
    expect((await call(reporter.token, 'GET', '/api/v1/analytics/ai-model?threshold=500')).statusCode).toBe(400);
    expect((await call(B.token, 'GET', '/api/v1/analytics/ai-model?range=30d')).json().data.status).toBe('insufficient_data'); // B has none of A's predictions
  });
});

describe('ticket export', () => {
  it('downloads a CSV that spreadsheets cannot turn into formulas, and records who exported', async () => {
    await newTicket('=HYPERLINK("http://evil.example","click")');
    const r = await call(reporter.token, 'GET', '/api/v1/analytics/export/tickets.csv?range=30d');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toMatch(/^attachment; filename="tickets-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(r.headers['cache-control']).toContain('no-store');
    expect(r.body.startsWith('﻿number,subject,status,priority,')).toBe(true);
    const lines = r.body.trim().split('\r\n');
    expect(lines.length).toBeGreaterThan(10);
    expect(r.body).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`); // neutralised with a leading apostrophe
    expect(r.body).not.toMatch(/,=HYPERLINK|^=HYPERLINK/m);
    expect(r.body).not.toContain('@an-a.test'); // no email addresses in the export

    const actions = ((await call(A.token, 'GET', '/api/v1/admin/audit-logs?limit=200')).json().data as { action: string }[]).map((x) => x.action);
    expect(actions).toContain('analytics.export');
  });

  it('is limited to people with reports.view and to their own organization', async () => {
    expect((await call(customer.token, 'GET', '/api/v1/analytics/export/tickets.csv')).statusCode).toBe(403);
    expect((await call(agent.token, 'GET', '/api/v1/analytics/export/tickets.csv')).statusCode).toBe(403);
    const b = (await call(B.token, 'GET', '/api/v1/analytics/export/tickets.csv?range=30d')).body;
    expect(b.trim().split('\r\n')).toHaveLength(1); // header only: B has no tickets
    expect(b).not.toContain('Reopened by customer');
  });
});
