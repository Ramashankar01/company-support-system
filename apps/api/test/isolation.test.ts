import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@cs/core';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let bUserId: string, bRoleId: string, bKeyId: string, bHookId: string;

beforeAll(async () => {
  env = await makeEnv();
  A = await makeTenant(env, 'tenant-a');
  B = await makeTenant(env, 'tenant-b');
  const call = async (method: 'POST', url: string, payload: object) =>
    (await env.app.inject({ method, url, headers: auth(B.token), payload })).json().data;
  bRoleId = (await call('POST', '/api/v1/admin/roles', { name: 'B-only', permissions: ['users.view'] })).id;
  bUserId = (await call('POST', '/api/v1/admin/users', { email: 'u@tenant-b.test', name: 'U', password: PASSWORD, roleIds: [bRoleId] })).id;
  bKeyId = (await call('POST', '/api/v1/admin/api-keys', { name: 'k', permissions: ['users.view'] })).id;
  bHookId = (await call('POST', '/api/v1/admin/webhooks', { url: 'http://localhost:9/x', events: ['user.created'] })).id;
});
afterAll(() => env.close());

const req = (token: string, method: 'GET' | 'PATCH' | 'DELETE' | 'POST', url: string, payload?: object) =>
  env.app.inject({ method, url, headers: auth(token), payload });

describe('tenant isolation (A must never touch B)', () => {
  it.each([
    ['GET', () => `/api/v1/admin/users/${bUserId}`],
    ['PATCH', () => `/api/v1/admin/users/${bUserId}`],
    ['DELETE', () => `/api/v1/admin/users/${bUserId}`],
    ['PATCH', () => `/api/v1/admin/roles/${bRoleId}`],
    ['DELETE', () => `/api/v1/admin/roles/${bRoleId}`],
    ['DELETE', () => `/api/v1/admin/api-keys/${bKeyId}`],
    ['PATCH', () => `/api/v1/admin/webhooks/${bHookId}`],
    ['DELETE', () => `/api/v1/admin/webhooks/${bHookId}`],
  ] as const)('%s %s by guessed id is 404 for tenant A', async (method, url) => {
    const res = await req(A.token, method, url(), method === 'PATCH' ? { name: 'hacked', description: 'x', url: 'http://localhost:1/y' } : undefined);
    expect(res.statusCode).toBe(404);
  });

  it('B data is untouched after A attacks', async () => {
    const u = await req(B.token, 'GET', `/api/v1/admin/users/${bUserId}`);
    expect(u.json().data.status).toBe('active');
    expect(u.json().data.name).toBe('U');
  });

  it('lists only contain own tenant rows', async () => {
    const users = (await req(A.token, 'GET', '/api/v1/admin/users')).json();
    expect(users.data.map((x: { email: string }) => x.email)).toEqual(['admin@tenant-a.test']);
    const roles = (await req(A.token, 'GET', '/api/v1/admin/roles')).json().data.map((r: { name: string }) => r.name);
    expect(roles).not.toContain('B-only');
    expect((await req(A.token, 'GET', '/api/v1/admin/api-keys')).json().data).toHaveLength(0);
    expect((await req(A.token, 'GET', '/api/v1/admin/webhooks')).json().data).toHaveLength(0);
  });

  it('cannot assign another tenant\'s role to a user', async () => {
    const res = await req(A.token, 'POST', '/api/v1/admin/users', { email: 'x@tenant-a.test', name: 'X', password: PASSWORD, roleIds: [bRoleId] });
    expect(res.statusCode).toBe(400);
  });

  it('forged tenantId in body / query / header is ignored', async () => {
    const res = await env.app.inject({
      method: 'POST', url: `/api/v1/admin/roles?tenantId=${B.tenant.id}`, headers: { ...auth(A.token), 'x-tenant-id': B.tenant.id },
      payload: { name: 'forged', permissions: [], tenantId: B.tenant.id },
    });
    expect(res.statusCode).toBe(201);
    const bRoles = (await req(B.token, 'GET', '/api/v1/admin/roles')).json().data.map((r: { name: string }) => r.name);
    expect(bRoles).not.toContain('forged');
  });

  it('A\'s audit log never shows B events', async () => {
    const logs = (await req(A.token, 'GET', '/api/v1/admin/audit-logs')).json().data as { tenantId: string }[];
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every((l) => l.tenantId === A.tenant.id)).toBe(true);
  });

  it('A\'s API key only sees A data', async () => {
    const k = (await req(A.token, 'POST', '/api/v1/admin/api-keys', { name: 'a-key', permissions: ['users.view'] })).json().data;
    expect(k.key).toMatch(/^cs_/);
    const res = await env.app.inject({ method: 'GET', url: '/api/v1/admin/users', headers: { 'x-api-key': k.key } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((x: { email: string }) => x.email)).toEqual(['admin@tenant-a.test']);
    expect((await env.app.inject({ method: 'GET', url: `/api/v1/admin/users/${bUserId}`, headers: { 'x-api-key': k.key } })).statusCode).toBe(404);
    // listing never re-exposes the raw key or its hash
    const listed = JSON.stringify((await req(A.token, 'GET', '/api/v1/admin/api-keys')).json());
    expect(listed).not.toContain(k.key);
    expect(listed).not.toContain('keyHash');
  });

  it('tenant-bound repos can never create or read across tenants', async () => {
    const role = await env.store.forTenant(A.tenant.id).roles.create({ id: newId(), name: 'direct', landingPath: '/', permissionCodes: [] });
    expect(role.tenantId).toBe(A.tenant.id);
    expect(await env.store.forTenant(B.tenant.id).roles.get(role.id)).toBeNull();
  });

  it('suspended tenant is locked out immediately, other tenant unaffected', async () => {
    const root = (await login(env, 'root@platform.test')).token;
    const res = await req(root, 'PATCH', `/api/v1/platform/tenants/${B.tenant.id}`, { status: 'suspended' });
    expect(res.statusCode).toBe(200);
    expect((await req(B.token, 'GET', '/api/v1/admin/users')).statusCode).toBe(401);
    expect((await login(env, 'admin@tenant-b.test', 'tenant-b')).res.statusCode).toBe(401);
    expect((await req(A.token, 'GET', '/api/v1/admin/users')).statusCode).toBe(200);
  });
});
