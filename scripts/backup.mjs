/**
 * Consistent database snapshot while the app is running:   npm run backup [-- --keep 14] [-- --out backups]
 *
 * SQLite: uses VACUUM INTO, which writes a complete, consistent copy even in WAL mode (copying the .db file by hand while
 *   the app runs can capture a torn state). Uploaded files live in UPLOAD_DIR and need their own copy (rsync / robocopy / snapshot).
 * PostgreSQL / MySQL: use the database's own tooling (pg_dump / mysqldump or managed snapshots); this script prints the command.
 *
 * Backups contain customer data and encrypted-at-rest secrets: store them encrypted, off the server, with restricted access.
 * Test a restore regularly; an untested backup is not a backup.
 */
try { process.loadEnvFile('.env'); } catch { /* use the real environment */ }
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : dflt; };
const url = process.env.DATABASE_URL ?? 'file:./dev.db';
const keep = Number(arg('keep', '14'));
const outDir = resolve(arg('out', 'backups'));

if (!url.startsWith('file:')) {
  const db = url.startsWith('postgres') ? 'pg_dump --format=custom --file=backup.dump "$DATABASE_URL"' : 'mysqldump --single-transaction --routines "$DB_NAME" > backup.sql';
  console.log(`This database is not SQLite. Use its own tooling, for example:\n  ${db}\nor your provider's snapshot feature.`);
  process.exit(0);
}

mkdirSync(outDir, { recursive: true });
// Prisma resolves a relative SQLite path from the schema folder; reuse the same client config so we copy the database the app uses.
const prisma = new PrismaClient({ datasources: { db: { url } } });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = join(outDir, `support-${stamp}.db`).replace(/\\/g, '/');
try {
  await prisma.$executeRawUnsafe(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  const mb = (statSync(target).size / 1048576).toFixed(2);
  console.log(`Backup written: ${target} (${mb} MB)`);
  const old = readdirSync(outDir).filter((f) => /^support-.*\.db$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) { rmSync(join(outDir, f)); console.log(`Removed old backup ${f}`); }
} finally {
  await prisma.$disconnect();
}
