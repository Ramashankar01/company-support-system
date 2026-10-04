import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let customer: string, customer2: string, agent: string, agentId: string, manager: string, root: string;
let resolvedId: string, openId: string;
let cfg: { statuses: { id: string; name: string }[] };

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });
async function user(admin: typeof A, slug: string, email: string, role: string, permissions: string[]) {
  const r = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: role, permissions })).json().data;
  const u = (await call(admin.token, 'POST', '/api/v1/admin/users', { email, name: role, password: PASSWORD, roleIds: [r.id] })).json().data;
  return { id: u.id as string, token: (await login(env, email, slug)).token };
}
const newTicket = (token: string, subject: string, extra: object = {}) => call(token, 'POST', '/api/v1/tickets', { subject, description: `${subject} details`, ...extra });
const status = (name: string) => cfg.statuses.find((s) => s.name === name)!.id;

beforeAll(async () => {
  env = await makeEnv();
  A = await makeTenant(env, 'dash-a');
  B = await makeTenant(env, 'dash-b');
  customer = (await user(A, 'dash-a', 'c1@dash-a.test', 'Customer', ['tickets.create', 'tickets.view_own'])).token;
  customer2 = (await user(A, 'dash-a', 'c2@dash-a.test', 'Customer 2', ['tickets.create', 'tickets.view_own'])).token;
  const ag = await user(A, 'dash-a', 'ag@dash-a.test', 'Agent', ['tickets.view_all', 'tickets.reply', 'tickets.assign', 'tickets.edit', 'users.view']);
  agent = ag.token; agentId = ag.id;
  manager = (await user(A, 'dash-a', 'mgr@dash-a.test', 'Manager', ['reports.view', 'departments.view'])).token;
  root = (await login(env, 'root@platform.test')).token;
  cfg = (await call(A.token, 'GET', '/api/v1/tickets/config')).json().data;

  // three tickets: one resolved + assigned, two open (one assigned)
  resolvedId = (await newTicket(customer, 'Resolved one')).json().data.id;
  openId = (await newTicket(customer, 'Still open')).json().data.id;
  await newTicket(customer2, 'Other customer ticket');
  await call(agent, 'PUT', `/api/v1/tickets/${resolvedId}/assignee`, { assigneeId: agentId });
  await call(agent, 'PUT', `/api/v1/tickets/${openId}/assignee`, { assigneeId: agentId });
  await call(agent, 'POST', `/api/v1/tickets/${resolvedId}/messages`, { body: 'On it' });
  await call(agent, 'PATCH', `/api/v1/tickets/${resolvedId}`, { statusId: status('Resolved') });
});
afterAll(() => env.close());

describe('organization dashboard', () => {
  it('needs reports.view', async () => {
    expect((await call(agent, 'GET', '/api/v1/dashboard/admin')).statusCode).toBe(403);
    expect((await call(customer, 'GET', '/api/v1/dashboard/admin')).statusCode).toBe(403);
    expect((await call(manager, 'GET', '/api/v1/dashboard/admin')).statusCode).toBe(200);
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/dashboard/admin' })).statusCode).toBe(401);
  });

  it('reports real ticket activity with consistent series lengths', async () => {
    const d = (await call(A.token, 'GET', '/api/v1/dashboard/admin?range=7d')).json().data;
    expect(d.kpis.created).toBe(3);
    expect(d.kpis.resolved).toBe(1);
    expect(d.kpis.avgFirstResponseMin).not.toBeNull();
    expect(d.kpis.avgResolutionMin).not.toBeNull();
    expect(d.snapshot.openNow).toBe(2);
    expect(d.snapshot.unassignedNow).toBe(1);
    expect(d.series.buckets).toHaveLength(7);
    for (const k of ['created', 'resolved', 'escalations', 'slaFirstResponsePct', 'slaResolutionPct']) expect(d.series[k]).toHaveLength(7);
    expect(d.series.created.reduce((a: number, b: number) => a + b, 0)).toBe(3);
    expect(d.byPriority.map((p: { name: string }) => p.name)).toEqual(['Low', 'Medium', 'High', 'Critical']);
    expect(d.agentWorkload[0]).toMatchObject({ id: agentId, open: 1, resolved: 1 });
    expect(JSON.stringify(d)).not.toContain('NaN');
    // the other presets work and the 90 day view buckets by week
    expect((await call(A.token, 'GET', '/api/v1/dashboard/admin?range=today')).json().data.series.buckets).toHaveLength(1);
    expect((await call(A.token, 'GET', '/api/v1/dashboard/admin?range=90d')).json().data.range.granularity).toBe('week');
  });

  it('validates the range and department filter', async () => {
    expect((await call(A.token, 'GET', '/api/v1/dashboard/admin?range=forever')).statusCode).toBe(400);
    expect((await call(A.token, 'GET', '/api/v1/dashboard/admin?range=custom')).statusCode).toBe(400);
    expect((await call(A.token, 'GET', '/api/v1/dashboard/admin?range=custom&from=2026-02-10&to=2026-02-01')).statusCode).toBe(400);
    expect((await call(A.token, 'GET', '/api/v1/dashboard/admin?range=custom&from=2020-01-01&to=2026-01-01')).statusCode).toBe(400);
    expect((await call(A.token, 'GET', '/api/v1/dashboard/admin?range=custom&from=2020-01-01&to=2020-01-31')).json().data.kpis.created).toBe(0);
    expect((await call(A.token, 'GET', `/api/v1/dashboard/admin?department=${crypto.randomUUID()}`)).statusCode).toBe(404);
    const dept = (await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'Billing', code: 'BILL' })).json().data.id;
    expect((await call(A.token, 'GET', `/api/v1/dashboard/admin?department=${dept}`)).json().data.kpis.created).toBe(0);
  });

  it('never mixes tenants', async () => {
    const b = (await call(B.token, 'GET', '/api/v1/dashboard/admin?range=30d')).json().data;
    expect(b.kpis.created).toBe(0);
    expect(b.snapshot.openNow).toBe(0);
    expect(b.agentWorkload).toEqual([]);
    expect((await call(B.token, 'GET', '/api/v1/dashboard/admin?department=' + (await call(A.token, 'GET', '/api/v1/admin/departments')).json().data[0].id)).statusCode).toBe(404);
  });
});

describe('agent and customer dashboards', () => {
  it('summarises my work vs the queue', async () => {
    const d = (await call(agent, 'GET', '/api/v1/dashboard/agent')).json().data;
    expect(d.mine).toMatchObject({ open: 1, resolvedToday: 1, slaBreached: 0 });
    expect(d.queue.unassigned).toBe(1);
    expect((await call(customer, 'GET', '/api/v1/dashboard/agent')).statusCode).toBe(403);
  });

  it('shows customers only their own counts', async () => {
    const c1 = (await call(customer, 'GET', '/api/v1/dashboard/customer')).json().data;
    expect(c1).toMatchObject({ open: 1, resolved: 1 });
    const c2 = (await call(customer2, 'GET', '/api/v1/dashboard/customer')).json().data;
    expect(c2).toMatchObject({ open: 1, resolved: 0 });
    expect((await call(agent, 'GET', '/api/v1/dashboard/customer')).statusCode).toBe(403);
  });
});

describe('customer satisfaction', () => {
  it('only the requester can rate, only after resolution, and one rating per ticket', async () => {
    expect((await call(customer, 'POST', `/api/v1/tickets/${openId}/rating`, { rating: 5 })).statusCode).toBe(409); // not resolved yet
    expect((await call(customer2, 'POST', `/api/v1/tickets/${resolvedId}/rating`, { rating: 1 })).statusCode).toBe(404); // someone else's ticket
    expect((await call(agent, 'POST', `/api/v1/tickets/${resolvedId}/rating`, { rating: 5 })).statusCode).toBe(403); // staff cannot rate
    expect((await call(customer, 'POST', `/api/v1/tickets/${resolvedId}/rating`, { rating: 6 })).statusCode).toBe(400);
    expect((await call(customer, 'POST', `/api/v1/tickets/${resolvedId}/rating`, { rating: 0 })).statusCode).toBe(400);
    expect((await call(customer, 'POST', `/api/v1/tickets/${resolvedId}/rating`, { rating: 3, comment: 'ok' })).statusCode).toBe(200);
    expect((await call(customer, 'POST', `/api/v1/tickets/${resolvedId}/rating`, { rating: 4, comment: 'better' })).statusCode).toBe(200); // updates, never duplicates
    const detail = (await call(customer, 'GET', `/api/v1/tickets/${resolvedId}`)).json().data;
    expect(detail.rating).toMatchObject({ rating: 4, comment: 'better' });
    expect((await call(agent, 'GET', `/api/v1/tickets/${resolvedId}`)).json().data.rating.rating).toBe(4);
    expect((await call(customer2, 'GET', `/api/v1/tickets/${resolvedId}`)).statusCode).toBe(404);
  });

  it('feeds the dashboard CSAT', async () => {
    const d = (await call(A.token, 'GET', '/api/v1/dashboard/admin?range=7d')).json().data;
    expect(d.kpis.csatAvg).toBe(4);
    expect(d.kpis.csatCount).toBe(1);
    expect(d.csat.distribution.map((x: { count: number }) => x.count)).toEqual([0, 0, 0, 1, 0]);
    expect((await call(B.token, 'GET', '/api/v1/dashboard/admin?range=7d')).json().data.kpis.csatCount).toBe(0);
  });
});

describe('platform dashboard', () => {
  it('is for platform admins only and rolls up across tenants', async () => {
    expect((await call(A.token, 'GET', '/api/v1/platform/dashboard')).statusCode).toBe(403);
    expect((await call(agent, 'GET', '/api/v1/platform/dashboard')).statusCode).toBe(403);
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    await env.app.inject({ method: 'POST', url: `/api/v1/tickets/${openId}/attachments?filename=a.png`, headers: { ...auth(customer), 'content-type': 'application/octet-stream' }, payload: PNG });

    const r = await call(root, 'GET', '/api/v1/platform/dashboard');
    expect(r.statusCode).toBe(200);
    const d = r.json().data;
    expect(d.totals.tenants).toBe(2);
    expect(d.totals.activeTenants).toBe(2);
    expect(d.totals.tickets).toBe(3);
    expect(d.totals.tickets30d).toBe(3);
    expect(d.totals.users).toBeGreaterThanOrEqual(6);
    expect(d.totals.storageBytes).toBe(PNG.length);
    expect(d.health).toMatchObject({ failedJobs: 0, failedAiCalls24h: 0 });
    expect(d.health.dbLatencyMs).toBeGreaterThanOrEqual(0);
    expect(d.health.uptimeSeconds).toBeGreaterThanOrEqual(0);
    const rowA = d.tenants.find((t: { slug: string }) => t.slug === 'dash-a');
    expect(rowA).toMatchObject({ tickets: 3, storageBytes: PNG.length, status: 'active' });
    expect(d.tenants.find((t: { slug: string }) => t.slug === 'dash-b')).toMatchObject({ tickets: 0, storageBytes: 0 });
    // no secrets or personal data in the rollup
    expect(JSON.stringify(d)).not.toMatch(/passwordHash|apiKey|@dash-a\.test/);
  });

  it('suspending a tenant shows in the rollup', async () => {
    await call(root, 'PATCH', `/api/v1/platform/tenants/${B.tenant.id}`, { status: 'suspended' });
    const d = (await call(root, 'GET', '/api/v1/platform/dashboard')).json().data;
    expect(d.totals.activeTenants).toBe(1);
    expect(d.totals.tenantsByStatus).toMatchObject({ active: 1, suspended: 1 });
  });
});
