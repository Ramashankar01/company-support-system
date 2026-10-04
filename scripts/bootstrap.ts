/**
 * First-time production setup (no demo data):
 *   BOOTSTRAP_ADMIN_EMAIL=you@company.com BOOTSTRAP_ADMIN_PASSWORD='a long strong password' npm run bootstrap
 *
 * Idempotent. It (1) loads the permission catalog the role builder needs, (2) creates the default subscription plans,
 * (3) creates the platform super administrator if that email does not exist yet. Sign in at /login with the organization
 * field left blank, create your first tenant under Tenants, then turn on two-step verification under Account security.
 * Prefer a password you only type once: it is read from the environment and never stored in plain text.
 */
try { process.loadEnvFile('.env'); } catch { /* use the real environment */ }

import { PrismaClient } from '@prisma/client';
import { checkPasswordPolicy, hashPassword, newId } from '../packages/core/src';
import { PERMISSION_CATALOG } from '../packages/shared/src';
import { createDataStore } from '../packages/db/src';

async function main() {
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Set BOOTSTRAP_ADMIN_EMAIL to a valid email address');
  const problem = checkPasswordPolicy(password);
  if (problem) throw new Error(`BOOTSTRAP_ADMIN_PASSWORD: ${problem}`);

  const store = createDataStore();
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL ?? 'file:./dev.db' } } });
  try {
    await store.platform.seed.syncPermissions(PERMISSION_CATALOG);
    for (const p of [
      { code: 'free', name: 'Free', limits: { users: 5, tickets: 100, aiRequests: 0, storageMb: 100 } },
      { code: 'starter', name: 'Starter', limits: { users: 25, tickets: 2000, aiRequests: 1000, storageMb: 2048 } },
      { code: 'enterprise', name: 'Enterprise', limits: { users: null, tickets: null, aiRequests: null, storageMb: null } },
    ]) await store.platform.seed.upsertPlan(p);

    if (await store.platform.auth.findPlatformAdmin(email)) {
      console.log(`Platform administrator ${email} already exists. Nothing to create.`);
    } else {
      await prisma.user.create({ data: { id: newId(), tenantId: null, email, name: 'Platform Administrator', passwordHash: await hashPassword(password), isPlatformAdmin: true } });
      console.log(`Created platform administrator ${email}.`);
    }
    console.log(`Permission catalog synced (${PERMISSION_CATALOG.length} permissions). Next: sign in, create your first tenant, enable two-step verification.`);
  } finally {
    await prisma.$disconnect();
    await store.disconnect();
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
