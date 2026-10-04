# Customer Support Platform

A multi-tenant customer-support and AI-assisted ticketing platform. One installation serves many organisations ("tenants"); each tenant
configures its own roles, departments, ticket workflow, SLAs, routing, notifications, knowledge base and AI settings **as data**, so nothing
about a specific company is hard-coded.

It runs locally on SQLite with zero external services, and is built so the database can be swapped for PostgreSQL, MySQL or a cloud database
and so other applications can connect to it (REST API, API keys, signed webhooks).

> Product spec: [readme-contex.md](readme-contex.md) · Design: [docs/architecture.md](docs/architecture.md) · Web interface: [docs/ui.md](docs/ui.md) ·
> Security review: [docs/security.md](docs/security.md) · Going live: [docs/deployment.md](docs/deployment.md)

## Contents
1. [Quick start (about 10 minutes)](#1-quick-start-about-10-minutes)
2. [Login credentials and what each role sees](#2-login-credentials-and-what-each-role-sees)
3. [Try it: a ticket from creation to resolution](#3-try-it-a-ticket-from-creation-to-resolution)
4. [Configuration (`.env`)](#4-configuration-env)
5. [Everyday commands](#5-everyday-commands)
6. [How the code is organised](#6-how-the-code-is-organised)
7. [Working on the project: conventions and checks](#7-working-on-the-project-conventions-and-checks)
8. [Database: reset, reseed, switch](#8-database-reset-reseed-switch)
9. [API and integrations](#9-api-and-integrations)
10. [Feature guide](#10-feature-guide)
11. [Troubleshooting](#11-troubleshooting)
12. [Security notes for the team](#12-security-notes-for-the-team)
13. [Not built yet](#13-not-built-yet)

---

## 1. Quick start (about 10 minutes)

### Prerequisites
| Need | Notes |
|---|---|
| **Node.js 24** (recommended) | The project is developed and tested on Node 24. Node 22 LTS should work; older versions are untested. Check with `node -v`. |
| **npm 10 or newer** | Comes with Node. The repo is an npm *workspaces* monorepo, so use npm (not yarn/pnpm). |
| A terminal | Git Bash, PowerShell, macOS Terminal or Linux shell all work. Commands below show both styles where they differ. |
| Microsoft Edge *(only for the UI test scripts)* | `npm run ui:audit` / `ui:flows` drive an installed Edge. Not needed to run the app. |

You do **not** need Docker, a database server, Redis, or any cloud account.

### Steps

```bash
# 1. Install everything (all workspaces)
npm install

# 2. Create your local settings file (see section 4 for what each value means)
cp .env.example .env                       # PowerShell:  Copy-Item .env.example .env

# 3. Generate two secrets and paste them into .env (ENCRYPTION_KEY and JWT_SECRET)
node -e "console.log('ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"

# 4. The Prisma command line reads its own copy of the file (keep the two in sync; `npm run db:switch` updates both)
cp .env packages/db/.env                   # PowerShell:  Copy-Item .env packages\db\.env

# 5. Create the database tables and the demo data
npm run db:migrate
npm run db:seed

# 6. Start the API and the web app together (Ctrl+C stops both)
npm run dev
```

Then open **http://localhost:3100/login** and sign in with one of the [demo accounts](#2-login-credentials-and-what-each-role-sees).

| What | Address |
|---|---|
| Web app (everyone signs in here) | http://localhost:3100 |
| API | http://localhost:4000 (health: `/health`, readiness: `/ready`) |
| Interactive API documentation (development only) | http://localhost:4000/docs |
| SQLite database file | `packages/db/prisma/dev.db` (ignored by git) |
| Uploaded attachments | `UPLOAD_DIR`, default `./uploads` (ignored by git) |

The web app talks only to its own origin; `/api/*` is proxied to the API (`API_URL`, default `http://127.0.0.1:4000`). The access token lives in
memory and the refresh token is an httpOnly cookie, so the browser never stores a token in `localStorage`.

> **Why port 3100 and not 3000?** To avoid clashing with other Next.js apps people usually have running on 3000.

### Check that everything works
```bash
npm test            # all automated tests (API, core logic, database layer), about 2 minutes
npm run typecheck   # TypeScript across the server packages
```

---

## 2. Login credentials and what each role sees

These accounts are created by `npm run db:seed`. **They are demo data for local development only.** Never use them on a shared or public
server (see [section 12](#12-security-notes-for-the-team)).

**Password for every demo account: `ChangeMe-12345`** (set `SEED_ADMIN_PASSWORD` before the first seed to choose another).

| Role | Organisation field | Email | Lands on | What they can do |
|---|---|---|---|---|
| **Platform super admin** | *leave empty* | `superadmin@platform.local` | `/super-admin` | Platform overview; create, suspend, archive tenants. Has no tenant of their own. |
| **Organisation admin** | `demo-retail` | `admin@demo-retail.local` | `/admin` | Everything inside the organisation: users, roles, departments, hierarchy, ticket settings, SLA and routing, notification rules, AI, knowledge base, analytics, branding. |
| **Agent** (role "L1 Agent") | `demo-retail` | `agent@demo-retail.local` | `/agent` | Ticket queue and workspace: reply, internal notes, assign, edit, escalate, AI panel, help articles. Can list users, departments and hierarchy. Cannot create tickets in the demo data. |
| **Customer** | `demo-retail` | `customer@demo-retail.local` | `/customer` | Create and track their own tickets, reply, rate resolved tickets, use the help centre. |

Notes:
- **Organisation** is the tenant's short name (`slug`). Platform administrators leave it empty. The login page remembers the last one you used.
- A "Manager" role exists in the demo tenant (lands on `/manager`, sees the organisation dashboard) but **no manager user is seeded**. Create one under *Users → Add user* to try it.
- Where a person lands is a property of their **role** (set under *Roles*), not hard-coded. If a role has no usable landing page the app picks one from the person's permissions.
- Password rules: at least 10 characters with an upper-case letter, a lower-case letter and a digit.
- After **5 wrong passwords** an account is locked for 15 minutes, and sign-in is limited to 10 attempts a minute per IP address. Both are configurable (section 4).
- Seeding is **idempotent**: running it again never changes existing users' passwords. To change one: *Users → Edit → Set a new password* (as an admin), or delete the database and re-seed (section 8).
- Every user can turn on two-step verification (authenticator app) and see or sign out their devices under *Account security* (`/security`).

---

## 3. Try it: a ticket from creation to resolution

Use two browser profiles (or one normal and one private window) so two people can be signed in at once.

1. **Customer** (`customer@demo-retail.local`) → *New ticket*: fill subject and description, pick a category (choosing *Hardware* adds a required *Device* field, an example of a dynamic form), attach a file, submit. SLA clocks start and routing rules may assign it.
2. **Agent** (`agent@demo-retail.local`) → *Ticket queue*: find the ticket (routing rules may already have assigned it; otherwise it is under *Unassigned*), open it and press *Assign to me*. Open the AI panel and press *Analyse* (needs an AI key, section 4) for sentiment and escalation risk.
3. **Agent** replies (`Ctrl+Enter` sends). Use the *Internal note* tab for notes customers never see. Change status to *Resolved* and press *Save changes*.
4. **Customer** sees the reply (and is notified in the app through the bell icon, according to the notification rules), then rates the resolved ticket. Replying to a resolved ticket reopens it.
5. **Admin** → *Analytics* shows the effect: first-response times, SLA compliance, reopen rate, satisfaction.

If nobody replies in time, the background scheduler escalates the ticket up the **hierarchy** (L1 → L2 → L3) according to the rules under *SLA & routing*.

---

## 4. Configuration (`.env`)

Settings are read from the process environment. At start-up the API loads **one** env file, the first it finds of: the file named by `ENV_FILE`, a `.env` in
the current directory, or the repository-root `.env` (the normal case with `npm run dev`). It **never overrides variables that are already set**, so a real
environment variable always wins. Copy `.env.example` to `.env` and edit; `.env` is git-ignored. (The Next.js web app does not read the root `.env`; see `API_URL` below.)

**In development nothing is mandatory.** Without secrets the API starts with clearly marked insecure fallbacks and prints a warning. Set real
values anyway so stored secrets (like a saved AI key) are actually encrypted. In **production** missing secrets stop the server from starting.

### Core
| Variable | Default | What it does |
|---|---|---|
| `DATABASE_PROVIDER` | `sqlite` | `sqlite`, `postgresql` or `mysql`. Change with `npm run db:switch` (section 8). |
| `DATABASE_URL` | `file:./dev.db` | Connection string. For SQLite the path is relative to `packages/db/prisma/`. |
| `ENCRYPTION_KEY` | all-zero dev key | **64 hex characters.** Encrypts stored secrets (tenant AI keys, webhook secrets, MFA secrets). Required in production. |
| `JWT_SECRET` | insecure dev value | Signs access tokens. 32+ characters. Required in production. |
| `PORT` / `HOST` | `4000` / `127.0.0.1` | API listen address. Use `HOST=0.0.0.0` so another machine can reach your API. |
| `API_URL` | `http://127.0.0.1:4000` | Where the web app proxies `/api/*`. **Read by Next.js**, so set it in the shell environment or in `apps/web/.env.local`, not the root `.env`. Only needed if the API is not on the default address. |
| `UPLOAD_DIR` | `./uploads` | Where ticket attachments are stored. |
| `ACCESS_TOKEN_TTL_SECONDS` / `REFRESH_TOKEN_TTL_DAYS` | `900` / `14` | Session lifetimes. |
| `MAX_FAILED_LOGINS` / `LOCK_MINUTES` | `5` / `15` | Account lockout. |

### AI assistant (optional)
| Variable | Default | What it does |
|---|---|---|
| `GROQ_API_KEY` | empty | Platform-wide default key. Each organisation can instead store **its own** under *Admin → AI assistant* (encrypted at rest, never shown again). |
| `GROQ_MODEL` | `openai/gpt-oss-20b` | Default model. |

Without a key the app works fully; the AI panel just reports that AI is not configured. Get a key at <https://console.groq.com>, put it in **your own**
`.env`, then enable AI and the features you want under *Admin → AI assistant*. `npm run ai:smoke` checks the provider end to end. Other
OpenAI-compatible providers (OpenAI, Azure OpenAI, Ollama, ...) can be configured per organisation there.

### Security and operations (mostly for production)
| Variable | Default | What it does |
|---|---|---|
| `TRUST_PROXY` | off | Hop count or proxy list when running behind a reverse proxy you control. Never set blindly: it lets clients spoof their IP. |
| `ALLOWED_ORIGINS` | same host only | Comma-separated site origins allowed to call cookie endpoints. |
| `RATE_PER_IP_PER_MINUTE` / `RATE_PER_PRINCIPAL_PER_MINUTE` | `300` / `600` | Request limits per IP / per signed-in user or API key. |
| `RATE_LOGIN_PER_MINUTE` / `RATE_REFRESH_PER_MINUTE` | `10` / `30` | Sign-in and token-refresh limits per IP. |
| `ENABLE_API_DOCS` | on in dev, off in prod | Serves `/docs`. |
| `METRICS_TOKEN` | unset | Enables the token-protected `/metrics` endpoint. |
| `ALLOW_PRIVATE_WEBHOOKS` | on in dev, off in prod | Lets webhooks and AI endpoints target private network addresses. Keep off in production (SSRF). |
| `ENCRYPTION_KEY_PREVIOUS` | unset | Only during key rotation (`npm run rotate-key`). |
| `TRUST_SYSTEM_CA` | on | Set `false` to stop trusting the operating system's certificate store for outbound HTTPS (see troubleshooting). |
| `ENV_FILE` | `./.env` | Load a different env file. |

### Seeding and bootstrap
| Variable | What it does |
|---|---|
| `SEED_ADMIN_PASSWORD` | Password for the demo accounts the seed creates. |
| `SEED_DEMO_TICKETS=false` | Skip the ~60 sample tickets. |
| `SEED_RESET_DEMO=true` | Regenerate the sample tickets. |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | Used by `npm run bootstrap` to create the first platform admin **without** demo data (real installs). |

> **Teammates: keep your own `.env`.** Never commit it. Because `ENCRYPTION_KEY` encrypts values inside the database, a database file created
> with one key cannot decrypt those values on a machine using another key. Don't pass `dev.db` files around; re-seed instead.

### Settings that live in the app (not in `.env`)
Per organisation, edited by an admin in the UI: roles and permissions, departments, hierarchy levels, ticket statuses/priorities/categories/form
fields, business hours and holidays, SLA policies, routing rules, notification rules and templates, AI provider and features, knowledge base,
brand colour and welcome message (*Configuration → Branding*), API keys and webhooks.

---

## 5. Everyday commands

Run from the repository root.

| Command | What it does |
|---|---|
| `npm run dev` | API (4000) and web (3100) together. Also `dev:api` and `dev:web` separately. |
| `npm run db:migrate` | Create/update tables from `schema.prisma` (uses `prisma db push`) and regenerate the Prisma client. |
| `npm run db:generate` | Regenerate the Prisma client only (after pulling schema changes). |
| `npm run db:seed` | Create demo data (idempotent). |
| `npm run db:switch -- <sqlite\|postgresql\|mysql> [url]` | Point the project at another database engine. |
| `npm test` | All automated tests (vitest). |
| `npm run typecheck` | TypeScript check for the server packages. (Web: `cd apps/web && npx tsc --noEmit`.) |
| `npm run ui:audit` | Build an isolated copy and audit **every page × every role × desktop and phone** (errors, layout, accessibility). Report in `ui-audit/report.md`. |
| `npm run ui:audit:dark` | Same audit in the dark theme (run `ui:audit` first; it reuses that build). |
| `npm run ui:flows` | Real click-through scenarios (sign-in, tickets, dialogs, sessions, tabs...). Report in `ui-audit/flows-report.md`. |
| `npm run ai:smoke` | Checks the AI provider end to end. |
| `npm run build` | Production build (API bundle + web). `npm run start:prod` runs the API bundle. |
| `npm run bootstrap` | First administrator for a real install (no demo data). |
| `npm run backup` | Consistent SQLite backup (see [docs/deployment.md](docs/deployment.md)). |
| `npm run rotate-key` | Re-encrypt stored secrets after changing `ENCRYPTION_KEY`. |
| `npm run loadtest` | Simple load test against a running API. |

---

## 6. How the code is organised

```
apps/
  api/         Fastify 5 REST API. src/routes/v1/* are the endpoints; plugins/, context.ts, app.ts wire auth, limits and headers.
  web/         Next.js 15 (App Router, React 19) web app, plain CSS design system (src/app/globals.css), no Tailwind.
    src/app/(app)/…     Signed-in pages (admin, agent, customer, kb, security, super-admin, ...)
    src/components/     Shell, ticket list/detail/new, charts, dialogs/toasts (ui.tsx), markdown renderer
    src/lib/            api client, theme + branding, access rules (which role may open which URL), date formatting
packages/
  core/        All business logic (auth, RBAC, tickets, SLA, routing, AI, knowledge base, notifications, analytics). No database code.
  db/          The Prisma adapter (schema.prisma, tenant-scoped client, seed). The ONLY package that knows Prisma.
  shared/      Constants shared by server and tools: the permission catalogue, status kinds, field types, limits.
scripts/       dev runner, db-switch, bootstrap, backup, rotate-key, load test, ui/ (audit + flows)
docs/          architecture, security, deployment, ui
deploy/        nginx, systemd and pm2 examples for production
```

Key ideas (details in [docs/architecture.md](docs/architecture.md)):
- **Ports and adapters.** Business code depends on interfaces (`DataStore` and repositories in `packages/core/src/ports`). Only `packages/db`
  implements them with Prisma, which is why swapping the database engine needs no application changes.
- **Tenant isolation.** The tenant always comes from the signed-in principal, never from the request. Every tenant-owned table goes through a
  scoped data layer; a test fails the build if a table with `tenantId` is not scoped.
- **Permissions, not roles.** Code checks permission codes (`tickets.reply`, `users.view`, ...). Roles are tenant data that bundle permissions.
  The API enforces every permission; the web app only hides things as a courtesy.
- **Data, not code.** Statuses, priorities, categories, form fields, SLAs, routing, departments and roles are rows in the database.

---

## 7. Working on the project: conventions and checks

**Before opening a pull request**, run: `npm test`, `npm run typecheck`, `cd apps/web && npx tsc --noEmit`, and for any UI change
`npm run ui:audit` and `npm run ui:flows`. All must pass.

Conventions that keep the project coherent:
1. **No hard-coded roles, departments, SLA values, statuses or landing pages.** If a company might want to change it, it is data with an admin screen.
2. **New permission?** Add it to the catalogue in `packages/shared/src`, enforce it in the API route (`requirePermission`), and add it to the route-access map in `apps/web/src/lib/access.ts` and the menu in `components/shell.tsx` if it opens a page.
3. **New tenant-owned table?** Give it `tenantId`, add it to the scoped client in `packages/db`, and let the schema-coverage test confirm it. Cross-tenant ids must behave as "not found".
4. **Schema changes** go in `packages/db/prisma/schema.prisma`; keep types portable (no Prisma enums, no database-native types, ids generated in code) so every supported database works. Then `npm run db:migrate`.
5. **Never trust the client.** Validate every request body with Zod; return errors that never include internals; never log secrets.
6. **Web UI rules** (full list in [docs/ui.md](docs/ui.md)): use the shared building blocks in `components/ui.tsx` (`PageHead`, `Modal`, `useUi` for toasts and confirmations, skeleton/empty/error states); no `alert()/confirm()/prompt()`; never put a `<button>` inside a `<Link>`; confirm every destructive action; every input has a label; tables use the `rtable` pattern so they work on phones; colours only from CSS tokens.
7. **Files must be UTF-8 without a BOM.** A BOM in `package.json` breaks `npm`. If your editor or PowerShell adds one, remove it. (PowerShell tip: avoid `Set-Content -Encoding utf8` on Windows PowerShell 5; use `[IO.File]::WriteAllText(path, text, (New-Object Text.UTF8Encoding $false))`.)
8. **Write a test** for server behaviour you add (`apps/api/test/*.test.ts` use temporary SQLite databases and Fastify's `inject`, so they are fast and need no running server).

---

## 8. Database: reset, reseed, switch

**Start over with fresh demo data** (development only; this deletes your local data):
```bash
# stop npm run dev first (Windows locks the Prisma engine file while it runs)
rm packages/db/prisma/dev.db*          # PowerShell:  Remove-Item packages\db\prisma\dev.db*
npm run db:migrate && npm run db:seed
```
To regenerate only the sample tickets: `SEED_RESET_DEMO=true npm run db:seed`.

**Browse the data**: `npx prisma studio --schema packages/db/prisma/schema.prisma`.

**Switch to PostgreSQL or MySQL** (application code does not change):
```bash
docker compose up -d postgres          # optional: a local PostgreSQL 16 (user/password/db: app/app/support)
npm run db:switch -- postgresql "postgresql://app:app@localhost:5432/support?schema=public"
npm run db:migrate && npm run db:seed
```
`db:switch` rewrites the provider in `schema.prisma` and updates `DATABASE_PROVIDER`/`DATABASE_URL` in both `.env` files (root and `packages/db`). See [docs/architecture.md](docs/architecture.md#database-portability) for what is and is not covered, and
[docs/deployment.md](docs/deployment.md#6-database) for production guidance (SQLite is fine for one node; use PostgreSQL for several nodes or heavy writes).

---

## 9. API and integrations

All endpoints are under `/api/v1`. In development the OpenAPI documentation is at <http://localhost:4000/docs>.

**Call the API from a script.** Browsers get a refresh cookie; scripts ask for tokens in the response body with `x-token-transport: body`:
```bash
TOKEN=$(curl -s -X POST http://localhost:4000/api/v1/auth/login \
  -H 'content-type: application/json' -H 'x-token-transport: body' \
  -d '{"email":"admin@demo-retail.local","password":"ChangeMe-12345","tenant":"demo-retail"}' \
  | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).data.accessToken")

curl -s -H "authorization: Bearer $TOKEN" "http://localhost:4000/api/v1/tickets?limit=5"
```
PowerShell:
```powershell
$r = Invoke-RestMethod -Method Post http://localhost:4000/api/v1/auth/login -ContentType 'application/json' `
  -Headers @{ 'x-token-transport' = 'body' } `
  -Body (@{ email='admin@demo-retail.local'; password='ChangeMe-12345'; tenant='demo-retail' } | ConvertTo-Json)
Invoke-RestMethod -Headers @{ authorization = "Bearer $($r.data.accessToken)" } 'http://localhost:4000/api/v1/tickets?limit=5'
```
Access tokens last 15 minutes. Responses look like `{ "data": ..., "meta": { "total": ... } }`; errors like `{ "error": { "code", "message" } }`.

**Connect an existing application**
1. A tenant admin creates an API key: `POST /api/v1/admin/api-keys` with just the permissions it needs. The raw key (`cs_...`) is returned **once**.
2. The other app sends header `x-api-key: cs_...`.
3. To receive events, register `POST /api/v1/admin/webhooks`. Each delivery carries `x-cs-signature: sha256=HMAC(secret, "<x-cs-timestamp>.<body>")`; verify it and reject old timestamps. Events include `ticket.created`, `ticket.updated`, `ticket.message`, `ticket.escalated`, `ticket.sla_breached`, `ticket.resolved`, `kb.article_published`, and more (see `WEBHOOK_EVENTS` in `packages/shared`).

**Operations endpoints:** `GET /health`, `GET /ready`, `GET /metrics` (needs `METRICS_TOKEN`).

---

## 10. Feature guide

Where to find things, by URL (people only see what their permissions allow):

| Area | URL | Notes |
|---|---|---|
| Sign in | `/login` | One page for everyone, including two-step verification and recovery codes. |
| Customer portal | `/customer`, `/customer/tickets/new` | Ticket list with filters and search, dynamic new-ticket form, replies, attachments, ratings. |
| Agent workspace | `/agent`, `/agent/tickets/:id` | "My work" and queue tiles, composer with internal notes, properties with one-click save, SLA panel, escalation, AI panel, suggested articles. |
| Dashboards | `/admin`, `/manager`, `/super-admin` | KPIs with previous-period comparison, ten charts, date presets, custom range, department filter. |
| Analytics | `/admin/analytics` | Operations, AI usage, AI model quality (precision/recall/F1/ROC-AUC), CSV export. |
| Help centre | `/kb`, `/kb/:slug` | Search, categories, and an "Ask a question" box that answers from the articles with citations. |
| Manage articles | `/admin/kb` | Markdown editor with live preview, tags, audience, version history, publish/archive. |
| Ticket settings | `/admin/ticket-settings` | Statuses, priorities, categories, custom form fields. |
| SLA & routing | `/admin/automation` | Business hours, holidays, SLA policies, routing rules (checked top to bottom). |
| Notification rules | `/admin/notifications` | Who is told about what, wording with live preview. Email/SMS/WhatsApp are not configured yet (in-app only). |
| AI assistant | `/admin/ai` | Provider, model, features, usage. |
| Branding | `/admin/settings` | Brand colour (must keep white button text readable) and welcome message. |
| People and access | `/admin/users`, `/admin/roles`, `/admin/departments`, `/admin/hierarchy` | Users with roles, permission builder, departments, escalation levels. |
| Sign-in history | `/admin/login-history` | Successful and failed sign-ins, second-factor steps. |
| Tenants | `/super-admin/tenants` | Create, suspend, archive organisations (platform admin only). |
| Account security | `/security` | Password, two-step verification, signed-in devices. |

Handy: press **`Ctrl/Cmd+K`** anywhere for the command palette (jump to a page, create a ticket, search tickets, switch theme). The theme button in the top bar
cycles light → dark → system.

**The AI assistant** (when enabled): sentiment and emotion, an escalation-risk score with the factors behind it, suggested category/department/priority
(staged for the agent to confirm), a ticket summary, suggested replies (never sent automatically), and grounded answers from the knowledge base. Ticket text is treated as
untrusted in prompts, internal notes and email addresses are never sent, and model output is validated before use.

**Escalation.** Tickets sit at a hierarchy level. If a level's time limit passes without progress, the scheduler escalates to the next level
and notifies them; agents can escalate manually with a reason. High AI risk raises an alert.

---

## 11. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Environment variable not found: DATABASE_URL` when running a `db:` command | The Prisma CLI reads `packages/db/.env`. Copy it: `cp .env packages/db/.env`. |
| `EPERM` / "operation not permitted" during `db:migrate` or `db:generate` on Windows | A running `npm run dev` holds the Prisma engine file open. Stop it, run the command, start again. |
| `Error parsing package.json` / `Unexpected token` when running `npm` | The file got a BOM (a hidden character at the start). Re-save as UTF-8 **without BOM**. |
| Login says too many attempts, or "account locked" | 10 sign-ins a minute per IP, and 5 wrong passwords lock an account for 15 minutes. Wait, restart the API (clears the rate limit), or reseed a fresh database. |
| Page shows "You don't have access" | Your role lacks the permission. An admin can change it under *Roles* or *Users → Edit*. The demo agent, for example, cannot create tickets. |
| Web app loads but every request fails | The API is not running, or `API_URL` is wrong (set it in `apps/web/.env.local` or the shell, not the root `.env`). Check http://localhost:4000/health. |
| Can't reach the API from another machine | The API binds to `127.0.0.1` by default. Start it with `HOST=0.0.0.0` (and mind your firewall). |
| `npm install` fails with `SELF_SIGNED_CERT_IN_CHAIN` | You are behind a TLS-inspecting corporate proxy. Install the company root certificate for Node (`NODE_EXTRA_CA_CERTS=path\to\root.pem`) or retry; **never** turn certificate checking off. |
| AI calls fail with a certificate error on a company network | On Node 24.5+ the app already trusts the OS certificate store (`TRUST_SYSTEM_CA`). On older Node set `NODE_EXTRA_CA_CERTS`. |
| AI panel says AI is not configured | Add `GROQ_API_KEY` to `.env` (restart the API) **and** enable AI under *Admin → AI assistant*. |
| "Prisma Client is out of date" or missing fields after pulling changes | `npm run db:generate` (and `npm run db:migrate` if the schema changed). |
| Port 3100 or 4000 already in use | Stop the other process, or change `PORT` (API) and the `-p` value in `apps/web/package.json` (web), and `API_URL`. |
| `npm run ui:audit` cannot find a browser | It needs Microsoft Edge installed in its standard location. |
| Secrets look blank or fail to decrypt after copying a database | The two machines use different `ENCRYPTION_KEY` values. Re-seed instead of sharing database files. |

For production problems see [docs/deployment.md](docs/deployment.md#13-troubleshooting).

---

## 12. Security notes for the team

- **Never commit `.env`, database files (`*.db`) or `uploads/`.** `.gitignore` already excludes them; check before every commit.
- **Demo accounts and `ChangeMe-12345` are for local use only.** On any shared environment, don't run the demo seed: use `npm run bootstrap` to create a first administrator with a strong password, then enable two-step verification.
- **Treat any key pasted into chat, email or a ticket as compromised** and rotate it. Each person should use their own AI key in their own `.env`.
- Production needs real `JWT_SECRET` and `ENCRYPTION_KEY`, HTTPS, `TRUST_PROXY` and `ALLOWED_ORIGINS` set correctly, API docs off, and `/api` routed straight from the reverse proxy to the API (not through the web app) so client IPs are correct. The checklist is in [docs/deployment.md](docs/deployment.md#10-before-going-live-checklist).
- What protects the platform, what was found and fixed in review, and what is still open: [docs/security.md](docs/security.md). It is an engineering review, **not** an independent penetration test.

---

## 13. Not built yet

Email, SMS, WhatsApp and push notification channels (no providers configured), Docker/Kubernetes packaging, PostgreSQL row-level security, an
independent penetration test, a visual workflow builder, pausing SLA clocks while a ticket waits on the customer, and within ticketing: merge/split/link tickets, tags,
mentions, location and asset selector fields, and per-department visibility for agents. Redis, BullMQ and pgvector are deferred behind interfaces
(`CacheAdapter`, `QueueAdapter`). A QR code for two-step-verification setup is also not included (the key and an `otpauth://` link are).
