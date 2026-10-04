/**
 * Small load test for the main read paths:   npm run loadtest -- [--url http://127.0.0.1:4000] [--seconds 15] [--concurrency 20]
 * Signs in once per demo role, then hammers a realistic mix of endpoints and reports throughput and latency percentiles.
 * Run it against a PRODUCTION-mode server (node dist/api/main.mjs), not the watch-mode dev server, and never against live customer data you cannot afford to slow down.
 * It only reads (GET), apart from the sign-ins.
 */
try { process.loadEnvFile('.env'); } catch { /* ignore */ }

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const base = arg('url', 'http://127.0.0.1:4000');
const seconds = Number(arg('seconds', '15'));
const concurrency = Number(arg('concurrency', '20'));
const password = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe-12345';

async function login(email) {
  const r = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-token-transport': 'body' }, body: JSON.stringify({ email, password, tenant: 'demo-retail' }) });
  if (!r.ok) throw new Error(`login ${email} failed: HTTP ${r.status} (is the server up and the demo data seeded?)`);
  return { authorization: `Bearer ${(await r.json()).data.accessToken}` };
}
const get = async (path, headers) => (await fetch(`${base}/api/v1${path}`, { headers })).json();

const admin = await login('admin@demo-retail.local');
const agent = await login('agent@demo-retail.local');
const customer = await login('customer@demo-retail.local');
const ticketId = (await get('/tickets?limit=1', agent)).data?.[0]?.id;

const mix = [
  ['GET /tickets (agent queue)', () => get('/tickets?statusKind=open&limit=25', agent), 4],
  ['GET /tickets/:id', () => get(`/tickets/${ticketId}`, agent), 3],
  ['GET /tickets (customer)', () => get('/tickets', customer), 2],
  ['GET /notifications/unread-count', () => get('/notifications/unread-count', customer), 4],
  ['GET /kb/articles?q=', () => get('/kb/articles?q=refund', customer), 2],
  ['GET /dashboard/agent', () => get('/dashboard/agent', agent), 1],
  ['GET /dashboard/admin (30d)', () => get('/dashboard/admin?range=30d', admin), 1],
  ['GET /analytics/overview (30d)', () => get('/analytics/overview?range=30d', admin), 1],
].filter(([, , w]) => w > 0);
const bag = mix.flatMap((m, i) => Array(m[2]).fill(i));

const lat = mix.map(() => []);
let errors = 0, done = 0;
const end = Date.now() + seconds * 1000;
async function worker() {
  while (Date.now() < end) {
    const i = bag[Math.floor(Math.random() * bag.length)];
    const t = performance.now();
    try { const b = await mix[i][1](); if (b?.error) errors++; } catch { errors++; }
    lat[i].push(performance.now() - t); done++;
  }
}
console.log(`Load test: ${concurrency} workers for ${seconds}s against ${base}`);
const t0 = performance.now();
await Promise.all(Array.from({ length: concurrency }, worker));
const secs = (performance.now() - t0) / 1000;

const pct = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
console.log(`\n${done} requests in ${secs.toFixed(1)}s = ${(done / secs).toFixed(0)} req/s, ${errors} errors (${((errors / done) * 100).toFixed(2)}%)\n`);
console.log('endpoint'.padEnd(36), 'n'.padStart(7), 'p50 ms'.padStart(8), 'p95 ms'.padStart(8), 'p99 ms'.padStart(8));
mix.forEach(([name], i) => console.log(name.padEnd(36), String(lat[i].length).padStart(7), pct(lat[i], 50).toFixed(1).padStart(8), pct(lat[i], 95).toFixed(1).padStart(8), pct(lat[i], 99).toFixed(1).padStart(8)));
const all = lat.flat();
console.log('ALL'.padEnd(36), String(all.length).padStart(7), pct(all, 50).toFixed(1).padStart(8), pct(all, 95).toFixed(1).padStart(8), pct(all, 99).toFixed(1).padStart(8));
