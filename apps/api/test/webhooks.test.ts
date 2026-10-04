import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertWebhookUrl, hmacSign, loadConfig, processWebhookDeliveries } from '@cs/core';
import { auth, makeEnv, makeTenant, PASSWORD, type TestEnv } from './helpers';

let env: TestEnv;
beforeAll(async () => { env = await makeEnv(); });
afterAll(() => env.close());

describe('webhooks', () => {
  it('delivers signed events, retries on failure, and never exposes the secret after creation', async () => {
    const t = await makeTenant(env, 'hooks-co');
    const created = (await env.app.inject({ method: 'POST', url: '/api/v1/admin/webhooks', headers: auth(t.token), payload: { url: 'http://localhost:9/hook', events: ['user.created'] } })).json().data;
    expect(created.secret).toMatch(/^whsec_/);
    expect(JSON.stringify((await env.app.inject({ method: 'GET', url: '/api/v1/admin/webhooks', headers: auth(t.token) })).json())).not.toContain(created.secret);

    await env.app.inject({ method: 'POST', url: '/api/v1/admin/users', headers: auth(t.token), payload: { email: 'n@hooks-co.test', name: 'N', password: PASSWORD } });

    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    let fail = true;
    const fetchFn = async (url: string, init: { headers: Record<string, string>; body: string }) => {
      calls.push({ url, headers: init.headers, body: init.body });
      return { ok: !fail, status: fail ? 500 : 200 };
    };
    expect(await processWebhookDeliveries(env.store, env.cfg, fetchFn as never)).toBe(1);
    const c = calls[0];
    expect(JSON.parse(c.body).event).toBe('user.created');
    expect(c.headers['x-cs-signature']).toBe(`sha256=${hmacSign(created.secret, `${c.headers['x-cs-timestamp']}.${c.body}`)}`);

    // failed -> scheduled for retry later, so not immediately due again
    expect(await processWebhookDeliveries(env.store, env.cfg, fetchFn as never)).toBe(0);
    fail = false;
    expect(await processWebhookDeliveries(env.store, env.cfg, fetchFn as never, new Date(Date.now() + 3600_000))).toBe(1);
    expect(await processWebhookDeliveries(env.store, env.cfg, fetchFn as never, new Date(Date.now() + 7200_000))).toBe(0);
  });

  it('rejects private and non-https targets in production mode', () => {
    const prod = loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), ENCRYPTION_KEY: 'ab'.repeat(32) });
    expect(() => assertWebhookUrl('http://example.com/x', prod)).toThrow();
    expect(() => assertWebhookUrl('https://169.254.169.254/x', prod)).toThrow();
    expect(() => assertWebhookUrl('https://localhost/x', prod)).toThrow();
    expect(() => assertWebhookUrl('https://example.com/x', prod)).not.toThrow();
  });
});
