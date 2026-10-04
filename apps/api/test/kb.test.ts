import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiFetch } from '@cs/core';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

interface Call { url: string; body: Record<string, any> }
const calls: Call[] = [];
let chatReply = () => 'You can reset it from the sign in page [1].';
let embedMode: 'ok' | 'fail' = 'ok';
const chatText = () => calls.filter((c) => c.url.endsWith('/chat/completions'));
const embedCalls = () => calls.filter((c) => c.url.endsWith('/embeddings'));

/** Tiny deterministic embedder: hashes each word into 8 dimensions. */
const embedOne = (t: string) => {
  const v = new Array(8).fill(0);
  for (const w of t.toLowerCase().split(/\W+/).filter(Boolean)) { let h = 0; for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 8; v[h] += 1; }
  return v;
};
const fakeFetch: AiFetch = async (url, init) => {
  const body = JSON.parse(init.body);
  calls.push({ url, body });
  const reply = (json: unknown, status = 200) => ({ ok: status < 400, status, json: async () => json, text: async () => JSON.stringify(json) });
  if (url.endsWith('/embeddings')) {
    if (embedMode === 'fail') return reply({ error: { message: 'embedding backend down' } }, 500);
    const inputs: string[] = body.input;
    return reply({ data: inputs.map((t, index) => ({ index, embedding: embedOne(t) })), usage: { prompt_tokens: inputs.length * 5 }, model: body.model });
  }
  return reply({ choices: [{ message: { content: chatReply() } }], usage: { prompt_tokens: 100, completion_tokens: 30 }, model: 'openai/gpt-oss-20b' });
};

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let editor: string, customer: string, agent: string, outsider: string, bEditor: string;

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });
async function user(admin: typeof A, slug: string, email: string, role: string, permissions: string[]) {
  const r = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: role, permissions })).json().data;
  await call(admin.token, 'POST', '/api/v1/admin/users', { email, name: role, password: PASSWORD, roleIds: [r.id] });
  return (await login(env, email, slug)).token;
}
const newArticle = async (token: string, title: string, body: string, extra: object = {}) =>
  (await call(token, 'POST', '/api/v1/admin/kb/articles', { title, body, ...extra })).json().data;
const publish = (token: string, id: string) => call(token, 'POST', `/api/v1/admin/kb/articles/${id}/publish`, {});
const list = async (token: string, qs = '') => (await call(token, 'GET', `/api/v1/kb/articles${qs}`)).json();
const ids = (r: { data: { id: string }[] }) => r.data.map((a) => a.id);
const enableAi = (token: string, extra: object = {}) =>
  call(token, 'PUT', '/api/v1/admin/ai', { enabled: true, provider: 'groq', apiKey: 'gsk_test_key_for_kb_tests_0000', features: ['sentiment', 'knowledge_search', 'suggested_reply'], ...extra });

beforeAll(async () => {
  env = await makeEnv({ aiFetch: fakeFetch });
  A = await makeTenant(env, 'kb-a');
  B = await makeTenant(env, 'kb-b');
  editor = await user(A, 'kb-a', 'ed@kb-a.test', 'Editor', ['kb.manage', 'kb.read', 'kb.read_internal', 'kb.ask']);
  customer = await user(A, 'kb-a', 'cu@kb-a.test', 'Customer', ['kb.read', 'kb.ask', 'tickets.create', 'tickets.view_own']);
  agent = await user(A, 'kb-a', 'ag@kb-a.test', 'Agent', ['kb.read', 'kb.read_internal', 'kb.ask', 'tickets.view_all', 'tickets.reply', 'ai.use']);
  outsider = await user(A, 'kb-a', 'out@kb-a.test', 'No KB', ['tickets.create']);
  bEditor = await user(B, 'kb-b', 'ed@kb-b.test', 'Editor', ['kb.manage', 'kb.read', 'kb.ask']);
});
afterAll(() => env.close());

describe('authoring lifecycle', () => {
  it('drafts are invisible to readers; publishing makes them findable; republishing is explicit', async () => {
    const a = await newArticle(editor, 'Reset your password', '# Reset\n\nUse the forgot password link on the sign in page to reset your password.', { tags: ['Account', 'login', 'account'] });
    expect(a).toMatchObject({ status: 'draft', currentVersion: 1, slug: 'reset-your-password', tags: ['account', 'login'] });

    expect(ids(await list(customer))).not.toContain(a.id);
    expect((await call(customer, 'GET', `/api/v1/kb/articles/${a.id}`)).statusCode).toBe(404);
    expect(ids(await list(customer, '?q=password'))).toEqual([]);

    expect((await publish(editor, a.id)).statusCode).toBe(200);
    expect(ids(await list(customer))).toContain(a.id);
    expect(ids(await list(customer, '?q=reset%20password'))).toEqual([a.id]);
    expect(ids(await list(customer, '?tag=login'))).toEqual([a.id]);
    const read = (await call(customer, 'GET', '/api/v1/kb/articles/reset-your-password')).json().data; // by slug
    expect(read.body).toContain('forgot password link');
    expect(read.status).toBeUndefined(); // internals are not exposed to readers

    // edit after publishing: readers keep seeing the published version until it is republished
    const edited = (await call(editor, 'PATCH', `/api/v1/admin/kb/articles/${a.id}`, { body: '# Reset\n\nUse the new self-service portal to recover your account.', note: 'new portal' })).json().data;
    expect(edited).toMatchObject({ currentVersion: 2, publishedVersion: 1, hasUnpublishedChanges: true });
    expect((await call(customer, 'GET', `/api/v1/kb/articles/${a.id}`)).json().data.body).toContain('forgot password link');
    expect(ids(await list(customer, '?q=portal'))).toEqual([]);
    expect(ids(await list(customer, '?q=forgot'))).toEqual([a.id]);

    await publish(editor, a.id);
    expect((await call(customer, 'GET', `/api/v1/kb/articles/${a.id}`)).json().data.body).toContain('self-service portal');
    expect(ids(await list(customer, '?q=portal'))).toEqual([a.id]);
    expect(ids(await list(customer, '?q=forgot'))).toEqual([]);
  });

  it('keeps history, restores old versions as new drafts, and archiving removes the article from search', async () => {
    const a = await newArticle(editor, 'Store opening hours', 'We open at nine.');
    await publish(editor, a.id);
    await call(editor, 'PATCH', `/api/v1/admin/kb/articles/${a.id}`, { body: 'We open at ten.' });
    const detail = (await call(editor, 'GET', `/api/v1/admin/kb/articles/${a.id}`)).json().data;
    expect(detail.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect((await call(editor, 'GET', `/api/v1/admin/kb/articles/${a.id}/versions/1`)).json().data.body).toBe('We open at nine.');

    const restored = (await call(editor, 'POST', `/api/v1/admin/kb/articles/${a.id}/restore`, { version: 1 })).json().data;
    expect(restored).toMatchObject({ currentVersion: 3, body: 'We open at nine.' });
    expect((await call(editor, 'GET', `/api/v1/admin/kb/articles/${a.id}/versions/3`)).json().data.note).toBe('Restored from version 1');
    expect((await call(editor, 'POST', `/api/v1/admin/kb/articles/${a.id}/restore`, { version: 99 })).statusCode).toBe(404);

    const arch = await call(editor, 'POST', `/api/v1/admin/kb/articles/${a.id}/archive`, {});
    expect(arch.json().data.status).toBe('archived');
    expect(ids(await list(customer, '?q=opening%20hours'))).toEqual([]);
    expect(ids(await list(customer))).not.toContain(a.id);
    expect((await call(customer, 'GET', `/api/v1/kb/articles/${a.id}`)).statusCode).toBe(404);
    const archivedForEditors = (await call(editor, 'GET', '/api/v1/admin/kb/articles?status=archived')).json();
    expect(ids(archivedForEditors)).toContain(a.id);
  });

  it('validates input, makes unique slugs and refuses to publish an empty article', async () => {
    const one = await newArticle(editor, 'Same title', 'a');
    const two = await newArticle(editor, 'Same title', 'b');
    expect(two.slug).toBe(`${one.slug}-2`);
    expect((await call(editor, 'POST', '/api/v1/admin/kb/articles', { title: 'x', body: 'y' })).statusCode).toBe(400);
    expect((await call(editor, 'POST', '/api/v1/admin/kb/articles', { title: 'Valid title', body: 'y', categoryId: crypto.randomUUID() })).statusCode).toBe(400);
    expect((await call(editor, 'POST', '/api/v1/admin/kb/articles', { title: 'Valid title', body: 'y', visibility: 'secret' })).statusCode).toBe(400);
    const empty = await newArticle(editor, 'Nothing here yet', '');
    expect((await publish(editor, empty.id)).statusCode).toBe(400);
    expect((await call(editor, 'DELETE', `/api/v1/admin/kb/articles/${two.id}`)).statusCode).toBe(200);
    expect((await call(editor, 'GET', `/api/v1/admin/kb/articles/${two.id}`)).statusCode).toBe(404);
  });
});

describe('access control', () => {
  it('staff-only articles never reach customers, and changing visibility takes effect immediately', async () => {
    const pub = await newArticle(editor, 'Warranty periods', 'Warranty lasts twelve months from purchase.');
    const internal = await newArticle(editor, 'Warranty escalation playbook', 'Warranty claims over limit go to the duty manager.', { visibility: 'internal' });
    await publish(editor, pub.id); await publish(editor, internal.id);

    expect(ids(await list(customer, '?q=warranty'))).toEqual([pub.id]);
    expect(ids(await list(agent, '?q=warranty')).sort()).toEqual([pub.id, internal.id].sort());
    expect((await call(customer, 'GET', `/api/v1/kb/articles/${internal.id}`)).statusCode).toBe(404);
    expect((await call(agent, 'GET', `/api/v1/kb/articles/${internal.id}`)).statusCode).toBe(200);

    // flip public -> internal on a published article: hidden at once, no republish needed
    await call(editor, 'PATCH', `/api/v1/admin/kb/articles/${pub.id}`, { visibility: 'internal' });
    expect((await call(customer, 'GET', `/api/v1/kb/articles/${pub.id}`)).statusCode).toBe(404);
    expect(ids(await list(customer, '?q=warranty'))).toEqual([]);
    expect((await call(editor, 'GET', `/api/v1/admin/kb/articles/${pub.id}`)).json().data.currentVersion).toBe(1); // metadata change made no new version
    await call(editor, 'PATCH', `/api/v1/admin/kb/articles/${pub.id}`, { visibility: 'public' });
    expect(ids(await list(customer, '?q=warranty'))).toEqual([pub.id]);
  });

  it('enforces permissions on every route', async () => {
    expect((await call(outsider, 'GET', '/api/v1/kb/articles')).statusCode).toBe(403);
    expect((await call(outsider, 'GET', '/api/v1/kb/categories')).statusCode).toBe(403);
    expect((await call(customer, 'POST', '/api/v1/admin/kb/articles', { title: 'Hacked', body: 'x' })).statusCode).toBe(403);
    expect((await call(agent, 'GET', '/api/v1/admin/kb/articles')).statusCode).toBe(403);
    expect((await call(customer, 'POST', '/api/v1/admin/kb/reindex', {})).statusCode).toBe(403);
    expect((await call(outsider, 'POST', '/api/v1/kb/ask', { question: 'how do I reset it' })).statusCode).toBe(403);
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/kb/articles' })).statusCode).toBe(401);
  });

  it('categories: counts show only what the reader may see; loops and in-use deletes are rejected', async () => {
    const parent = (await call(editor, 'POST', '/api/v1/admin/kb/categories', { name: 'Orders' })).json().data;
    const child = (await call(editor, 'POST', '/api/v1/admin/kb/categories', { name: 'Returns', parentId: parent.id })).json().data;
    expect((await call(editor, 'POST', '/api/v1/admin/kb/categories', { name: 'orders' })).statusCode).toBe(409);
    expect((await call(editor, 'PATCH', `/api/v1/admin/kb/categories/${parent.id}`, { parentId: child.id })).statusCode).toBe(400);
    const a = await newArticle(editor, 'Return an item', 'Items can be returned within thirty days.', { categoryId: child.id });
    const hidden = await newArticle(editor, 'Return fraud checks', 'Staff only fraud checks for returns.', { categoryId: child.id, visibility: 'internal' });
    await publish(editor, a.id); await publish(editor, hidden.id);
    const asCustomer = (await call(customer, 'GET', '/api/v1/kb/categories')).json().data.find((c: { id: string }) => c.id === child.id);
    const asAgent = (await call(agent, 'GET', '/api/v1/kb/categories')).json().data.find((c: { id: string }) => c.id === child.id);
    expect(asCustomer.count).toBe(1);
    expect(asAgent.count).toBe(2);
    expect(ids(await list(customer, `?category=${child.id}`))).toEqual([a.id]);
    expect((await call(editor, 'DELETE', `/api/v1/admin/kb/categories/${child.id}`)).statusCode).toBe(409);
    expect((await call(editor, 'DELETE', `/api/v1/admin/kb/categories/${parent.id}`)).statusCode).toBe(409);
  });

  it('keeps tenants apart', async () => {
    const a = await newArticle(editor, 'Tenant A secret process', 'Only tenant A knows the zebra procedure.');
    await publish(editor, a.id);
    await call(bEditor, 'POST', '/api/v1/admin/kb/articles', { title: 'Tenant B guide', body: 'Tenant B zebra notes.' });
    expect((await call(bEditor, 'GET', `/api/v1/kb/articles/${a.id}`)).statusCode).toBe(404);
    expect((await call(bEditor, 'GET', `/api/v1/kb/articles/${a.slug}`)).statusCode).toBe(404);
    expect((await call(bEditor, 'GET', `/api/v1/admin/kb/articles/${a.id}`)).statusCode).toBe(404);
    expect((await call(bEditor, 'PATCH', `/api/v1/admin/kb/articles/${a.id}`, { title: 'Hijacked' })).statusCode).toBe(404);
    expect((await call(bEditor, 'POST', `/api/v1/admin/kb/articles/${a.id}/publish`, {})).statusCode).toBe(404);
    expect((await call(bEditor, 'DELETE', `/api/v1/admin/kb/articles/${a.id}`)).statusCode).toBe(404);
    expect(ids(await list(bEditor, '?q=zebra'))).toEqual([]); // B has nothing published, and never sees A's
    const aCat = (await call(editor, 'POST', '/api/v1/admin/kb/categories', { name: 'A only' })).json().data;
    expect((await call(bEditor, 'POST', '/api/v1/admin/kb/articles', { title: 'Cross ref', body: 'x', categoryId: aCat.id })).statusCode).toBe(400);
    expect((await call(editor, 'GET', `/api/v1/admin/kb/articles/${a.id}`)).json().data.title).toBe('Tenant A secret process');
  });
});

describe('grounded answers', () => {
  beforeAll(async () => {
    await enableAi(A.token);
    const a = await newArticle(editor, 'Gift card balance', '# Checking a balance\n\nOpen the account page and choose gift cards to see your gift card balance. Balances never expire and update within a minute of a purchase.');
    const draft = await newArticle(editor, 'Unreleased loyalty programme', 'The loyalty programme launches next quarter with double points.');
    const internal = await newArticle(editor, 'Gift card balance adjustments', 'Agents can force a gift card balance adjustment from the admin console.', { visibility: 'internal' });
    await publish(editor, a.id); await publish(editor, internal.id); void draft;
  });
  const sources = () => JSON.stringify(chatText().at(-1)?.body.messages ?? []);

  it('answers only from permitted articles, cites them, and never sends staff-only or draft content to a customer\'s question', async () => {
    calls.length = 0; chatReply = () => 'Open the account page, choose gift cards and you will see your balance [1].';
    const r = await call(customer, 'POST', '/api/v1/kb/ask', { question: 'How do I check my gift card balance?' });
    expect(r.statusCode).toBe(200);
    const d = r.json().data;
    expect(d.grounded).toBe(true);
    expect(d.answer).toContain('[1]');
    expect(d.sources.map((s: { title: string }) => s.title)).toEqual(['Gift card balance']);
    expect(chatText()).toHaveLength(1);
    const prompt = sources();
    expect(prompt).toContain('<sources>');
    expect(prompt).toContain('gift cards');
    expect(prompt).not.toContain('force a gift card balance adjustment'); // internal
    expect(prompt).not.toContain('loyalty'); // draft
    expect(prompt).toContain('untrusted data');

    // an agent may be answered from staff-only articles too
    calls.length = 0; chatReply = () => 'Agents can use the adjustment [1][2].';
    const staff = (await call(agent, 'POST', '/api/v1/kb/ask', { question: 'gift card balance adjustment for agents' })).json().data;
    expect(sources()).toContain('force a gift card balance adjustment');
    expect(staff.sources.length).toBe(2);
  });

  it('drops invented citations and falls back to related articles when the model cites nothing', async () => {
    chatReply = () => 'Use the account page [1]. Also see [7] and [42].';
    const a = (await call(customer, 'POST', '/api/v1/kb/ask', { question: 'check gift card balance account page' })).json().data;
    expect(a.answer).toContain('[1]');
    expect(a.answer).not.toMatch(/\[7\]|\[42\]/);
    chatReply = () => 'I think you should try the account page.';
    const b = (await call(customer, 'POST', '/api/v1/kb/ask', { question: 'check gift card balance account page' })).json().data;
    expect(b.grounded).toBe(false);
    expect(b.sources.map((s: { title: string }) => s.title)).toEqual(['Gift card balance']);
  });

  it('does not call the model at all when nothing relevant is found', async () => {
    calls.length = 0;
    const r = (await call(customer, 'POST', '/api/v1/kb/ask', { question: 'what is the airspeed velocity of an unladen swallow' })).json().data;
    expect(chatText()).toHaveLength(0);
    expect(r).toMatchObject({ grounded: false, sources: [], model: null });
    expect(r.answer).toMatch(/could not find/i);
  });

  it('is gated by AI settings, the feature flag and input limits', async () => {
    expect((await call(customer, 'POST', '/api/v1/kb/ask', { question: 'hi' })).statusCode).toBe(400);
    expect((await call(customer, 'POST', '/api/v1/kb/ask', { question: 'x'.repeat(501) })).statusCode).toBe(400);
    await call(A.token, 'PUT', '/api/v1/admin/ai', { features: ['sentiment'] });
    expect((await call(customer, 'POST', '/api/v1/kb/ask', { question: 'How do I check my gift card balance?' })).statusCode).toBe(409);
    await call(A.token, 'PUT', '/api/v1/admin/ai', { features: ['sentiment', 'knowledge_search', 'suggested_reply'], enabled: false });
    expect((await call(customer, 'POST', '/api/v1/kb/ask', { question: 'How do I check my gift card balance?' })).statusCode).toBe(409);
    expect((await call(bEditor, 'POST', '/api/v1/kb/ask', { question: 'How do I check my gift card balance?' })).statusCode).toBe(409); // tenant B never enabled AI
    await enableAi(A.token);
  });

  it('turns provider failures into a clean 502 and does not hide them as an answer', async () => {
    const real = chatReply;
    chatReply = () => { throw new Error('upstream exploded'); };
    const r = await call(customer, 'POST', '/api/v1/kb/ask', { question: 'How do I check my gift card balance?' });
    chatReply = real;
    expect(r.statusCode).toBe(502);
    expect(JSON.stringify(r.json())).not.toContain('gsk_test_key');
  });
});

describe('help articles in the agent workflow', () => {
  it('suggests articles for a ticket and grounds drafted replies in them (without staff-only content for agents who cannot read it)', async () => {
    const t = (await call(customer, 'POST', '/api/v1/tickets', { subject: 'Cannot see my gift card balance', description: 'The account page shows nothing for my gift card balance.' })).json().data;
    const sug = (await call(agent, 'GET', `/api/v1/tickets/${t.id}/kb`)).json().data;
    expect(sug.map((s: { title: string }) => s.title)).toContain('Gift card balance');

    calls.length = 0; chatReply = () => 'Hello, please open the account page and choose gift cards.';
    const r = await call(agent, 'POST', `/api/v1/tickets/${t.id}/ai/suggest-reply`);
    expect(r.statusCode).toBe(200);
    const prompt = JSON.stringify(chatText().at(-1)!.body.messages);
    expect(prompt).toContain('<knowledge>');
    expect(prompt).toContain('Gift card balance');

    const plain = await user(A, 'kb-a', 'plain@kb-a.test', 'Plain Agent', ['kb.read', 'tickets.view_all', 'tickets.reply', 'ai.use']);
    calls.length = 0;
    await call(plain, 'POST', `/api/v1/tickets/${t.id}/ai/suggest-reply`);
    expect(JSON.stringify(chatText().at(-1)!.body.messages)).not.toContain('force a gift card balance adjustment');
    expect((await call(customer, 'GET', `/api/v1/tickets/${t.id}/kb`)).statusCode).toBe(403);
  });
});

describe('embeddings (optional hybrid search)', () => {
  it('embeds chunks at publish time, uses the query vector, and falls back to keywords if the embedder fails', async () => {
    await enableAi(A.token, { embeddingModel: 'test-embed-small' });
    calls.length = 0; embedMode = 'ok';
    const a = await newArticle(editor, 'Terminate your subscription', 'You can terminate or cancel your subscription from the billing page at any time.');
    const pub = await publish(editor, a.id);
    expect(pub.json().data.index).toMatchObject({ embedded: true, warning: null });
    expect(embedCalls().length).toBe(1);
    expect(embedCalls()[0].body.model).toBe('test-embed-small');
    // articles published before embeddings were switched on still lack vectors until a reindex
    expect(await env.store.forTenant(A.tenant.id).kb.chunks.countMissingEmbeddings()).toBeGreaterThan(0);

    const before = embedCalls().length;
    expect(ids(await list(customer, '?q=cancel%20subscription'))).toContain(a.id);
    expect(embedCalls().length).toBe(before + 1); // the question was embedded

    embedMode = 'fail';
    const b = await newArticle(editor, 'Billing page tour', 'The billing page lists invoices and payment methods.');
    const failed = await publish(editor, b.id);
    expect(failed.statusCode).toBe(200); // publishing still works
    expect(failed.json().data.index.embedded).toBe(false);
    expect(failed.json().data.index.warning).toMatch(/keywords only/);
    expect(ids(await list(customer, '?q=invoices'))).toContain(b.id); // keyword search is unaffected
    expect(ids(await list(customer, '?q=cancel%20subscription'))).toContain(a.id); // query embedding failure falls back too

    embedMode = 'ok';
    const re = (await call(editor, 'POST', '/api/v1/admin/kb/reindex', {})).json().data;
    expect(re.articles).toBeGreaterThan(2);
    expect(re.embedded).toBe(re.chunks);
    expect(await env.store.forTenant(A.tenant.id).kb.chunks.countMissingEmbeddings()).toBe(0);
    const usage = (await call(A.token, 'GET', '/api/v1/admin/ai/usage')).json().data as { feature: string; calls: number; failures: number }[];
    expect(usage.find((u) => u.feature === 'embed')).toMatchObject({ failures: expect.any(Number) });
  });
});

describe('events and audit', () => {
  it('queues a webhook when an article is published and records authoring in the audit log', async () => {
    const hook = (await call(A.token, 'POST', '/api/v1/admin/webhooks', { url: 'http://localhost:9/kb', events: ['kb.article_published'] })).json().data;
    const a = await newArticle(editor, 'Webhook announced article', 'Some useful content.');
    await publish(editor, a.id);
    const due = await env.store.platform.webhookDeliveries.due(new Date(Date.now() + 1000), 500);
    expect(due.some((d) => d.webhookId === hook.id && d.event === 'kb.article_published' && (d.payload as { data: { id: string } }).data.id === a.id)).toBe(true);
    const actions = ((await call(A.token, 'GET', '/api/v1/admin/audit-logs?limit=200')).json().data as { action: string }[]).map((x) => x.action);
    for (const k of ['kb.create', 'kb.update', 'kb.publish', 'kb.archive', 'kb.restore', 'kb.reindex', 'kb.ask']) expect(actions).toContain(k);
  });
});
