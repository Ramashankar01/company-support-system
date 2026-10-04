import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
let admin: Awaited<ReturnType<typeof makeTenant>>;
let limited: string;
let root: string;

const call = (token: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  env.app.inject({ method, url, headers: auth(token), payload });

beforeAll(async () => {
  env = await makeEnv();
  admin = await makeTenant(env, 'rbac-co');
  const role = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: 'Viewer', permissions: ['users.view'] })).json().data;
  await call(admin.token, 'POST', '/api/v1/admin/users', { email: 'v@rbac-co.test', name: 'V', password: PASSWORD, roleIds: [role.id] });
  limited = (await login(env, 'v@rbac-co.test', 'rbac-co')).token;
  root = (await login(env, 'root@platform.test')).token;
});
afterAll(() => env.close());

describe('RBAC', () => {
  it('allows what the role grants and denies the rest', async () => {
    expect((await call(limited, 'GET', '/api/v1/admin/users')).statusCode).toBe(200);
    expect((await call(limited, 'POST', '/api/v1/admin/users', { email: 'n@rbac-co.test', name: 'N', password: PASSWORD })).statusCode).toBe(403);
    expect((await call(limited, 'GET', '/api/v1/admin/roles')).statusCode).toBe(403);
    expect((await call(limited, 'GET', '/api/v1/admin/audit-logs')).statusCode).toBe(403);
    expect((await call(limited, 'GET', '/api/v1/platform/tenants')).statusCode).toBe(403);
  });

  it('prevents privilege escalation: cannot grant permissions you do not hold', async () => {
    const mid = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: 'Mid', permissions: ['roles.manage', 'roles.view', 'users.create', 'users.view'] })).json().data;
    await call(admin.token, 'POST', '/api/v1/admin/users', { email: 'm@rbac-co.test', name: 'M', password: PASSWORD, roleIds: [mid.id] });
    const m = (await login(env, 'm@rbac-co.test', 'rbac-co')).token;
    expect((await call(m, 'POST', '/api/v1/admin/roles', { name: 'Evil', permissions: ['users.delete'] })).statusCode).toBe(403);
    const adminRole = (await call(admin.token, 'GET', '/api/v1/admin/roles')).json().data.find((r: { name: string }) => r.name === 'Administrator');
    expect((await call(m, 'POST', '/api/v1/admin/users', { email: 'e@rbac-co.test', name: 'E', password: PASSWORD, roleIds: [adminRole.id] })).statusCode).toBe(403);
    expect((await call(m, 'PATCH', `/api/v1/admin/roles/${adminRole.id}`, { permissions: [] })).statusCode).toBe(403);
  });

  it('platform admin cannot use tenant-scoped admin routes; tenant admin cannot use platform routes', async () => {
    expect((await call(root, 'GET', '/api/v1/admin/users')).statusCode).toBe(403);
    expect((await call(admin.token, 'POST', '/api/v1/platform/tenants', {})).statusCode).toBe(403);
  });

  it('API key permissions are limited to what it was issued, and revocation is immediate', async () => {
    const k = (await call(admin.token, 'POST', '/api/v1/admin/api-keys', { name: 'ro', permissions: ['users.view'] })).json().data;
    const h = { 'x-api-key': k.key };
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/admin/users', headers: h })).statusCode).toBe(200);
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/admin/roles', headers: h })).statusCode).toBe(403);
    await call(admin.token, 'DELETE', `/api/v1/admin/api-keys/${k.id}`);
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/admin/users', headers: h })).statusCode).toBe(401);
  });

  it('super admin can onboard a new company without code changes', async () => {
    const res = await call(root, 'POST', '/api/v1/platform/tenants', {
      slug: 'new-co', name: 'New Co', admin: { email: 'a@new-co.test', name: 'A', password: PASSWORD }, adminRole: { name: 'Head of Support', landingPath: '/hq' },
    });
    expect(res.statusCode).toBe(201);
    expect((await login(env, 'a@new-co.test', 'new-co')).body.data.redirectTo).toBe('/hq');
    expect((await call(root, 'POST', '/api/v1/platform/tenants', { slug: 'new-co', name: 'Dup', admin: { email: 'b@x.test', name: 'B', password: PASSWORD } })).statusCode).toBe(409);
  });

  it('enforces password policy and validates input', async () => {
    expect((await call(admin.token, 'POST', '/api/v1/admin/users', { email: 'w@rbac-co.test', name: 'W', password: 'short' })).statusCode).toBe(400);
    expect((await call(admin.token, 'POST', '/api/v1/admin/roles', { name: 'Bad', permissions: ['not.a.permission'] })).statusCode).toBe(400);
  });

  it('permission changes take effect on the next request (no stale tokens)', async () => {
    const roles = (await call(admin.token, 'GET', '/api/v1/admin/roles')).json().data as { id: string; name: string }[];
    const viewer = roles.find((r) => r.name === 'Viewer')!;
    await call(admin.token, 'PATCH', `/api/v1/admin/roles/${viewer.id}`, { permissions: [] });
    expect((await call(limited, 'GET', '/api/v1/admin/users')).statusCode).toBe(403);
  });
});
