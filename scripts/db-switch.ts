/**
 * Switch the SQL backend: npm run db:switch -- <sqlite|postgresql|mysql> [DATABASE_URL]
 * Rewrites the Prisma datasource provider and .env. Then run `npm run db:migrate` and `npm run db:seed`.
 * Application code is unchanged: it only talks to the DataStore interface.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const PROVIDERS = ['sqlite', 'postgresql', 'mysql'];
const EXAMPLE_URL: Record<string, string> = {
  sqlite: 'file:./dev.db',
  postgresql: 'postgresql://app:app@localhost:5432/support?schema=public',
  mysql: 'mysql://app:app@localhost:3306/support',
};

const [provider, url] = process.argv.slice(2);
if (!PROVIDERS.includes(provider)) {
  console.error(`Usage: npm run db:switch -- <${PROVIDERS.join('|')}> [DATABASE_URL]`);
  process.exit(1);
}

const schemaPath = resolve('packages/db/prisma/schema.prisma');
const schema = readFileSync(schemaPath, 'utf8').replace(/(datasource db \{[^}]*provider\s*=\s*)"[a-z]+"/, `$1"${provider}"`);
writeFileSync(schemaPath, schema);

function setEnv(file: string) {
  if (!existsSync(file)) return;
  let env = readFileSync(file, 'utf8');
  const set = (k: string, v: string) => {
    env = new RegExp(`^${k}=.*$`, 'm').test(env) ? env.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}="${v}"`) : `${env.trimEnd()}\n${k}="${v}"\n`;
  };
  set('DATABASE_PROVIDER', provider);
  set('DATABASE_URL', url ?? EXAMPLE_URL[provider]);
  writeFileSync(file, env);
}
setEnv(resolve('.env'));
setEnv(resolve('packages/db/.env'));

console.log(`Schema provider -> ${provider}\nDATABASE_URL -> ${url ?? EXAMPLE_URL[provider]}${url ? '' : '  (example value; edit .env for your real server)'}`);
console.log('Next: npm run db:migrate && npm run db:seed');
