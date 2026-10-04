import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
  const t = await makeTenant(env, 'acme');
  // role with a custom landing page, assigned to a user: redirect is data-driven
  const role = (await env.app.inject({ method: 'POST', url: '/api/v1/admin/roles', headers: auth(t.token), payload: { name: 'Tier 1', landingPath: '/agent', permissions: ['users.view'] } })).json().data;
  await env.app.inject({ method: 'POST', url: '/api/v1/admin/users', headers: auth(t.token), payload: { email: 'agent@acme.test', name: 'Agent', password: PASSWORD, roleIds: [role.id] } });
});
afterAll(() => env.close());

describe('authentication', () => {
  it('redirects by configured role landing path / platform admin', async () => {
    expect((await login(env, 'agent@acme.test', 'acme')).body.data.redirectTo).toBe('/agent');
    expect((await login(env, 'admin@acme.test', 'acme')).body.data.redirectTo).toBe('/admin');
    expect((await login(env, 'root@platform.test')).body.data.redirectTo).toBe('/super-admin');
  });

  it('login without tenant hint resolves a unique email', async () => {
    expect((await login(env, 'agent@acme.test')).res.statusCode).toBe(200);
  });

  it('rejects bad credentials with a generic message and never leaks hashes', async () => {
    const bad = await login(env, 'agent@acme.test', 'acme', 'wrong-password');
    expect(bad.res.statusCode).toBe(401);
    const unknown = await login(env, 'nobody@acme.test', 'acme');
    expect(unknown.body.error.message).toBe(bad.body.error.message);
    const ok = await login(env, 'agent@acme.test', 'acme');
    expect(JSON.stringify(ok.body)).not.toMatch(/passwordHash|\$argon2/);
    expect(ok.body.data.refreshToken).toBeDefined(); // body transport requested
  });

  it('refresh tokens rotate and reuse revokes the whole family', async () => {
    const first = (await login(env, 'agent@acme.test', 'acme')).body.data.refreshToken as string;
    const rot = await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: { 'x-token-transport': 'body' }, payload: { refreshToken: first } });
    expect(rot.statusCode).toBe(200);
    const second = rot.json().data.refreshToken as string;
    expect(second).not.toBe(first);
    // replay of the old token -> rejected and family revoked
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: first } })).statusCode).toBe(401);
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: second } })).statusCode).toBe(401);
  });

  it('browser flow: refresh token is an httpOnly cookie and not in the body', async () => {
    const res = await env.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'agent@acme.test', password: PASSWORD, tenant: 'acme' } });
    expect(res.json().data.refreshToken).toBeUndefined();
    const c = res.headers['set-cookie'] as string;
    expect(c).toMatch(/rt=/);
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Strict/i);
  });

  it('logout revokes the session', async () => {
    const rt = (await login(env, 'agent@acme.test', 'acme')).body.data.refreshToken as string;
    await env.app.inject({ method: 'POST', url: '/api/v1/auth/logout', payload: { refreshToken: rt } });
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: rt } })).statusCode).toBe(401);
  });

  it('requires authentication on protected routes', async () => {
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/admin/users' })).statusCode).toBe(401);
    expect((await env.app.inject({ method: 'GET', url: '/api/v1/admin/users', headers: { authorization: 'Bearer garbage' } })).statusCode).toBe(401);
  });

  it('locks the account after repeated failures, even for the right password', async () => {
    for (let i = 0; i < 5; i++) await login(env, 'admin@acme.test', 'acme', 'wrong-password');
    expect((await login(env, 'admin@acme.test', 'acme')).res.statusCode).toBe(401);
  });
});
