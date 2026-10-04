/**
 * Re-encrypt stored secrets under a new ENCRYPTION_KEY:   npm run rotate-key [-- --dry-run]
 *
 *   1. Generate a key:   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 *   2. In .env set ENCRYPTION_KEY=<new key> and ENCRYPTION_KEY_PREVIOUS=<old key>; restart the app
 *   3. Run this script (use --dry-run first to see what would change)
 *   4. Remove ENCRYPTION_KEY_PREVIOUS and restart
 */
try { process.loadEnvFile('.env'); } catch { /* use the real environment */ }

import { PrismaClient } from '@prisma/client';
import { rotateEncryption } from '../packages/db/src/rotateKey';

async function main() {
  const newKey = process.env.ENCRYPTION_KEY ?? '';
  const old = (process.env.ENCRYPTION_KEY_PREVIOUS ?? '').split(',').map((k) => k.trim()).filter(Boolean);
  if (!/^[0-9a-f]{64}$/i.test(newKey)) throw new Error('ENCRYPTION_KEY must be 64 hex characters (32 bytes)');
  if (old.length === 0) throw new Error('Set ENCRYPTION_KEY_PREVIOUS to the key(s) the data is currently encrypted with');
  const dryRun = process.argv.includes('--dry-run');
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL ?? 'file:./dev.db' } } });
  try {
    const r = await rotateEncryption(prisma, newKey, old, { dryRun });
    console.log(`${dryRun ? 'DRY RUN. Would re-encrypt' : 'Re-encrypted'}: ${r.webhookSecrets} webhook secrets, ${r.aiKeys} AI keys, ${r.mfaSecrets} MFA secrets. Already on the new key: ${r.alreadyCurrent}.`);
    if (r.failed.length) { console.error(`Could not decrypt ${r.failed.length} value(s) with any supplied key:`, r.failed); process.exitCode = 1; }
    else if (!dryRun) console.log('Done. You can now remove ENCRYPTION_KEY_PREVIOUS and restart.');
  } finally { await prisma.$disconnect(); }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
