/**
 * Starts an isolated copy of the app for UI testing, so tests never touch your dev servers or data:
 *   - a consistent copy of the dev database (ui-audit/audit.db), AI calls disabled, generous rate limits
 *   - the API on :4300 and a production build of the web app on :3300 (rewrites pointed at that API)
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

const ROOT = resolve(import.meta.dirname, '../..');
export const API_PORT = 4300, WEB_PORT = 3300;
export const API_URL = `http://127.0.0.1:${API_PORT}`, WEB_URL = `http://localhost:${WEB_PORT}`;

async function waitFor(url, label, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} did not become ready at ${url}`);
}

export async function startStack({ build = true, freshDb = true } = {}) {
  const out = join(ROOT, 'ui-audit');
  mkdirSync(out, { recursive: true });
  const dbFile = join(out, 'audit.db').replace(/\\/g, '/');

  if (freshDb) {
    for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) { try { rmSync(f, { force: true }); } catch { /* ignore */ } }
    const src = join(ROOT, 'packages/db/prisma/dev.db').replace(/\\/g, '/');
    const prisma = new PrismaClient({ datasources: { db: { url: `file:${src}` } } });
    await prisma.$executeRawUnsafe(`VACUUM INTO '${dbFile}'`);
    await prisma.$disconnect();
  }

  // The API loads ENV_FILE first and stops at the first file it can read, so pointing it at a harmless file keeps the real .env
  // (with the real AI key and database path) out of the test stack.
  const envFile = join(out, 'test.env');
  writeFileSync(envFile, '# isolated UI-test environment\n');
  const env = {
    ...process.env, NODE_ENV: 'development', PORT: String(API_PORT), HOST: '127.0.0.1', DATABASE_URL: `file:${dbFile}`, UPLOAD_DIR: join(out, 'uploads'), ENV_FILE: envFile,
    RATE_PER_IP_PER_MINUTE: '1000000', RATE_PER_PRINCIPAL_PER_MINUTE: '1000000', RATE_LOGIN_PER_MINUTE: '100000', RATE_REFRESH_PER_MINUTE: '100000',
  };
  delete env.GROQ_API_KEY; // never call a real AI provider from tests
  delete env.GROQ_MODEL;
  const web = join(ROOT, 'apps/web');
  const webEnv = { ...env, NEXT_DIST_DIR: '.next-audit', NEXT_TSCONFIG: 'tsconfig.audit.json', API_URL, NODE_ENV: 'production' };
  const next = join(ROOT, 'node_modules/next/dist/bin/next');

  if (build || !existsSync(join(web, '.next-audit'))) {
    console.log('Building the web app for testing…');
    const b = spawnSync(process.execPath, [next, 'build'], { cwd: web, env: webEnv, stdio: 'pipe', encoding: 'utf8' });
    if (b.status !== 0) { console.error(b.stdout, b.stderr); throw new Error('web build failed'); }
  }

  const procs = [];
  const api = spawn(process.execPath, [join(ROOT, 'node_modules/tsx/dist/cli.mjs'), join(ROOT, 'apps/api/src/main.ts')], { cwd: ROOT, env, stdio: 'ignore' });
  const site = spawn(process.execPath, [next, 'start', '-p', String(WEB_PORT)], { cwd: web, env: webEnv, stdio: 'ignore' });
  procs.push(api, site);
  await waitFor(`${API_URL}/ready`, 'API');
  await waitFor(`${WEB_URL}/login`, 'web app');
  return {
    apiUrl: API_URL, webUrl: WEB_URL,
    stop() { for (const p of procs) { try { p.kill(); } catch { /* already gone */ } } },
  };
}
