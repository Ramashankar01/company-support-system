# Web interface: design system, behaviour and testing

This describes how the web app (`apps/web`) is put together so the next person can extend it without undoing the polish.

## Principles
- **One design system, no per-page CSS.** All colour, type, spacing, radius and shadow come from tokens in `apps/web/src/app/globals.css`. Pages use shared classes (`.card`, `.badge`, `.toolbar`, `.rtable` …) and the building blocks in `src/components/ui.tsx`.
- **Mobile first.** Everything works at 390 px with no sideways scroll. Controls are 44 px tall on touch screens and 16 px text (so iOS does not zoom). Tables become cards (`<table class="rtable">` with `data-label` on cells). The sidebar is a drawer below 960 px.
- **Accessible by default.** One `<h1>` per page (from `PageHead`), landmarks, a skip link, visible focus rings, focus-trapped dialogs that return focus to the opener, labelled controls, `aria-current` in the menu, live regions for toasts, reduced-motion support, and colour is never the only signal (badges carry text or icons).
- **Honest states.** First load shows skeletons, a failed load shows the reason with *Try again*, empty lists explain what to do next, and a background refresh keeps the data on screen instead of blanking the page.
- **Never trust the UI for security.** Hiding a menu item or showing "no access" is a courtesy; the API enforces every permission and tenant boundary.

## Themes
Light, dark and "match my system". The choice is stored in `localStorage` (`theme`) and applied by a tiny inline script before first paint, so there is no flash. Dark tokens exist twice on purpose (once for `prefers-color-scheme`, once for the explicit `data-theme="dark"`). Charts have their own validated palette (`--v-*`) with separately chosen dark steps.

## Tenant branding
An organisation can set `branding.primaryColor` (and an optional welcome message) under **Configuration → Branding** (`/admin/settings`, permission `settings.manage`).
- The API only accepts a 6-digit hex colour (it ends up in a stylesheet).
- The UI only applies colours that give white button text at least 4.5:1 contrast, so a tenant cannot make its own buttons unreadable. In dark mode the colour is lightened automatically.
- Applied through one CSS variable, `--brand-base`, in `lib/theme.ts` (`applyBranding`).

## Navigation and access
- The menu is built from the signed-in user's permissions (`components/shell.tsx → buildNav`), grouped as Knowledge, Insights, Configuration, People & access, Platform.
- `lib/access.ts` maps URL prefixes to the permission they need. A person who types a URL they may not open sees a clear "no access" screen and the page never calls the API. A role's own landing page is always allowed.
- Roles carry a landing path chosen by the organisation. The API refuses paths that are not app-internal (`//host`), and the web app falls back to a sensible home (`defaultLanding`) if a role has none, so nobody is stranded on a blank screen.
- `Ctrl/Cmd+K` opens a command palette (pages, create ticket, theme, search tickets).

## Sessions
- The access token lives in memory only; the refresh cookie is httpOnly.
- Tabs share one refresh cookie and every refresh rotates it, so refreshes take a cross-tab lock (`navigator.locks`). Without it two tabs opening together look like token theft and the server revokes the session.
- If the server ends the session (signed out elsewhere, expired, organisation suspended) the app returns to sign-in with "Your session ended" and brings the person back to the page they were on.

## Data and API conventions the UI relies on
- Ticket detail responses include `people` (`id → display name`, never emails) so customers see their agent's name and agents see assignee names. The queue list includes `meta.people` for assignees.
- Dates are shown relative ("5 min ago") with the exact time on hover; all formatting lives in `lib/format.ts`.
- Attachment limits are mirrored client-side (`lib/format.ts`) so people hear "too big / not allowed" before uploading. The server still enforces them.

## Checking the UI
Two scripts run against an **isolated copy** of the app (a copy of the dev database, API on :4300, a production build on :3300, AI disabled, generous rate limits), so they never touch your running servers or data:

```
npm run ui:audit    # every URL × every role × desktop and phone: console errors, failed requests, overflow,
                    # accessibility (axe-core), stuck loading, raw permission errors, titles, touch targets; screenshots
npm run ui:audit:dark  # the same audit with the browser asking for the dark theme (reuses the last build; run ui:audit first)
npm run ui:flows    # real interactions: sign-in and redirects, create/reply/triage a ticket, one PATCH per save, command palette,
                    # themes, mobile drawer, dialog focus trap, access guard, session expiry, multi-tab refresh, branding, markdown safety
```
Output goes to `ui-audit/` (`report.md`, `report-dark.md`, `flows-report.md`, `shots/…`, `shots-dark/…`). The test build uses its own `tsconfig.audit.json`, so it never edits the project's `tsconfig.json`. Needs Microsoft Edge installed (it is driven with `playwright-core`).

## Known limits
- Notifications are in-app only (no email/SMS yet), so there is no password-reset-by-email; administrators reset passwords.
- Two-step verification setup shows the key and an `otpauth://` link but no QR code (no QR dependency was added).
- Lists that can grow large (users, departments) load up to 200 rows and say so; paging exists on tickets, notifications, sign-in history and the help centre.
- The CSP still allows inline scripts/styles for Next.js (the theme script is inline); moving to nonces is the next hardening step.

## Redesign results (October 2026)
| | Before | After |
|---|---|---|
| Audit findings (high / medium / low), 183 page views over 5 identities, light theme | 8 / 137 / 325 | **0 / 0 / 0** |
| Same audit, dark theme | not run | **0 / 0 / 0** |
| Interaction flows | not run | **25 / 25** |
| Automated tests | 230 | **237** |

Defects found and fixed along the way (selection): crash on the AI settings page (hook order); crash on every analytics tab switch; garbled characters throughout analytics; a markdown renderer loop that could freeze a reader's tab; open-redirect through role landing paths; two tabs refreshing together could revoke the whole session; expired sessions left a broken shell instead of returning to sign-in; every unknown URL showed a "coming in a later phase" placeholder; pages showed raw "Missing permission" errors; customers saw "User" instead of agent names; per-keystroke ticket updates from keyboard use of a select; the AI "use reply" overwrote typed text; datetime fields blanking themselves; required custom fields not enforced; destructive actions without confirmation; no way to change an existing person's role; and many small accessibility, contrast and touch-target issues.
