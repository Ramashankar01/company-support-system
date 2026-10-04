import { describe, expect, it } from 'vitest';
import { AiProviderError, OpenAICompatibleProvider, extractJson } from '../src/ai/provider';
import { escalationRisk, labelFor, type RiskInput } from '../src/ai/risk';

const calm: RiskInput = { sentimentTrend: [0.4, 0.5], frustration: 0, customerMessages: 2, waitingOnUs: false, hoursWaiting: 0, slaBreached: false, slaWarned: false, reopens: 0, previousEscalations: 0, priorityWeight: 0.25, ageHours: 2 };

describe('escalation risk', () => {
  it('is low for a calm ticket and high for an angry, ignored, SLA-breached one', () => {
    const low = escalationRisk(calm);
    const angry = escalationRisk({ ...calm, sentimentTrend: [0.3, -0.4, -0.9], frustration: 0.95, customerMessages: 5, waitingOnUs: true, hoursWaiting: 30, slaBreached: true, reopens: 2, previousEscalations: 1, priorityWeight: 1, ageHours: 80 });
    expect(low.score).toBeLessThan(15);
    expect(low.level).toBe('low');
    expect(angry.score).toBeGreaterThan(85);
    expect(angry.level).toBe('high');
    expect(angry.factors[0].contribution).toBeGreaterThanOrEqual(angry.factors[angry.factors.length - 1].contribution); // sorted, explainable
  });

  it('rises monotonically as each risk factor worsens', () => {
    const base = escalationRisk(calm).score;
    expect(escalationRisk({ ...calm, sentimentTrend: [0.4, -0.5] }).score).toBeGreaterThan(base);
    expect(escalationRisk({ ...calm, frustration: 0.8 }).score).toBeGreaterThan(base);
    expect(escalationRisk({ ...calm, slaBreached: true }).score).toBeGreaterThan(escalationRisk({ ...calm, slaWarned: true }).score);
    expect(escalationRisk({ ...calm, reopens: 2 }).score).toBeGreaterThan(base);
    expect(escalationRisk({ ...calm, waitingOnUs: true, hoursWaiting: 20 }).score).toBeGreaterThan(base);
  });

  it('handles empty histories and maps scores to labels', () => {
    expect(escalationRisk({ ...calm, sentimentTrend: [] }).score).toBeGreaterThanOrEqual(0);
    expect([-0.9, -0.4, 0, 0.4, 0.9].map(labelFor)).toEqual(['very_negative', 'negative', 'neutral', 'positive', 'very_positive']);
  });
});

describe('extractJson', () => {
  it('parses plain, fenced and prose-wrapped JSON, including braces inside strings', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":{"b":2}}\n```')).toEqual({ a: { b: 2 } });
    expect(extractJson('Sure! Here you go: {"s":"a } brace","n":3} hope it helps')).toEqual({ s: 'a } brace', n: 3 });
  });
  it('rejects non-JSON, truncated and malformed output', () => {
    expect(() => extractJson('no json here')).toThrow(AiProviderError);
    expect(() => extractJson('{"a": 1')).toThrow(AiProviderError);
    expect(() => extractJson('{a: 1}')).toThrow(AiProviderError);
  });
});

describe('OpenAI-compatible provider', () => {
  const ok = (content: string) => async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 3, completion_tokens: 4 } }), text: async () => '' });

  it('builds the request per vendor dialect and reports token usage', async () => {
    const seen: any[] = [];
    const mk = (id: string, model: string) => new OpenAICompatibleProvider({ id, baseUrl: 'https://x.test/v1/', model, apiKey: 'k', fetchFn: async (u, i) => { seen.push({ u, body: JSON.parse(i.body), h: i.headers }); return ok('hi')(); } });
    const r = await mk('groq', 'openai/gpt-oss-20b').complete({ messages: [{ role: 'user', content: 'x' }], temperature: 0.1, maxTokens: 50, json: true });
    await mk('openai', 'gpt-x').complete({ messages: [{ role: 'user', content: 'x' }], temperature: 0.1, maxTokens: 50 });
    expect(r).toMatchObject({ text: 'hi', promptTokens: 3, completionTokens: 4 });
    expect(seen[0].u).toBe('https://x.test/v1/chat/completions');
    expect(seen[0].body.max_completion_tokens).toBe(50);
    expect(seen[0].body.reasoning_effort).toBe('low');
    expect(seen[1].body.max_tokens).toBe(50);
    expect(seen[1].body.reasoning_effort).toBeUndefined();
    expect(seen[1].body.response_format).toBeUndefined();
  });

  it('omits the Authorization header when no key is configured (e.g. local Ollama)', async () => {
    let headers: Record<string, string> = {};
    await new OpenAICompatibleProvider({ id: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama', fetchFn: async (_u, i) => { headers = i.headers; return ok('hi')(); } })
      .complete({ messages: [], temperature: 0, maxTokens: 10 });
    expect(headers.authorization).toBeUndefined();
  });

  it('scrubs the key from errors, handles empty replies and timeouts', async () => {
    const key = 'sk-very-secret-key';
    const failing = new OpenAICompatibleProvider({ id: 'openai', baseUrl: 'https://x.test', model: 'm', apiKey: key, fetchFn: async () => ({ ok: false, status: 401, json: async () => ({ error: { message: `bad key ${key}` } }), text: async () => '' }) });
    await expect(failing.complete({ messages: [], temperature: 0, maxTokens: 10 })).rejects.toThrow(/HTTP 401/);
    await failing.complete({ messages: [], temperature: 0, maxTokens: 10 }).catch((e) => expect(e.message).not.toContain(key));

    const empty = new OpenAICompatibleProvider({ id: 'openai', baseUrl: 'https://x.test', model: 'm', fetchFn: ok('   ') });
    await expect(empty.complete({ messages: [], temperature: 0, maxTokens: 10 })).rejects.toThrow(/empty/);

    const slow = new OpenAICompatibleProvider({ id: 'openai', baseUrl: 'https://x.test', model: 'm', timeoutMs: 20, fetchFn: (_u, i) => new Promise((_res, rej) => i.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))) });
    await expect(slow.complete({ messages: [], temperature: 0, maxTokens: 10 })).rejects.toThrow(/timed out/);
  });
});
