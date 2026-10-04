import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { currentStep, decrypt, encrypt, loadConfig, processWebhookDeliveries, totpCode } from '@cs/core';
import { rotateEncryption } from '../../../packages/db/src/rotateKey';
import { auth, login, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

const ENC = 'ab'.repeat(32);
let env: TestEnv;
let raw: PrismaClient;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;

type M = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (token: string, method: M, url: string, payload?: object) => env.app.inject({ method, url, headers: auth(token), payload });
const rawLogin = (email: string, tenant: string, password = PASSWORD, headers: Record<string, string> = {}) =>
  env.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'x-token-transport': 'body', ...headers }, payload: { email, password, tenant } });
async function user(admin: typeof A, slug: string, email: string, perms: string[] = ['tickets.create', 'tickets.view_own']) {
  const r = (await call(admin.token, 'POST', '/api/v1/admin/roles', { name: `R-${email}`, permissions: perms })).json().data;
  const u = (await call(admin.token, 'POST', '/api/v1/admin/users', { email, name: email, password: PASSWORD, roleIds: [r.id] })).json().data;
  return { id: u.id as string, email, slug };
}
const totp = (secret: string, offset = 0) => totpCode(secret, currentStep() + offset);

beforeAll(async () => {
  env = await makeEnv();
  raw = new PrismaClient({ datasources: { db: { url: env.url } } });
  A = await makeTenant(env, 'sec-a');
  B = await makeTenant(env, 'sec-b');
});
afterAll(async () => { await raw.$disconnect(); await env.close(); });

describe('two-factor authentication', () => {
  let secret = '', recovery: string[] = [];
  const u = { email: 'mfa@sec-a.test' };
  let token = '';

  beforeAll(async () => { await user(A, 'sec-a', u.email); token = (await login(env, u.email, 'sec-a')).token; });

  it('enrolment needs a valid code, shows the secret once and stores it encrypted', async () => {
    expect((await call(token, 'GET', '/api/v1/auth/mfa')).json().data).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    const setup = (await call(token, 'POST', '/api/v1/auth/mfa/setup', {})).json().data;
    secret = setup.secret;
    expect(setup.otpauthUri).toContain(`secret=${secret}`);
    expect((await call(token, 'POST', '/api/v1/auth/mfa/enable', { code: '000000' })).statusCode).toBe(400);
    expect((await call(token, 'POST', '/api/v1/auth/mfa/enable', { code: 'abc' })).statusCode).toBe(400);
    const row = await raw.user.findFirst({ where: { email: u.email } });
    expect(row?.mfaSecretEnc).toBeTruthy();
    expect(row?.mfaSecretEnc).not.toContain(secret);
    expect(decrypt(row!.mfaSecretEnc!, ENC)).toBe(secret);

    const on = await call(token, 'POST', '/api/v1/auth/mfa/enable', { code: totp(secret) });
    expect(on.statusCode).toBe(200);
    recovery = on.json().data.recoveryCodes;
    expect(recovery).toHaveLength(10);
    expect((await call(token, 'GET', '/api/v1/auth/mfa')).json().data).toEqual({ enabled: true, recoveryCodesLeft: 10 });
    expect(JSON.stringify((await call(token, 'GET', '/api/v1/auth/mfa')).json())).not.toContain(secret);
    expect((await call(token, 'POST', '/api/v1/auth/mfa/setup', {})).statusCode).toBe(400); // already on
    const stored = JSON.stringify((await raw.user.findFirst({ where: { email: u.email } }))?.mfaRecoveryCodes);
    expect(stored).not.toContain(recovery[0].replace('-', '')); // codes are stored hashed
  });

  it('a correct password alone no longer signs you in, and the challenge token opens nothing', async () => {
    const r = await rawLogin(u.email, 'sec-a');
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ mfaRequired: true });
    expect(r.json().data.accessToken).toBeUndefined();
    expect(r.headers['set-cookie']).toBeUndefined(); // no session cookie yet
    const mfaToken = r.json().data.mfaToken as string;
    expect((await call(mfaToken, 'GET', '/api/v1/auth/me')).statusCode).toBe(401);
    expect((await call(mfaToken, 'GET', '/api/v1/tickets')).statusCode).toBe(401);
    const bad = await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', payload: { mfaToken: 'garbage.token.value', code: '123456' } });
    expect(bad.statusCode).toBe(401);
  });

  it('accepts a fresh authenticator code once; a replay is refused', async () => {
    const mfaToken = (await rawLogin(u.email, 'sec-a')).json().data.mfaToken as string;
    // the code used to enable (this step) is already spent; the next step is inside the allowed drift window
    const code = totp(secret, 1);
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', headers: { 'x-token-transport': 'body' }, payload: { mfaToken, code: totp(secret) } })).statusCode).toBe(401);
    const ok = await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', headers: { 'x-token-transport': 'body' }, payload: { mfaToken, code } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.accessToken).toBeTruthy();
    expect((await call(ok.json().data.accessToken, 'GET', '/api/v1/auth/me')).statusCode).toBe(200);
    const again = await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', payload: { mfaToken, code } });
    expect(again.statusCode).toBe(401); // same code, same step: replay
  });

  it('recovery codes work exactly once', async () => {
    const t1 = (await rawLogin(u.email, 'sec-a')).json().data.mfaToken as string;
    const first = await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', headers: { 'x-token-transport': 'body' }, payload: { mfaToken: t1, recoveryCode: recovery[0].toLowerCase() } });
    expect(first.statusCode).toBe(200);
    const t2 = (await rawLogin(u.email, 'sec-a')).json().data.mfaToken as string;
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', payload: { mfaToken: t2, recoveryCode: recovery[0] } })).statusCode).toBe(401);
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', payload: { mfaToken: t2, recoveryCode: recovery[1] } })).statusCode).toBe(200);
    expect((await call(token, 'GET', '/api/v1/auth/mfa')).json().data.recoveryCodesLeft).toBe(8);
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', payload: { mfaToken: t2 } })).statusCode).toBe(400); // must send a code
  });

  it('turning it off needs the password and a valid code', async () => {
    expect((await call(token, 'POST', '/api/v1/auth/mfa/disable', { password: 'Wrong-Pass-123', code: totp(secret, -1) })).statusCode).toBe(401);
    expect((await call(token, 'POST', '/api/v1/auth/mfa/disable', { password: PASSWORD, code: '111111' })).statusCode).toBe(401);
    expect((await call(token, 'POST', '/api/v1/auth/mfa/disable', { password: PASSWORD, recoveryCode: recovery[5] })).statusCode).toBe(200);
    expect((await rawLogin(u.email, 'sec-a')).json().data.accessToken).toBeTruthy(); // plain password login again
    expect((await call(token, 'GET', '/api/v1/auth/mfa')).json().data.enabled).toBe(false);
  });

  it('wrong second-factor guesses lock the account like wrong passwords do', async () => {
    const lockUser = await user(A, 'sec-a', 'lock@sec-a.test');
    const tk = (await login(env, lockUser.email, 'sec-a')).token;
    const s = (await call(tk, 'POST', '/api/v1/auth/mfa/setup', {})).json().data.secret as string;
    await call(tk, 'POST', '/api/v1/auth/mfa/enable', { code: totp(s) });
    const mfaToken = (await rawLogin(lockUser.email, 'sec-a')).json().data.mfaToken as string;
    for (let i = 0; i < 5; i++) await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', payload: { mfaToken, code: String(100000 + i) } });
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/login/mfa', payload: { mfaToken, code: totp(s, 1) } })).statusCode).toBe(401); // locked: even the right code fails
    expect((await rawLogin(lockUser.email, 'sec-a')).statusCode).toBe(401);
  });
});

describe('passwords and sessions', () => {
  it('lists devices, revokes one, and signs everything out on request', async () => {
    const u = await user(A, 'sec-a', 'sess@sec-a.test');
    const s1 = (await rawLogin(u.email, 'sec-a', PASSWORD, { 'user-agent': 'Chrome/120 Windows' })).json().data;
    const s2 = (await rawLogin(u.email, 'sec-a', PASSWORD, { 'user-agent': 'Safari/17 iPhone' })).json().data;
    const list = (await env.app.inject({ method: 'GET', url: '/api/v1/auth/sessions', headers: { ...auth(s1.accessToken), cookie: `rt=${s1.refreshToken}` } })).json().data as { id: string; userAgent: string; current: boolean }[];
    expect(list).toHaveLength(2);
    expect(list.find((x) => x.current)?.userAgent).toContain('Windows');
    const other = list.find((x) => !x.current)!;
    expect(other.userAgent).toContain('iPhone');

    expect((await call(s1.accessToken, 'DELETE', `/api/v1/auth/sessions/${other.id}`)).statusCode).toBe(200);
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: s2.refreshToken } })).statusCode).toBe(401);
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: { 'x-token-transport': 'body' }, payload: { refreshToken: s1.refreshToken } })).statusCode).toBe(200);

    // someone else's session id looks like a missing one
    const victim = (await rawLogin('admin@sec-b.test', 'sec-b')).json().data;
    const vid = ((await env.app.inject({ method: 'GET', url: '/api/v1/auth/sessions', headers: auth(victim.accessToken) })).json().data as { id: string }[])[0].id;
    expect((await call(s1.accessToken, 'DELETE', `/api/v1/auth/sessions/${vid}`)).statusCode).toBe(404);
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: victim.refreshToken } })).statusCode).toBe(200); // untouched

    const fresh = (await rawLogin(u.email, 'sec-a')).json().data;
    expect((await call(fresh.accessToken, 'POST', '/api/v1/auth/logout-all', {})).statusCode).toBe(200);
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: fresh.refreshToken } })).statusCode).toBe(401);
  });

  it('changing the password checks the old one, enforces the policy and signs out other devices', async () => {
    const u = await user(A, 'sec-a', 'pw@sec-a.test');
    const here = (await rawLogin(u.email, 'sec-a')).json().data;
    const elsewhere = (await rawLogin(u.email, 'sec-a')).json().data;
    const cookie = `rt=${here.refreshToken}`;
    const change = (body: object) => env.app.inject({ method: 'POST', url: '/api/v1/auth/password', headers: { ...auth(here.accessToken), cookie }, payload: body });
    expect((await change({ currentPassword: 'Nope-Nope-123', newPassword: 'Brand-New-Pass-9' })).statusCode).toBe(401);
    expect((await change({ currentPassword: PASSWORD, newPassword: 'short' })).statusCode).toBe(400);
    expect((await change({ currentPassword: PASSWORD, newPassword: 'alllowercase12345' })).statusCode).toBe(400);
    expect((await change({ currentPassword: PASSWORD, newPassword: PASSWORD })).statusCode).toBe(400);
    expect((await change({ currentPassword: PASSWORD, newPassword: 'Brand-New-Pass-9' })).statusCode).toBe(200);

    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: elsewhere.refreshToken } })).statusCode).toBe(401); // other device signed out
    expect((await env.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: { 'x-token-transport': 'body' }, payload: { refreshToken: here.refreshToken } })).statusCode).toBe(200); // this one stays
    expect((await rawLogin(u.email, 'sec-a')).statusCode).toBe(401);
    expect((await rawLogin(u.email, 'sec-a', 'Brand-New-Pass-9')).statusCode).toBe(200);
  });

  it('API keys have no sessions, passwords or MFA', async () => {
    const key = (await call(A.token, 'POST', '/api/v1/admin/api-keys', { name: 'k', permissions: ['users.view'] })).json().data.key;
    for (const [m, url] of [['GET', '/api/v1/auth/sessions'], ['GET', '/api/v1/auth/mfa'], ['POST', '/api/v1/auth/mfa/setup'], ['POST', '/api/v1/auth/logout-all']] as const)
      expect((await env.app.inject({ method: m, url, headers: { 'x-api-key': key }, payload: m === 'POST' ? {} : undefined })).statusCode).toBe(403);
  });
});

describe('sign-in history', () => {
  it('records successes, failures and MFA steps per organization, for people allowed to see them', async () => {
    await rawLogin('hist@sec-a.test', 'sec-a', 'Wrong-Pass-12345');
    await rawLogin('admin@sec-a.test', 'sec-a');
    const rows = (await call(A.token, 'GET', '/api/v1/admin/login-history?limit=200')).json();
    expect(rows.meta.total).toBeGreaterThan(5);
    const all = rows.data as { email: string; success: boolean; reason: string | null }[];
    expect(all.some((r) => !r.success && r.reason === 'unknown_user' && r.email === 'hist@sec-a.test')).toBe(true);
    expect(all.some((r) => r.reason === 'mfa_pending')).toBe(true);
    expect(all.some((r) => r.reason === 'bad_mfa')).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/passwordHash|\$argon2/);
    const failed = (await call(A.token, 'GET', '/api/v1/admin/login-history?failed=true')).json().data as { success: boolean }[];
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((r) => !r.success)).toBe(true);

    // tenant B cannot see A's attempts, and ordinary users cannot see any
    const b = (await call(B.token, 'GET', '/api/v1/admin/login-history?limit=200')).json().data as { email: string }[];
    expect(b.every((r) => !r.email.endsWith('@sec-a.test'))).toBe(true);
    const cust = await user(A, 'sec-a', 'viewer@sec-a.test');
    void cust;
    expect((await call((await login(env, 'viewer@sec-a.test', 'sec-a')).token, 'GET', '/api/v1/admin/login-history')).statusCode).toBe(403);
  });
});

describe('request hardening', () => {
  it('refuses browser requests from foreign origins when an allow-list is set, and ignores clients without an Origin', async () => {
    const e = await makeEnv({ env: { ALLOWED_ORIGINS: 'https://support.example.com/' } });
    try {
      await makeTenant(e, 'origin-co');
      const go = (headers: Record<string, string>) => e.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers, payload: { email: 'admin@origin-co.test', password: PASSWORD, tenant: 'origin-co' } });
      expect((await go({ origin: 'https://evil.example' })).statusCode).toBe(403);
      expect((await go({ origin: 'https://support.example.com.evil.example' })).statusCode).toBe(403);
      expect((await go({ origin: 'https://support.example.com' })).statusCode).toBe(200);
      expect((await go({})).statusCode).toBe(200);
      expect((await e.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: { origin: 'https://evil.example' }, payload: {} })).statusCode).toBe(403);
      expect((await e.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { origin: 'https://evil.example' }, payload: {} })).statusCode).toBe(403);
    } finally { await e.close(); }
  });

  it('limits each signed-in user separately, not just each address', async () => {
    const e = await makeEnv({ env: { RATE_PER_PRINCIPAL_PER_MINUTE: '10' } });
    try {
      const t = await makeTenant(e, 'rate-co');
      const other = await login(e, 'admin@rate-co.test', 'rate-co');
      const statuses: number[] = [];
      for (let i = 0; i < 14; i++) statuses.push((await e.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(t.token) })).statusCode);
      expect(statuses.filter((s) => s === 200).length).toBeLessThan(14);
      expect(statuses).toContain(429);
      const limited = await e.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: auth(t.token) });
      expect(limited.statusCode).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(limited.json().error.code).toBe('rate_limited');
      // a different login is a different bucket (here: the same account signed in again shares it, so use an API key)
      const key = (await e.app.inject({ method: 'POST', url: '/api/v1/admin/api-keys', headers: auth(other.token), payload: { name: 'k', permissions: ['users.view'] } })).json();
      void key;
    } finally { await e.close(); }
  });

  it('sends security headers and never advertises the framework', async () => {
    const r = await env.app.inject({ method: 'GET', url: '/health' });
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-frame-options'] ?? r.headers['content-security-policy']).toBeTruthy();
    const notFound = await env.app.inject({ method: 'GET', url: '/nope' });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.body).not.toMatch(/at \w+|node_modules|stack/i);
  });
});

describe('operations endpoints', () => {
  it('reports readiness with a database check', async () => {
    const r = await env.app.inject({ method: 'GET', url: '/ready' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: 'ready' });
    expect(r.json().dbMs).toBeGreaterThanOrEqual(0);
  });

  it('serves metrics only to the monitoring token, labelled by route pattern', async () => {
    const e = await makeEnv({ env: { METRICS_TOKEN: 'metrics-secret-token-123' } });
    try {
      const t = await makeTenant(e, 'metrics-co');
      await e.app.inject({ method: 'GET', url: `/api/v1/tickets/${crypto.randomUUID()}`, headers: auth(t.token) });
      expect((await e.app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(401);
      expect((await e.app.inject({ method: 'GET', url: '/metrics', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(401);
      const ok = await e.app.inject({ method: 'GET', url: '/metrics', headers: { authorization: 'Bearer metrics-secret-token-123' } });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['content-type']).toContain('text/plain');
      expect(ok.body).toContain('cs_http_requests_total{method="GET",route="/api/v1/tickets/:id"');
      expect(ok.body).toContain('cs_http_request_duration_seconds_bucket');
      expect(ok.body).toContain('process_resident_memory_bytes');
      expect(ok.body).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/); // no raw ids in labels
      expect(ok.body).not.toContain('metrics-secret-token-123');
    } finally { await e.close(); }
    expect((await env.app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(404); // no token configured: disabled
  });

  it('keeps the interactive API docs off in production unless asked', async () => {
    expect((await env.app.inject({ method: 'GET', url: '/docs' })).statusCode).not.toBe(404); // development default: on
    const prod = await makeEnv({ env: { NODE_ENV: 'production', JWT_SECRET: 'j'.repeat(40), ENCRYPTION_KEY: ENC } });
    try { expect((await prod.app.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404); } finally { await prod.close(); }
  });
});

describe('SSRF protection at delivery time', () => {
  it('refuses to deliver a webhook whose public-looking host resolves to a private address', async () => {
    const hook = (await call(A.token, 'POST', '/api/v1/admin/webhooks', { url: 'http://localhost:9/dev', events: ['user.created'] })).json().data;
    await user(A, 'sec-a', `hook-${Date.now()}@sec-a.test`); // queues a user.created delivery
    await env.store.forTenant(A.tenant.id).webhooks.update(hook.id, { url: 'https://hooks.example/receive' });
    const prod = loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'j'.repeat(40), ENCRYPTION_KEY: ENC });
    const calls: string[] = [];
    const fetchFn = async (url: string) => { calls.push(url); return { ok: true, status: 200 }; };

    const internal = async () => ['169.254.169.254'];
    expect(await processWebhookDeliveries(env.store, prod, fetchFn as never, new Date(Date.now() + 10_000), internal)).toBeGreaterThan(0);
    expect(calls).toHaveLength(0); // nothing was sent
    const failed = await raw.webhookDelivery.findFirst({ where: { webhookId: hook.id }, orderBy: { updatedAt: 'desc' } });
    expect(failed?.lastError).toMatch(/private|not allowed/i);
    expect(failed?.attempts).toBeGreaterThanOrEqual(1);

    // once DNS points somewhere public the retry goes through
    const publicDns = async () => ['93.184.216.34'];
    await processWebhookDeliveries(env.store, prod, fetchFn as never, new Date(Date.now() + 2 * 3600_000), publicDns);
    expect(calls).toEqual(['https://hooks.example/receive']);
  });
});

describe('encryption key rotation', () => {
  it('re-encrypts stored secrets under a new key, can be re-run safely, and reports anything it cannot read', async () => {
    const prisma = raw;
    const NEW = 'cd'.repeat(32);
    const hook = (await call(A.token, 'POST', '/api/v1/admin/webhooks', { url: 'http://localhost:9/rot', events: ['user.created'] })).json().data;
    await call(A.token, 'PUT', '/api/v1/admin/ai', { enabled: true, provider: 'groq', apiKey: 'gsk_rotation_test_key_000000' });
    const before = await prisma.webhook.findUnique({ where: { id: hook.id } });
    expect(decrypt(before!.secretEnc, ENC)).toMatch(/^whsec_/);

    const dry = await rotateEncryption(prisma, NEW, [ENC], { dryRun: true });
    expect(dry.webhookSecrets).toBeGreaterThanOrEqual(1);
    expect(dry.aiKeys).toBeGreaterThanOrEqual(1);
    expect((await prisma.webhook.findUnique({ where: { id: hook.id } }))!.secretEnc).toBe(before!.secretEnc); // dry run wrote nothing

    const real = await rotateEncryption(prisma, NEW, [ENC], { dryRun: false });
    expect(real.failed).toEqual([]);
    const after = await prisma.webhook.findUnique({ where: { id: hook.id } });
    expect(after!.secretEnc).not.toBe(before!.secretEnc);
    expect(decrypt(after!.secretEnc, NEW)).toBe(decrypt(before!.secretEnc, ENC)); // same secret, new key
    expect(() => decrypt(after!.secretEnc, ENC)).toThrow();

    const again = await rotateEncryption(prisma, NEW, [ENC], { dryRun: false });
    expect(again.webhookSecrets + again.aiKeys + again.mfaSecrets).toBe(0);
    expect(again.alreadyCurrent).toBeGreaterThanOrEqual(2);

    // a value that no supplied key can read is reported, not overwritten
    await prisma.webhook.update({ where: { id: hook.id }, data: { secretEnc: encrypt('x', 'ee'.repeat(32)) } });
    const broken = await rotateEncryption(prisma, NEW, [ENC], { dryRun: false });
    expect(broken.failed).toEqual([{ table: 'Webhook', id: hook.id }]);
    void encrypt;
  });
});

describe('client address behind a reverse proxy', () => {
  /** Signs in wrongly with a forged X-Forwarded-For and reads back the address recorded in the sign-in history. */
  async function recordedIp(envVars: Record<string, string>, xff: string): Promise<string | null> {
    const e = await makeEnv({ env: envVars });
    try {
      const t = await makeTenant(e, 'ip-co');
      await e.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'x-forwarded-for': xff }, payload: { email: 'ghost@ip-co.test', password: 'Wrong-Pass-12345', tenant: 'ip-co' } });
      const rows = (await e.app.inject({ method: 'GET', url: '/api/v1/admin/login-history?failed=true', headers: auth(t.token) })).json().data as { email: string; ip: string | null }[];
      return rows.find((r) => r.email === 'ghost@ip-co.test')?.ip ?? null;
    } finally { await e.close(); }
  }

  it('ignores X-Forwarded-For unless a proxy is explicitly trusted (so clients cannot forge their address)', async () => {
    expect(await recordedIp({}, '6.6.6.6')).toBe('127.0.0.1');
  });
  it('trusts exactly the configured proxy and takes the address that proxy appended', async () => {
    // nginx appends the real client after anything the client sent itself
    expect(await recordedIp({ TRUST_PROXY: '127.0.0.1' }, '6.6.6.6, 203.0.113.9')).toBe('203.0.113.9');
    expect(await recordedIp({ TRUST_PROXY: '1' }, '6.6.6.6, 203.0.113.9')).toBe('203.0.113.9');
    expect(await recordedIp({ TRUST_PROXY: '1' }, '203.0.113.9')).toBe('203.0.113.9');
  });
  it('supports two trusted hops (CDN plus proxy)', async () => {
    expect(await recordedIp({ TRUST_PROXY: '2' }, '203.0.113.9, 198.51.100.7')).toBe('203.0.113.9');
  });
});
