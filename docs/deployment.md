# Deployment guide (no containers)

One server, three processes: **nginx** (TLS) in front of the **web app** (Next.js, pages only) and the **API**. Browsers reach
the API at `/api/...` on the same origin, which keeps the sign-in cookie same-site. nginx sends `/api/` straight to the API.

```
Browser --HTTPS--> nginx :443 --/api/*--------> API  127.0.0.1:4000 --> SQLite file (or PostgreSQL) + uploads folder
                          \----everything else--> Web 127.0.0.1:3100
```

Why `/api` bypasses Next.js: through Next's rewrite proxy the client's real address is lost (tested: the API recorded
`127.0.0.1` for every sign-in, whatever `TRUST_PROXY` said). That would put every user in one rate-limit bucket and make audit
IPs meaningless. Next.js's rewrite is a development convenience only.

## 1. Requirements
- Node.js 20.12 or newer (developed on 24), npm, and nginx (or any reverse proxy that sets `X-Forwarded-For`).
- A dedicated OS user (for example `support`), a DNS name and a TLS certificate.
- Outbound HTTPS to your AI provider if AI is enabled (and to webhook targets).

## 2. First install
```bash
sudo useradd --system --create-home --home-dir /opt/support support
sudo mkdir -p /var/lib/support/uploads /etc/support && sudo chown -R support: /var/lib/support
# as the support user, in /opt/support (a checkout or an unpacked release)
npm ci
npm run db:generate          # builds the database client for this machine
npm run db:migrate           # creates the tables (SQLite: `prisma db push`; see section 6 for PostgreSQL)
npm run build                # bundles the API to dist/api/main.mjs and builds the web app
```
Create `/etc/support/support.env` from `.env.production.example` (secrets are generated with the commands in that file;
`chmod 600`). Then create the first administrator. **Do not run `npm run db:seed` in production**: it adds demo accounts with a
known password.
```bash
BOOTSTRAP_ADMIN_EMAIL=you@company.com BOOTSTRAP_ADMIN_PASSWORD='long strong password' npm run bootstrap
```
Install the units in `deploy/` (or use pm2, section 5), install `deploy/nginx.conf` with your host name and certificate, reload nginx,
then sign in at `https://your-host/login` with the **organization field left empty**, create your first tenant under *Tenants*, and
turn on two-step verification under *Account security*.

## 3. Environment variables
| Variable | Default | Meaning |
|---|---|---|
| `NODE_ENV` | | `production` makes the API refuse to start without strong secrets and switches on secure cookies |
| `PORT`, `HOST` | 4000, 127.0.0.1 | API listen address. Keep it on loopback behind a proxy |
| `DATABASE_PROVIDER`, `DATABASE_URL` | sqlite, `file:./dev.db` | database (see sections 6 and 7). Use an absolute path in production |
| `UPLOAD_DIR` | `./uploads` | attachment storage. Back it up with the database |
| `JWT_SECRET` | required in production | at least 32 random characters |
| `ENCRYPTION_KEY` | required in production | exactly 64 hex characters; encrypts stored API keys, webhook secrets, MFA secrets |
| `ENCRYPTION_KEY_PREVIOUS` | | old key(s), comma separated, only during a rotation |
| `TRUST_PROXY` | `false` | which proxy is trusted for `X-Forwarded-For`: `1` (one proxy in front), `2` (CDN + proxy), or an address list such as `127.0.0.1`. Never `true` |
| `ALLOWED_ORIGINS` | empty | comma-separated site origins allowed to call cookie endpoints from a browser. Without it, production requires Origin to equal the public host |
| `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS` | 900, 14 | session lifetimes |
| `MAX_FAILED_LOGINS`, `LOCK_MINUTES` | 5, 15 | account lockout |
| `RATE_PER_IP_PER_MINUTE`, `RATE_PER_PRINCIPAL_PER_MINUTE` | 300, 600 | request limits per client address and per signed-in user/API key |
| `ALLOW_PRIVATE_WEBHOOKS` | false in production | allow webhooks/AI endpoints on private addresses (needed for a self-hosted model on your LAN; weakens SSRF protection) |
| `ENABLE_API_DOCS` | false in production | serve the interactive `/docs` page |
| `METRICS_TOKEN` | empty | enables `/metrics` for a bearer token; empty disables it |
| `TRUST_SYSTEM_CA` | true | add the operating system's certificate store to Node's trusted CAs (needed behind a TLS-inspecting corporate proxy; verification stays on) |
| `GROQ_API_KEY`, `GROQ_MODEL` | | optional platform-wide AI default; organizations can set their own |
| `ENV_FILE` | | explicit path to a `.env` file (otherwise `./.env`) |

On start the API logs a warning for each risky setting (missing `TRUST_PROXY`, `ALLOWED_ORIGINS`, SQLite in production, and so on).

## 4. Reverse proxy and TLS
Use `deploy/nginx.conf`. It terminates TLS, rate-limits the sign-in endpoints, allows 11 MB bodies for attachments, hides `/metrics`
and `/docs`, and forwards the real client address. Set `TRUST_PROXY=1` and `ALLOWED_ORIGINS=https://your-host`. The web app adds
its own security headers (CSP, HSTS, frame, referrer and permissions policies); the API adds helmet's. Keep the API and web ports
bound to `127.0.0.1` and closed in the firewall.

## 5. Running the processes
- **Linux:** `deploy/support-api.service` and `deploy/support-web.service` (hardened systemd units, graceful stop on `SIGTERM`).
- **Windows or anywhere:** `pm2 start deploy/ecosystem.config.cjs --env production`, then `pm2 save` and `pm2-startup install`.
- Run **one API process** with SQLite. The scheduler (SLA, escalation, webhook delivery) runs inside the API; two API processes
  would both run it. With PostgreSQL several API processes are safe for requests, but move the scheduler to one process first
  (the functions are idempotent but not yet leader-elected).

## 6. Database
- **SQLite** (default): WAL mode and a busy timeout are set automatically. Good for a single node and a team of hundreds.
  Keep the file on a local disk, never on a network share.
- **PostgreSQL / MySQL:** `npm run db:switch -- postgresql "postgresql://user:pass@host:5432/support?schema=public"`, then create
  migrations once against that database (`npx prisma migrate dev --name init --schema packages/db/prisma/schema.prisma`), commit
  them, and deploy with `npx prisma migrate deploy`. `db push`, which the helper scripts use, has no migration history and is for
  development. Moving existing data between engines is a dump/load job (not automated). The test suite was run on SQLite only;
  run it against your target database before relying on it. On PostgreSQL also add row-level-security policies as a second layer.

## 7. Backups and restore
```bash
npm run backup -- --keep 14 --out /var/backups/support     # consistent snapshot of a running SQLite database
rsync -a /var/lib/support/uploads/ backup-host:/backups/support-uploads/   # attachments are separate
```
Schedule it (cron, systemd timer or Windows Task Scheduler), copy the files off the machine, and **encrypt them**: they hold customer
data and encrypted secrets. For PostgreSQL use `pg_dump --format=custom` or your provider's snapshots.

Restore: stop the API, replace the database file with the snapshot (and restore the uploads folder), start the API, check
`/ready`. **Test a restore on a spare machine at least quarterly.**

## 8. Upgrades and rollback
```bash
git pull   (or unpack the new release)      npm ci      npm run db:generate
npm run backup                              # always back up first
npm run db:migrate                          # or `npx prisma migrate deploy` on PostgreSQL
npm run build
sudo systemctl restart support-api support-web     # or: pm2 reload all
```
Rollback: redeploy the previous release, then restore the pre-upgrade backup if the schema changed. Windows note: stop the running
servers before `npm run db:generate`, because Windows locks the database engine file while it is loaded.

## 9. Monitoring
- `GET /health` (process is up) and `GET /ready` (database reachable, returns 503 otherwise) for load balancers and uptime checks.
- `GET /metrics` (Prometheus text format; request counts and latency histograms by route pattern, memory, uptime) with
  `Authorization: Bearer $METRICS_TOKEN`. Scrape it on `127.0.0.1:4000` from the monitoring host, not through nginx.
```yaml
scrape_configs:
  - job_name: support
    metrics_path: /metrics
    authorization: { credentials: "<METRICS_TOKEN>" }
    static_configs: [{ targets: ["127.0.0.1:4000"] }]
```
- Logs are JSON, one line per request, with credentials redacted (authorization, cookie, API key headers). Ship them to journald or
  your log platform. Useful alerts: `/ready` failing, 5xx rate, p95 latency, failed webhook deliveries and failed AI calls (both appear
  on the super-admin dashboard), disk space for the database and uploads.

## 10. Before going live: checklist
1. `NODE_ENV=production`, strong `JWT_SECRET` and `ENCRYPTION_KEY` stored outside the repository, `chmod 600`.
2. No demo data: you used `npm run bootstrap`, not `db:seed`. If a demo tenant exists, delete or disable it and change every demo password.
3. `TRUST_PROXY` and `ALLOWED_ORIGINS` set; API and web bound to loopback; only 80/443 open.
4. TLS certificate valid and renewing; HTTP redirects to HTTPS.
5. Two-step verification on for every administrator; recovery codes stored safely.
6. `ENABLE_API_DOCS=false`, `ALLOW_PRIVATE_WEBHOOKS=false`. Add **egress filtering** at the firewall so the server can only reach what it must
   (your AI provider, webhook targets, the certificate authority). This is the complete defence against server-side request forgery; the
   application checks hostnames at the moment of use but cannot fully stop DNS changes between check and connection.
7. Rotate any key that has ever been pasted into chat, email or a ticket (for example the AI provider key).
8. Backups scheduled, copied off the machine, encrypted, and a restore tested.
9. Monitoring and alerts in place; someone owns them.
10. `npm audit` reviewed (see `docs/security.md` for the current accepted items).

## 11. Rotating the encryption key
1. Generate a new key. In the environment set `ENCRYPTION_KEY=<new>` and `ENCRYPTION_KEY_PREVIOUS=<old>`; restart (the app now reads both).
2. `npm run rotate-key -- --dry-run`, then `npm run rotate-key`. It re-encrypts webhook secrets, AI keys and MFA secrets, is safe to re-run, and reports anything it cannot read.
3. Remove `ENCRYPTION_KEY_PREVIOUS`; restart. Rotate `JWT_SECRET` separately: doing so signs everyone out.

## 12. Capacity (measured)
Production bundle, SQLite, on a developer laptop that was also running the dev servers and the load generator: **144 requests/s with 20
concurrent users, 0 errors, p50 130 ms, p95 247 ms, p99 320 ms** across a read mix (queue, ticket, notifications, KB search,
dashboards, analytics). Database time was about 2 ms of the roughly 7 ms per request, so a dedicated server should do considerably better. Re-measure on your hardware:
`npm run loadtest -- --url http://127.0.0.1:4000 --seconds 30 --concurrency 50`. When you outgrow one node: move to PostgreSQL, run several API
processes behind nginx, move the scheduler to a single worker, and replace local uploads with object storage (the storage port is ready for it).

## 13. Troubleshooting
- *Startup refuses with "JWT_SECRET ... required in production"*: set the secrets; this check is deliberate.
- *`prisma generate` fails with EPERM on Windows*: a running server holds the engine file. Stop it, then generate.
- *`npm run dev` fails with "Error parsing package.json"*: the file was saved with a byte-order mark; re-save as UTF-8 without BOM.
- *Everyone is rate limited at once or audit IPs show 127.0.0.1*: `TRUST_PROXY` is unset, or `/api` is routed through Next.js instead of straight to the API.
- *Outbound AI calls fail with SELF_SIGNED_CERT_IN_CHAIN*: a TLS-inspecting proxy; keep `TRUST_SYSTEM_CA=true` so the OS-trusted corporate CA is used (never disable verification).
- *Sign-in from the browser returns 403 "Origin not allowed"*: add the site's exact origin to `ALLOWED_ORIGINS`.
