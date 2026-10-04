# Security overview and review

This describes what protects the platform, what the Phase 10 review found and fixed, and what is still open. It is an engineering
review with automated tests, **not** an independent penetration test; commission one before handling regulated or highly sensitive data.

## Controls in place
| Area | Control |
|---|---|
| Authentication | argon2id password hashes; generic errors and equalised timing for unknown users; account lockout (5 failures, 15 min); password policy; self-service password change that signs out other devices |
| Two-step verification | TOTP (RFC 6238, verified against the RFC test vectors), secret encrypted at rest, replay protection, 10 single-use recovery codes stored as hashes, disabling needs password and a code, wrong codes count toward lockout, the challenge token cannot open the API |
| Sessions | 15-minute access token; rotating refresh token in an httpOnly, SameSite=Strict cookie scoped to `/api/v1/auth`; reuse of a rotated token revokes the whole family; list and revoke devices; sign out everywhere |
| Authorization | server-side permission checks on every route; roles are tenant data; nobody can grant permissions they do not hold; permission changes apply on the next request |
| Tenant isolation | tenant comes only from the authenticated principal; every tenant-owned table is behind a scoped data layer; an automated test fails the build if a table with `tenantId` is not scoped or explicitly reviewed; cross-tenant ids behave as "not found" in tests for every module |
| Secrets | AES-256-GCM for stored API keys, webhook secrets and MFA secrets; write-only (never returned or logged); key rotation with a re-encryption tool; API keys stored as hashes; production refuses to start without strong secrets |
| Network | per-IP and per-user/API-key rate limits; Origin check on cookie endpoints; client IP taken only from an explicitly trusted proxy; webhooks and AI endpoints: https required, private hosts refused by literal address **and by DNS resolution at use time** |
| Input and output | schema validation on every request; body size caps; uploads limited by extension, size and content signature, stored under server-generated names and always served as downloads; Markdown rendered without raw HTML; CSV exports neutralise spreadsheet formulas; error responses never include internals |
| Browser | CSP, HSTS, frame, referrer, permissions and cross-origin-opener headers; access token kept in memory only |
| AI | provider keys never reach the browser; ticket and article text is marked untrusted in prompts; model output is validated and ids are re-checked against the tenant; internal notes and email addresses are never sent; per-route limits |
| Audit | audit log for every change (who, what, before and after, address); sign-in history including failures and second-factor steps |
| Operations | health, readiness and metrics endpoints (metrics token-gated); graceful shutdown; credentials redacted in logs |

## Findings fixed during the review
1. **SSRF through DNS**: a webhook or AI base URL with a public-looking name could resolve to an internal address. Hostnames are now resolved and refused at delivery/call time if any answer is private. (Residual: DNS rebinding between check and connect. Mitigation: egress filtering.)
2. **Spoofable client address**: the proxy setting was effectively "trust everyone". It is now off by default and accepts only an explicit proxy list or hop count. A hop-count bug (Fastify 5 ignores a plain number) was found by test and fixed; tests cover forged `X-Forwarded-For`.
3. **Client address lost behind Next.js**: routing `/api` through the Next.js proxy hides the real address. The deployment topology sends `/api` straight to the API.
4. **No second factor, no session management, no password change**: all added (see above).
5. **No per-user throttling**: one noisy user or key could exhaust a shared address's limit; limits are now also applied per principal.
6. **Interactive API docs in production**: off by default; the vulnerable static-file library behind it was upgraded.
7. **Secret rotation**: previously impossible without data loss; now supported with an idempotent tool.
8. **Cross-site cookie requests**: added an Origin check as a second layer behind SameSite=Strict.
9. **Regression guard**: a test now fails if any table with a `tenantId` column is not behind the tenant-scoped layer.

## Dependency audit (`npm audit`)
Before: 12 findings (1 critical, 6 high). After upgrading the docs library and the test runner: **5 findings, 0 critical** (4 high, 1 moderate). Remaining, all accepted for now:
| Package | Why it remains | Why it is acceptable |
|---|---|---|
| `prisma`, `@prisma/config`, `deepmerge-ts` (high) | fix is a major upgrade (Prisma 7+) | affects the Prisma CLI's config loader (stack exhaustion on recursive config objects), not the running app; config is ours, not user input. Plan the major upgrade separately |
| `postcss` (high), `next` (moderate) | fix needs Next.js 16 | build-time CSS processing of our own stylesheets; no untrusted CSS is ever processed. Plan the upgrade |

## Known limits and not yet done
- No independent penetration test; no formal threat model beyond this review.
- Multi-factor authentication is optional per user (not enforceable per organization yet).
- Rate-limit counters are in memory (one node). The CSP still allows inline scripts/styles for Next.js (a nonce-based policy is the next step).
- Uploaded files are not virus-scanned (the storage port is where a scanner belongs).
- Row-level security on PostgreSQL is not configured (isolation relies on the application layer, which is tested).
- Email, SMS and WhatsApp notifications do not exist, so there is no password-reset-by-email flow: administrators reset passwords.
- No automatic cleanup of old audit, sign-in, notification and usage records.
- DNS rebinding between the hostname check and the connection is not fully closed without network egress controls.

## Suggested penetration-test scope
Authentication and session flows (MFA bypass, token reuse, lockout evasion); cross-tenant access through every id-taking endpoint;
privilege escalation through roles; file upload and download; webhook and AI base URL abuse (SSRF); stored XSS through ticket, article and
template content; CSV injection; rate-limit and enumeration behaviour; the reverse proxy and header configuration as deployed.
