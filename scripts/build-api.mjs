/**
 * Bundles the API (and the workspace packages it uses) into one file for production: dist/api/main.mjs
 *   npm run build:api      then      node dist/api/main.mjs
 * Native/generated packages stay external and are loaded from node_modules at run time (@prisma/client with its generated
 * client, argon2). On the server run `npm ci` (or `npm ci --omit=dev`) and `npm run db:generate` before starting.
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';

mkdirSync('dist/api', { recursive: true });
const result = await build({
  entryPoints: ['apps/api/src/main.ts'],
  outfile: 'dist/api/main.mjs',
  bundle: true, platform: 'node', format: 'esm', target: 'node20', sourcemap: true, minify: false, logLevel: 'info', metafile: true,
  external: ['@prisma/client', '.prisma/client', 'argon2', 'fsevents'],
  // Bundled CommonJS dependencies (fastify and friends) call require(); give them one in ESM output.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const kb = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0) / 1024;
console.log(`\nBuilt dist/api/main.mjs (${kb.toFixed(0)} KB incl. source map). Start with: node dist/api/main.mjs`);
