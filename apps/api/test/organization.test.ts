import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;

const call = (token: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  env.app.inject({ method, url, headers: auth(token), payload });

beforeAll(async () => {
  env = await makeEnv();
  A = await makeTenant(env, 'org-a');
  B = await makeTenant(env, 'org-b');
});
afterAll(() => env.close());

describe('departments', () => {
  it('creates, normalizes the code, rejects duplicates, and is fully dynamic (no predefined rows)', async () => {
    expect((await call(A.token, 'GET', '/api/v1/admin/departments')).json().data).toEqual([]);
    const r = await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'Store Operations', code: 'store-ops' });
    expect(r.statusCode).toBe(201);
    expect(r.json().data.code).toBe('STORE-OPS');
    expect((await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'Other', code: 'STORE-OPS' })).statusCode).toBe(409);
    expect((await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'store operations', code: 'X1' })).statusCode).toBe(409);
    // the same code is fine in another tenant
    expect((await call(B.token, 'POST', '/api/v1/admin/departments', { name: 'Store Operations', code: 'STORE-OPS' })).statusCode).toBe(201);
  });

  it('manages members and levels, validating everything against the tenant', async () => {
    const dept = (await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'Billing', code: 'BILL' })).json().data;
    const lvl = (await call(A.token, 'POST', '/api/v1/admin/hierarchy', { name: 'Tier 1', escalationTimeoutMinutes: 60 })).json().data;
    const me = A.adminUserId;
    expect((await call(A.token, 'PUT', `/api/v1/admin/departments/${dept.id}/members/${me}`, { levelId: lvl.id })).statusCode).toBe(200);
    const detail = (await call(A.token, 'GET', `/api/v1/admin/departments/${dept.id}`)).json().data;
    expect(detail.memberCount).toBe(1);
    expect(detail.members[0]).toMatchObject({ userId: me, levelId: lvl.id });
    // manager must be a real user of this tenant
    expect((await call(A.token, 'PATCH', `/api/v1/admin/departments/${dept.id}`, { managerId: me })).statusCode).toBe(200);
    expect((await call(A.token, 'PATCH', `/api/v1/admin/departments/${dept.id}`, { managerId: B.adminUserId })).statusCode).toBe(400);
    // level in use cannot be deleted
    expect((await call(A.token, 'DELETE', `/api/v1/admin/hierarchy/${lvl.id}`)).statusCode).toBe(409);
    expect((await call(A.token, 'DELETE', `/api/v1/admin/departments/${dept.id}/members/${me}`)).statusCode).toBe(200);
    expect((await call(A.token, 'DELETE', `/api/v1/admin/hierarchy/${lvl.id}`)).statusCode).toBe(200);
    expect((await call(A.token, 'DELETE', `/api/v1/admin/departments/${dept.id}`)).statusCode).toBe(200);
  });
});

describe('hierarchy', () => {
  it('builds an ordered escalation chain, rejects loops, and reorders', async () => {
    const mk = async (body: object) => (await call(B.token, 'POST', '/api/v1/admin/hierarchy', body)).json().data;
    const l3 = await mk({ name: 'Expert' });
    const l2 = await mk({ name: 'Technical', escalatesToId: l3.id });
    const l1 = await mk({ name: 'Support Executive', escalatesToId: l2.id, escalationTimeoutMinutes: 30 });
    // loop: Expert -> Support Executive -> Technical -> Expert
    expect((await call(B.token, 'PATCH', `/api/v1/admin/hierarchy/${l3.id}`, { escalatesToId: l1.id })).statusCode).toBe(400);
    expect((await call(B.token, 'PATCH', `/api/v1/admin/hierarchy/${l1.id}`, { escalatesToId: l1.id })).statusCode).toBe(400);
    expect((await call(B.token, 'POST', '/api/v1/admin/hierarchy', { name: 'expert' })).statusCode).toBe(409);

    const order = (await call(B.token, 'PUT', '/api/v1/admin/hierarchy/order', { ids: [l1.id, l2.id, l3.id] })).json().data;
    expect(order.map((l: { name: string }) => l.name)).toEqual(['Support Executive', 'Technical', 'Expert']);
    expect((await call(B.token, 'PUT', '/api/v1/admin/hierarchy/order', { ids: [l1.id, l2.id] })).statusCode).toBe(400);

    // deleting a level clears references to it
    expect((await call(B.token, 'DELETE', `/api/v1/admin/hierarchy/${l3.id}`)).statusCode).toBe(200);
    const left = (await call(B.token, 'GET', '/api/v1/admin/hierarchy')).json().data;
    expect(left.find((l: { id: string }) => l.id === l2.id).escalatesToId).toBeNull();
  });
});

describe('organization: tenant isolation and RBAC', () => {
  it('tenant A cannot see or change B departments, levels or memberships', async () => {
    const bDept = (await call(B.token, 'POST', '/api/v1/admin/departments', { name: 'B Secret', code: 'BSEC' })).json().data;
    const bLevel = (await call(B.token, 'POST', '/api/v1/admin/hierarchy', { name: 'B Level' })).json().data;
    expect((await call(A.token, 'GET', `/api/v1/admin/departments/${bDept.id}`)).statusCode).toBe(404);
    expect((await call(A.token, 'PATCH', `/api/v1/admin/departments/${bDept.id}`, { name: 'x' })).statusCode).toBe(404);
    expect((await call(A.token, 'DELETE', `/api/v1/admin/departments/${bDept.id}`)).statusCode).toBe(404);
    expect((await call(A.token, 'PUT', `/api/v1/admin/departments/${bDept.id}/members/${A.adminUserId}`, {})).statusCode).toBe(404);
    expect((await call(A.token, 'PATCH', `/api/v1/admin/hierarchy/${bLevel.id}`, { name: 'x' })).statusCode).toBe(404);
    expect((await call(A.token, 'DELETE', `/api/v1/admin/hierarchy/${bLevel.id}`)).statusCode).toBe(404);
    // A's own department cannot use B's level or B's user
    const aDept = (await call(A.token, 'POST', '/api/v1/admin/departments', { name: 'A Dept', code: 'ADEP' })).json().data;
    expect((await call(A.token, 'PUT', `/api/v1/admin/departments/${aDept.id}/members/${A.adminUserId}`, { levelId: bLevel.id })).statusCode).toBe(400);
    expect((await call(A.token, 'PUT', `/api/v1/admin/departments/${aDept.id}/members/${B.adminUserId}`, {})).statusCode).toBe(400);
    expect((await call(A.token, 'POST', '/api/v1/admin/hierarchy', { name: 'Mine', escalatesToId: bLevel.id })).statusCode).toBe(400);
    const names = (await call(A.token, 'GET', '/api/v1/admin/departments')).json().data.map((d: { name: string }) => d.name);
    expect(names).not.toContain('B Secret');
    const bAfter = (await call(B.token, 'GET', `/api/v1/admin/departments/${bDept.id}`)).json().data;
    expect(bAfter.name).toBe('B Secret');
    expect(bAfter.memberCount).toBe(0);
  });

  it('view and manage permissions are separate', async () => {
    const role = (await call(A.token, 'POST', '/api/v1/admin/roles', { name: 'Org Viewer', permissions: ['departments.view', 'hierarchy.view'] })).json().data;
    await call(A.token, 'POST', '/api/v1/admin/users', { email: 'ov@org-a.test', name: 'OV', password: PASSWORD, roleIds: [role.id] });
    const { login } = await import('./helpers');
    const t = (await login(env, 'ov@org-a.test', 'org-a')).token;
    expect((await call(t, 'GET', '/api/v1/admin/departments')).statusCode).toBe(200);
    expect((await call(t, 'GET', '/api/v1/admin/hierarchy')).statusCode).toBe(200);
    expect((await call(t, 'POST', '/api/v1/admin/departments', { name: 'Z', code: 'ZZ' })).statusCode).toBe(403);
    expect((await call(t, 'POST', '/api/v1/admin/hierarchy', { name: 'Z' })).statusCode).toBe(403);
  });
});
