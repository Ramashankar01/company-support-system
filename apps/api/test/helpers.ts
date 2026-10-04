import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { hashPassword, loadConfig, newId, provisionTenant } from '@cs/core';
import type { AiFetch, DataStore } from '@cs/core';
import { PERMISSION_CATALOG } from '@cs/shared';
import { createPrismaStore } from '@cs/db';
import { buildApp } from '../src/app';

export const PASSWORD = 'Sup3r-Secret-Pass';
const SCHEMA = resolve(__dirname, '../../../packages/db/prisma/schema.prisma');

export async function makeEnv(opts: { aiFetch?: AiFetch; env?: Record<string, string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cs-test-'));
  const url = `file:${join(dir, 'test.db').replace(/\\/g, '/')}`;
  execSync(`npx prisma db push --schema "${SCHEMA}" --skip-generate --accept-data-loss`, { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  const store: DataStore = createPrismaStore(url);
  await store.platform.seed.syncPermissions(PERMISSION_CATALOG);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  await prisma.user.create({ data: { id: newId(), tenantId: null, email: 'root@platform.test', name: 'Root', passwordHash: await hashPassword(PASSWORD), isPlatformAdmin: true } });
  const cfg = loadConfig({ JWT_SECRET: 'x'.repeat(40), ENCRYPTION_KEY: 'ab'.repeat(32), ...opts.env });
  const app = await buildApp(store, cfg, { rateLimitMax: 100000, loginRateLimit: 100000, aiFetch: opts.aiFetch });
  return {
    app, store, cfg, url,
    async close() { await app.close(); await store.disconnect(); await prisma.$disconnect(); rmSync(dir, { recursive: true, force: true }); },
  };
}
export type TestEnv = Awaited<ReturnType<typeof makeEnv>>;

export async function login(env: TestEnv, email: string, tenant?: string, password = PASSWORD) {
  const res = await env.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'x-token-transport': 'body' }, payload: { email, password, tenant } });
  return { res, body: res.json(), token: res.statusCode === 200 ? (res.json().data.accessToken as string) : '' };
}

export const auth = (token: string) => ({ authorization: `Bearer ${token}` });

export async function makeTenant(env: TestEnv, slug: string) {
  const r = await provisionTenant(env.store, { slug, name: slug.toUpperCase(), admin: { email: `admin@${slug}.test`, name: 'Admin', password: PASSWORD } });
  const { token } = await login(env, `admin@${slug}.test`, slug);
  return { ...r, token };
}
