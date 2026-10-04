import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

/** API behaviour the web UI relies on: real names in ticket responses, safe landing paths, validated branding. */
let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let customer: string, agent: string, customerId: string, agentId: string;

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });

async function user(admin: typeof A, slug: string, email: string, name: string, permissions: string[]) {
  const role = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: `${name} role`, permissions })).json().data;
  const u = (await call(admin.token, 'POST', '/api/v1/admin/users', { email, name, password: PASSWORD, roleIds: [role.id] })).json().data;
  return { id: u.id as string, token: (await login(env, email, slug)).token };
}

beforeAll(async () => {
  env = await makeEnv();
  A = await makeTenant(env, 'ui-a');
  B = await makeTenant(env, 'ui-b');
  const c = await user(A, 'ui-a', 'cathy@ui-a.test', 'Cathy Customer', ['tickets.create', 'tickets.view_own', 'tickets.reply']);
  customer = c.token; customerId = c.id;
  // note: the agent has NO users.view, which is exactly the case where the old UI could only show "User"
  const a = await user(A, 'ui-a', 'ann@ui-a.test', 'Ann Agent', ['tickets.view_all', 'tickets.reply', 'tickets.note', 'tickets.assign', 'tickets.edit']);
  agent = a.token; agentId = a.id;
});
afterAll(() => env.close());

describe('names in ticket responses', () => {
  it('a customer sees the real name of the agent who replied, and no email addresses', async () => {
    const t = (await call(customer, 'POST', '/api/v1/tickets', { subject: 'Where is my order', description: 'Placed it a week ago' })).json().data;
    await call(agent, 'POST', `/api/v1/tickets/${t.id}/messages`, { body: 'Looking into it' });
    const res = await call(customer, 'GET', `/api/v1/tickets/${t.id}`);
    const people = res.json().data.people as Record<string, string>;
    expect(people[customerId]).toBe('Cathy Customer');
    expect(people[agentId]).toBe('Ann Agent');
    expect(res.body).not.toContain('@ui-a.test');
  });

  it('shows the assignee name in the staff queue, and customers never get that map', async () => {
    const t = (await call(customer, 'POST', '/api/v1/tickets', { subject: 'Broken tile', description: 'It cracked' })).json().data;
    expect((await call(agent, 'PUT', `/api/v1/tickets/${t.id}/assignee`, { assigneeId: agentId })).statusCode).toBe(200);
    const staff = (await call(agent, 'GET', '/api/v1/tickets?assignee=me&limit=50')).json();
    expect(staff.data.map((x: { id: string }) => x.id)).toContain(t.id);
    expect(staff.meta.people[agentId]).toBe('Ann Agent');
    const mine = (await call(customer, 'GET', '/api/v1/tickets?limit=50')).json();
    expect(mine.meta.people).toBeUndefined();
  });

  it('only resolves people of the caller’s own organisation', async () => {
    const other = (await call(B.token, 'GET', '/api/v1/admin/users?limit=5')).json().data[0].id as string;
    expect(await env.store.forTenant(A.tenant.id).users.names([other, customerId])).toEqual({ [customerId]: 'Cathy Customer' });
    expect(await env.store.forTenant(A.tenant.id).users.names([])).toEqual({});
  });
});

describe('landing paths cannot leave the app', () => {
  it('rejects protocol-relative and external paths when creating or editing a role', async () => {
    for (const bad of ['//evil', '//evil/x', 'https://evil.example', '/has space', 'agent']) {
      expect((await call(A.token, 'POST', '/api/v1/admin/roles', { name: `Bad ${bad}`, permissions: [], landingPath: bad })).statusCode).toBe(400);
    }
    const ok = await call(A.token, 'POST', '/api/v1/admin/roles', { name: 'Desk', permissions: ['tickets.view_all'], landingPath: '/agent' });
    expect(ok.statusCode).toBe(201);
    const id = ok.json().data.id as string;
    expect((await call(A.token, 'PATCH', `/api/v1/admin/roles/${id}`, { landingPath: '//evil' })).statusCode).toBe(400);
    expect((await call(A.token, 'PATCH', `/api/v1/admin/roles/${id}`, { landingPath: '/manager' })).statusCode).toBe(200);
  });

  it('applies the same rule when a platform admin provisions a tenant', async () => {
    const root = (await login(env, 'root@platform.test')).token;
    const make = (slug: string, landingPath: string) => call(root, 'POST', '/api/v1/platform/tenants', { slug, name: slug, admin: { email: `a@${slug}.test`, name: 'A', password: PASSWORD }, adminRole: { landingPath } });
    expect((await make('ui-evil', '//evil')).statusCode).toBe(400);
    expect((await make('ui-fine', '/admin')).statusCode).toBe(201);
  });
});

describe('branding is validated', () => {
  const put = (branding: object) => call(A.token, 'PUT', '/api/v1/settings', { branding });

  it('accepts a hex colour and a welcome message, and keeps unknown keys', async () => {
    const r = await put({ primaryColor: '#3b5bdb', welcomeMessage: 'Hello!', custom: 'kept' });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.branding).toMatchObject({ primaryColor: '#3b5bdb', welcomeMessage: 'Hello!', custom: 'kept' });
    expect((await call(A.token, 'GET', '/api/v1/settings')).json().data.branding.primaryColor).toBe('#3b5bdb');
  });

  it('refuses anything that is not a plain 6-digit hex colour (it ends up in a stylesheet)', async () => {
    for (const bad of ['red', '#fff', '#12345g', 'url(javascript:alert(1))', '#3b5bdb; background:red', 'rgb(0,0,0)']) {
      expect((await put({ primaryColor: bad })).statusCode, bad).toBe(400);
    }
    expect((await put({ welcomeMessage: 'x'.repeat(301) })).statusCode).toBe(400);
    expect((await put({ primaryColor: null })).statusCode).toBe(200); // reset to the default
  });
});
