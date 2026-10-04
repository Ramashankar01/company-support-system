# Architecture (Phase 1)

## Layers

```
apps/api         Fastify HTTP: auth hook -> permission guard -> route -> service -> repo interface
packages/core    Business logic + ports (interfaces): AuthService, provisionTenant, webhooks, crypto. No DB imports.
packages/db      Adapter implementing the ports with Prisma (SQLite/PostgreSQL/MySQL). Only place that knows SQL.
packages/shared  Permission catalog and constants shared by API and (later) web.
```

Dependency rule: `api -> core <- db`. `core` never imports `db` or Prisma. `apps/api` receives a `DataStore` at startup (`createDataStore()` in `packages/db/src/index.ts`).

## Database portability

- **Port**: `DataStore` in `packages/core/src/ports/index.ts` (`platform` repos for cross-tenant work, `forTenant(id)` for tenant-bound repos).
- **Adapter**: `packages/db/src/prismaStore.ts`. A new backend (DynamoDB, Mongo) means a new `DataStore` implementation plus a branch in `createDataStore`.
- **Schema rules** (keep when editing `schema.prisma`): no `enum`, no native DB types, string UUIDs generated in app code, JSON via `Json`.
- **Switching**: `npm run db:switch -- <sqlite|postgresql|mysql> [url]` rewrites the provider and `.env`; `db:migrate` uses `prisma db push` so there is no provider-specific migration history to carry over. Before production, generate real migrations for the chosen database (`prisma migrate dev`).
- **Data**: moving existing rows between engines is a dump/load job (not automated here).
- **Verified**: SQLite. PostgreSQL and MySQL are untested in this repo so far; run the test suite against them (set `DATABASE_URL` and use the test helper's push step) before relying on them.

## Multi-tenancy

- Tenant comes only from the authenticated principal (JWT subject or API key record). Request body, query and headers are never read for tenant.
- `forTenant(tenantId)` returns repos built on a Prisma client extension (`packages/db/src/tenantScope.ts`) that AND-s `tenantId` into every read/update/delete and stamps it on creates for `User, Role, ApiKey, Webhook, WebhookDelivery, AuditLog`. `upsert` is blocked on these models.
- SQLite has no row-level security. On PostgreSQL, add RLS policies keyed on a session variable as defense in depth (not done yet).
- Adding a tenant-owned table: add it to `TENANT_MODELS`, give it a `tenantId` column and index, and add a case to `apps/api/test/isolation.test.ts`.

## Auth and RBAC

- Login: email + password (+ optional tenant slug; required only if the same email exists in several tenants). argon2id hashes, generic errors, constant-ish timing for unknown users, lockout after 5 failures for 15 min, login history.
- Access token: JWT (15 min). The principal (status, roles, permissions) is reloaded from the DB each request, so role changes, disabling a user, or suspending a tenant apply immediately.
- Refresh token: random, stored hashed, rotated on use; reuse of a rotated token revokes the whole family. Browsers get it as an httpOnly, SameSite=Strict cookie; server clients can send `x-token-transport: body`.
- Roles are tenant data (`Role` + `RolePermission`). The permission *catalog* (`packages/shared/src/permissions.ts`) lists guardable capabilities and is synced to the `Permission` table by the seed. Each role has a `landingPath`; login returns `redirectTo` from the user's role, so dashboards are configuration.
- Privilege escalation guard: you can only grant permissions you hold, and cannot edit roles or users stronger than you.
- Platform admin: `User.isPlatformAdmin`, no tenant, only `tenants.*` permissions.
- API keys: `cs_<prefix>_<secret>`, stored as sha256, scoped permissions, optional expiry, revocable. Webhook secrets are AES-256-GCM encrypted at rest (`ENCRYPTION_KEY`).

## Webhooks

Events are queued to `WebhookDelivery` and sent by `processWebhookDeliveries` (5 s interval in `apps/api/src/main.ts`; retries at 1m, 5m, 30m, 2h, 12h). Move to BullMQ/SQS by calling the same function from a queue consumer. URLs must be https and non-private in production (literal-host check; add egress filtering for DNS rebinding).

## Entity overview

```mermaid
erDiagram
  Plan ||--o{ Tenant : has
  Tenant ||--|| TenantSettings : has
  Tenant ||--o{ User : has
  Tenant ||--o{ Role : defines
  Role ||--o{ RolePermission : grants
  Permission ||--o{ RolePermission : in
  User ||--o{ UserRole : has
  Role ||--o{ UserRole : assigned
  User ||--o{ RefreshSession : owns
  Tenant ||--o{ ApiKey : issues
  Tenant ||--o{ Webhook : registers
  Webhook ||--o{ WebhookDelivery : queues
```

`AuditLog` and `LoginHistory` carry a nullable `tenantId` and are indexed by `(tenantId, createdAt)`.

## API (all under `/api/v1`, OpenAPI at `/docs`)

`POST /auth/login|refresh|logout`, `GET /auth/me` | `GET|POST /platform/tenants`, `GET|PATCH|DELETE /platform/tenants/:id` | `GET|PUT /settings` | `GET /permissions` | `/admin/users`, `/admin/roles`, `/admin/api-keys`, `/admin/webhooks`, `GET /admin/audit-logs` | Phase 2: `/admin/departments` (+ `/:id/members/:userId`), `/admin/hierarchy` (+ `PUT /order`).

**Departments and hierarchy (Phase 2).** `Department` (name, code, manager, status) and `HierarchyLevel` (name, position, escalation timeout, `escalatesToId`) are tenant data; `DepartmentMember` links a user to a department at an optional level. The escalation chain is validated (same tenant, no self-reference, no loops). Levels in use cannot be deleted. The routing/SLA engine in Phase 4 will read these tables rather than any hardcoded L1/L2/L3. Responses are `{ data, meta? }`; errors are `{ error: { code, message, details? } }`.

## Ticketing (Phase 3)

- **Configuration is data**: `TicketStatus` (a tenant-named status with a `kind` of open/waiting/resolved/closed that drives behavior), `TicketPriority`, `TicketCategory` (tree, optional department), `TicketField` (dynamic form builder: text, textarea, number, dropdown, multiselect, radio, checkbox, date, datetime, user, department; scoped to a category or department). New tenants get an editable starter set (`seedTicketStarter`).
- **Tickets**: per-tenant ticket numbers, `fieldValues` validated server-side against the fields that apply (`packages/core/src/ticketFields.ts`), messages of kind public / internal / system, attachments.
- **Access**: `tickets.view_own` sees and replies to own tickets only; `tickets.view_all` sees everything; internal notes need `tickets.note`; edits need `tickets.edit`; assignment needs `tickets.assign` and the assignee must be an active agent. Cross-tenant ids are rejected like any other.
- **Attachments**: raw `application/octet-stream` upload, 10 MB, extension allowlist plus content sniffing, stored behind the `FileStorage` port (`LocalDiskStorage` now, S3 later), always downloaded as `attachment`, never served inline.
- **Integrations**: API keys with `tickets.create` + `tickets.view_all` can file tickets for a customer (`requesterId`); webhook events `ticket.created|updated|assigned|message`.
- **Known limits**: ticket subject search uses `contains` (case sensitivity differs by database); numbering retries on collision rather than using a DB sequence.

## SLA, routing and escalation (Phase 4)

- **Routing rules** (`RoutingRule`, evaluated by `core/routing.ts` at ticket creation): ordered, first match wins. Conditions are ANDed: category (incl. parents), department, priority, keywords in subject/description, or a form-field value. Actions: set department, priority, starting hierarchy level, a fixed assignee, or `least_loaded` (fewest open tickets among active agents who are members of the department at that level). No match: first hierarchy level, unassigned.
- **SLA policies** (`SlaPolicy`): first-response and resolution minutes, optional priority/department/category criteria; the most specific match wins, ties go to the lower position. `businessHoursOnly` policies count only working time from `TenantSettings.businessHours` (time zone, up to 4 windows per weekday, holidays; empty = always open). The math (`core/sla.ts`) is time-zone and DST aware. Due and warning times are stored on the ticket and recomputed from creation time when priority, category or department change.
- **Scheduler** (`runAutomation`, every 60 s from `apps/api/src/main.ts`): per active tenant, marks SLA warnings (at the policy's warn percent) and breaches, emits `ticket.sla_warning` / `ticket.sla_breached`, and auto-escalates tickets that stay at a level longer than its `escalationTimeoutMinutes` to `escalatesToId`, re-assigning within the department at the new level. State lives in ticket columns, so passes are idempotent and can move to a queue worker unchanged.
- **Manual escalation** (`POST /tickets/:id/escalate`, `tickets.escalate`) follows the same configured path only. Every escalation is recorded (`TicketEscalation`), written as a system message, audited, and emitted as `ticket.escalated`.
- **Known limits**: tickets in a `waiting` status are skipped by the scheduler rather than pausing and extending the clock; there is no visual workflow canvas, WAIT/WEBHOOK nodes or notification actions yet (webhook events cover outbound integration; notifications arrive in Phase 8); the scheduler loads up to 500 active tickets per tenant per pass.

## AI assistant (Phase 5)

- **Provider abstraction**: business code uses `AIProvider` (`core/src/ai/provider.ts`). One adapter, `OpenAICompatibleProvider`, serves every OpenAI-dialect endpoint; presets (`packages/shared/src/constants.ts`) cover Groq, OpenAI, OpenRouter, Ollama and a custom URL. Native Anthropic and Gemini adapters are not written yet; they would implement the same interface.
- **Per-tenant configuration** (`AiConfig`, Admin > AI assistant): provider, model, base URL, temperature, max tokens, extra instructions, feature toggles, risk threshold, auto-analyze. Tenants may store their own API key (AES-256-GCM, write-only: never returned, logged or audited; the audit entry only records that it changed). A tenant on Groq with no key of its own falls back to the platform default (`GROQ_API_KEY` / `GROQ_MODEL` in `.env`); its usage is still metered per tenant (`AiUsage`).
- **Analysis** (`AiService.analyzeTicket`): one structured call returns per-message sentiment, emotion, intent, urgency, frustration, a short summary and suggested category/department/priority. Output is validated with zod and clamped; suggested ids are accepted only if they exist in the tenant's own lists, so invented or injected ids are dropped. Failed or malformed output saves nothing and surfaces as a 502.
- **Escalation risk** (`core/src/ai/risk.ts`): a transparent logistic score over named factors (sentiment level and trend, share of negative messages, frustration, SLA state, waiting time, reopens, previous escalations, priority, volume, age). It is a heuristic, not a trained model, and every score comes with its factor list. Crossing the tenant's threshold emits `ticket.escalation_risk` once and re-arms after the score falls 10 points below it.
- **Suggested replies**: a draft only. It is shown to the agent, who can edit and send it; nothing is posted automatically.
- **Safety**: ticket text is wrapped in `<ticket>` tags and declared untrusted in the system prompt; internal notes and email addresses are never sent; per-route rate limits; provider errors are scrubbed of the key before they reach logs or responses. AI endpoints need `ai.use` (+ ticket permissions); configuration needs `ai.manage`.
- **Outbound TLS**: `trustSystemCertificates()` adds the OS certificate store to Node's trusted CAs at startup (certificate verification stays on) so the API works behind a TLS-inspecting corporate proxy. Disable with `TRUST_SYSTEM_CA=false`. `npm run ai:smoke` makes a live call on a throwaway database to verify a provider end to end.
- **Not built**: knowledge-base search / RAG (Phase 7), embeddings, auto-tagging, and automatic actions based on AI output.

## Dashboards and reporting (Phase 6)

- **Where the math lives**: `core/src/dashboard.ts` is pure (no database): it turns ticket "facts" into KPIs, time series and breakdowns, so results are identical on every database and unit-testable with fixed fixtures. Adapters only supply facts through the `analytics` port (`ticketsInRange`, `activeTickets`, `escalationsInRange`, `analysesFor`, `ratingsInRange`).
- **Endpoints**: `GET /dashboard/admin` (`reports.view`; `range=today|7d|30d|90d|custom&from&to`, optional `department`), `GET /dashboard/agent` (`tickets.view_all`), `GET /dashboard/customer` (`tickets.view_own`), `GET /platform/dashboard` (`tenants.view`, super admin), `POST /tickets/:id/rating` (requester only, after resolution, one rating per ticket, updatable).
- **Definitions**: ranges are whole local days in the tenant's time zone (end exclusive). Series are daily up to 45 days, then Monday-start weeks. Every KPI is compared with the immediately preceding period of equal length. Average first response and resolution are wall-clock times (not business hours). SLA compliance = met / (met + breached) over tickets created in the period that have a deadline; unanswered tickets past their deadline count as breached, still-running ones are excluded. Snapshot figures (open now, unassigned, at risk, AI high-risk) ignore the range. Escalation rate = tickets created in the period that were escalated / tickets created.
- **Limits**: up to 20,000 tickets per range (the response says `truncated` if exceeded) and 5,000 active tickets; beyond that, move aggregation into the database or a reporting table. Sentiment and risk come from AI analyses, so tickets never analysed are counted separately. The platform view has no error log or queue backlog beyond failed/pending webhook deliveries and failed AI calls.
- **Charts** (`apps/web/src/components/charts.tsx`): dependency-free SVG/HTML following a validated palette (fixed categorical order, ordinal blue ramp for priority, red-to-blue diverging scale for sentiment), 2 px lines, 4 px rounded bar ends on a square baseline, hairline grids, a legend for two or more series, hover and keyboard tooltips, and a table view on every chart. Light and dark each use their own selected steps. Status colours always come with text or an arrow.

## Knowledge base and RAG (Phase 7)

- **Content model**: `KbCategory` (tree), `KbArticle` with `status` (draft, published, archived), `visibility` (public = customers and staff, internal = staff only), tags, and full version history (`KbArticleVersion`). The article row holds the latest edit; the **published snapshot** (`publishedTitle/Body/Tags`, `publishedVersion`) is what readers see, so editing a published article changes nothing live until it is republished. Restoring an old version creates a new version; it is never live until published.
- **Access**: `kb.read` (published public articles), `kb.read_internal` (also staff-only), `kb.ask` (AI answers), `kb.manage` (author, publish, archive, categories, reindex). Drafts, archived and staff-only articles look like missing ones (404) to anyone without access. Visibility and category changes apply to the live search index immediately, without waiting for a republish, and every read re-checks the article itself, so a stale index can never widen access.
- **Retrieval** (`core/src/kb/`): publishing splits the published Markdown into passages along headings (`chunkMarkdown`), stores per-passage term counts, and optionally embeddings. Search is BM25 keyword ranking always, plus cosine similarity when the tenant has an `embeddingModel` and the provider supports `/embeddings` (OpenAI, OpenRouter, Ollama, custom; **Groq has none**), fused with reciprocal rank fusion. Passages load into memory per query (cap 20,000), which is fine for thousands of articles; a pgvector or ANN adapter can later replace `chunks.searchable` plus the vector half of `rankChunks` without touching callers.
- **Grounded answers** (`POST /kb/ask`): retrieve only from articles the asker may read, keep passages that cover at least half of the question's terms (or are a strong vector match), and only then call the model, with numbered sources and strict instructions to answer from them, cite `[n]`, and say so when the answer is not there. If nothing relevant is found the model is **not called** and a fixed "could not find it" reply is returned. Citations that do not point at a supplied source are stripped; sources shown to the user are the cited articles (or the related articles if none were cited). Article text and the question are marked untrusted in the prompt.
- **Agent workflow**: the ticket workspace lists suggested help articles (with an "insert link" button for public ones), and AI-drafted replies include relevant excerpts as context when the `knowledge_search` feature is on. Staff-only articles are included only for staff who can read them.
- **Rendering**: article Markdown is rendered by a small renderer that builds React elements (no raw HTML); links are limited to http(s), mailto and site-relative paths.
- **Known limits**: keyword search cannot bridge vocabulary or language gaps (a Spanish question against English articles finds nothing) unless embeddings are enabled; there is no article feedback or view analytics yet; no attachments or images in articles; the search index is rebuilt per article on publish (use Admin > AI assistant > Rebuild knowledge index after switching embeddings on); tag matching is in memory (first 2,000 articles).

## Notifications (Phase 8)

- **One event stream, two outputs**: `emitEvent` (core/src/integrations.ts) is called wherever something notable happens. It queues signed webhook deliveries for integrators and then runs `dispatchNotifications` (core/src/notifications.ts) for people inside the tenant. Each is best-effort and isolated, so a failure in one never blocks the other or the business operation.
- **Rules and templates are data** (`NotificationRule`, `NotificationTemplate`, Admin > Notification rules): a rule says *event -> audience* (the customer, the assigned agent, the department manager, or everyone with a role), an optional condition for message events (only customer-written or only staff-written), and the wording. New tenants get 13 starter rules and 9 templates that can be edited or removed. Events: ticket created, assigned, new message, escalated, SLA warning, SLA breached, resolved, and high AI escalation risk.
- **Delivery rules**: one notification per person per event even if several rules match; people are never notified about their own actions (except the "we received your ticket" confirmation to the customer who filed it); inactive users are skipped; links go to the customer or the agent view depending on the recipient.
- **Templates are not code**: `{{variables}}` come from a fixed whitelist (customer.name, ticket.id, ticket.subject, ticket.priority, ticket.status, ticket.department, agent.name, department.name, actor.name, event.from/to/reason/kind/due_at/risk_score). Unknown names are rejected when saving and render empty; values are stripped of control characters and length-capped. For customers, staff-side variables (event.*, actor.name) are blanked regardless of the template.
- **Channels**: only `in_app` delivers (bell, inbox, `GET /notifications`). Email, SMS, WhatsApp and push exist in the channel registry as "not configured": rules cannot be saved for them and any stored rule for them is ignored. Adding a channel means implementing delivery for it and flipping its `available` flag; rules, templates and recipients need no change.
- **Inbox API**: `GET /notifications`, `/notifications/unread-count`, `POST /notifications/:id/read`, `/notifications/read-all`. Every query is scoped to the signed-in user inside their tenant; API keys have no inbox. The UI polls the unread count every 30 s while the tab is visible (no websockets yet).
- **Not built**: per-user preferences and mute, digests, quiet hours, real-time push, retention/cleanup of old notifications, notifications for knowledge-base and user-management events.

## Analytics (Phase 9)

- **Operations** (`GET /analytics/overview`, `reports.view`): reopen rate (tickets resolved and later reopened, by a customer reply or a staff status change; counted in `Ticket.reopenCount`), median and 90th-percentile first-response and resolution times (overall and by priority), AI sentiment trend (shown as an index where 50 is neutral), department workload over time, and a weekday-by-hour heatmap of when tickets arrive in the tenant's time zone. Pure functions in `core/src/analytics.ts`.
- **AI usage** (`GET /analytics/ai-usage`): calls, failure rate, tokens and latency percentiles by day and by feature, from the `AiUsage` log. This is about operating the AI.
- **AI model quality** (`GET /analytics/ai-model`), deliberately separate: evaluates the escalation-risk score. The first prediction per ticket is snapshotted (`firstRiskScore`, `firstAnalysedAt`) so later analyses cannot flatter the model. Outcome = escalated after the prediction (any, or only by a person), or resolved/closed without escalation; tickets still open and not escalated are excluded as unknown rather than counted as negatives. Reports confusion matrix, precision, recall, F1, ROC-AUC (rank-sum with tie handling), ROC curve and calibration bands at a chosen threshold, and says "not enough data" below 30 labelled tickets or 5 of each outcome. The score itself is a transparent formula, not a trained model.
- **Export** (`GET /analytics/export/tickets.csv`): up to 20,000 tickets, no email addresses, formula-injection-safe, audited, rate limited.
- **Limits**: times are wall-clock; reports read up to 20,000 tickets per range; AI evaluation needs enough escalations to be meaningful and mixes timeout-triggered escalations with human ones unless "by a person only" is chosen.

## Hardening, operations and deployment (Phase 10)

See `docs/security.md` for the review, `docs/deployment.md` for the install guide and `deploy/` for nginx, systemd and pm2 files. In the code:
- **Auth** (`core/src/auth/`): TOTP two-step verification with recovery codes, MFA challenge tokens that cannot open the API, session listing and revocation, password change, sign-in history (tenant-scoped).
- **Network safety** (`core/src/netguard.ts`, `rateLimit.ts`, `apps/api/src/context.ts`): DNS-resolving SSRF guard for webhooks and AI calls, per-user/API-key token-bucket limiter, Origin check on cookie endpoints, explicit `TRUST_PROXY` handling (hop count implemented as a function because Fastify 5 ignores a bare number).
- **Secrets**: `decryptAny` reads current and previous keys; `packages/db/src/rotateKey.ts` + `npm run rotate-key` re-encrypts all stored secrets.
- **Isolation guard**: `packages/db/test/tenantScope.test.ts` parses the Prisma schema and fails if a table with `tenantId` is neither scoped nor on a reviewed allow-list.
- **Operations**: `/health`, `/ready`, token-gated Prometheus-format `/metrics`, graceful shutdown, startup warnings for risky configuration, SQLite WAL + busy timeout, new composite indexes for the hottest queries, `npm run build` (esbuild bundle of the API + Next build), `npm run backup`, `npm run bootstrap` (first admin without demo data), `npm run loadtest`.
- **Measured**: 144 req/s, p95 247 ms, 0 errors at 20 concurrent users on a laptop (see docs/deployment.md section 12).

## Roadmap

Phase 2 departments/hierarchy (new tenant-owned tables behind new repo ports) -> 3 tickets -> 4 workflow/SLA -> 5 AI provider layer -> 6 dashboards (web) -> 7 KB/RAG (pgvector requires PostgreSQL) -> 8 notifications -> 9 analytics -> 10 hardening.
