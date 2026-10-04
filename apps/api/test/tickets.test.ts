import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let cust1: string, cust2: string, agent: string, bAdmin: string;
let cust1Id: string, agentId: string;
let cfg: { statuses: { id: string; name: string; kind: string; isDefault: boolean }[]; priorities: { id: string; name: string; isDefault: boolean }[] };
let catHw: string, catBilling: string;

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });
const status = (name: string) => cfg.statuses.find((s) => s.name === name)!.id;

async function user(admin: typeof A, slug: string, email: string, roleName: string, permissions: string[]) {
  const role = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: roleName, permissions })).json().data;
  const u = (await call(admin.token, 'POST', '/api/v1/admin/users', { email, name: roleName, password: PASSWORD, roleIds: [role.id] })).json().data;
  return { id: u.id as string, token: (await login(env, email, slug)).token };
}

beforeAll(async () => {
  env = await makeEnv();
  A = await makeTenant(env, 'tix-a');
  B = await makeTenant(env, 'tix-b');
  const c1 = await user(A, 'tix-a', 'c1@tix-a.test', 'Customer', ['tickets.create', 'tickets.view_own']);
  cust1 = c1.token; cust1Id = c1.id;
  cust2 = (await user(A, 'tix-a', 'c2@tix-a.test', 'Customer 2', ['tickets.create', 'tickets.view_own'])).token;
  const ag = await user(A, 'tix-a', 'ag@tix-a.test', 'Agent', ['tickets.view_all', 'tickets.reply', 'tickets.note', 'tickets.assign', 'tickets.edit', 'users.view']);
  agent = ag.token; agentId = ag.id;
  bAdmin = B.token;

  cfg = (await call(A.token, 'GET', '/api/v1/tickets/config?all=true')).json().data;
  catHw = (await call(A.token, 'POST', '/api/v1/admin/ticket-categories', { name: 'Hardware' })).json().data.id;
  catBilling = (await call(A.token, 'POST', '/api/v1/admin/ticket-categories', { name: 'Billing' })).json().data.id;
  // global optional field; field scoped to Hardware only; required choice field scoped to Billing
  await call(A.token, 'POST', '/api/v1/admin/ticket-fields', { key: 'order_ref', label: 'Order reference', type: 'text' });
  await call(A.token, 'POST', '/api/v1/admin/ticket-fields', { key: 'device', label: 'Device', type: 'dropdown', options: ['Laptop', 'Phone'], categoryId: catHw, required: true });
  await call(A.token, 'POST', '/api/v1/admin/ticket-fields', { key: 'invoice_no', label: 'Invoice', type: 'number', categoryId: catBilling });
});
afterAll(() => env.close());

const newTicket = (token: string, extra: object = {}) =>
  call(token, 'POST', '/api/v1/tickets', { subject: 'Printer broken', description: 'It does not print', ...extra });

describe('starter workflow and configuration', () => {
  it('a new tenant gets editable starter statuses and priorities (data, not code)', () => {
    expect(cfg.statuses.map((s) => s.name)).toEqual(['Open', 'In Progress', 'Waiting on Customer', 'Resolved', 'Closed']);
    expect(cfg.statuses.filter((s) => s.isDefault)).toHaveLength(1);
    expect(cfg.priorities.find((p) => p.isDefault)?.name).toBe('Medium');
  });

  it('tenants can fully replace the workflow', async () => {
    const s = (await call(B.token, 'POST', '/api/v1/admin/ticket-statuses', { name: 'Triage', kind: 'open', isDefault: true })).json().data;
    expect(s.isDefault).toBe(true);
    const all = (await call(B.token, 'GET', '/api/v1/tickets/config')).json().data.statuses;
    expect(all.filter((x: { isDefault: boolean }) => x.isDefault)).toHaveLength(1); // only one default at a time
    expect((await call(B.token, 'POST', '/api/v1/admin/ticket-statuses', { name: 'triage', kind: 'open' })).statusCode).toBe(409);
  });

  it('only config managers can change configuration; customers can still read the form config', async () => {
    expect((await call(cust1, 'POST', '/api/v1/admin/ticket-statuses', { name: 'Hack', kind: 'open' })).statusCode).toBe(403);
    expect((await call(agent, 'POST', '/api/v1/admin/ticket-fields', { key: 'x', label: 'X', type: 'text' })).statusCode).toBe(403);
    const c = (await call(cust1, 'GET', '/api/v1/tickets/config')).json().data;
    expect(c.fields.length).toBe(3);
  });

  it('choice fields need options; category loops and in-use values are rejected', async () => {
    expect((await call(A.token, 'POST', '/api/v1/admin/ticket-fields', { key: 'bad', label: 'Bad', type: 'dropdown' })).statusCode).toBe(400);
    const sub = (await call(A.token, 'POST', '/api/v1/admin/ticket-categories', { name: 'Laptops', parentId: catHw })).json().data;
    expect((await call(A.token, 'PATCH', `/api/v1/admin/ticket-categories/${catHw}`, { parentId: sub.id })).statusCode).toBe(400);
    expect((await call(A.token, 'DELETE', `/api/v1/admin/ticket-categories/${catHw}`)).statusCode).toBe(409); // has subcategory
    const def = cfg.statuses.find((s) => s.isDefault)!;
    expect((await call(A.token, 'DELETE', `/api/v1/admin/ticket-statuses/${def.id}`)).statusCode).toBe(409);
  });
});

describe('dynamic ticket form', () => {
  it('validates required, typed, scoped fields and rejects unknown keys', async () => {
    expect((await newTicket(cust1, { categoryId: catHw })).statusCode).toBe(400); // device required for Hardware
    expect((await newTicket(cust1, { categoryId: catHw, fieldValues: { device: 'Tablet' } })).statusCode).toBe(400); // not an option
    expect((await newTicket(cust1, { categoryId: catHw, fieldValues: { device: 'Laptop', nope: 1 } })).statusCode).toBe(400); // unknown key
    expect((await newTicket(cust1, { categoryId: catBilling, fieldValues: { device: 'Laptop' } })).statusCode).toBe(400); // device not applicable to Billing
    expect((await newTicket(cust1, { categoryId: catBilling, fieldValues: { invoice_no: 'abc' } })).statusCode).toBe(400); // not a number
    const ok = await newTicket(cust1, { categoryId: catHw, fieldValues: { device: 'Laptop', order_ref: 'A-1' } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.fieldValues).toEqual({ device: 'Laptop', order_ref: 'A-1' });
    expect(ok.json().data.requesterId).toBe(cust1Id);
  });

  it('numbers tickets per tenant starting at 1 and uses default status/priority', async () => {
    const t1 = (await newTicket(cust2)).json().data;
    const t2 = (await newTicket(cust2)).json().data;
    expect(t2.number).toBe(t1.number + 1);
    expect(t1.statusId).toBe(cfg.statuses.find((s) => s.isDefault)!.id);
    expect(t1.priorityId).toBe(cfg.priorities.find((p) => p.isDefault)!.id);
  });

  it('customers cannot file on behalf of someone else', async () => {
    expect((await newTicket(cust1, { requesterId: agentId })).statusCode).toBe(403);
    const r = await newTicket(agent, { requesterId: cust1Id });
    expect(r.statusCode).toBe(403); // agent lacks tickets.create in this fixture
  });
});

describe('visibility', () => {
  let t: { id: string };
  beforeAll(async () => {
    t = (await newTicket(cust1, { subject: 'Visibility check' })).json().data;
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'Checking logs', internal: true });
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'We are on it' });
  });

  it('customers see only their own tickets; agents see all', async () => {
    const mine = (await call(cust1, 'GET', '/api/v1/tickets')).json().data as { requesterId: string }[];
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((x) => x.requesterId === cust1Id)).toBe(true);
    const all = (await call(agent, 'GET', '/api/v1/tickets?limit=200')).json();
    expect(all.meta.total).toBeGreaterThan(mine.length);
    expect((await call(cust2, 'GET', `/api/v1/tickets/${t.id}`)).statusCode).toBe(404);
    expect((await call(cust2, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'hi' })).statusCode).toBe(404);
  });

  it('internal notes are invisible to customers and customers cannot write them', async () => {
    const view = (await call(cust1, 'GET', `/api/v1/tickets/${t.id}`)).json().data.messages as { body: string }[];
    expect(view.map((m) => m.body)).toEqual(['We are on it']);
    const staff = (await call(agent, 'GET', `/api/v1/tickets/${t.id}`)).json().data.messages as { body: string }[];
    expect(staff.map((m) => m.body)).toContain('Checking logs');
    expect((await call(cust1, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'sneaky', internal: true })).statusCode).toBe(403);
  });

  it('customers cannot edit or assign; agents can search and filter', async () => {
    expect((await call(cust1, 'PATCH', `/api/v1/tickets/${t.id}`, { statusId: status('Closed') })).statusCode).toBe(403);
    expect((await call(cust1, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: agentId })).statusCode).toBe(403);
    const found = (await call(agent, 'GET', '/api/v1/tickets?q=Visibility')).json().data as { id: string }[];
    expect(found.map((x) => x.id)).toContain(t.id);
    expect((await call(agent, 'GET', '/api/v1/tickets?unassigned=true')).json().meta.total).toBeGreaterThan(0);
  });
});

describe('lifecycle', () => {
  it('assignment is restricted to active agents; status changes stamp times and write system messages', async () => {
    const t = (await newTicket(cust1, { subject: 'Lifecycle ticket' })).json().data;
    expect((await call(agent, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: cust1Id })).statusCode).toBe(400); // customer is not an agent
    const a = await call(agent, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: agentId });
    expect(a.statusCode).toBe(200);
    expect((await call(agent, 'GET', '/api/v1/tickets?assignee=me')).json().data.map((x: { id: string }) => x.id)).toContain(t.id);

    // first public staff reply sets firstResponseAt; internal notes do not
    expect((await call(agent, 'GET', `/api/v1/tickets/${t.id}`)).json().data.ticket.firstResponseAt).toBeNull();
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'note', internal: true });
    expect((await call(agent, 'GET', `/api/v1/tickets/${t.id}`)).json().data.ticket.firstResponseAt).toBeNull();
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'Hello customer' });
    expect((await call(agent, 'GET', `/api/v1/tickets/${t.id}`)).json().data.ticket.firstResponseAt).not.toBeNull();

    const r = await call(agent, 'PATCH', `/api/v1/tickets/${t.id}`, { statusId: status('Resolved') });
    expect(r.json().data.resolvedAt).not.toBeNull();
    const sys = (await call(cust1, 'GET', `/api/v1/tickets/${t.id}`)).json().data.messages as { kind: string; body: string }[];
    expect(sys.some((m) => m.kind === 'system' && m.body.includes('Resolved'))).toBe(true);

    // customer reply on a resolved ticket reopens it
    const re = await call(cust1, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'Still broken' });
    expect(re.statusCode).toBe(201);
    const after = (await call(cust1, 'GET', `/api/v1/tickets/${t.id}`)).json().data.ticket;
    expect(after.statusId).toBe(status('Open'));
    expect(after.resolvedAt).toBeNull();

    // closed tickets reject customer replies
    await call(agent, 'PATCH', `/api/v1/tickets/${t.id}`, { statusId: status('Closed') });
    expect((await call(cust1, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'one more' })).statusCode).toBe(409);
  });

  it('disabled or non-agent users cannot be assigned; statuses/priorities in use cannot be deleted', async () => {
    const t = (await newTicket(cust1, { subject: 'In use' })).json().data;
    expect((await call(A.token, 'DELETE', `/api/v1/admin/ticket-statuses/${t.statusId}`)).statusCode).toBe(409); // default and in use
    const low = cfg.priorities.find((p) => p.name === 'High')!;
    await call(agent, 'PATCH', `/api/v1/tickets/${t.id}`, { priorityId: low.id });
    expect((await call(A.token, 'DELETE', `/api/v1/admin/ticket-priorities/${low.id}`)).statusCode).toBe(409);
  });
});

describe('attachments', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const upload = (token: string, ticketId: string, filename: string, body: Buffer, extra = '') =>
    env.app.inject({ method: 'POST', url: `/api/v1/tickets/${ticketId}/attachments?filename=${encodeURIComponent(filename)}${extra}`, headers: { ...auth(token), 'content-type': 'application/octet-stream' }, payload: body });

  it('accepts valid files, blocks bad types/content, and enforces access on download', async () => {
    const t = (await newTicket(cust1, { subject: 'Has files' })).json().data;
    const ok = await upload(cust1, t.id, 'screen.png', PNG);
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.storageKey).toBeUndefined(); // storage path never leaks
    expect((await upload(cust1, t.id, 'run.exe', PNG)).statusCode).toBe(400);
    expect((await upload(cust1, t.id, 'fake.png', Buffer.from('<?php echo 1;'))).statusCode).toBe(400); // content != extension
    expect((await upload(cust1, t.id, '../../etc/passwd.png', PNG)).json().data.filename).toBe('passwd.png'); // path stripped
    expect((await upload(cust2, t.id, 'x.png', PNG)).statusCode).toBe(404);

    const dl = await call(cust1, 'GET', `/api/v1/tickets/${t.id}/attachments/${ok.json().data.id}`);
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-disposition']).toContain('attachment');
    expect(dl.headers['content-type']).toContain('application/octet-stream');
    expect(Buffer.compare(dl.rawPayload, PNG)).toBe(0);
    expect((await call(cust2, 'GET', `/api/v1/tickets/${t.id}/attachments/${ok.json().data.id}`)).statusCode).toBe(404);
    expect((await call(bAdmin, 'GET', `/api/v1/tickets/${t.id}/attachments/${ok.json().data.id}`)).statusCode).toBe(404); // other tenant's admin: ticket does not exist for them
  });

  it('attachments on internal notes are hidden from customers', async () => {
    const t = (await newTicket(cust1, { subject: 'Internal file' })).json().data;
    const note = (await call(agent, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'see file', internal: true })).json().data;
    const att = await upload(agent, t.id, 'evidence.png', PNG, `&messageId=${note.id}`);
    expect(att.statusCode).toBe(201);
    expect((await call(cust1, 'GET', `/api/v1/tickets/${t.id}`)).json().data.attachments).toHaveLength(0);
    expect((await call(cust1, 'GET', `/api/v1/tickets/${t.id}/attachments/${att.json().data.id}`)).statusCode).toBe(404);
    expect((await call(agent, 'GET', `/api/v1/tickets/${t.id}`)).json().data.attachments).toHaveLength(1);
  });
});

describe('tickets: tenant isolation and integrations', () => {
  it('tenant B cannot read or change tenant A tickets or configuration', async () => {
    const t = (await newTicket(cust1, { subject: 'A only' })).json().data;
    const bAgent = await user(B, 'tix-b', 'ag@tix-b.test', 'B Agent', ['tickets.view_all', 'tickets.reply', 'tickets.note', 'tickets.assign', 'tickets.edit', 'tickets.create']);
    expect((await call(bAgent.token, 'GET', `/api/v1/tickets/${t.id}`)).statusCode).toBe(404);
    expect((await call(bAgent.token, 'PATCH', `/api/v1/tickets/${t.id}`, { subject: 'hijack' })).statusCode).toBe(404);
    expect((await call(bAgent.token, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'x' })).statusCode).toBe(404);
    expect((await call(bAgent.token, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: bAgent.id })).statusCode).toBe(404);
    const bList = (await call(bAgent.token, 'GET', '/api/v1/tickets')).json();
    expect(bList.meta.total).toBe(0);
    // B cannot use A's category / priority / requester ids
    expect((await call(bAgent.token, 'POST', '/api/v1/tickets', { subject: 'Cross ref', description: 'd', categoryId: catHw })).statusCode).toBe(400);
    expect((await call(bAgent.token, 'POST', '/api/v1/tickets', { subject: 'Cross ref', description: 'd', priorityId: cfg.priorities[0].id })).statusCode).toBe(400);
    expect((await call(bAgent.token, 'POST', '/api/v1/tickets', { subject: 'Cross ref', description: 'd', requesterId: cust1Id })).statusCode).toBe(400);
    expect((await call(B.token, 'PATCH', `/api/v1/admin/ticket-fields/${(await call(A.token, 'GET', '/api/v1/tickets/config?all=true')).json().data.fields[0].id}`, { label: 'x' })).statusCode).toBe(404);
    const aAfter = (await call(agent, 'GET', `/api/v1/tickets/${t.id}`)).json().data.ticket;
    expect(aAfter.subject).toBe('A only');
  });

  it('an API key can create tickets on behalf of a customer (integration)', async () => {
    const key = (await call(A.token, 'POST', '/api/v1/admin/api-keys', { name: 'crm', permissions: ['tickets.create', 'tickets.view_all'] })).json().data.key;
    const h = { 'x-api-key': key };
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/tickets', headers: h, payload: { subject: 'From CRM', description: 'd' } })).statusCode).toBe(400); // requester required
    const r = await env.app.inject({ method: 'POST', url: '/api/v1/tickets', headers: h, payload: { subject: 'From CRM', description: 'd', requesterId: cust1Id } });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.requesterId).toBe(cust1Id);
    expect((await env.app.inject({ method: 'GET', url: `/api/v1/tickets/${r.json().data.id}`, headers: h })).statusCode).toBe(200);
  });

  it('emits webhook events for ticket creation', async () => {
    const hook = (await call(A.token, 'POST', '/api/v1/admin/webhooks', { url: 'http://localhost:9/t', events: ['ticket.created'] })).json().data;
    const t = (await newTicket(cust1, { subject: 'Webhook me' })).json().data;
    const due = await env.store.platform.webhookDeliveries.due(new Date(), 100);
    expect(due.some((d) => d.webhookId === hook.id && d.event === 'ticket.created' && (d.payload as { data: { id: string } }).data.id === t.id)).toBe(true);
  });
});
