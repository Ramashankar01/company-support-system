import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiFetch } from '@cs/core';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

const PLATFORM_KEY = 'gsk_platform_default_key_0000000000';
const TENANT_KEY = 'gsk_tenant_own_key_1111111111111';

interface Call { url: string; headers: Record<string, string>; body: Record<string, any> }
const calls: Call[] = [];
/** Scripted provider: each request pops the next reply (or repeats the last one). */
let script: (() => { status?: number; json: unknown })[] = [];
const fakeFetch: AiFetch = async (url, init) => {
  calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
  const next = (script.length > 1 ? script.shift() : script[0])!();
  const status = next.status ?? 200;
  return { ok: status < 400, status, json: async () => next.json, text: async () => JSON.stringify(next.json) };
};
const completion = (content: string, usage = { prompt_tokens: 120, completion_tokens: 40 }) => ({ json: { choices: [{ message: { content } }], usage, model: 'openai/gpt-oss-20b' } });

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let customer: string, customerId: string, agent: string, noAi: string;
let catId: string, deptId: string, highId: string;

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });
async function user(admin: typeof A, slug: string, email: string, role: string, permissions: string[]) {
  const r = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: role, permissions })).json().data;
  const u = (await call(admin.token, 'POST', '/api/v1/admin/users', { email, name: role, password: PASSWORD, roleIds: [r.id] })).json().data;
  return { id: u.id as string, token: (await login(env, email, slug)).token };
}
const newTicket = (token: string, subject: string, extra: object = {}) => call(token, 'POST', '/api/v1/tickets', { subject, description: `${subject}. I am very upset, this is the third time!`, ...extra });
const enable = (token: string, extra: object = {}) => call(token, 'PUT', '/api/v1/admin/ai', { enabled: true, provider: 'groq', ...extra });

const goodAnalysis = (extra: object = {}) => JSON.stringify({
  customer_messages: [{ sentiment: -0.3 }], sentiment_score: -0.3, emotion: 'angry', intent: 'refund request', urgency: 'high', frustration: 0.7,
  summary: 'Customer was charged twice.', category_id: catId, department_id: deptId, priority_id: highId, ...extra,
});

beforeAll(async () => {
  env = await makeEnv({ aiFetch: fakeFetch, env: { GROQ_API_KEY: PLATFORM_KEY, GROQ_MODEL: 'openai/gpt-oss-20b' } });
  A = await makeTenant(env, 'ai-a');
  B = await makeTenant(env, 'ai-b');
  const c = await user(A, 'ai-a', 'cust@ai-a.test', 'Customer', ['tickets.create', 'tickets.view_own']);
  customer = c.token; customerId = c.id;
  agent = (await user(A, 'ai-a', 'agent@ai-a.test', 'Agent', ['tickets.view_all', 'tickets.reply', 'tickets.note', 'ai.use'])).token;
  noAi = (await user(A, 'ai-a', 'noai@ai-a.test', 'No AI', ['tickets.view_all', 'tickets.reply'])).token;
  const cfg = (await call(A.token, 'GET', '/api/v1/tickets/config?all=true')).json().data;
  highId = cfg.priorities.find((p: { name: string }) => p.name === 'High').id;
  catId = (await call(A.token, 'POST', '/api/v1/admin/ticket-categories', { name: 'Payments' })).json().data.id;
  deptId = (await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'Billing', code: 'BILL' })).json().data.id;
});
afterAll(() => env.close());

describe('AI configuration', () => {
  it('is off by default, needs ai.manage, and never returns or logs the key', async () => {
    const def = (await call(A.token, 'GET', '/api/v1/admin/ai')).json().data;
    expect(def.enabled).toBe(false);
    expect(def.hasApiKey).toBe(false);
    expect(def.usingPlatformKey).toBe(true); // platform default key is available for Groq
    expect((await call(agent, 'GET', '/api/v1/admin/ai')).statusCode).toBe(403);
    expect((await call(customer, 'PUT', '/api/v1/admin/ai', { enabled: true })).statusCode).toBe(403);

    const saved = await enable(A.token, { apiKey: TENANT_KEY, model: 'openai/gpt-oss-20b', temperature: 0.3 });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.hasApiKey).toBe(true);
    expect(saved.json().data.usingPlatformKey).toBe(false);
    expect(JSON.stringify(saved.json())).not.toContain(TENANT_KEY);
    expect(JSON.stringify((await call(A.token, 'GET', '/api/v1/admin/ai')).json())).not.toContain(TENANT_KEY);

    const stored = await env.store.forTenant(A.tenant.id).ai.getConfig();
    expect(stored?.apiKeyEnc).toBeTruthy();
    expect(stored?.apiKeyEnc).not.toContain(TENANT_KEY); // encrypted at rest
    const logs = JSON.stringify((await call(A.token, 'GET', '/api/v1/admin/audit-logs?limit=200')).json());
    expect(logs).not.toContain(TENANT_KEY);
    expect(logs).toContain('apiKeyChanged');

    // omitting apiKey keeps it; empty string removes it
    await call(A.token, 'PUT', '/api/v1/admin/ai', { temperature: 0.25 });
    expect((await call(A.token, 'GET', '/api/v1/admin/ai')).json().data.hasApiKey).toBe(true);
    await call(A.token, 'PUT', '/api/v1/admin/ai', { apiKey: '' });
    expect((await call(A.token, 'GET', '/api/v1/admin/ai')).json().data.hasApiKey).toBe(false);
  });

  it('validates input', async () => {
    expect((await call(A.token, 'PUT', '/api/v1/admin/ai', { provider: 'skynet' })).statusCode).toBe(400);
    expect((await call(A.token, 'PUT', '/api/v1/admin/ai', { baseUrl: 'not a url' })).statusCode).toBe(400);
    expect((await call(A.token, 'PUT', '/api/v1/admin/ai', { temperature: 9 })).statusCode).toBe(400);
    expect((await call(A.token, 'PUT', '/api/v1/admin/ai', { features: ['mind_reading'] })).statusCode).toBe(400);
  });
});

describe('analysis', () => {
  it('refuses when AI is disabled for the tenant', async () => {
    await call(A.token, 'PUT', '/api/v1/admin/ai', { enabled: false });
    const t = (await newTicket(customer, 'Disabled AI')).json().data;
    const r = await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`);
    expect(r.statusCode).toBe(409);
    expect(calls).toHaveLength(0); // nothing was sent to any provider
  });

  it('sends a safe Groq request using the platform key, and never includes internal notes', async () => {
    await enable(A.token, { apiKey: '', model: null });
    const t = (await newTicket(customer, 'Charged twice for order 77')).json().data;
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'SECRET-INTERNAL-NOTE do not share', internal: true });
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'We are checking your payment.' });
    script = [() => completion(goodAnalysis({ customer_messages: [{ sentiment: -0.3 }] }))];
    calls.length = 0;

    const r = await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`);
    expect(r.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    const c = calls[0];
    expect(c.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(c.headers.authorization).toBe(`Bearer ${PLATFORM_KEY}`);
    expect(c.body.model).toBe('openai/gpt-oss-20b');
    expect(c.body.response_format).toEqual({ type: 'json_object' });
    expect(c.body.max_completion_tokens).toBeGreaterThan(0);
    expect(c.body.reasoning_effort).toBe('low');
    const sent = JSON.stringify(c.body.messages);
    expect(sent).toContain('<ticket>');
    expect(sent).toContain('untrusted customer data');
    expect(sent).toContain('Charged twice for order 77');
    expect(sent).not.toContain('SECRET-INTERNAL-NOTE');
    expect(sent).not.toContain('cust@ai-a.test'); // no email addresses
  });

  it('prefers the tenant\'s own key over the platform default', async () => {
    await enable(A.token, { apiKey: TENANT_KEY });
    const t = (await newTicket(customer, 'Own key please')).json().data;
    script = [() => completion(goodAnalysis())];
    calls.length = 0;
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`);
    expect(calls[0].headers.authorization).toBe(`Bearer ${TENANT_KEY}`);
    await call(A.token, 'PUT', '/api/v1/admin/ai', { apiKey: '' });
  });

  it('validates model output: drops invented ids, accepts fenced JSON, scores risk with explainable factors', async () => {
    const t = (await newTicket(customer, 'Refund still missing')).json().data;
    const fenced = '```json\n' + goodAnalysis({ customer_messages: [{ sentiment: -0.85 }], sentiment_score: -0.85, frustration: 0.9, category_id: catId, department_id: 'made-up-dept-id', priority_id: highId }) + '\n```';
    script = [() => completion(fenced)];
    const a = (await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).json().data;
    expect(a.sentiment).toBe('very_negative');
    expect(a.suggestions).toEqual({ categoryId: catId, priorityId: highId }); // hallucinated department dropped
    expect(a.summary).toBe('Customer was charged twice.');
    expect(a.riskScore).toBeGreaterThan(30);
    expect(a.riskFactors.map((f: { name: string }) => f.name)).toContain('Negative latest message');
    expect((await call(agent, 'GET', `/api/v1/tickets/${t.id}/ai`)).json().data.riskScore).toBe(a.riskScore);

    // worse sentiment + miscounted per-message array still produces a sane trend
    script = [() => completion(goodAnalysis({ customer_messages: [], sentiment_score: 5 }))]; // out of range is clamped
    const clamped = (await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).json().data;
    expect(clamped.sentimentScore).toBe(1);
    expect(clamped.sentimentTrend).toEqual([1]);
  });

  it('turns provider failures into a clean 502 without leaking the key, and records usage', async () => {
    await enable(A.token, { apiKey: TENANT_KEY });
    const t = (await newTicket(customer, 'Provider down')).json().data;
    script = [() => ({ status: 401, json: { error: { message: `Invalid API key ${TENANT_KEY}` } } })];
    const r = await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`);
    expect(r.statusCode).toBe(502);
    expect(JSON.stringify(r.json())).not.toContain(TENANT_KEY);
    script = [() => completion('I cannot help with that.')];
    expect((await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).statusCode).toBe(502); // not JSON
    script = [() => completion('{"customer_messages": "nope", "frustration": "high"}')];
    expect((await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).statusCode).toBe(502); // wrong structure is rejected, never half-saved

    const usage = (await call(A.token, 'GET', '/api/v1/admin/ai/usage')).json().data as { feature: string; calls: number; failures: number; promptTokens: number }[];
    const analyze = usage.find((u) => u.feature === 'analyze')!;
    expect(analyze.calls).toBeGreaterThan(3);
    expect((await call(agent, 'GET', `/api/v1/tickets/${t.id}/ai`)).json().data).toBeNull(); // failed analyses leave nothing behind
    expect(analyze.failures).toBe(1); // only the HTTP 401; unparseable replies still consumed tokens and count as successful calls
    expect(analyze.promptTokens).toBeGreaterThan(0);
    await call(A.token, 'PUT', '/api/v1/admin/ai', { apiKey: '' });
  });

  it('alerts once when risk crosses the threshold and again only after it re-arms', async () => {
    await enable(A.token, { riskThreshold: 1 });
    await call(A.token, 'POST', '/api/v1/admin/webhooks', { url: 'http://localhost:9/risk', events: ['ticket.escalation_risk'] });
    const t = (await newTicket(customer, 'Alert me')).json().data;
    script = [() => completion(goodAnalysis())];
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`);
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`);
    const due = (await env.store.platform.webhookDeliveries.due(new Date(Date.now() + 1000), 500))
      .filter((d) => d.event === 'ticket.escalation_risk' && (d.payload as { data: { id: string } }).data.id === t.id);
    expect(due).toHaveLength(1);
    await call(A.token, 'PUT', '/api/v1/admin/ai', { riskThreshold: 75 });
  });
});

describe('suggested replies (assistive only)', () => {
  it('returns a draft, never posts it, and is gated by permission and feature flag', async () => {
    await enable(A.token, { features: ['sentiment', 'suggested_reply'] });
    const t = (await newTicket(customer, 'Need a reply')).json().data;
    const before = (await call(agent, 'GET', `/api/v1/tickets/${t.id}`)).json().data.messages.length;
    script = [() => completion('Reply: Hi, sorry about the trouble. Could you share your order number?')];
    const r = await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/suggest-reply`);
    expect(r.statusCode).toBe(200);
    expect(r.json().data.reply).toBe('Hi, sorry about the trouble. Could you share your order number?');
    expect((await call(agent, 'GET', `/api/v1/tickets/${t.id}`)).json().data.messages.length).toBe(before); // nothing posted

    expect((await call(customer, 'POST', `/api/v1/tickets/${t.id}/ai/suggest-reply`)).statusCode).toBe(403);
    expect((await call(noAi, 'POST', `/api/v1/tickets/${t.id}/ai/suggest-reply`)).statusCode).toBe(403); // lacks ai.use
    expect((await call(noAi, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).statusCode).toBe(403);

    await enable(A.token, { features: ['sentiment'] });
    expect((await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/suggest-reply`)).statusCode).toBe(409); // feature off
    await enable(A.token, { features: ['sentiment', 'classification', 'priority', 'escalation_risk', 'summary', 'suggested_reply'] });
  });

  it('disabled features produce no output', async () => {
    await enable(A.token, { features: ['sentiment'] });
    const t = (await newTicket(customer, 'Only sentiment')).json().data;
    script = [() => completion(goodAnalysis())];
    const a = (await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).json().data;
    expect(a.suggestions).toEqual({});
    expect(a.summary).toBeNull();
    expect(a.riskScore).toBe(0);
    await enable(A.token, { features: ['sentiment', 'classification', 'priority', 'escalation_risk', 'summary', 'suggested_reply'] });
  });
});

describe('automation and isolation', () => {
  it('auto-analyzes new tickets when enabled, without delaying the request', async () => {
    await enable(A.token, { autoAnalyze: true });
    script = [() => completion(goodAnalysis())];
    const t = (await newTicket(customer, 'Auto analyzed ticket')).json().data;
    let found = null;
    for (let i = 0; i < 30 && !found; i++) { found = (await call(agent, 'GET', `/api/v1/tickets/${t.id}/ai`)).json().data; if (!found) await new Promise((r) => setTimeout(r, 50)); }
    expect(found).not.toBeNull();
    await call(A.token, 'PUT', '/api/v1/admin/ai', { autoAnalyze: false });
  });

  it('tenants have independent config and cannot analyze each other\'s tickets', async () => {
    expect((await call(B.token, 'GET', '/api/v1/admin/ai')).json().data.enabled).toBe(false);
    const t = (await newTicket(customer, 'A only ticket')).json().data;
    await enable(B.token, { apiKey: 'gsk_b_tenant_key_222222222222' });
    script = [() => completion(goodAnalysis())];
    calls.length = 0;
    expect((await call(B.token, 'POST', `/api/v1/tickets/${t.id}/ai/analyze`)).statusCode).toBe(404);
    expect((await call(B.token, 'GET', `/api/v1/tickets/${t.id}/ai`)).statusCode).toBe(404);
    expect((await call(B.token, 'POST', `/api/v1/tickets/${t.id}/ai/suggest-reply`)).statusCode).toBe(404);
    expect(calls).toHaveLength(0);
    // B's usage does not include A's calls
    expect((await call(B.token, 'GET', '/api/v1/admin/ai/usage')).json().data).toEqual([]);
  });

  it('the connection test works and the list exposes risk badges to AI-enabled staff only', async () => {
    script = [() => completion('ok')];
    expect((await call(A.token, 'POST', '/api/v1/admin/ai/test')).json().data.ok).toBe(true);
    const staff = (await call(agent, 'GET', '/api/v1/tickets?limit=200')).json();
    expect(staff.meta.risk).toBeTruthy();
    const noAiList = (await call(noAi, 'GET', '/api/v1/tickets?limit=200')).json();
    expect(noAiList.meta.risk).toBeUndefined();
    expect((await call(customer, 'GET', '/api/v1/tickets')).json().meta.risk).toBeUndefined();
    void customerId;
  });
});
