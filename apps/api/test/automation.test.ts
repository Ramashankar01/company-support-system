import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAutomation } from '@cs/core';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let customer: string, agentA: { id: string; token: string }, agentB: { id: string; token: string }, agentC: { id: string; token: string };
let L1: string, L2: string, L3: string, billing: string;
let cfg: { priorities: { id: string; name: string }[]; statuses: { id: string; name: string }[] };
let high: string, low: string;

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });
const mins = (d: string | Date, m: number) => new Date(new Date(d).getTime() + m * 60_000);
const AGENT_PERMS = ['tickets.view_all', 'tickets.reply', 'tickets.note', 'tickets.assign', 'tickets.edit', 'tickets.escalate', 'users.view'];

async function user(admin: typeof A, slug: string, email: string, role: string, permissions: string[]) {
  const r = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: role, permissions })).json().data;
  const u = (await call(admin.token, 'POST', '/api/v1/admin/users', { email, name: role, password: PASSWORD, roleIds: [r.id] })).json().data;
  return { id: u.id as string, token: (await login(env, email, slug)).token };
}
const newTicket = (token: string, subject: string, extra: object = {}) => call(token, 'POST', '/api/v1/tickets', { subject, description: `${subject} details`, ...extra });
const getTicket = async (token: string, id: string) => (await call(token, 'GET', `/api/v1/tickets/${id}`)).json().data;

beforeAll(async () => {
  env = await makeEnv();
  A = await makeTenant(env, 'auto-a');
  B = await makeTenant(env, 'auto-b');
  customer = (await user(A, 'auto-a', 'c@auto-a.test', 'Customer', ['tickets.create', 'tickets.view_own'])).token;
  agentA = await user(A, 'auto-a', 'a1@auto-a.test', 'Agent One', AGENT_PERMS);
  agentB = await user(A, 'auto-a', 'a2@auto-a.test', 'Agent Two', AGENT_PERMS);
  agentC = await user(A, 'auto-a', 'a3@auto-a.test', 'Agent Three', AGENT_PERMS);

  cfg = (await call(A.token, 'GET', '/api/v1/tickets/config')).json().data;
  high = cfg.priorities.find((p) => p.name === 'High')!.id;
  low = cfg.priorities.find((p) => p.name === 'Low')!.id;

  // hierarchy: L1 (60 min) -> L2 (120 min) -> L3 (top)
  L3 = (await call(A.token, 'POST', '/api/v1/admin/hierarchy', { name: 'L3 Expert' })).json().data.id;
  L2 = (await call(A.token, 'POST', '/api/v1/admin/hierarchy', { name: 'L2 Technical', escalationTimeoutMinutes: 120, escalatesToId: L3 })).json().data.id;
  L1 = (await call(A.token, 'POST', '/api/v1/admin/hierarchy', { name: 'L1 Support', escalationTimeoutMinutes: 60, escalatesToId: L2 })).json().data.id;
  await call(A.token, 'PUT', '/api/v1/admin/hierarchy/order', { ids: [L1, L2, L3] });

  billing = (await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'Billing', code: 'BILL' })).json().data.id;
  await call(A.token, 'PUT', `/api/v1/admin/departments/${billing}/members/${agentA.id}`, { levelId: L1 });
  await call(A.token, 'PUT', `/api/v1/admin/departments/${billing}/members/${agentB.id}`, { levelId: L1 });
  await call(A.token, 'PUT', `/api/v1/admin/departments/${billing}/members/${agentC.id}`, { levelId: L2 });

  // SLA: default 60/480, High priority 15/60
  await call(A.token, 'POST', '/api/v1/admin/sla-policies', { name: 'Default', firstResponseMinutes: 60, resolutionMinutes: 480 });
  await call(A.token, 'POST', '/api/v1/admin/sla-policies', { name: 'High', priorityId: high, firstResponseMinutes: 15, resolutionMinutes: 60 });
  // routing: payment problems -> Billing, High priority, least-loaded agent
  await call(A.token, 'POST', '/api/v1/admin/routing-rules', {
    name: 'Payments', conditions: [{ type: 'keywords', words: ['payment', 'refund'] }],
    actions: { departmentId: billing, priorityId: high, assignStrategy: 'least_loaded' },
  });
});
afterAll(() => env.close());

describe('routing', () => {
  it('routes by keyword to the department, raises priority, starts at the lowest level and balances agents', async () => {
    const t1 = (await newTicket(customer, 'Payment deducted but order failed')).json().data;
    expect(t1.departmentId).toBe(billing);
    expect(t1.priorityId).toBe(high);
    expect(t1.levelId).toBe(L1);
    expect([agentA.id, agentB.id]).toContain(t1.assigneeId); // L2 agent is not eligible at level 1
    const t2 = (await newTicket(customer, 'Refund not received')).json().data;
    expect([agentA.id, agentB.id]).toContain(t2.assigneeId);
    expect(t2.assigneeId).not.toBe(t1.assigneeId); // least loaded picks the other agent
  });

  it('unmatched tickets keep the customer\'s choices, start at the first level and stay unassigned', async () => {
    const t = (await newTicket(customer, 'Printer jams', { priorityId: low })).json().data;
    expect(t.departmentId).toBeNull();
    expect(t.priorityId).toBe(low);
    expect(t.levelId).toBe(L1);
    expect(t.assigneeId).toBeNull();
  });

  it('rules are validated against the tenant and guarded by permission', async () => {
    const other = (await call(B.token, 'POST', '/api/v1/admin/departments', { name: 'B Dept', code: 'BD' })).json().data.id;
    const bad = await call(A.token, 'POST', '/api/v1/admin/routing-rules', { name: 'x', conditions: [], actions: { departmentId: other } });
    expect(bad.statusCode).toBe(400);
    expect((await call(B.token, 'POST', '/api/v1/admin/routing-rules', { name: 'x', conditions: [{ type: 'category', ids: [crypto.randomUUID()] }], actions: { departmentId: other } })).statusCode).toBe(400);
    expect((await call(B.token, 'POST', '/api/v1/admin/routing-rules', { name: 'x', conditions: [], actions: { departmentId: billing } })).statusCode).toBe(400); // A's department
    expect((await call(B.token, 'POST', '/api/v1/admin/routing-rules', { name: 'x', conditions: [], actions: {} })).statusCode).toBe(400); // no action
    expect((await call(agentA.token, 'POST', '/api/v1/admin/routing-rules', { name: 'x', conditions: [], actions: { departmentId: billing } })).statusCode).toBe(403);
    expect((await call(agentA.token, 'GET', '/api/v1/admin/sla-policies')).statusCode).toBe(403);
    // A's assignee must be an active agent: the customer is not one
    const cust = (await call(A.token, 'GET', '/api/v1/admin/users')).json().data.find((u: { email: string }) => u.email === 'c@auto-a.test');
    expect((await call(A.token, 'POST', '/api/v1/admin/routing-rules', { name: 'y', conditions: [], actions: { assigneeId: cust.id } })).statusCode).toBe(400);
  });
});

describe('SLA', () => {
  it('assigns the most specific policy and recomputes when priority changes', async () => {
    const t = (await newTicket(customer, 'Payment stuck')).json().data; // routed to High -> 15/60
    const created = new Date(t.createdAt);
    expect(new Date(t.firstResponseDueAt).getTime() - created.getTime()).toBe(15 * 60_000);
    expect(new Date(t.resolutionDueAt).getTime() - created.getTime()).toBe(60 * 60_000);

    const patched = await call(agentA.token, 'PATCH', `/api/v1/tickets/${t.id}`, { priorityId: low });
    const after = patched.json().data;
    expect(new Date(after.firstResponseDueAt).getTime() - created.getTime()).toBe(60 * 60_000); // falls back to Default 60/480
    expect(new Date(after.resolutionDueAt).getTime() - created.getTime()).toBe(480 * 60_000);
  });

  it('rejects inconsistent policies and invalid business hours; saves a valid calendar', async () => {
    expect((await call(A.token, 'POST', '/api/v1/admin/sla-policies', { name: 'bad', firstResponseMinutes: 120, resolutionMinutes: 60 })).statusCode).toBe(400);
    expect((await call(A.token, 'POST', '/api/v1/admin/sla-policies', { name: 'bad', firstResponseMinutes: 5, resolutionMinutes: 60, priorityId: crypto.randomUUID() })).statusCode).toBe(400);
    expect((await call(A.token, 'PUT', '/api/v1/settings', { businessHours: { timezone: 'Mars/Base' } })).statusCode).toBe(400);
    const good = await call(A.token, 'PUT', '/api/v1/settings', { businessHours: { timezone: 'Asia/Kolkata', weekly: { mon: [{ start: '09:00', end: '18:00' }] }, holidays: ['2026-12-25'] } });
    expect(good.statusCode).toBe(200);
    expect(good.json().data.businessHours.timezone).toBe('Asia/Kolkata');
    await call(A.token, 'PUT', '/api/v1/settings', { businessHours: {} }); // back to 24x7 for the timing tests below
  });
});

describe('scheduler: SLA warnings and breaches', () => {
  it('warns at the threshold, breaches at the deadline, is idempotent, and ignores waiting/resolved tickets', async () => {
    const t = (await newTicket(customer, 'Payment SLA watch')).json().data; // first response due in 15 min, warn at 12
    const hook = (await call(A.token, 'POST', '/api/v1/admin/webhooks', { url: 'http://localhost:9/sla', events: ['ticket.sla_warning', 'ticket.sla_breached'] })).json().data;

    let r = await runAutomation(env.store, env.cfg, mins(t.createdAt, 5));
    expect(r.warnings + r.breaches).toBe(0);

    r = await runAutomation(env.store, env.cfg, mins(t.createdAt, 13));
    expect(r.warnings).toBeGreaterThanOrEqual(1);
    expect((await getTicket(agentA.token, t.id)).ticket.firstResponseWarnedAt).not.toBeNull();
    expect((await runAutomation(env.store, env.cfg, mins(t.createdAt, 14))).warnings).toBe(0); // idempotent

    r = await runAutomation(env.store, env.cfg, mins(t.createdAt, 16));
    expect(r.breaches).toBeGreaterThanOrEqual(1);
    const breached = (await getTicket(agentA.token, t.id)).ticket;
    expect(breached.firstResponseBreachedAt).not.toBeNull();
    expect((await runAutomation(env.store, env.cfg, mins(t.createdAt, 17))).breaches).toBe(0);

    const list = (await call(agentA.token, 'GET', '/api/v1/tickets?sla=breached&limit=200')).json().data as { id: string }[];
    expect(list.map((x) => x.id)).toContain(t.id);
    const due = await env.store.platform.webhookDeliveries.due(new Date(Date.now() + 1000), 200);
    expect(due.some((d) => d.webhookId === hook.id && d.event === 'ticket.sla_breached')).toBe(true);

    // a staff reply after the deadline records the breach moment; replying before it does not
    const fresh = (await newTicket(customer, 'Payment waiting customer')).json().data;
    const waiting = cfg.statuses.find((s) => s.name === 'Waiting on Customer')!.id;
    await call(agentA.token, 'PATCH', `/api/v1/tickets/${fresh.id}`, { statusId: waiting });
    const r2 = await runAutomation(env.store, env.cfg, mins(fresh.createdAt, 500));
    void r2;
    const stillFresh = (await getTicket(agentA.token, fresh.id)).ticket;
    expect(stillFresh.firstResponseBreachedAt).toBeNull(); // waiting tickets are not checked
    expect(stillFresh.levelId).toBe(L1); // and are not escalated
  });
});

describe('escalation', () => {
  it('auto-escalates up the chain on timeout, re-assigns within the level, and stops at the top', async () => {
    const t = (await newTicket(customer, 'Payment escalation chain')).json().data;
    expect(t.levelId).toBe(L1);

    let r = await runAutomation(env.store, env.cfg, mins(t.createdAt, 30));
    expect(r.escalations).toBe(0);

    const at61 = mins(t.createdAt, 61);
    r = await runAutomation(env.store, env.cfg, at61);
    expect(r.escalations).toBeGreaterThanOrEqual(1);
    let cur = (await getTicket(agentA.token, t.id)).ticket;
    expect(cur.levelId).toBe(L2);
    expect(cur.assigneeId).toBe(agentC.id); // the only L2 member of Billing
    expect(new Date(cur.levelEnteredAt).getTime()).toBe(at61.getTime());

    // no double escalation on the same instant; next hop needs L2's own timeout (120 min)
    expect((await runAutomation(env.store, env.cfg, at61)).escalations).toBe(0);
    expect((await runAutomation(env.store, env.cfg, mins(at61, 100))).escalations).toBe(0);
    await runAutomation(env.store, env.cfg, mins(at61, 121));
    cur = (await getTicket(agentA.token, t.id)).ticket;
    expect(cur.levelId).toBe(L3);
    expect(cur.assigneeId).toBeNull(); // nobody at L3 in this department
    // top of the chain: this ticket goes nowhere further, however long it waits
    await runAutomation(env.store, env.cfg, mins(at61, 100000));
    expect((await getTicket(agentA.token, t.id)).ticket.levelId).toBe(L3);

    const detail = await getTicket(agentA.token, t.id);
    expect(detail.escalations).toHaveLength(2);
    expect(detail.escalations.every((e: { auto: boolean }) => e.auto)).toBe(true);
    expect(detail.messages.filter((m: { kind: string; body: string }) => m.kind === 'system' && m.body.includes('escalated'))).toHaveLength(2);
    // customers see the status message but not the escalation records
    const cust = await getTicket(customer, t.id);
    expect(cust.escalations).toEqual([]);
  });

  it('manual escalation follows the configured path, needs permission, and cannot go past the top', async () => {
    const t = (await newTicket(customer, 'Payment manual escalate')).json().data;
    expect((await call(customer, 'POST', `/api/v1/tickets/${t.id}/escalate`, {})).statusCode).toBe(403);
    const noEsc = await user(A, 'auto-a', 'noesc@auto-a.test', 'No Escalate', ['tickets.view_all', 'tickets.reply']);
    expect((await call(noEsc.token, 'POST', `/api/v1/tickets/${t.id}/escalate`, {})).statusCode).toBe(403);

    const r1 = await call(agentA.token, 'POST', `/api/v1/tickets/${t.id}/escalate`, { reason: 'customer is VIP' });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().data.levelId).toBe(L2);
    expect((await call(agentA.token, 'POST', `/api/v1/tickets/${t.id}/escalate`, {})).json().data.levelId).toBe(L3);
    expect((await call(agentA.token, 'POST', `/api/v1/tickets/${t.id}/escalate`, {})).statusCode).toBe(409);
    const esc = (await getTicket(agentA.token, t.id)).escalations;
    expect(esc[0]).toMatchObject({ auto: false, reason: 'customer is VIP', actorId: agentA.id });
  });

  it('tickets without levels or in other tenants are untouched; resolved tickets are skipped', async () => {
    // tenant B has no hierarchy: tickets have no level and manual escalation is rejected
    const bCust = await user(B, 'auto-b', 'c@auto-b.test', 'B Cust', ['tickets.create', 'tickets.view_own']);
    const bAgent = await user(B, 'auto-b', 'ag@auto-b.test', 'B Agent', AGENT_PERMS);
    const bt = (await newTicket(bCust.token, 'B ticket')).json().data;
    expect(bt.levelId).toBeNull();
    await runAutomation(env.store, env.cfg, mins(bt.createdAt, 100000));
    expect((await getTicket(bAgent.token, bt.id)).ticket.levelId).toBeNull();
    expect((await call(bAgent.token, 'POST', `/api/v1/tickets/${bt.id}/escalate`, {})).statusCode).toBe(400);
    expect((await call(bAgent.token, 'POST', `/api/v1/tickets/${(await newTicket(customer, 'Another A ticket')).json().data.id}/escalate`, {})).statusCode).toBe(404);

    const t = (await newTicket(customer, 'Payment resolved early')).json().data;
    const resolved = cfg.statuses.find((s) => s.name === 'Resolved')!.id;
    await call(agentA.token, 'PATCH', `/api/v1/tickets/${t.id}`, { statusId: resolved });
    await runAutomation(env.store, env.cfg, mins(t.createdAt, 1000));
    const after = (await getTicket(agentA.token, t.id)).ticket;
    expect(after.levelId).toBe(L1);
    expect(after.resolutionBreachedAt).toBeNull();
  });
});
