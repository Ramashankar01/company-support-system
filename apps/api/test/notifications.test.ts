import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, runAutomation } from '@cs/core';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let customer: { id: string; token: string }, agent: { id: string; token: string }, agent2: { id: string; token: string }, manager: { id: string; token: string }, bUser: { id: string; token: string };
let deptId: string, L1: string, L2: string;
let cfg: { statuses: { id: string; name: string }[] };

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });
async function user(admin: typeof A, slug: string, email: string, role: string, permissions: string[]) {
  const r = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: role, permissions })).json().data;
  const u = (await call(admin.token, 'POST', '/api/v1/admin/users', { email, name: role, password: PASSWORD, roleIds: [r.id] })).json().data;
  return { id: u.id as string, token: (await login(env, email, slug)).token, roleId: r.id as string };
}
const inbox = async (u: { token: string }, qs = '') => (await call(u.token, 'GET', `/api/v1/notifications${qs}`)).json();
/** Titles of the user's UNREAD notifications (tests call clear() first to mark earlier ones read). */
const titles = async (u: { token: string }) => ((await inbox(u, '?unread=true')).data as { title: string }[]).map((n) => n.title);
const clear = (u: { token: string }) => call(u.token, 'POST', '/api/v1/notifications/read-all', {});
const newTicket = async (subject: string, extra: object = {}) => (await call(customer.token, 'POST', '/api/v1/tickets', { subject, description: `${subject} details`, departmentId: deptId, ...extra })).json().data;
const status = (name: string) => cfg.statuses.find((s) => s.name === name)!.id;
const AGENT_PERMS = ['tickets.view_all', 'tickets.reply', 'tickets.note', 'tickets.assign', 'tickets.edit', 'tickets.escalate', 'users.view'];

beforeAll(async () => {
  env = await makeEnv();
  A = await makeTenant(env, 'ntf-a');
  B = await makeTenant(env, 'ntf-b');
  customer = await user(A, 'ntf-a', 'c@ntf-a.test', 'Customer', ['tickets.create', 'tickets.view_own']);
  agent = await user(A, 'ntf-a', 'a1@ntf-a.test', 'Agent One', AGENT_PERMS);
  agent2 = await user(A, 'ntf-a', 'a2@ntf-a.test', 'Agent Two', AGENT_PERMS);
  manager = await user(A, 'ntf-a', 'm@ntf-a.test', 'Manager', ['tickets.view_all', 'reports.view']);
  bUser = await user(B, 'ntf-b', 'b@ntf-b.test', 'B Customer', ['tickets.create', 'tickets.view_own']);
  cfg = (await call(A.token, 'GET', '/api/v1/tickets/config')).json().data;
  deptId = (await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'Billing', code: 'BILL', managerId: manager.id })).json().data.id;
  L1 = (await call(A.token, 'POST', '/api/v1/admin/hierarchy', { name: 'L1' })).json().data.id;
  L2 = (await call(A.token, 'POST', '/api/v1/admin/hierarchy', { name: 'L2' })).json().data.id;
  await call(A.token, 'PATCH', `/api/v1/admin/hierarchy/${L1}`, { escalatesToId: L2 });
  await call(A.token, 'PUT', '/api/v1/admin/hierarchy/order', { ids: [L1, L2] });
  await call(A.token, 'PUT', `/api/v1/admin/departments/${deptId}/members/${agent2.id}`, { levelId: L2 });
});
afterAll(() => env.close());

describe('starter rules and channels', () => {
  it('gives every new tenant editable starter rules and templates', async () => {
    const rules = (await call(A.token, 'GET', '/api/v1/admin/notification-rules')).json().data as { event: string; audience: string }[];
    const tpls = (await call(A.token, 'GET', '/api/v1/admin/notification-templates')).json().data as unknown[];
    expect(rules.length).toBeGreaterThanOrEqual(12);
    expect(tpls.length).toBeGreaterThanOrEqual(8);
    expect(new Set(rules.map((r) => r.event)).size).toBe(8);
  });

  it('reports which channels can deliver and refuses rules for the ones that cannot', async () => {
    const c = (await call(A.token, 'GET', '/api/v1/admin/notifications/config')).json().data;
    expect(c.channels.in_app.available).toBe(true);
    for (const ch of ['email', 'sms', 'whatsapp', 'push']) expect(c.channels[ch]).toMatchObject({ available: false, reason: expect.any(String) });
    const r = await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'requester', channel: 'email' });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toMatch(/Email cannot be used yet/);
    expect((await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'requester', channel: 'carrier-pigeon' })).statusCode).toBe(400);
  });

  it('ignores rules stored for an unavailable channel', async () => {
    const repos = env.store.forTenant(A.tenant.id).notifications;
    const rule = await repos.rules.create({ id: newId(), event: 'ticket.resolved', audience: 'requester', channel: 'email', position: 99 });
    const t = await newTicket('Email rule ignored');
    await clear(customer);
    await call(agent.token, 'PATCH', `/api/v1/tickets/${t.id}`, { statusId: status('Resolved') });
    expect((await titles(customer)).filter((x) => x.includes('resolved'))).toHaveLength(1); // only the in-app rule delivered
    await repos.rules.delete(rule.id);
  });
});

describe('who is told, and when', () => {
  it('follows the ticket through its life without notifying people about their own actions', async () => {
    await clear(customer); await clear(agent); await clear(agent2); await clear(manager);
    const t = await newTicket('Payment deducted but order failed');
    expect(await titles(customer)).toEqual([`We received your ticket #${t.number}`]);
    expect((await inbox(agent)).meta.unread).toBe(0); // unassigned: nobody on staff yet

    // assigning: the assignee hears about it; assigning yourself does not notify yourself
    await call(agent.token, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: agent.id });
    expect(await titles(agent)).toEqual([]);
    await call(agent2.token, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: agent.id });
    expect(await titles(agent)).toEqual([`Ticket #${t.number} assigned to you`]);

    // staff reply -> customer; internal note -> nobody; customer reply -> assignee
    await clear(customer);
    await call(agent.token, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'Looking into it' });
    expect(await titles(customer)).toEqual([`New reply on your ticket #${t.number}`]);
    expect((await inbox(agent)).meta.unread).toBe(1); // still just the assignment: the author is not told about their own reply
    await clear(customer); await clear(agent);
    await call(agent.token, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'internal thoughts', internal: true });
    expect((await inbox(customer)).meta.unread).toBe(0);
    await call(customer.token, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'Any update?' });
    expect(await titles(agent)).toEqual([`Customer replied on ticket #${t.number}`]);
    expect((await inbox(customer)).meta.unread).toBe(0); // customer is the actor

    // resolved -> customer
    await call(agent.token, 'PATCH', `/api/v1/tickets/${t.id}`, { statusId: status('Resolved') });
    expect(await titles(customer)).toEqual([`Ticket #${t.number} was resolved`]);
  });

  it('notifies the department manager and the new assignee on escalation, with staff detail hidden from customers', async () => {
    await clear(agent); await clear(agent2); await clear(manager); await clear(customer);
    // temporarily tell the customer about escalations to prove staff-only detail is stripped
    const probe = (await call(A.token, 'POST', '/api/v1/admin/notification-templates', { name: 'probe', event: 'ticket.escalated', title: 'Escalated: {{event.reason}} / {{event.to}}', body: 'Risk {{event.risk_score}} by {{actor.name}} for {{customer.name}}' })).json().data;
    const probeRule = (await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.escalated', audience: 'requester', templateId: probe.id })).json().data;

    const t = await newTicket('Escalate me');
    await call(agent.token, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: agent.id });
    await clear(customer); await clear(agent);
    const esc = await call(agent.token, 'POST', `/api/v1/tickets/${t.id}/escalate`, { reason: 'customer is VIP' });
    expect(esc.statusCode).toBe(200);
    expect(esc.json().data.assigneeId).toBe(agent2.id); // L2 member of the department

    expect(await titles(agent2)).toEqual([`Ticket #${t.number} was escalated`]); // new assignee
    expect(await titles(manager)).toEqual([`Ticket #${t.number} was escalated`]); // department manager
    expect((await inbox(agent)).meta.unread).toBe(0); // the escalator acted, so is not told
    const staffBody = ((await inbox(agent2)).data[0] as { body: string }).body;
    expect(staffBody).toContain('L1');
    expect(staffBody).toContain('customer is VIP');

    const custNote = (await inbox(customer)).data[0] as { title: string; body: string };
    expect(custNote.title).toBe('Escalated:  / ');
    expect(custNote.body).not.toMatch(/VIP|L2|Agent One/);
    expect(custNote.body).toContain('for ' + 'Customer');
    await call(A.token, 'DELETE', `/api/v1/admin/notification-rules/${probeRule.id}`);
    await call(A.token, 'DELETE', `/api/v1/admin/notification-templates/${probe.id}`);
  });

  it('warns the assignee and manager about SLA warnings and breaches, once each', async () => {
    await call(A.token, 'POST', '/api/v1/admin/sla-policies', { name: 'Fast', firstResponseMinutes: 30, resolutionMinutes: 60 });
    await clear(agent); await clear(manager);
    const t = await newTicket('SLA watch');
    await call(agent2.token, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: agent.id });
    await clear(agent); await clear(manager);
    const created = new Date(t.createdAt);
    await runAutomation(env.store, env.cfg, new Date(created.getTime() + 25 * 60_000));
    await runAutomation(env.store, env.cfg, new Date(created.getTime() + 26 * 60_000)); // idempotent
    expect((await titles(agent)).filter((x) => x.startsWith('SLA nearing'))).toEqual([`SLA nearing breach on ticket #${t.number}`]);
    expect((await titles(manager)).filter((x) => x.startsWith('SLA nearing'))).toHaveLength(1);
    await runAutomation(env.store, env.cfg, new Date(created.getTime() + 35 * 60_000));
    expect((await titles(agent)).filter((x) => x.startsWith('SLA breached'))).toEqual([`SLA breached on ticket #${t.number}`]);
    const body = ((await inbox(agent)).data as { title: string; body: string }[]).find((n) => n.title.startsWith('SLA breached'))!.body;
    expect(body).toContain('first response');
  });
});

describe('managing rules and templates', () => {
  it('lets admins disable rules, notify a whole role, and use custom wording', async () => {
    await clear(agent2);
    const tpl = (await call(A.token, 'POST', '/api/v1/admin/notification-templates', { name: 'VIP', event: 'ticket.created', title: 'New {{ticket.priority}} ticket #{{ticket.id}}', body: 'From {{customer.name}}: {{ticket.subject}}' })).json().data;
    const agentRole = (await call(A.token, 'GET', '/api/v1/admin/roles')).json().data.find((r: { name: string }) => r.name === 'Agent Two').id;
    const rule = await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'role', audienceId: agentRole, templateId: tpl.id });
    expect(rule.statusCode).toBe(201);
    const t = await newTicket('Role audience test');
    const n = (await inbox(agent2)).data[0] as { title: string; body: string; link: string };
    expect(n.title).toBe(`New Medium ticket #${t.number}`);
    expect(n.body).toBe('From Customer: Role audience test');
    expect(n.link).toBe(`/agent/tickets/${t.id}`);
    expect((await inbox(customer)).data[0].link).toBe(`/customer/tickets/${t.id}`);

    await call(A.token, 'PATCH', `/api/v1/admin/notification-rules/${rule.json().data.id}`, { active: false });
    await clear(agent2);
    await newTicket('Rule disabled');
    expect((await inbox(agent2)).meta.unread).toBe(0);
  });

  it('sends one notification per person per event even when several rules match them', async () => {
    const dup = (await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'requester' })).json().data;
    await clear(customer);
    await newTicket('Duplicate rules');
    expect((await inbox(customer)).meta.unread).toBe(1);
    await call(A.token, 'DELETE', `/api/v1/admin/notification-rules/${dup.id}`);
  });

  it('validates templates and rules against the tenant', async () => {
    expect((await call(A.token, 'POST', '/api/v1/admin/notification-templates', { name: 'bad', event: 'ticket.created', title: '{{ticket.nope}}', body: 'x' })).statusCode).toBe(400);
    expect((await call(A.token, 'POST', '/api/v1/admin/notification-templates', { name: 'bad', event: 'ticket.exploded', title: 't', body: 'x' })).statusCode).toBe(400);
    const bRole = (await call(B.token, 'GET', '/api/v1/admin/roles')).json().data[0].id;
    expect((await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'role', audienceId: bRole })).statusCode).toBe(400); // another tenant's role
    expect((await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'role' })).statusCode).toBe(400);
    expect((await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'requester', condition: 'staff_message' })).statusCode).toBe(400);
    const tpls = (await call(A.token, 'GET', '/api/v1/admin/notification-templates')).json().data as { id: string; event: string }[];
    const wrong = tpls.find((t) => t.event === 'ticket.resolved')!;
    expect((await call(A.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'requester', templateId: wrong.id })).statusCode).toBe(400);
    const used = ((await call(A.token, 'GET', '/api/v1/admin/notification-rules')).json().data as { templateId: string }[]).find((r) => r.templateId)!.templateId;
    expect((await call(A.token, 'DELETE', `/api/v1/admin/notification-templates/${used}`)).statusCode).toBe(409);
    const ttpl = await call(B.token, 'GET', '/api/v1/admin/notification-templates');
    expect((await call(A.token, 'PATCH', `/api/v1/admin/notification-templates/${ttpl.json().data[0].id}`, { title: 'hijack' })).statusCode).toBe(404);
  });

  it('previews wording with sample data and flags unknown variables', async () => {
    const p = (await call(A.token, 'POST', '/api/v1/admin/notifications/preview', { title: 'Hi {{customer.name}} #{{ticket.id}}', body: '{{oops}}' })).json().data;
    expect(p).toMatchObject({ title: 'Hi Alex Customer #1042', body: '', unknown: ['oops'] });
  });

  it('keeps configuration behind notifications.manage', async () => {
    for (const [m, u] of [['GET', '/api/v1/admin/notification-rules'], ['GET', '/api/v1/admin/notification-templates'], ['GET', '/api/v1/admin/notifications/config']] as const) {
      expect((await call(agent.token, m, u)).statusCode).toBe(403);
      expect((await call(customer.token, m, u)).statusCode).toBe(403);
    }
    expect((await call(agent.token, 'POST', '/api/v1/admin/notification-rules', { event: 'ticket.created', audience: 'requester' })).statusCode).toBe(403);
  });
});

describe('my notifications', () => {
  it('shows only your own, tracks unread counts and marks read', async () => {
    await clear(customer);
    await newTicket('Inbox one'); await newTicket('Inbox two');
    const all = await inbox(customer);
    expect(all.meta.unread).toBe(2);
    expect((await call(customer.token, 'GET', '/api/v1/notifications/unread-count')).json().data.count).toBe(2);
    expect(((await inbox(customer, '?unread=true')).data as unknown[]).length).toBe(2);

    const first = all.data[0] as { id: string };
    expect((await call(customer.token, 'POST', `/api/v1/notifications/${first.id}/read`, {})).statusCode).toBe(200);
    expect((await call(customer.token, 'POST', `/api/v1/notifications/${first.id}/read`, {})).statusCode).toBe(404); // already read
    expect((await inbox(customer)).meta.unread).toBe(1);
    expect(((await inbox(customer, '?unread=true')).data as unknown[]).length).toBe(1);

    // nobody else can touch them
    const second = (await inbox(customer, '?unread=true')).data[0] as { id: string };
    expect((await call(agent.token, 'POST', `/api/v1/notifications/${second.id}/read`, {})).statusCode).toBe(404);
    expect((await call(bUser.token, 'POST', `/api/v1/notifications/${second.id}/read`, {})).statusCode).toBe(404);
    expect((await inbox(customer)).meta.unread).toBe(1);
    expect(JSON.stringify((await inbox(agent)).data)).not.toContain('Inbox one');
    expect((await call(customer.token, 'POST', '/api/v1/notifications/read-all', {})).json().data.marked).toBe(1);
    expect((await inbox(customer)).meta.unread).toBe(0);
  });

  it('is per tenant, and API keys have no inbox', async () => {
    const bt = (await call(bUser.token, 'POST', '/api/v1/tickets', { subject: 'B ticket', description: 'x' })).json().data;
    expect(await titles(bUser)).toEqual([`We received your ticket #${bt.number}`]);
    expect((await titles(customer)).join('|')).not.toContain('B ticket');
    const key = (await call(A.token, 'POST', '/api/v1/admin/api-keys', { name: 'k', permissions: ['tickets.view_all'] })).json().data.key;
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/notifications', headers: { 'x-api-key': key } })).statusCode).toBe(403);
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/notifications' })).statusCode).toBe(401);
  });
});
